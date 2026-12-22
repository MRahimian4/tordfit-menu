import {
  checkOrigin,
  getMenuDatasetFromDb,
  logAudit,
  readJsonBody,
  requireAdmin,
  sanitizeDataset,
  sbFetch,
  sendJson,
} from '../../_lib/supabase.js';

function computeDatasetDiff(prev, next) {
  const changes = {
    itemsAdded: [],
    itemsRemoved: [],
    itemsUpdated: [],
    categoriesChanged: [],
    vendorChanged: [],
    sourceChanged: [],
    reviewsRemoved: 0,
  };
  if (!prev) return changes;

  const prevItems = new Map((prev.products || []).map((p) => [p.alias, p]));
  const nextItems = new Map((next.products || []).map((p) => [p.alias, p]));

  for (const [alias, np] of nextItems) {
    if (!prevItems.has(alias)) {
      changes.itemsAdded.push(np.title || alias);
      continue;
    }
    const op = prevItems.get(alias);
    const oldPrices = (op.variations || []).map((v) => `${v.title || 'پایه'}:${v.price}`).join(', ');
    const newPrices = (np.variations || []).map((v) => `${v.title || 'پایه'}:${v.price}`).join(', ');
    const diffs = [];
    if (op.title !== np.title) diffs.push(`نام: ${op.title} ← ${np.title}`);
    if (oldPrices !== newPrices) diffs.push(`قیمت: [${oldPrices}] ← [${newPrices}]`);
    if (String(op.primaryCategoryId) !== String(np.primaryCategoryId)) diffs.push(`دسته: ${op.primaryCategoryTitle} ← ${np.primaryCategoryTitle}`);
    if (op.description !== np.description) diffs.push('توضیحات');
    if (JSON.stringify(op.images?.[0]) !== JSON.stringify(np.images?.[0])) diffs.push('تصویر');
    const oldAvail = (op.variations || []).every((v) => v.active === false);
    const newAvail = (np.variations || []).every((v) => v.active === false);
    if (oldAvail !== newAvail) diffs.push(newAvail ? 'ناموجود شد' : 'موجود شد');
    if (diffs.length) changes.itemsUpdated.push(`${np.title} (${diffs.join(' | ')})`);
  }
  for (const [alias, op] of prevItems) {
    if (!nextItems.has(alias)) changes.itemsRemoved.push(op.title || alias);
  }

  const prevCats = (prev.categories || []).map((c) => `${c.id}:${c.title}`).join('|');
  const nextCats = (next.categories || []).map((c) => `${c.id}:${c.title}`).join('|');
  if (prevCats !== nextCats) changes.categoriesChanged.push('دسته‌بندی‌ها تغییر کرد');

  const pv = prev.vendor || {};
  const nv = next.vendor || {};
  const vendorFields = ['nameFa', 'brandFa', 'brandEn', 'tagline', 'city', 'area', 'address', 'latitude', 'longitude', 'googleMapsUrl', 'neshanUrl', 'baladUrl', 'phone', 'instagram', 'minOrder', 'hasPackaging', 'packagingNote', 'manualOpenOverride', 'logo', 'cover', 'footerNote', 'siteDescription'];
  for (const f of vendorFields) {
    if (JSON.stringify(pv[f]) !== JSON.stringify(nv[f])) changes.vendorChanged.push(f);
  }
  if (JSON.stringify(pv.scheduleGroups) !== JSON.stringify(nv.scheduleGroups)) changes.vendorChanged.push('scheduleGroups');
  if (JSON.stringify(pv.productTypes) !== JSON.stringify(nv.productTypes)) changes.vendorChanged.push('productTypes');
  if (JSON.stringify(pv.paymentTypes) !== JSON.stringify(nv.paymentTypes)) changes.vendorChanged.push('paymentTypes');
  if (JSON.stringify(pv.deliveryServices) !== JSON.stringify(nv.deliveryServices)) changes.vendorChanged.push('deliveryServices');
  if (JSON.stringify(pv.marqueeItems) !== JSON.stringify(nv.marqueeItems)) changes.vendorChanged.push('marqueeItems');

  const ps = prev.source || {};
  const ns = next.source || {};
  for (const f of ['qrUrl', 'url', 'vendorCode', 'currency', 'note']) {
    if (JSON.stringify(ps[f]) !== JSON.stringify(ns[f])) changes.sourceChanged.push(f);
  }

  const pRev = (prev.comments || []).length;
  const nRev = (next.comments || []).length;
  if (nRev < pRev) changes.reviewsRemoved = pRev - nRev;

  return changes;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  if (!checkOrigin(req)) return sendJson(res, 403, { ok: false, error: 'Forbidden origin' });

  const ctx = await requireAdmin(req, res);
  if (!ctx) return;

  try {
    const body = await readJsonBody(req);
    const dataset = sanitizeDataset(body.dataset);
    const prevRes = await getMenuDatasetFromDb();
    const diff = computeDatasetDiff(prevRes.dataset, dataset);
    const perms = ctx.profile.permissions || {};

    if (ctx.profile.role !== 'super_admin') {
      if ((diff.itemsAdded.length || diff.itemsRemoved.length || diff.itemsUpdated.length) && !perms.items) {
        return sendJson(res, 403, { ok: false, error: 'شما مجوز ویرایش غذاها و قیمت‌ها را ندارید.' });
      }
      if (diff.categoriesChanged.length && !perms.categories) {
        return sendJson(res, 403, { ok: false, error: 'شما مجوز ویرایش دسته‌بندی‌ها را ندارید.' });
      }
      if ((diff.vendorChanged.length || diff.sourceChanged.length) && !perms.vendor) {
        return sendJson(res, 403, { ok: false, error: 'شما مجوز ویرایش اطلاعات سایت و لوکیشن را ندارید.' });
      }
      if (diff.reviewsRemoved > 0 && !perms.reviews_delete) {
        return sendJson(res, 403, { ok: false, error: 'شما مجوز حذف نظرات را ندارید.' });
      }
    }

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
      diff,
    });

    return sendJson(res, 200, { ok: true, savedAt: now, diff });
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: err.message || 'دیتای نامعتبر' });
  }
}
