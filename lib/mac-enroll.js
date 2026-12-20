// One-time enrolment for a new Mac bridge.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const STORE = '/srv/jarvis/shared/mac-enroll.json';
const CODE_TTL_MS = 30 * 60 * 1000;

async function readStore() {
  try { return JSON.parse(await fs.readFile(STORE, 'utf8')); } catch { return {}; }
}
async function writeStore(data) { await fs.writeFile(STORE, JSON.stringify(data, null, 2)); }

export async function mintEnrollCode() {
  const store = await readStore();
  const now = Date.now();
  for (const [code, entry] of Object.entries(store)) {
    if (now - entry.created_at > CODE_TTL_MS || entry.used_at) delete store[code];
  }
  const code = crypto.randomBytes(18).toString('base64url');
  store[code] = { created_at: now, used_at: null, used_by: null };
  await writeStore(store);
  return { code, expires_in_minutes: 30 };
}

export async function redeemEnrollCode(code, host) {
  const store = await readStore();
  const entry = store[String(code || '')];
  if (!entry) throw Object.assign(new Error('This enrolment code is not valid. Ask for a new one.'), { statusCode: 404 });
  if (entry.used_at) throw Object.assign(new Error('This enrolment code has already been used.'), { statusCode: 409 });
  if (Date.now() - entry.created_at > CODE_TTL_MS) throw Object.assign(new Error('This enrolment code has expired. Ask for a new one.'), { statusCode: 410 });
  entry.used_at = Date.now();
  entry.used_by = String(host || 'unknown').slice(0, 120);
  await writeStore(store);
  return {
    token: process.env.JARVIS_MAC_BRIDGE_TOKEN || '',
    baseUrl: process.env.PUBLIC_URL || 'https://jarvis.187-77-181-3.nip.io',
  };
}

export async function bridgeBundle() {
  // The deployed bridge is one self-contained file. The release-tree copy imports ../lib helpers
  // that do not exist beside an installed bridge (that is what crashed the first install), so the
  // bundle serves the deployed file itself.
  const files = [];
  for (const name of ['bridge.js', 'terminal-guard.js']) {
    const src = name === 'bridge.js' ? '/srv/jarvis/shared/mac-bridge-clean.js' : '/srv/jarvis/current/lib/terminal-guard.js';
    files.push({ path: name, content: await fs.readFile(src, 'utf8') });
  }
  return { files };
}
