/**
 * Tord Fit — One-shot Supabase Seeder
 * Usage (reads credentials from environment — never hardcode secrets):
 *   set SUPABASE_URL=https://xxx.supabase.co
 *   set SUPABASE_SERVICE_ROLE_KEY=eyJ...
 *   node scripts/seed-supabase.mjs
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';

const url = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || '';

if (!url || !serviceKey) {
  console.error('ERROR: Please set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables first.');
  process.exit(1);
}

async function sb(apiPath, { method = 'GET', body, headers = {} } = {}) {
  const r = await fetch(`${url}${apiPath}`, {
    method,
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = text; }
  return { ok: r.ok, status: r.status, data };
}

async function ensureUser({ username, email, displayName, role, password }) {
  const created = await sb('/auth/v1/admin/users', {
    method: 'POST',
    body: { email, password, email_confirm: true },
  });
  let userId = created.data?.id;
  if (!userId) {
    const existing = await sb(`/rest/v1/tordfit_admins?email=eq.${encodeURIComponent(email)}&select=user_id&limit=1`);
    userId = existing.data?.[0]?.user_id;
  }
  if (!userId) {
    throw new Error(`Could not create or locate user ${email}: ${JSON.stringify(created.data)}`);
  }
  const prof = await sb('/rest/v1/tordfit_admins?on_conflict=user_id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: { user_id: userId, username: username.toLowerCase(), email: email.toLowerCase(), display_name: displayName, role, active: true },
  });
  if (!prof.ok) throw new Error(`Failed saving role profile for ${email}: ${JSON.stringify(prof.data)}`);
  console.log(`OK: ${role} -> ${username} (${email})`);
}

async function main() {
  const menuPath = path.join(process.cwd(), 'data', 'menu-data.json');
  const dataset = JSON.parse(await fs.readFile(menuPath, 'utf8'));

  const menuRes = await sb('/rest/v1/tordfit_menu?on_conflict=id', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: { id: 'main', dataset, updated_at: new Date().toISOString() },
  });
  if (!menuRes.ok) throw new Error(`Menu seed failed: ${JSON.stringify(menuRes.data)}`);
  console.log(`OK: Seeded menu (${dataset.products.length} products, ${dataset.categories.length} categories).`);

  const rl = readline.createInterface({ input, output });
  try {
    console.log('\n--- Super Admin Account (Mehran - Password Recovery & Full Control) ---');
    const saUser = (await rl.question('Super Admin username [mehran]: ')).trim() || 'mehran';
    const saEmail = (await rl.question('Super Admin email: ')).trim();
    const saPass = (await rl.question('Super Admin password (min 8 chars): ')).trim();
    if (saEmail && saPass.length >= 8) {
      await ensureUser({ username: saUser, email: saEmail, displayName: 'Super Admin', role: 'super_admin', password: saPass });
    }

    console.log('\n--- Store Admin Account (Client - Menu Editor & Self Password Change) ---');
    const adUser = (await rl.question('Admin username [admin]: ')).trim() || 'admin';
    const adEmail = (await rl.question('Admin email (leave blank to skip): ')).trim();
    if (adEmail) {
      const adPass = (await rl.question('Admin password (min 8 chars): ')).trim();
      if (adPass.length >= 8) {
        await ensureUser({ username: adUser, email: adEmail, displayName: 'مدیر شعبه', role: 'admin', password: adPass });
      }
    }
  } finally {
    rl.close();
  }
  console.log('\nDone! Your Vercel + Supabase backend is ready.');
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
