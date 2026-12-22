import fs from 'node:fs/promises';
import path from 'node:path';
import { getConfig, getMenuDatasetFromDb, setSecurityHeaders } from './_lib/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    res.statusCode = 405;
    res.end('Method Not Allowed');
    return;
  }

  try {
    const cfg = getConfig();
    if (cfg.configured) {
      const dbRes = await getMenuDatasetFromDb();
      if (dbRes.dataset) {
        setSecurityHeaders(res);
        res.setHeader('Cache-Control', 'public, s-maxage=30, stale-while-revalidate=120');
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.statusCode = 200;
        res.end(JSON.stringify({ ok: true, source: 'supabase', updatedAt: dbRes.updatedAt, dataset: dbRes.dataset }));
        return;
      }
    }
  } catch {
    // Graceful fallback to static menu-data.json
  }

  try {
    const fallbackPath = path.join(process.cwd(), 'data', 'menu-data.json');
    const raw = await fs.readFile(fallbackPath, 'utf8');
    const dataset = JSON.parse(raw);
    setSecurityHeaders(res);
    res.setHeader('Cache-Control', 'public, s-maxage=60');
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.statusCode = 200;
    res.end(JSON.stringify({ ok: true, source: 'static', updatedAt: null, dataset }));
  } catch {
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.end(JSON.stringify({ ok: false, error: 'Menu data unavailable' }));
  }
}
