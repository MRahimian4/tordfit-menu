import {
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
    const targetUserId = String(body.targetUserId || '').trim();
    if (!targetUserId) return sendJson(res, 400, { ok: false, error: 'شناسه کاربر نامعتبر است.' });

    const role = body.role === 'super_admin' ? 'super_admin' : 'admin';
    const active = body.active !== false;
    const displayName = String(body.displayName || '').trim();
    const permissions = normalizePermissions(role, body.permissions);

    if (targetUserId === ctx.profile.user_id && (!active || role !== 'super_admin')) {
      return sendJson(res, 400, { ok: false, error: 'نمی‌توانید نقش یا وضعیت فعال بودن حساب Super Admin خودتان را کاهش دهید.' });
    }

    const patch = {
      role,
      active,
      display_name: displayName,
      permissions,
      updated_at: new Date().toISOString(),
    };

    const upd = await sbFetch(`/rest/v1/tordfit_admins?user_id=eq.${encodeURIComponent(targetUserId)}`, {
      method: 'PATCH',
      useService: true,
      headers: { Prefer: 'return=representation' },
      body: patch,
    });
    if (!upd.ok) return sendJson(res, 500, { ok: false, error: 'به‌روزرسانی اطلاعات کاربر ناموفق بود.' });

    await logAudit(ctx.profile, 'super_update_admin', {
      targetUserId,
      targetUsername: upd.data?.[0]?.username || targetUserId,
      role,
      active,
      permissions,
    });

    return sendJson(res, 200, { ok: true, admin: upd.data?.[0] || patch });
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: err.message || 'خطا در ویرایش کاربر' });
  }
}
