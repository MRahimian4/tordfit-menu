import { requireAdmin, sbFetch, sendJson } from '../../_lib/supabase.js';

function getTehranDateStr(offsetDays = 0) {
  const dt = new Date(Date.now() + offsetDays * 86400 * 1000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tehran',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(dt);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  const ctx = await requireAdmin(req, res, { superOnly: true });
  if (!ctx) return;

  const urlObj = new URL(req.url, 'http://localhost');
  const days = Math.min(90, Math.max(7, Number(urlObj.searchParams.get('days') || 30)));

  const resp = await sbFetch(
    '/rest/v1/tordfit_menu_visits?select=visit_date,views,mobile_views,desktop_views,updated_at&order=visit_date.desc&limit=365',
    { useService: true }
  );

  if (!resp.ok) {
    return sendJson(res, 500, { ok: false, error: 'خطا در دریافت آمار بازدید.' });
  }

  const rows = Array.isArray(resp.data) ? resp.data : [];
  const byDate = new Map(rows.map((r) => [r.visit_date, r]));
  const todayStr = getTehranDateStr(0);

  const series = [];
  for (let i = days - 1; i >= 0; i--) {
    const dStr = getTehranDateStr(-i);
    const rec = byDate.get(dStr);
    series.push({
      date: dStr,
      views: Number(rec?.views || 0),
      mobile: Number(rec?.mobile_views || 0),
      desktop: Number(rec?.desktop_views || 0),
    });
  }

  const sumRange = (n) => {
    const dates = new Set();
    for (let i = 0; i < n; i++) dates.add(getTehranDateStr(-i));
    return rows.filter((r) => dates.has(r.visit_date)).reduce((acc, r) => acc + Number(r.views || 0), 0);
  };

  const todayRow = byDate.get(todayStr);
  const totalViews = rows.reduce((a, r) => a + Number(r.views || 0), 0);
  const totalMobile = rows.reduce((a, r) => a + Number(r.mobile_views || 0), 0);
  const totalDesktop = rows.reduce((a, r) => a + Number(r.desktop_views || 0), 0);

  return sendJson(res, 200, {
    ok: true,
    today: todayStr,
    summary: {
      todayViews: Number(todayRow?.views || 0),
      last7Days: sumRange(7),
      last30Days: sumRange(30),
      totalViews,
      totalMobile,
      totalDesktop,
    },
    series,
  });
}
