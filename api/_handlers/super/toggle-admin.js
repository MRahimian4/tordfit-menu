import { checkOrigin, logAudit, readJsonBody, requireAdmin, sbFetch, sendJson } from '../../_lib/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  if (!checkOrigin(req)) return sendJson(res, 403, { ok: false, error: 'Forbidden origin' });

  const ctx = await requireAdmin(req, res, { superOnly: true });
  if (!ctx) return;

  try {
    const body = await readJsonBody(req, 4096);
    const targetUserId = String(body.targetUserId || '').trim();
    const active = Boolean(body.active);

    if (!targetUserId) return sendJson(res, 400, { ok: false, error: 'شناسه کاربر نامعتبر است.' });
    if (targetUserId === ctx.profile.user_id && !active) {
      return sendJson(res, 400, { ok: false, error: 'نمی‌توانید حساب Super Admin خودتان را غیرفعال کنید.' });
    }

    const upd = await sbFetch(`/rest/v1/tordfit_admins?user_id=eq.${encodeURIComponent(targetUserId)}`, {
      method: 'PATCH',
      useService: true,
      body: { active, updated_at: new Date().toISOString() },
    });
    if (!upd.ok) return sendJson(res, 500, { ok: false, error: 'به‌روزرسانی وضعیت حساب ناموفق بود.' });

    await logAudit(ctx.profile, active ? 'super_enable_admin' : 'super_disable_admin', { targetUserId });
    return sendJson(res, 200, { ok: true, targetUserId, active });
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: err.message || 'خطا در تغییر وضعیت' });
  }
}
