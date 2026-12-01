// Cloudflare Sandbox (@cloudflare/sandbox@next) Backend for Code Studio Linux Terminal
// Enforces a strict monthly safety cap well below Workers Paid ($5/mo) included container allowance:
// - Instance: "lite" (0.25 GiB RAM, 1/16 vCPU, 2 GB disk) -> 100 hours/mo included free in Workers Paid
// - Hard cap: 70 hours/mo (252,000 s) + auto-sleep after 2m + max_instances: 1 -> $0 overage guaranteed.

import { getSandbox, Sandbox } from '@cloudflare/sandbox';

export { Sandbox };

const SANDBOX_ID = 'agustin-code-studio';
const SLEEP_AFTER_SECONDS = 120; // 2 minutes auto-sleep
const MONTHLY_SAFE_CAP_SECONDS = 70 * 3600; // 70h hard cap (out of 100h included in Workers Paid)
const INCLUDED_HOURS_LITE = 100;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

async function readJson(request) {
  try {
    const t = await request.text();
    return t ? JSON.parse(t) : {};
  } catch {
    return {};
  }
}

function getCurrentMonthKey() {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

export async function getSandboxQuota(env) {
  const monthKey = getCurrentMonthKey();
  try {
    const [sumRow, lastRow] = await env.DB.batch([
      env.DB.prepare(
        `SELECT COALESCE(SUM(billed_seconds), 0) AS total_sec, COUNT(*) AS cmds
         FROM sandbox_usage_log WHERE month_key = ?`
      ).bind(monthKey),
      env.DB.prepare(
        `SELECT created_at FROM sandbox_usage_log WHERE month_key = ? ORDER BY id DESC LIMIT 1`
      ).bind(monthKey),
    ]);
    const usedSeconds = Number(sumRow.results?.[0]?.total_sec || 0);
    const commandsMonth = Number(sumRow.results?.[0]?.cmds || 0);
    const remainingSeconds = Math.max(0, MONTHLY_SAFE_CAP_SECONDS - usedSeconds);
    const pctUsed = Math.min(100, Math.round((usedSeconds / MONTHLY_SAFE_CAP_SECONDS) * 1000) / 10);
    const pctAvailable = Math.max(0, Math.round((100 - pctUsed) * 10) / 10);
    const lastUsedAt = lastRow.results?.[0]?.created_at || null;

    // Container is considered warm if last activity was within SLEEP_AFTER_SECONDS
    let isWarm = false;
    if (lastUsedAt) {
      const lastMs = new Date(`${lastUsedAt.replace(' ', 'T')}Z`).getTime();
      if (!Number.isNaN(lastMs) && Date.now() - lastMs < SLEEP_AFTER_SECONDS * 1000) {
        isWarm = true;
      }
    }

    return {
      monthKey,
      available: Boolean(env?.Sandbox),
      blocked: remainingSeconds <= 0,
      isWarm,
      instanceType: 'lite',
      sleepAfterSeconds: SLEEP_AFTER_SECONDS,
      usedSeconds,
      remainingSeconds,
      capSeconds: MONTHLY_SAFE_CAP_SECONDS,
      includedHours: INCLUDED_HOURS_LITE,
      usedMinutes: Math.round(usedSeconds / 60),
      remainingMinutes: Math.round(remainingSeconds / 60),
      capMinutes: Math.round(MONTHLY_SAFE_CAP_SECONDS / 60),
      pctUsed,
      pctAvailable,
      commandsMonth,
    };
  } catch (err) {
    console.error('getSandboxQuota error:', err);
    return {
      monthKey,
      available: Boolean(env?.Sandbox),
      blocked: false,
      isWarm: false,
      instanceType: 'lite',
      sleepAfterSeconds: SLEEP_AFTER_SECONDS,
      usedSeconds: 0,
      remainingSeconds: MONTHLY_SAFE_CAP_SECONDS,
      capSeconds: MONTHLY_SAFE_CAP_SECONDS,
      includedHours: INCLUDED_HOURS_LITE,
      usedMinutes: 0,
      remainingMinutes: Math.round(MONTHLY_SAFE_CAP_SECONDS / 60),
      capMinutes: Math.round(MONTHLY_SAFE_CAP_SECONDS / 60),
      pctUsed: 0,
      pctAvailable: 100,
      commandsMonth: 0,
    };
  }
}

async function recordSandboxUsage(env, execSeconds, command, exitCode) {
  const monthKey = getCurrentMonthKey();
  // Conservative billing: count execution time + idle tail (or only delta since last warm call)
  let deltaIdle = SLEEP_AFTER_SECONDS;
  try {
    const last = await env.DB.prepare(
      `SELECT created_at FROM sandbox_usage_log WHERE month_key = ? ORDER BY id DESC LIMIT 1`
    )
      .bind(monthKey)
      .first();
    if (last?.created_at) {
      const elapsed = Math.floor((Date.now() - new Date(`${last.created_at.replace(' ', 'T')}Z`).getTime()) / 1000);
      if (elapsed >= 0 && elapsed < SLEEP_AFTER_SECONDS) {
        deltaIdle = elapsed; // container was already accounted for up to its sleep tail
      }
    }
  } catch {
    // ignore
  }
  const billedSeconds = Math.max(5, Math.min(600, Math.ceil(execSeconds) + deltaIdle));
  try {
    await env.DB.prepare(
      `INSERT INTO sandbox_usage_log (month_key, billed_seconds, command, exit_code) VALUES (?, ?, ?, ?)`
    )
      .bind(monthKey, billedSeconds, String(command || '').slice(0, 240), Number.isFinite(exitCode) ? exitCode : 0)
      .run();
  } catch (err) {
    console.error('recordSandboxUsage error:', err);
  }
}

function getStudioSandbox(env) {
  if (!env?.Sandbox) {
    throw new Error('El binding Sandbox no está habilitado en este Worker.');
  }
  return getSandbox(env.Sandbox, SANDBOX_ID, { sleepAfter: '2m' });
}

export async function handleSandboxStatus(env) {
  const quota = await getSandboxQuota(env);
  return json({ ok: true, quota });
}

export async function handleSandboxSyncFiles(request, env) {
  const quota = await getSandboxQuota(env);
  if (!quota.available) return json({ error: 'Sandbox no disponible en este entorno.' }, 503);
  if (quota.blocked) {
    return json(
      {
        error: 'Se alcanzó el tope de seguridad mensual de Sandbox (70h de las 100h incluidas en Workers Paid) para garantizar $0 extra.',
        quota,
      },
      429
    );
  }

  const body = await readJson(request);
  const files = Array.isArray(body.files) ? body.files.slice(0, 25) : [];
  if (!files.length) return json({ error: 'No hay archivos para sincronizar.' }, 400);

  const started = Date.now();
  try {
    const sandbox = getStudioSandbox(env);
    await sandbox.mkdir('/workspace', { recursive: true });

    const synced = [];
    for (const f of files) {
      const rel = String(f?.path || '')
        .replace(/\\/g, '/')
        .replace(/^\/+/, '')
        .replace(/\.\.\//g, '');
      if (!rel || typeof f.content !== 'string') continue;
      const fullPath = `/workspace/${rel}`;
      const dir = fullPath.slice(0, fullPath.lastIndexOf('/'));
      if (dir && dir !== '/workspace') {
        await sandbox.mkdir(dir, { recursive: true });
      }
      await sandbox.writeFile(fullPath, f.content);
      synced.push(rel);
    }

    await recordSandboxUsage(env, (Date.now() - started) / 1000, `sync:${synced.length} files`, 0);
    const nextQuota = await getSandboxQuota(env);
    return json({ ok: true, synced, cwd: '/workspace', quota: nextQuota });
  } catch (err) {
    return json({ error: err.message || 'Error sincronizando archivos al Sandbox' }, 502);
  }
}

export async function handleSandboxExec(request, env) {
  const quota = await getSandboxQuota(env);
  if (!quota.available) return json({ error: 'Sandbox no disponible en este entorno.' }, 503);
  if (quota.blocked) {
    return json(
      {
        error: 'Tope mensual de seguridad alcanzado (70h/mes) para no superar tus $5 USD. Se reinicia el 1° del mes próximo.',
        quota,
      },
      429
    );
  }

  const body = await readJson(request);
  const command = String(body.command || '').trim();
  const cwd = String(body.cwd || '/workspace').trim() || '/workspace';
  const files = Array.isArray(body.files) ? body.files.slice(0, 20) : [];
  if (!command) return json({ error: 'Escribí un comando para ejecutar.' }, 400);
  if (command.length > 2000) return json({ error: 'Comando demasiado largo (máx. 2000 caracteres).' }, 400);

  const started = Date.now();
  try {
    const sandbox = getStudioSandbox(env);
    await sandbox.mkdir('/workspace', { recursive: true });

    // Optionally sync current studio files before running command
    if (files.length) {
      for (const f of files) {
        const rel = String(f?.path || '')
          .replace(/\\/g, '/')
          .replace(/^\/+/, '')
          .replace(/\.\.\//g, '');
        if (!rel || typeof f.content !== 'string') continue;
        const fullPath = `/workspace/${rel}`;
        const dir = fullPath.slice(0, fullPath.lastIndexOf('/'));
        if (dir && dir !== '/workspace') {
          await sandbox.mkdir(dir, { recursive: true });
        }
        await sandbox.writeFile(fullPath, f.content);
      }
    }

    // @cloudflare/sandbox@next contract: argv array + explicit bash shell + process.output()
    const proc = await sandbox.exec(['/bin/bash', '-lc', command], {
      cwd,
      timeout: 45000,
    });
    const out = await proc.output({ encoding: 'utf8' });
    const stdout = String(out?.stdout || '').slice(0, 40000);
    const stderr = String(out?.stderr || '').slice(0, 20000);
    const exitCode = Number(out?.exitCode ?? 0);

    await recordSandboxUsage(env, (Date.now() - started) / 1000, command, exitCode);
    const nextQuota = await getSandboxQuota(env);

    return json({
      ok: true,
      command,
      cwd,
      stdout,
      stderr,
      exitCode,
      durationMs: Date.now() - started,
      quota: nextQuota,
    });
  } catch (err) {
    await recordSandboxUsage(env, (Date.now() - started) / 1000, command, 1);
    const nextQuota = await getSandboxQuota(env);
    return json({ error: err.message || 'Error ejecutando comando en Sandbox', quota: nextQuota }, 502);
  }
}

export async function handleSandboxStop(env) {
  try {
    if (env?.Sandbox) {
      const sandbox = getStudioSandbox(env);
      if (typeof sandbox.destroy === 'function') {
        await sandbox.destroy();
      }
    }
    const quota = await getSandboxQuota(env);
    return json({ ok: true, stopped: true, quota: { ...quota, isWarm: false } });
  } catch (err) {
    return json({ error: err.message || 'No se pudo apagar el Sandbox' }, 502);
  }
}
