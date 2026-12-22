import { checkOrigin, logAudit, readJsonBody, requireAdmin, sanitizeDataset, sbFetch, sendJson } from '../_lib/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  if (!checkOrigin(req)) return sendJson(res, 403, { ok: false, error: 'Forbidden origin' });

  const ctx = await requireAdmin(req, res);
  if (!ctx) return;

  try {
    const body = await readJsonBody(req);
    const dataset = sanitizeDataset(body.dataset);
    const now = new Date().toISOString();

    const saveResp = await sbFetch('/rest/v1/tordfit_menu?on_conflict=id', {
      method: 'POST',
      useService: true,
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: {
        id: 'main',
        dataset,
        updated_at: now,
        updated_by: ctx.profile.user_id,
      },
    });

    if (!saveResp.ok) {
      return sendJson(res, 500, { ok: false, error: 'خطا در ذخیره در دیتابیس Supabase.' });
    }

    await logAudit(ctx.profile, 'save_menu', {
      productCount: dataset.products.length,
      categoryCount: dataset.categories.length,
    });

    return sendJson(res, 200, { ok: true, savedAt: now });
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: err.message || 'دیتای نامعتبر' });
  }
}
