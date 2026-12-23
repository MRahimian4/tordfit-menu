import crypto from 'node:crypto';

export const COOKIE_NAME = 'tordfit_session';
export const MAX_JSON_BYTES = 5 * 1024 * 1024;
export const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

export function getConfig() {
  const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.SUPABASE_PUBLISHABLE_KEY || '';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';
  const bucket = process.env.SUPABASE_STORAGE_BUCKET || 'tordfit-images';
  const configured = Boolean(url && anonKey && serviceKey);
  return { url, anonKey, serviceKey, bucket, configured };
}

export function setSecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Cache-Control', 'no-store, max-age=0');
}

export function sendJson(res, status, payload) {
  setSecurityHeaders(res);
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(payload));
}

export function checkOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = (req.headers['x-forwarded-host'] || req.headers.host || '').split(':')[0].toLowerCase();
  try {
    const parsed = new URL(origin);
    const oHost = parsed.hostname.toLowerCase();
    return oHost === host || oHost === 'localhost' || oHost === '127.0.0.1';
  } catch {
    return false;
  }
}

export function parseCookies(req) {
  const raw = req.headers.cookie || '';
  const out = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    out[k] = decodeURIComponent(v);
  }
  return out;
}

export function setSessionCookie(res, token, maxAgeSec = 3600) {
  const isProd = process.env.VERCEL_ENV === 'production' || process.env.VERCEL === '1';
  const secure = isProd ? '; Secure' : '';
  res.setHeader(
    'Set-Cookie',
    `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSec}${secure}`
  );
}

export function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
}

export function extractToken(req) {
  const auth = req.headers.authorization || '';
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim();
  const cookies = parseCookies(req);
  return cookies[COOKIE_NAME] || '';
}

export async function readJsonBody(req, maxBytes = MAX_JSON_BYTES) {
  if (req.body && typeof req.body === 'object') return req.body;
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > maxBytes) {
        reject(new Error('حجم درخواست بیش از حد مجاز است.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8') || '{}';
        resolve(JSON.parse(text));
      } catch {
        reject(new Error('فرمت JSON نامعتبر است.'));
      }
    });
    req.on('error', reject);
  });
}

export async function sbFetch(path, { method = 'GET', body, useService = false, headers = {} } = {}) {
  const cfg = getConfig();
  if (!cfg.configured) {
    throw new Error('تنظیمات Supabase روی Vercel تکمیل نشده است.');
  }
  const key = useService ? cfg.serviceKey : cfg.anonKey;
  const reqHeaders = {
    apikey: key,
    ...headers,
  };
  // Only attach Authorization Bearer automatically for legacy JWT keys (3 dot-separated segments).
  // New Supabase keys (sb_publishable_* / sb_secret_*) authenticate via apikey header alone.
  if (!reqHeaders.Authorization && key.split('.').length === 3) {
    reqHeaders.Authorization = `Bearer ${key}`;
  }
  let payload;
  if (body !== undefined) {
    if (Buffer.isBuffer(body)) {
      payload = body;
    } else {
      reqHeaders['Content-Type'] = reqHeaders['Content-Type'] || 'application/json';
      payload = JSON.stringify(body);
    }
  }
  const resp = await fetch(`${cfg.url}${path}`, {
    method,
    headers: reqHeaders,
    body: payload,
  });
  const text = await resp.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  return { ok: resp.ok, status: resp.status, data };
}

export const DEFAULT_ADMIN_PERMISSIONS = {
  items: true,
  categories: true,
  vendor: true,
  reviews_sync: true,
  reviews_delete: true,
  change_password: true,
};

export function normalizePermissions(role, raw) {
  if (role === 'super_admin') {
    return {
      items: true,
      categories: true,
      vendor: true,
      reviews_sync: true,
      reviews_delete: true,
      change_password: true,
      backup: true,
      user_management: true,
      audit_logs: true,
    };
  }
  const src = raw && typeof raw === 'object' ? raw : {};
  return {
    items: src.items !== false,
    categories: src.categories !== false,
    vendor: src.vendor !== false,
    reviews_sync: false,
    reviews_delete: src.reviews_delete !== false,
    change_password: src.change_password !== false,
    backup: false,
    user_management: false,
    audit_logs: false,
  };
}

export function getClientIp(req) {
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return fwd || req.socket?.remoteAddress || '';
}

