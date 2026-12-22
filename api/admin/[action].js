import login from '../_handlers/admin/login.js';
import logout from '../_handlers/admin/logout.js';
import me from '../_handlers/admin/me.js';
import saveMenu from '../_handlers/admin/save-menu.js';
import syncReviews from '../_handlers/admin/sync-reviews.js';
import uploadImage from '../_handlers/admin/upload-image.js';
import changePassword from '../_handlers/admin/change-password.js';
import { sendJson } from '../_lib/supabase.js';

const ROUTES = {
  login,
  logout,
  me,
  'save-menu': saveMenu,
  'sync-reviews': syncReviews,
  'upload-image': uploadImage,
  'change-password': changePassword,
};

export default async function handler(req, res) {
  const action = String(req.query?.action || '').trim().toLowerCase()
    || String(req.url || '').split('?')[0].split('/').filter(Boolean).pop()
    || '';
  const fn = ROUTES[action];
  if (!fn) return sendJson(res, 404, { ok: false, error: 'Not found' });
  return fn(req, res);
}
