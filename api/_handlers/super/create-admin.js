import {
  DEFAULT_ADMIN_PERMISSIONS,
  checkOrigin,
  logAudit,
  normalizePermissions,
  readJsonBody,
  requireAdmin,
  sbFetch,
  sendJson,
} from '../../_lib/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  if (!checkOrigin(req)) return sendJson(res, 403, { ok: false, error: 'Forbidden origin' });

  const ctx = await requireAdmin(req, res, { superOnly: true });
  if (!ctx) return;

  try {
    const body = await readJsonBody(req, 4096);
    const username = String(body.username || '').trim().toLowerCase();
    const rawEmail = String(body.email || '').trim().toLowerCase();
    const email = rawEmail && rawEmail.includes('@') ? rawEmail : `${username}@tordfit.local`;
    const displayName = String(body.displayName || '').trim();
    const password = String(body.password || '');
    const role = body.role === 'super_admin' ? 'super_admin' : 'admin';
    const permissions = normalizePermissions(role, body.permissions || DEFAULT_ADMIN_PERMISSIONS);

    if (!/^[a-z0-9_.-]{3,32}$/.test(username)) {
      return sendJson(res, 400, { ok: false, error: 'نام کاربری باید ۳ تا ۳۲ کاراکتر انگلیسی/عدد باشد.' });
    }
    if (password.length < 8) return sendJson(res, 400, { ok: false, error: 'رمز عبور باید حداقل ۸ کاراکتر باشد.' });

    const createAuth = await sbFetch('/auth/v1/admin/users', {
      method: 'POST',
      useService: true,
      body: { email, password, email_confirm: true },
    });
    if (!createAuth.ok || !createAuth.data?.id) {
      return sendJson(res, 400, { ok: false, error: createAuth.data?.msg || 'ایجاد کاربر در Supabase Auth ناموفق بود.' });
    }

    const userId = createAuth.data.id;
    const insertProfile = await sbFetch('/rest/v1/tordfit_admins', {
      method: 'POST',
      useService: true,
      headers: { Prefer: 'return=representation' },
      body: {
        user_id: userId,
        username,
        email,
        display_name: displayName || username,
        role,
        active: true,
        permissions,
      },
    });

    if (!insertProfile.ok) {
      return sendJson(res, 500, { ok: false, error: 'ثبت نقش کاربر ناموفق بود.' });
    }

    await logAudit(ctx.profile, 'super_create_admin', { createdUsername: username, role, permissions });
    return sendJson(res, 201, { ok: true, admin: insertProfile.data?.[0] || { user_id: userId, username, email, role, permissions } });
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: err.message || 'خطا در ایجاد کاربر' });
  }
}
