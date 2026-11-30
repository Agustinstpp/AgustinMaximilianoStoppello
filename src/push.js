// Pure Web Crypto RFC 8291 (aes128gcm) + RFC 8292 (VAPID ES256) Web Push for Cloudflare Workers
// Works 24/7 on Android Chrome/Edge and iOS 16.4+ Safari PWAs (Added to Home Screen)

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function b64uEncode(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  for (let i = 0; i < arr.length; i++) bin += String.fromCharCode(arr[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64uDecode(str) {
  let b64 = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  while (b64.length % 4 !== 0) b64 += '=';
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concatBytes(...arrays) {
  const total = arrays.reduce((sum, a) => sum + a.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const a of arrays) {
    out.set(a, offset);
    offset += a.length;
  }
  return out;
}

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey('raw', ikm, { name: 'HKDF' }, false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info },
    key,
    length * 8
  );
  return new Uint8Array(bits);
}

async function buildVapidJwt(audience, env) {
  const enc = new TextEncoder();
  const header = b64uEncode(enc.encode(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
  const payload = b64uEncode(
    enc.encode(JSON.stringify({ aud: audience, exp, sub: 'mailto:agustinst.code@gmail.com' }))
  );
  const unsigned = `${header}.${payload}`;

  const jwk = JSON.parse(env.VAPID_PRIVATE_JWK);
  const privKey = await crypto.subtle.importKey(
    'jwk',
    jwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign']
  );

  // Web Crypto ECDSA returns IEEE P1363 (r || s, 64 bytes) directly, which JWT ES256 requires
  const sig = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privKey,
    enc.encode(unsigned)
  );
  return `${unsigned}.${b64uEncode(new Uint8Array(sig))}`;
}

async function encryptPushPayload(payloadStr, userP256dhB64u, userAuthB64u) {
  const enc = new TextEncoder();
  const plaintext = enc.encode(payloadStr);
  const uaPublicBytes = b64uDecode(userP256dhB64u);
  const authSecret = b64uDecode(userAuthB64u);

  // Generate ephemeral P-256 keypair for ECDH
  const asKeyPair = await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  );
  const asPublicRaw = new Uint8Array(await crypto.subtle.exportKey('raw', asKeyPair.publicKey));

  const uaPublicKey = await crypto.subtle.importKey(
    'raw',
    uaPublicBytes,
    { name: 'ECDH', namedCurve: 'P-256' },
    false,
    []
  );

  const sharedSecret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: 'ECDH', public: uaPublicKey }, asKeyPair.privateKey, 256)
  );

  // RFC 8291 key derivation
  const keyInfo = concatBytes(enc.encode('WebPush: info\0'), uaPublicBytes, asPublicRaw);
  const ikm = await hkdf(authSecret, sharedSecret, keyInfo, 32);

  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, ikm, enc.encode('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc.encode('Content-Encoding: nonce\0'), 12);

  // Pad plaintext with 0x02 delimiter (RFC 8188 last record)
  const padded = concatBytes(plaintext, new Uint8Array([2]));

  const aesKey = await crypto.subtle.importKey('raw', cek, { name: 'AES-GCM' }, false, ['encrypt']);
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonce }, aesKey, padded)
  );

  // RFC 8188 header: salt (16) || rs (4, big-endian 4096) || idlen (1 = 65) || keyid (asPublicRaw 65)
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096, false);
  const header = concatBytes(salt, rs, new Uint8Array([asPublicRaw.length]), asPublicRaw);

  return concatBytes(header, ciphertext);
}

