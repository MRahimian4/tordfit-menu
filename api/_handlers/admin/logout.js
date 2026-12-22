import { checkOrigin, clearSessionCookie, extractToken, logAudit, requireAdmin, sbFetch, sendJson } from '../../_lib/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  if (!checkOrigin(req)) return sendJson(res, 403, { ok: false, error: 'Forbidden origin' });

  const token = extractToken(req);
  if (token) {
    try {
      const ctx = await requireAdmin(req, { setHeader() {}, end() {}, statusCode: 200 });
      if (ctx?.profile) await logAudit(ctx.profile, 'logout');
      await sbFetch('/auth/v1/logout', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
      });
    } catch {
      // ignore logout upstream errors
    }
  }
  clearSessionCookie(res);
  return sendJson(res, 200, { ok: true });
}
