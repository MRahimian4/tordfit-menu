import { checkOrigin, logAudit, readJsonBody, requireAdmin, sbFetch, sendJson } from '../../_lib/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  if (!checkOrigin(req)) return sendJson(res, 403, { ok: false, error: 'Forbidden origin' });

  const ctx = await requireAdmin(req, res, { superOnly: true });
  if (!ctx) return;

  try {
    const body = await readJsonBody(req, 4096);
    const targetUserId = String(body.targetUserId || '').trim();
    const newPassword = String(body.newPassword || '');

    if (!targetUserId) return sendJson(res, 400, { ok: false, error: 'شناسه کاربر نامعتبر است.' });
    if (newPassword.length < 8) return sendJson(res, 400, { ok: false, error: 'رمز جدید باید حداقل ۸ کاراکتر باشد.' });

    const targetResp = await sbFetch(
      `/rest/v1/tordfit_admins?user_id=eq.${encodeURIComponent(targetUserId)}&select=user_id,username,role&limit=1`,
      { useService: true }
    );
    const target = Array.isArray(targetResp.data) ? targetResp.data[0] : null;
    if (!target) return sendJson(res, 404, { ok: false, error: 'حساب کاربری پیدا نشد.' });

    const upd = await sbFetch(`/auth/v1/admin/users/${encodeURIComponent(targetUserId)}`, {
      method: 'PUT',
      useService: true,
      body: { password: newPassword },
    });
    if (!upd.ok) {
      return sendJson(res, 500, { ok: false, error: 'خطا در بازنشانی رمز عبور در Supabase.' });
    }

    await sbFetch(`/rest/v1/tordfit_admins?user_id=eq.${encodeURIComponent(targetUserId)}`, {
      method: 'PATCH',
      useService: true,
      body: { updated_at: new Date().toISOString() },
    });

    await logAudit(ctx.profile, 'super_reset_password', {
      targetUserId,
      targetUsername: target.username,
    });

    return sendJson(res, 200, { ok: true, targetUsername: target.username });
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: err.message || 'خطا در بازنشانی رمز عبور' });
  }
}
