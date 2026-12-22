import { requireAdmin, sbFetch, sendJson } from '../_lib/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  const ctx = await requireAdmin(req, res, { superOnly: true });
  if (!ctx) return;

  const [adminsResp, logsResp] = await Promise.all([
    sbFetch('/rest/v1/tordfit_admins?select=user_id,username,email,display_name,role,active,created_at,updated_at&order=created_at.asc', {
      useService: true,
    }),
    sbFetch('/rest/v1/tordfit_audit_log?select=id,actor_username,actor_role,action,details,created_at&order=created_at.desc&limit=50', {
      useService: true,
    }),
  ]);

  if (!adminsResp.ok) {
    return sendJson(res, 500, { ok: false, error: 'خطا در دریافت لیست ادمین‌ها.' });
  }

  return sendJson(res, 200, {
    ok: true,
    admins: adminsResp.data || [],
    logs: logsResp.ok ? logsResp.data || [] : [],
  });
}
