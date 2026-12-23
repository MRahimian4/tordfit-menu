import fs from 'node:fs/promises';
import path from 'node:path';
import { getConfig, getMenuDatasetFromDb, readJsonBody, sbFetch, sendJson, setSecurityHeaders } from './_lib/supabase.js';

function getTehranDateStr() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

export default async function handler(req, res) {
  if (req.method === 'POST') {
    // Lightweight, privacy-friendly daily visit tracker (stays within 3 Vercel Hobby functions)
    try {
      const cfg = getConfig();
      if (!cfg.configured) return sendJson(res, 200, { ok: false, skipped: true });
      const body = await readJsonBody(req, 1024).catch(() => ({}));
      const device = body?.device === 'desktop' ? 'desktop' : 'mobile';
      const today = getTehranDateStr();
      const rpc = await sbFetch('/rest/v1/rpc/increment_menu_visit', {
        method: 'POST',
        useService: true,
        body: { p_date: today, p_device: device },
      });
      if (!rpc.ok) {
        return sendJson(res, 200, { ok: false, tracked: false });
      }
      return sendJson(res, 200, { ok: true, tracked: true, date: today });
    } catch {
      return sendJson(res, 200, { ok: false, tracked: false });
    }
  }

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
