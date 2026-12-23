import admins from '../_handlers/super/admins.js';
import createAdmin from '../_handlers/super/create-admin.js';
import updateAdmin from '../_handlers/super/update-admin.js';
import resetPassword from '../_handlers/super/reset-password.js';
import toggleAdmin from '../_handlers/super/toggle-admin.js';
import deleteAdmin from '../_handlers/super/delete-admin.js';
import stats from '../_handlers/super/stats.js';
import { sendJson } from '../_lib/supabase.js';

const ROUTES = {
  admins,
  'create-admin': createAdmin,
  'update-admin': updateAdmin,
  'reset-password': resetPassword,
  'toggle-admin': toggleAdmin,
  'delete-admin': deleteAdmin,
  stats,
};

export default async function handler(req, res) {
  const action = String(req.query?.action || '').trim().toLowerCase()
    || String(req.url || '').split('?')[0].split('/').filter(Boolean).pop()
    || '';
  const fn = ROUTES[action];
  if (!fn) return sendJson(res, 404, { ok: false, error: 'Not found' });
  return fn(req, res);
}
