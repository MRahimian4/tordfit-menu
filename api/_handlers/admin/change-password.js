import { checkOrigin, logAudit, readJsonBody, requireAdmin, sbFetch, sendJson } from '../../_lib/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  if (!checkOrigin(req)) return sendJson(res, 403, { ok: false, error: 'Forbidden origin' });

  const ctx = await requireAdmin(req, res);
  if (!ctx) return;
  if (ctx.profile.role !== 'super_admin' && !ctx.profile.permissions?.change_password) {
    return sendJson(res, 403, { ok: false, error: 'تغییر رمز برای حساب شما توسط Super Admin غیرفعال شده است.' });
  }

  try {
    const body = await readJsonBody(req, 4096);
    const currentPassword = String(body.currentPassword || '');
    const newPassword = String(body.newPassword || '');
    if (!currentPassword) return sendJson(res, 400, { ok: false, error: 'رمز عبور فعلی الزامی است.' });
    if (newPassword.length < 8) return sendJson(res, 400, { ok: false, error: 'رمز جدید باید حداقل ۸ کاراکتر باشد.' });

    // Verify current password first
    const verifyResp = await sbFetch('/auth/v1/token?grant_type=password', {
      method: 'POST',
      body: { email: ctx.profile.email, password: currentPassword },
    });
    if (!verifyResp.ok || !verifyResp.data?.access_token) {
      await logAudit(ctx.profile, 'change_password_failed', { reason: 'wrong_current_password' });
      return sendJson(res, 403, { ok: false, error: 'رمز عبور فعلی اشتباه است.' });
    }

    // Update password via Supabase Auth Admin API
    const upd = await sbFetch(`/auth/v1/admin/users/${encodeURIComponent(ctx.profile.user_id)}`, {
      method: 'PUT',
      useService: true,
      body: { password: newPassword },
    });
    if (!upd.ok) {
      return sendJson(res, 500, { ok: false, error: 'خطا در تغییر رمز عبور در Supabase.' });
    }

    await logAudit(ctx.profile, 'change_own_password');
    return sendJson(res, 200, { ok: true });
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: err.message || 'خطا در تغییر رمز عبور' });
  }
}