export async function sendPushToAllAdminDevices(env, { title, body, url = '/admin.html', tag = 'admin-os' }) {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_JWK) return { sent: 0 };

  const { results: subs } = await env.DB.prepare('SELECT * FROM push_subscriptions').all();
  if (!subs || !subs.length) return { sent: 0 };

  const payloadJson = JSON.stringify({ title, body, url, tag });
  let sent = 0;

  await Promise.all(
    subs.map(async (sub) => {
      try {
        const endpointUrl = new URL(sub.endpoint);
        const audience = `${endpointUrl.protocol}//${endpointUrl.host}`;
        const jwt = await buildVapidJwt(audience, env);
        const encrypted = await encryptPushPayload(payloadJson, sub.p256dh, sub.auth);

        const res = await fetch(sub.endpoint, {
          method: 'POST',
          headers: {
            TTL: '86400',
            Urgency: 'high',
            'Content-Encoding': 'aes128gcm',
            'Content-Type': 'application/octet-stream',
            Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC_KEY}`,
          },
          body: encrypted,
        });

        if (res.status === 404 || res.status === 410) {
          // Expired/unsubscribed device — clean up
          await env.DB.prepare('DELETE FROM push_subscriptions WHERE id = ?').bind(sub.id).run();
        } else if (res.ok) {
          sent++;
        }
      } catch (err) {
        console.error('Push send error:', err);
      }
    })
  );

  return { sent };
}

// ─── API Handlers ─────────────────────────────────────────────────────────────

export async function handlePushVapidKey(env) {
  return json({
    configured: Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_JWK),
    publicKey: env.VAPID_PUBLIC_KEY || null,
  });
}

export async function handlePushSubscribe(request, env) {
  let body = {};
  try { body = await request.json(); } catch { body = {}; }

  const endpoint = String(body.endpoint || '').trim();
  const p256dh = String(body.keys?.p256dh || '').trim();
  const auth = String(body.keys?.auth || '').trim();
  if (!endpoint || !p256dh || !auth) {
    return json({ error: 'Suscripción Push inválida.' }, 400);
  }

  const ua = (request.headers.get('User-Agent') || '').slice(0, 180);
  const existing = await env.DB.prepare('SELECT id FROM push_subscriptions WHERE endpoint = ?')
    .bind(endpoint)
    .first();

  if (existing) {
    await env.DB.prepare(
      `UPDATE push_subscriptions SET p256dh = ?, auth = ?, user_agent = ?, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(p256dh, auth, ua, existing.id)
      .run();
  } else {
    await env.DB.prepare(
      `INSERT INTO push_subscriptions (id, endpoint, p256dh, auth, user_agent) VALUES (?, ?, ?, ?, ?)`
    )
      .bind(crypto.randomUUID(), endpoint, p256dh, auth, ua)
      .run();
  }

  return json({ ok: true });
}

export async function handlePushTest(env) {
  const res = await sendPushToAllAdminDevices(env, {
    title: 'Admin OS · agustinst.code',
    body: 'Las notificaciones 24/7 están activas en este dispositivo.',
    url: '/admin.html',
    tag: 'test-push',
  });
  return json({ ok: true, sent: res.sent });
}

// ─── Scheduled Cron Check for GitHub Issues Updates (24/7) ────────────────────

export async function checkGithubUpdatesForPush(env) {
  if (!env.GITHUB_TOKEN || !env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_JWK) return;

  const { results: subs } = await env.DB.prepare('SELECT id FROM push_subscriptions LIMIT 1').all();
  if (!subs || !subs.length) return;

  const kvRow = await env.DB.prepare(`SELECT value FROM system_kv WHERE key = 'gh_last_push_check'`).first();
  const nowIso = new Date().toISOString();
  const sinceIso = kvRow?.value || new Date(Date.now() - 12 * 60000).toISOString();

  try {
    const res = await fetch(
      `https://api.github.com/issues?filter=all&state=all&sort=updated&direction=desc&since=${encodeURIComponent(sinceIso)}&per_page=10`,
      {
        headers: {
          Authorization: `Bearer ${env.GITHUB_TOKEN}`,
          Accept: 'application/vnd.github+json',
          'User-Agent': 'agustinst-admin-os',
        },
      }
    );
    const items = await res.json();
    if (res.ok && Array.isArray(items)) {
      const updatedIssues = items.filter((i) => !i.pull_request && i.updated_at > sinceIso);
      if (updatedIssues.length === 1) {
        const i = updatedIssues[0];
        const repoShort = (i.repository?.name || 'GitHub');
        await sendPushToAllAdminDevices(env, {
          title: `Issue actualizado · ${repoShort} #${i.number}`,
          body: i.title,
          url: '/admin.html#tasks',
          tag: `gh-issue-${i.id}`,
        });
      } else if (updatedIssues.length > 1) {
        await sendPushToAllAdminDevices(env, {
          title: `${updatedIssues.length} issues actualizados en GitHub`,
          body: updatedIssues.slice(0, 2).map((i) => `#${i.number} ${i.title}`).join(' · '),
          url: '/admin.html#tasks',
          tag: 'gh-issues-batch',
        });
      }
    }
  } catch (err) {
    console.error('Cron GitHub check error:', err);
  }

  await env.DB.prepare(
    `INSERT OR REPLACE INTO system_kv (key, value, updated_at) VALUES ('gh_last_push_check', ?, datetime('now'))`
  )
    .bind(nowIso)
    .run();
}
