import {
  MAX_IMAGE_BYTES,
  checkOrigin,
  detectImageExt,
  getConfig,
  logAudit,
  randomId,
  readJsonBody,
  requireAdmin,
  sbFetch,
  sendJson,
} from '../../_lib/supabase.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
  if (!checkOrigin(req)) return sendJson(res, 403, { ok: false, error: 'Forbidden origin' });

  const ctx = await requireAdmin(req, res);
  if (!ctx) return;

  try {
    const body = await readJsonBody(req, MAX_IMAGE_BYTES * 1.5);
    const dataUrl = String(body.dataUrl || '');
    const m = dataUrl.match(/^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=\s]+)$/);
    if (!m) return sendJson(res, 400, { ok: false, error: 'فرمت تصویر پشتیبانی نمی‌شود.' });

    const buf = Buffer.from(m[2], 'base64');
    if (buf.length > MAX_IMAGE_BYTES) return sendJson(res, 400, { ok: false, error: 'حجم تصویر بیشتر از ۴ مگابایت است.' });
    const detected = detectImageExt(buf);
    if (!detected) return sendJson(res, 400, { ok: false, error: 'محتوای واقعی فایل تصویر معتبر نیست.' });

    const cfg = getConfig();
    const filename = `item-${Date.now()}-${randomId(4)}.${detected.ext}`;
    const up = await sbFetch(`/storage/v1/object/${cfg.bucket}/${filename}`, {
      method: 'POST',
      useService: true,
      headers: {
        'Content-Type': detected.mime,
        'x-upsert': 'true',
      },
      body: buf,
    });

    if (!up.ok) {
      return sendJson(res, 500, { ok: false, error: 'آپلود تصویر در Supabase Storage ناموفق بود.' });
    }

    const publicUrl = `${cfg.url}/storage/v1/object/public/${cfg.bucket}/${filename}`;
    await logAudit(ctx.profile, 'upload_image', { filename, size: buf.length });

    return sendJson(res, 200, { ok: true, path: publicUrl });
  } catch (err) {
    return sendJson(res, 400, { ok: false, error: err.message || 'خطا در آپلود تصویر' });
  }
}
