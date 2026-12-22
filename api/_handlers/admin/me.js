import fs from 'node:fs/promises';
import path from 'node:path';
import { getMenuDatasetFromDb, requireAdmin, sendJson } from '../../_lib/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  const ctx = await requireAdmin(req, res);
  if (!ctx) return;

  let dbRes = { dataset: null, updatedAt: null, source: 'empty' };
  try {
    dbRes = await getMenuDatasetFromDb();
  } catch {
    // ignore
  }
  let dataset = dbRes.dataset;
  let source = dbRes.source;
  if (!dataset) {
    const raw = await fs.readFile(path.join(process.cwd(), 'data', 'menu-data.json'), 'utf8');
    dataset = JSON.parse(raw);
    source = 'static';
  }

  return sendJson(res, 200, {
    ok: true,
    user: {
      userId: ctx.profile.user_id,
      username: ctx.profile.username,
      email: ctx.profile.email,
      displayName: ctx.profile.display_name,
      role: ctx.profile.role,
      lastLoginAt: ctx.profile.last_login_at || null,
      permissions: ctx.profile.permissions,
    },
    source,
    updatedAt: dbRes.updatedAt,
    dataset,
  });
}
