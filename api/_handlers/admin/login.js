import {
  checkOrigin,
  getClientIp,
  getConfig,
  logAudit,
  normalizePermissions,
  readJsonBody,
  sbFetch,
  sendJson,
  setSessionCookie,
} from '../../_lib/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  if (!checkOrigin(req)) return sendJson(res, 403, { ok: false, error: 'Forbidden origin' });
  if (!getConfig().configured) return sendJson(res, 503, { ok: false, error: 'تنظیمات Supabase روی Vercel تکمیل نشده است.' });

  try {
    const body = await readJsonBody(req, 4096);
    const identifier = String(body.username || body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const ip = getClientIp(req);
    if (!identifier || !password) {
      return sendJson(res, 400, { ok: false, error: 'نام کاربری/ایمیل و رمز عبور الزامی است.' });
    }

    let email = identifier.includes('@') ? identifier : '';
    let profile = null;
    const lookupCol = email ? 'email' : 'username';
    const lookupResp = await sbFetch(
      `/rest/v1/tordfit_admins?${lookupCol}=eq.${encodeURIComponent(identifier)}&select=user_id,username,email,display_name,role,active,permissions&limit=1`,
      { useService: true }
    );
    if (lookupResp.ok && Array.isArray(lookupResp.data) && lookupResp.data[0]) {
      profile = lookupResp.data[0];
      email = profile.email;
    }

    if (!email || !profile || !profile.active) {
      res.setHeader('X-Tordfit-Stage', `lookup_${lookupResp.status}_${Array.isArray(lookupResp.data) ? lookupResp.data.length : 'nonarr'}`);
      await logAudit({ username: identifier, role: 'unknown' }, 'login_failed', { reason: 'not_found_or_inactive', ip });
      return sendJson(res, 401, { ok: false, error: 'نام کاربری یا رمز عبور اشتباه است.' });
    }

    const authResp = await sbFetch('/auth/v1/token?grant_type=password', {
      method: 'POST',
      body: { email, password },
    });

    if (!authResp.ok || !authResp.data?.access_token) {
      res.setHeader('X-Tordfit-Stage', `auth_${authResp.status}`);
      await logAudit(profile, 'login_failed', { reason: 'invalid_password', ip });
      return sendJson(res, 401, { ok: false, error: 'نام کاربری یا رمز عبور اشتباه است.' });
    }

    const token = authResp.data.access_token;
    const expiresIn = Number(authResp.data.expires_in || 3600);
    const nowIso = new Date().toISOString();
    setSessionCookie(res, token, expiresIn);

    await sbFetch(`/rest/v1/tordfit_admins?user_id=eq.${encodeURIComponent(profile.user_id)}`, {
      method: 'PATCH',
      useService: true,
      body: { last_login_at: nowIso, last_login_ip: ip, updated_at: nowIso },
    }).catch(() => {});

    await logAudit(profile, 'login_success', { ip });

    return sendJson(res, 200, {
      ok: true,
      token,
      user: {
        userId: profile.user_id,
        username: profile.username,
        email: profile.email,
        displayName: profile.display_name,
        role: profile.role,
        lastLoginAt: nowIso,
        permissions: normalizePermissions(profile.role, profile.permissions),
      },
    });
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: err.message || 'خطا در ورود' });
  }
}
