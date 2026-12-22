import fs from 'node:fs/promises';
import path from 'node:path';
import { checkOrigin, getMenuDatasetFromDb, logAudit, requireAdmin, sanitizeDataset, sbFetch, sendJson } from '../../_lib/supabase.js';

const QUERY = 'client=WEBSITE&optionalClient=WEBSITE&deviceType=WEBSITE&appVersion=8.1.1';
const SF_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
  Accept: 'application/json',
};

async function fetchJson(url) {
  const r = await fetch(url, { headers: SF_HEADERS });
  if (!r.ok) {
    if (r.status === 403 || r.status === 401) {
      throw new Error('اسنپ‌فود اجازه دریافت خودکار نظرات از سرور خارجی را نداد. نظرات فعلی بدون تغییر باقی ماندند.');
    }
    if (r.status === 429) {
      throw new Error('تعداد درخواست‌های همگام‌سازی زیاد است؛ چند دقیقه دیگر دوباره تلاش کنید.');
    }
    throw new Error('ارتباط با اسنپ‌فود موقتاً برقرار نشد. لطفاً کمی بعد دوباره امتحان کنید.');
  }
  return r.json();
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  if (!checkOrigin(req)) return sendJson(res, 403, { ok: false, error: 'Forbidden origin' });

  const ctx = await requireAdmin(req, res);
  if (!ctx) return;
  if (ctx.profile.role !== 'super_admin' && !ctx.profile.permissions?.reviews_sync) {
    return sendJson(res, 403, { ok: false, error: 'شما مجوز همگام‌سازی نظرات را ندارید.' });
  }

  try {
    let dbRes = await getMenuDatasetFromDb();
    let dataset = dbRes.dataset;
    if (!dataset) {
      const raw = await fs.readFile(path.join(process.cwd(), 'data', 'menu-data.json'), 'utf8');
      dataset = JSON.parse(raw);
    }

    const rawCode = String(dataset.source?.vendorCode || process.env.SNAPPFOOD_VENDOR_CODE || 'xd8vrw');
    const safeCode = rawCode.replace(/[^a-zA-Z0-9_-]/g, '') || 'xd8vrw';

    const reviewRes = await fetchJson(`https://apigw.snappfood.ir/menu-read-model/vendor-review/${safeCode}?${QUERY}`);
    const rv = reviewRes?.data || {};
    const rating = {
      scoreOutOf10: Number(Number(rv.rate || 0).toFixed(2)),
      scoreOutOf5: Number((Number(rv.rate || 0) / 2).toFixed(2)),
      rateCount: Number(rv.rateCount || 0),
      reviewCount: Number(rv.reviewCount || 0),
      diversity: rv.rateDiversity || {},
    };

    const rawComments = [];
    for (let page = 0; page < 50; page++) {
      const cRes = await fetchJson(
        `https://snappfood.ir/mobile/v1/restaurant/vendor-comment?vendorCode=${safeCode}&page=${page}&${QUERY}`
      );
      const batch = cRes?.data?.comments || [];
      if (!batch.length) break;
      rawComments.push(...batch);
    }

    const comments = rawComments.map((c) => ({
      id: c.commentId,
      date: c.date || '',
      createdDate: c.createdDate || '',
      sender: c.sender || 'کاربر اسنپ‌فود',
      commentText: String(c.commentText || '').trim(),
      deliveryComment: String(c.deliveryComment || '').trim(),
      rate: Number(c.rate || c.rating || 0),
      feeling: c.feeling || '',
      expeditionType: c.expeditionType || '',
      foods: (c.foods || []).map((f) => String(f.title || '').trim()).filter(Boolean),
      replies: (c.replies || [])
        .map((rp) => ({
          sender: 'مدیریت سوخاری تردفیت',
          text: String(rp.commentText || rp.text || rp.replyText || '').trim(),
          date: String(rp.timestamp || rp.date || '').trim(),
        }))
        .filter((rp) => rp.text),
    }));

    const syncedAt = new Date().toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' });
    dataset.vendor = dataset.vendor || {};
    dataset.vendor.rating = rating;
    dataset.comments = comments;
    dataset.source = dataset.source || {};
    dataset.source.lastReviewsSyncedAt = syncedAt;

    sanitizeDataset(dataset);

    const saveResp = await sbFetch('/rest/v1/tordfit_menu?on_conflict=id', {
      method: 'POST',
      useService: true,
      headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
      body: {
        id: 'main',
        dataset,
        updated_at: new Date().toISOString(),
        updated_by: ctx.profile.user_id,
      },
    });
    if (!saveResp.ok) {
      return sendJson(res, 500, { ok: false, error: 'ذخیره نظرات در دیتابیس انجام نشد.' });
    }

    await logAudit(ctx.profile, 'sync_reviews', { commentCount: comments.length, score: rating.scoreOutOf10 });

    return sendJson(res, 200, { ok: true, syncedAt, rating, comments, commentCount: comments.length });
  } catch (err) {
    const msg = String(err?.message || '');
    const friendly = /[\u0600-\u06FF]/.test(msg)
      ? msg
      : 'در حال حاضر دریافت خودکار نظرات از اسنپ‌فود ممکن نیست. نظرات فعلی بدون تغییر باقی ماندند.';
    return sendJson(res, 502, { ok: false, error: friendly });
  }
}
