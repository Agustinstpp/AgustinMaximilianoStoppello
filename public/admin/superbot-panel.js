// SuperBot Studio Modal for Admin OS (Team of Bots, USER.md / MEMORY.md, Routines, GitHub @Yvy Mentions)
import { api, esc, toast, fmtDateTime } from './api.js';
import { icon } from './icons.js';

export async function openSuperbotModal({ activeBotId = 'yvy', onSelectBot = null, onBotsChanged = null } = {}) {
  const backdrop = document.getElementById('os-modal-backdrop');
  const titleEl = document.getElementById('os-modal-title');
  const bodyEl = document.getElementById('os-modal-body');
  if (!backdrop || !titleEl || !bodyEl) return;

  titleEl.innerHTML = `${icon('sparkles', 16)} Yvy SuperBot Studio`;
  bodyEl.innerHTML = `<div id="sb-root" style="min-height:260px;"><p style="color:var(--os-text-3);font-size:13px;">Cargando equipo, memoria y rutinas…</p></div>`;
  backdrop.classList.add('open');

  let tab = 'bots';
  let state = { bots: [], userMemory: '', routines: [], mentions: [] };

  async function loadAll() {
    try {
      const [botsRes, routinesRes, mentionsRes] = await Promise.all([
        api('/api/yvy/bots', { cache: false }),
        api('/api/yvy/routines', { cache: false }),
        api('/api/yvy/github-mentions', { cache: false }),
      ]);
      state.bots = botsRes.bots || [];
      state.userMemory = botsRes.userMemory || '';
      state.routines = routinesRes.routines || [];
      state.mentions = mentionsRes.mentions || [];
      if (onBotsChanged) onBotsChanged(state.bots);
      render();
    } catch (err) {
      const root = document.getElementById('sb-root');
      if (root) root.innerHTML = `<p style="color:#ff8a8a;font-size:13px;">${esc(err?.message || 'Error cargando SuperBot')}</p>`;
    }
  }

  function render() {
    const root = document.getElementById('sb-root');
    if (!root) return;

    let contentHtml = '';
    if (tab === 'bots') {
      contentHtml = `
        <div style="display:grid;gap:10px;margin-bottom:14px;">
          ${state.bots
            .map(
              (b) => `
            <div class="os-list-row" style="align-items:flex-start;flex-direction:column;gap:8px;padding:12px;border:1px solid ${b.id === activeBotId ? 'var(--os-accent)' : 'var(--os-border)'};border-radius:12px;">
              <div style="display:flex;align-items:center;justify-content:space-between;width:100%;gap:8px;flex-wrap:wrap;">
                <div style="display:flex;align-items:center;gap:8px;">
                  <span style="width:12px;height:12px;border-radius:99px;background:${esc(b.color || '#c8f31d')};display:inline-block;"></span>
                  <strong style="font-size:13.5px;color:var(--os-text);">${esc(b.name)}</strong>
                  <span class="os-pill" style="font-size:10.5px;">@${esc(b.id)}</span>
                  <span style="font-size:12px;color:var(--os-text-3);">${esc(b.role)}</span>
                </div>
                <div style="display:flex;gap:6px;">
                  <button type="button" class="os-btn os-btn-sm ${b.id === activeBotId ? 'os-btn-accent' : ''}" data-sb-use="${esc(b.id)}">${b.id === activeBotId ? 'Activo' : 'Usar en chat'}</button>
                  ${b.id !== 'yvy' ? `<button type="button" class="os-btn os-btn-danger os-btn-sm" data-sb-del-bot="${esc(b.id)}">Eliminar</button>` : ''}
                </div>
              </div>
              <details style="width:100%;">
                <summary style="font-size:12px;color:var(--os-text-2);cursor:pointer;">Editar instrucciones y MEMORY.md</summary>
                <div style="display:grid;gap:8px;margin-top:8px;">
                  <textarea class="os-input" rows="2" data-sb-inst="${esc(b.id)}" placeholder="Instrucciones del bot">${esc(b.instructions || '')}</textarea>
                  <textarea class="os-input" rows="4" data-sb-mem="${esc(b.id)}" placeholder="MEMORY.md del bot" style="font-family:var(--os-mono);font-size:12px;">${esc(b.memory_md || '')}</textarea>
                  <div style="display:flex;justify-content:flex-end;">
                    <button type="button" class="os-btn os-btn-accent os-btn-sm" data-sb-save-bot="${esc(b.id)}">Guardar cambios</button>
                  </div>
                </div>
              </details>
            </div>`
            )
            .join('')}
        </div>
        <details style="padding:12px;border-radius:12px;border:1px dashed var(--os-border);">
          <summary style="font-size:13px;font-weight:700;color:var(--os-text);cursor:pointer;">+ Crear nuevo bot especializado</summary>
          <div style="display:grid;gap:8px;margin-top:10px;">
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
              <input class="os-input" id="sb-new-name" placeholder="Nombre (ej: Yvy Marketing)">
              <input class="os-input" id="sb-new-role" placeholder="Rol (ej: Growth & Contenido)">
            </div>
            <textarea class="os-input" id="sb-new-inst" rows="2" placeholder="Instrucciones y responsabilidades del bot…"></textarea>
            <div style="display:flex;justify-content:flex-end;">
              <button type="button" class="os-btn os-btn-accent os-btn-sm" id="sb-create-bot">Crear bot</button>
            </div>
          </div>
        </details>`;
    } else if (tab === 'memory') {
      contentHtml = `
        <div style="font-size:12.5px;color:var(--os-text-2);margin-bottom:8px;">
          <strong>USER.md (Memoria compartida)</strong> — Todos los bots de Yvy leen estas reglas y preferencias en cada conversación, y también pueden agregar aprendizajes solos.
        </div>
        <textarea class="os-input" id="sb-user-mem" rows="12" style="width:100%;font-family:var(--os-mono);font-size:12.5px;line-height:1.5;">${esc(state.userMemory)}</textarea>
        <div style="display:flex;justify-content:flex-end;margin-top:10px;">
          <button type="button" class="os-btn os-btn-accent os-btn-sm os-btn-pill" id="sb-save-user-mem">Guardar USER.md</button>
        </div>`;
    } else if (tab === 'routines') {
      contentHtml = `
        <div style="display:grid;gap:8px;margin-bottom:14px;">
          ${
            state.routines.length
              ? state.routines
                  .map(
                    (r) => `
              <div class="os-list-row" style="flex-direction:column;align-items:stretch;gap:6px;padding:12px;border:1px solid var(--os-border);border-radius:12px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;">
                  <div>
                    <strong style="font-size:13.5px;color:var(--os-text);">${esc(r.name)}</strong>
                    <span class="os-pill" style="font-size:10.5px;margin-left:6px;">@${esc(r.bot_id)}</span>
                    <span style="font-size:11.5px;color:var(--os-text-3);margin-left:6px;">${
                      r.schedule_type === 'interval'
                        ? `Cada ${r.interval_minutes} min`
                        : `${r.schedule_type} · ${String(r.schedule_hour).padStart(2, '0')}:${String(r.schedule_minute).padStart(2, '0')} ART`
                    }</span>
                  </div>
                  <div style="display:flex;gap:6px;">
                    <button type="button" class="os-btn os-btn-sm" data-sb-run-r="${r.id}">Ejecutar ahora</button>
                    <button type="button" class="os-btn os-btn-sm" data-sb-toggle-r="${r.id}" data-enabled="${r.enabled ? 1 : 0}">${r.enabled ? 'Pausar' : 'Activar'}</button>
                    <button type="button" class="os-btn os-btn-danger os-btn-sm" data-sb-del-r="${r.id}">×</button>
                  </div>
                </div>
                <div style="font-size:12px;color:var(--os-text-2);">${esc(r.instruction)}</div>
                ${r.last_run_at ? `<div style="font-size:11px;color:var(--os-text-3);">Última ejecución: ${fmtDateTime(r.last_run_at)}</div>` : ''}
              </div>`
                  )
                  .join('')
              : `<p style="color:var(--os-text-3);font-size:13px;text-align:center;padding:18px 0;">Todavía no hay rutinas programadas. Creá una abajo o pedile a Yvy en el chat.</p>`
          }
        </div>
        <div style="padding:12px;border-radius:12px;border:1px dashed var(--os-border);display:grid;gap:8px;">
          <div style="font-weight:700;font-size:12.5px;color:var(--os-text);">Nueva rutina autónoma</div>
          <div style="display:grid;grid-template-columns:1fr 120px 110px 80px;gap:6px;">
            <input class="os-input" id="sb-r-name" placeholder="Nombre (ej: Briefing diario)">
            <select class="os-input" id="sb-r-bot">
              ${state.bots.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('')}
            </select>
            <select class="os-input" id="sb-r-type">
              <option value="daily">Diaria</option>
              <option value="weekdays">Lun-Vie</option>
              <option value="interval">Intervalo</option>
            </select>
            <input class="os-input" id="sb-r-hour" type="number" min="0" max="23" value="9" title="Hora (ART)">
          </div>
          <textarea class="os-input" id="sb-r-inst" rows="2" placeholder="Instrucción que ejecutará el bot automáticamente…"></textarea>
          <div style="display:flex;justify-content:space-between;align-items:center;">
            <label style="font-size:12px;color:var(--os-text-2);display:flex;align-items:center;gap:6px;">
              <input type="checkbox" id="sb-r-tg" checked> Enviar reporte por Telegram
            </label>
            <button type="button" class="os-btn os-btn-accent os-btn-sm" id="sb-create-r">Crear rutina</button>
          </div>
        </div>`;
    } else if (tab === 'github') {
      contentHtml = `
        <div style="font-size:12.5px;color:var(--os-text-2);margin-bottom:10px;">
          Historial de respuestas autónomas cuando mencionan a <code>@Yvy</code> o <code>@Ivi</code> en Issues y Pull Requests de GitHub (con reporte automático a Telegram).
        </div>
        <div style="display:grid;gap:8px;max-height:380px;overflow:auto;">
          ${
            state.mentions.length
              ? state.mentions
                  .map(
                    (m) => `
              <div class="os-list-row" style="flex-direction:column;align-items:stretch;gap:4px;padding:10px 12px;border:1px solid var(--os-border);border-radius:10px;">
                <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                  <strong style="font-size:12.5px;color:var(--os-text);">${esc(m.repo)} #${m.issue_number} · @${esc(m.author)}</strong>
                  <span class="os-pill" style="font-size:10px;">${m.telegram_sent ? 'Telegram OK' : 'Sin TG'}</span>
                </div>
                <div style="font-size:12px;color:var(--os-text-2);">${esc(String(m.mention_body || '').slice(0, 220))}</div>
                <div style="font-size:11px;color:var(--os-text-3);display:flex;justify-content:space-between;margin-top:2px;">
                  <span>${fmtDateTime(m.created_at)}</span>
                  ${m.comment_url ? `<a href="${esc(m.comment_url)}" target="_blank" rel="noopener noreferrer" style="color:var(--os-accent);">Abrir en GitHub →</a>` : ''}
                </div>
              </div>`
                  )
                  .join('')
              : `<p style="color:var(--os-text-3);font-size:13px;text-align:center;padding:24px 0;">Todavía no se registraron menciones de @Yvy en GitHub.</p>`
          }
        </div>`;
    }

    root.innerHTML = `
      <div class="ghi-tabs" style="margin-bottom:12px;">
        <button type="button" class="ghi-tab ${tab === 'bots' ? 'active' : ''}" data-sb-tab="bots">Equipo (${state.bots.length})</button>
        <button type="button" class="ghi-tab ${tab === 'memory' ? 'active' : ''}" data-sb-tab="memory">Memoria USER.md</button>
        <button type="button" class="ghi-tab ${tab === 'routines' ? 'active' : ''}" data-sb-tab="routines">Rutinas (${state.routines.length})</button>
        <button type="button" class="ghi-tab ${tab === 'github' ? 'active' : ''}" data-sb-tab="github">GitHub @Yvy (${state.mentions.length})</button>
      </div>
      ${contentHtml}
    `;

    root.querySelectorAll('[data-sb-tab]').forEach((b) => {
      b.onclick = () => {
        tab = b.dataset.sbTab;
        render();
      };
    });

    root.querySelectorAll('[data-sb-use]').forEach((b) => {
      b.onclick = () => {
        activeBotId = b.dataset.sbUse;
        if (onSelectBot) onSelectBot(activeBotId, state.bots.find((x) => x.id === activeBotId));
        toast(`Bot activo: ${activeBotId}`);
        render();
      };
    });

    root.querySelectorAll('[data-sb-save-bot]').forEach((b) => {
      b.onclick = async () => {
        const bid = b.dataset.sbSaveBot;
        const instructions = root.querySelector(`[data-sb-inst="${bid}"]`)?.value || '';
        const memory_md = root.querySelector(`[data-sb-mem="${bid}"]`)?.value || '';
        await api(`/api/yvy/bots/${encodeURIComponent(bid)}`, {
          method: 'PUT',
          body: { instructions, memory_md },
        });
        toast('Bot actualizado');
        await loadAll();
      };
    });

    root.querySelectorAll('[data-sb-del-bot]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('¿Eliminar este bot especializado?')) return;
        await api(`/api/yvy/bots/${encodeURIComponent(b.dataset.sbDelBot)}`, { method: 'DELETE' });
        toast('Bot eliminado');
        await loadAll();
      };
    });

    document.getElementById('sb-create-bot')?.addEventListener('click', async () => {
      const name = document.getElementById('sb-new-name')?.value.trim();
      const role = document.getElementById('sb-new-role')?.value.trim();
      const instructions = document.getElementById('sb-new-inst')?.value.trim();
      if (!name) return toast('Escribí un nombre para el bot', 'err');
      await api('/api/yvy/bots', { method: 'POST', body: { name, role, instructions } });
      toast(`Bot "${name}" creado`);
      await loadAll();
    });

    document.getElementById('sb-save-user-mem')?.addEventListener('click', async () => {
      const content = document.getElementById('sb-user-mem')?.value || '';
      await api('/api/yvy/memory', { method: 'PUT', body: { userMemory: content } });
      state.userMemory = content;
      toast('USER.md guardado');
    });

    document.getElementById('sb-create-r')?.addEventListener('click', async () => {
      const name = document.getElementById('sb-r-name')?.value.trim();
      const bot_id = document.getElementById('sb-r-bot')?.value || 'yvy';
      const schedule_type = document.getElementById('sb-r-type')?.value || 'daily';
      const schedule_hour = Number(document.getElementById('sb-r-hour')?.value || 9);
      const instruction = document.getElementById('sb-r-inst')?.value.trim();
      const notify_telegram = Boolean(document.getElementById('sb-r-tg')?.checked);
      if (!name || !instruction) return toast('Completá nombre e instrucción', 'err');
      await api('/api/yvy/routines', {
        method: 'POST',
        body: { name, bot_id, schedule_type, schedule_hour, instruction, notify_telegram },
      });
      toast('Rutina creada');
      await loadAll();
    });

    root.querySelectorAll('[data-sb-run-r]').forEach((b) => {
      b.onclick = async () => {
        b.disabled = true;
        b.textContent = 'Ejecutando…';
        try {
          await api(`/api/yvy/routines/${b.dataset.sbRunR}/run`, { method: 'POST', timeoutMs: 60000 });
          toast('Rutina ejecutada y reportada');
          await loadAll();
        } catch (err) {
          toast(err?.message || 'Error ejecutando rutina', 'err');
          b.disabled = false;
          b.textContent = 'Ejecutar ahora';
        }
      };
    });

    root.querySelectorAll('[data-sb-toggle-r]').forEach((b) => {
      b.onclick = async () => {
        const nextEnabled = b.dataset.enabled !== '1';
        await api(`/api/yvy/routines/${b.dataset.sbToggleR}`, {
          method: 'PUT',
          body: { enabled: nextEnabled },
        });
        toast(nextEnabled ? 'Rutina activada' : 'Rutina pausada');
        await loadAll();
      };
    });

    root.querySelectorAll('[data-sb-del-r]').forEach((b) => {
      b.onclick = async () => {
        if (!confirm('¿Eliminar esta rutina?')) return;
        await api(`/api/yvy/routines/${b.dataset.sbDelR}`, { method: 'DELETE' });
        toast('Rutina eliminada');
        await loadAll();
      };
    });
  }

  await loadAll();
}