export async function requireAdmin(req, res, { superOnly = false } = {}) {
  const cfg = getConfig();
  if (!cfg.configured) {
    sendJson(res, 503, { ok: false, error: 'Supabase پیکربندی نشده است.' });
    return null;
  }
  const token = extractToken(req);
  if (!token) {
    sendJson(res, 401, { ok: false, error: 'نیاز به ورود ادمین.' });
    return null;
  }
  const userResp = await sbFetch('/auth/v1/user', {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!userResp.ok || !userResp.data?.id) {
    sendJson(res, 401, { ok: false, error: 'نشست کاربری نامعتبر یا منقضی شده است.' });
    return null;
  }
  const userId = userResp.data.id;
  const adminResp = await sbFetch(
    `/rest/v1/tordfit_admins?user_id=eq.${encodeURIComponent(userId)}&select=user_id,username,email,display_name,role,active,last_login_at,last_login_ip,permissions&limit=1`,
    { useService: true }
  );
  const profile = Array.isArray(adminResp.data) ? adminResp.data[0] : null;
  if (!profile || !profile.active) {
    sendJson(res, 403, { ok: false, error: 'حساب کاربری مجوز دسترسی ندارد یا غیرفعال شده است.' });
    return null;
  }
  profile.permissions = normalizePermissions(profile.role, profile.permissions);
  if (superOnly && profile.role !== 'super_admin') {
    sendJson(res, 403, { ok: false, error: 'این عملیات فقط برای Super Admin مجاز است.' });
    return null;
  }
  return { token, authUser: userResp.data, profile };
}

export async function logAudit(actor, action, details = {}) {
  try {
    const resp = await sbFetch('/rest/v1/tordfit_audit_log', {
      method: 'POST',
      useService: true,
      headers: { Prefer: 'return=minimal' },
      body: {
        actor_user_id: actor?.user_id || null,
        actor_username: actor?.username || 'system',
        actor_role: actor?.role || 'unknown',
        action,
        details,
      },
    });
    if (!resp.ok) {
      console.error('AUDIT_LOG_FAIL', resp.status, resp.data);
    }
  } catch (err) {
    console.error('AUDIT_LOG_ERR', err?.message || err);
  }
}

export function isSafeUrl(value, allowRelative = true) {
  if (!value) return true;
  const v = String(value).trim();
  if (allowRelative && (v.startsWith('assets/') || v.startsWith('./assets/'))) {
    return !v.includes('..');
  }
  if (/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(v)) return true;
  try {
    const parsed = new URL(v);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

export function sanitizeDataset(dataset) {
  if (!dataset || typeof dataset !== 'object') throw new Error('ساختار دیتا نامعتبر است.');
  if (!Array.isArray(dataset.products) || !Array.isArray(dataset.categories)) {
    throw new Error('فیلدهای products و categories الزامی است.');
  }
  if (dataset.source && typeof dataset.source === 'object') {
    for (const k of ['qrUrl', 'url']) {
      const val = String(dataset.source[k] || '').trim();
      if (val && !isSafeUrl(val, false)) throw new Error(`آدرس ${k} نامعتبر است.`);
    }
  }
  if (dataset.vendor && typeof dataset.vendor === 'object') {
    for (const k of ['logo', 'logoDark', 'logoHorizontal', 'cover', 'googleMapsUrl', 'neshanUrl', 'baladUrl', 'instagram']) {
      const val = String(dataset.vendor[k] || '').trim();
      if (val && !isSafeUrl(val, true)) throw new Error(`آدرس ${k} نامعتبر است.`);
    }
  }
  for (const p of dataset.products) {
    if (!p || typeof p !== 'object') continue;
    p.images = (Array.isArray(p.images) ? p.images : []).filter((u) => typeof u === 'string' && isSafeUrl(u, true));
    if (Array.isArray(p.variations)) {
      for (const v of p.variations) {
        v.price = Math.max(0, Number(v.price || 0));
        v.finalPrice = v.price;
        v.discountAmount = 0;
        v.discountRatio = 0;
      }
      if (p.variations.length) {
        p.minFinalPrice = Math.min(...p.variations.map((v) => v.price));
        p.maxFinalPrice = Math.max(...p.variations.map((v) => v.price));
      }
    }
    p.maxDiscountRatio = 0;
  }
  return dataset;
}

export function detectImageExt(buf) {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: 'png', mime: 'image/png' };
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: 'jpg', mime: 'image/jpeg' };
  }
  if (buf.length >= 12 && buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP') {
    return { ext: 'webp', mime: 'image/webp' };
  }
  return null;
}

export function randomId(bytes = 6) {
  return crypto.randomBytes(bytes).toString('hex');
}

export async function getMenuDatasetFromDb() {
  const resp = await sbFetch('/rest/v1/tordfit_menu?id=eq.main&select=dataset,updated_at&limit=1', {
    useService: true,
  });
  if (resp.ok && Array.isArray(resp.data) && resp.data[0]?.dataset) {
    return { dataset: resp.data[0].dataset, updatedAt: resp.data[0].updated_at, source: 'supabase' };
  }
  return { dataset: null, updatedAt: null, source: 'empty' };
}
