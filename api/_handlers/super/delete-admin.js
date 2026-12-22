import { checkOrigin, logAudit, readJsonBody, requireAdmin, sbFetch, sendJson } from '../../_lib/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  if (!checkOrigin(req)) return sendJson(res, 403, { ok: false, error: 'Forbidden origin' });

  const ctx = await requireAdmin(req, res, { superOnly: true });
  if (!ctx) return;

  try {
    const body = await readJsonBody(req, 4096);
    const targetUserId = String(body.targetUserId || '').trim();
    if (!targetUserId) return sendJson(res, 400, { ok: false, error: 'شناسه کاربر نامعتبر است.' });
    if (targetUserId === ctx.profile.user_id) {
      return sendJson(res, 400, { ok: false, error: 'نمی‌توانید حساب Super Admin خودتان را حذف کنید.' });
    }

    const targetResp = await sbFetch(
      `/rest/v1/tordfit_admins?user_id=eq.${encodeURIComponent(targetUserId)}&select=username,email&limit=1`,
      { useService: true }
    );
    const target = Array.isArray(targetResp.data) ? targetResp.data[0] : null;

    const delAuth = await sbFetch(`/auth/v1/admin/users/${encodeURIComponent(targetUserId)}`, {
      method: 'DELETE',
      useService: true,
    });
    if (!delAuth.ok && delAuth.status !== 404) {
      return sendJson(res, 500, { ok: false, error: 'حذف کاربر از Supabase Auth ناموفق بود.' });
    }

    await sbFetch(`/rest/v1/tordfit_admins?user_id=eq.${encodeURIComponent(targetUserId)}`, {
      method: 'DELETE',
      useService: true,
    });

    await logAudit(ctx.profile, 'super_delete_admin', {
      targetUserId,
      targetUsername: target?.username || targetUserId,
    });

    return sendJson(res, 200, { ok: true, targetUserId });
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: err.message || 'خطا در حذف کاربر' });
  }
}
