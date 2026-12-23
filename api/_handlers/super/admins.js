import { normalizePermissions, requireAdmin, sbFetch, sendJson } from '../../_lib/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  const ctx = await requireAdmin(req, res, { superOnly: true });
  if (!ctx) return;

  const urlObj = new URL(req.url, 'http://localhost');
  const limit = Math.min(250, Math.max(20, Number(urlObj.searchParams.get('limit') || 200)));
  // Use logAction (NOT action) to avoid collision with Vercel's [action] dynamic route param
  const actionFilter = (urlObj.searchParams.get('logAction') || '').trim();
  const userFilter = (urlObj.searchParams.get('user') || '').trim().toLowerCase();

  const logQueryParts = [
    'select=id,actor_user_id,actor_username,actor_role,action,details,created_at',
    'order=created_at.desc',
    `limit=${limit}`,
  ];
  if (actionFilter && actionFilter !== 'ALL') {
    logQueryParts.push(`action=eq.${encodeURIComponent(actionFilter)}`);
  }
  if (userFilter && userFilter !== 'all') {
    logQueryParts.push(`actor_username=eq.${encodeURIComponent(userFilter)}`);
  }

  const [adminsResp, logsResp] = await Promise.all([
    sbFetch(
      '/rest/v1/tordfit_admins?select=user_id,username,email,display_name,role,active,last_login_at,last_login_ip,permissions,created_at,updated_at&order=created_at.asc',
      { useService: true }
    ),
    sbFetch(`/rest/v1/tordfit_audit_log?${logQueryParts.join('&')}`, { useService: true }),
  ]);

  if (!adminsResp.ok) {
    return sendJson(res, 500, { ok: false, error: 'خطا در دریافت لیست کاربران.' });
  }

  const admins = (adminsResp.data || []).map((a) => ({
    ...a,
    permissions: normalizePermissions(a.role, a.permissions),
  }));

  return sendJson(res, 200, {
    ok: true,
    admins,
    logs: logsResp.ok ? logsResp.data || [] : [],
  });
}
