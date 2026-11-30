// Server-side Admin OS session auth & HMAC state signing (Web Crypto)

const SESSION_COOKIE = 'admin_os_session';
const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 14; // 14 days
const DEFAULT_ADMIN_EMAIL = 'agustinst.code@gmail.com';

export function getAdminEmail(env) {
  return String(env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL).trim().toLowerCase();
}

function getSecret(env) {
  return env.ADMIN_SESSION_SECRET || env.ADMIN_PASSWORD || 'admin2025-local-dev-secret';
}

function getExpectedPassword(env) {
  return env.ADMIN_PASSWORD || 'admin2025';
}

function base64UrlEncode(bytes) {
  let binary = '';
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  for (let i = 0; i < arr.length; i++) binary += String.fromCharCode(arr[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlDecodeToBytes(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

async function hmacSign(message, secret) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(message));
  return base64UrlEncode(new Uint8Array(sig));
}

function timingSafeEqual(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

export async function signToken(payloadObj, env) {
  const enc = new TextEncoder();
  const payload = base64UrlEncode(enc.encode(JSON.stringify(payloadObj)));
  const sig = await hmacSign(payload, getSecret(env));
  return `${payload}.${sig}`;
}

export async function verifyToken(token, env) {
  if (!token || typeof token !== 'string' || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = await hmacSign(payload, getSecret(env));
  if (!timingSafeEqual(sig, expected)) return null;
  try {
    const jsonStr = new TextDecoder().decode(base64UrlDecodeToBytes(payload));
    const parsed = JSON.parse(jsonStr);
    if (parsed.exp && Date.now() > parsed.exp) return null;
    return parsed;
  } catch {
    return null;
  }
}

function parseCookies(request) {
  const header = request.headers.get('Cookie') || '';
  const map = {};
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) map[k] = decodeURIComponent(v);
  }
  return map;
}

export async function isAdminAuthenticated(request, env) {
  const cookies = parseCookies(request);
  const token = cookies[SESSION_COOKIE];
  if (!token) return false;
  const data = await verifyToken(token, env);
  const expectedEmail = getAdminEmail(env);
  return Boolean(
    data &&
      data.role === 'admin' &&
      String(data.email || '').trim().toLowerCase() === expectedEmail
  );
}

export async function requireAdmin(request, env) {
  const ok = await isAdminAuthenticated(request, env);
  if (!ok) {
    return new Response(JSON.stringify({ error: 'No autorizado. Iniciá sesión en agustinst.code.' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    });
  }
  return null;
}

function buildCookieHeader(value, url, maxAgeSec) {
  const isHttps = url.protocol === 'https:';
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

export async function createAdminCookieHeader(url, env, email) {
  const adminEmail = getAdminEmail(env);
  if (String(email || '').trim().toLowerCase() !== adminEmail) {
    throw new Error('Unauthorized admin email');
  }
  const token = await signToken(
    { role: 'admin', email: adminEmail, iat: Date.now(), exp: Date.now() + SESSION_TTL_MS },
    env
  );
  return buildCookieHeader(token, url, Math.floor(SESSION_TTL_MS / 1000));
}

export function clearAdminCookieHeader(url) {
  return buildCookieHeader('', url, 0);
}

export async function handleAdminLogin() {
  return new Response(
    JSON.stringify({ error: 'El acceso por contraseña está deshabilitado. Iniciá sesión con Google.' }),
    {
      status: 403,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    }
  );
}

export function handleAdminLogout(url) {
  return new Response(JSON.stringify({ ok: true, authenticated: false }), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Set-Cookie': buildCookieHeader('', url, 0),
    },
  });
}

export async function handleAdminSession(request, env) {
  const authenticated = await isAdminAuthenticated(request, env);
  return new Response(
    JSON.stringify({
      authenticated,
      googleConfigured: Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
    }),
    {
      status: 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
    }
  );
}
