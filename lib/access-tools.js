import { exec } from 'node:child_process';
import path from 'node:path';
import { ImapFlow } from 'imapflow';
import { simpleParser } from 'mailparser';
import { query } from './db.js';
import { decryptSecret } from './secrets.js';
import { assertTerminalCommand } from './terminal-guard.js';

const VPS_ROOT = '/srv/jarvis';
const SHELL_TIMEOUT_MS = 300000;

async function credential(provider) {
  const row = (await query('SELECT * FROM provider_credentials WHERE provider=$1', [provider])).rows[0];
  if (!row) return null;
  try {
    const decrypted = decryptSecret(row.encrypted_key);
    let value = decrypted;
    try { value = JSON.parse(decrypted); } catch {}
    return { value, row };
  } catch {
    return null;
  }
}

function resolveVpsCwd(requested) {
  const value = String(requested || '').trim();
  if (!value) return VPS_ROOT;
  const resolved = path.resolve(value);
  const allowed = resolved === VPS_ROOT || resolved.startsWith(`${VPS_ROOT}${path.sep}`) || resolved === '/tmp' || resolved.startsWith('/tmp/');
  if (!allowed) throw new Error('cwd must be inside /srv/jarvis or /tmp');
  return resolved;
}

// Run a shell command on the VPS this control plane runs on, as the service
// user. Destructive commands are refused by the same guard the Mac bridge uses.
export function runVpsShell({ command, cwd, timeout_ms } = {}) {
  let safe;
  try { safe = assertTerminalCommand(command); } catch (error) { return Promise.resolve({ ok: false, error: error.message }); }
  let workdir;
  try { workdir = resolveVpsCwd(cwd); } catch (error) { return Promise.resolve({ ok: false, error: error.message }); }
  const timeout = Math.min(Math.max(Number(timeout_ms) || 60000, 1000), SHELL_TIMEOUT_MS);
  return new Promise((resolve) => {
    const started = Date.now();
    // Commands run with a PATH whose curl and wget are Tor-only wrappers, so a plain
    // `curl https://...` in a shell command cannot exit from this server's own IP.
    const shellEnv = { ...process.env, PATH: `/srv/jarvis/shared/tor-bin:${process.env.PATH || '/usr/local/bin:/usr/bin:/bin'}` };
    exec(safe, { cwd: workdir, timeout, maxBuffer: 8 * 1024 * 1024, env: shellEnv }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        command: safe,
        cwd: workdir,
        exit_code: error ? (typeof error.code === 'number' ? error.code : 1) : 0,
        timed_out: Boolean(error && (error.killed || error.signal === 'SIGTERM')),
        duration_ms: Date.now() - started,
        stdout: String(stdout || '').slice(0, 20000),
        stderr: String(stderr || '').slice(0, 8000),
      });
    });
  });
}

async function mailboxClient() {
  const smtp = await credential('smtp');
  const value = smtp && smtp.value ? smtp.value : null;
  if (!value || !value.user || !value.pass) throw new Error('No mailbox is configured for JARVIS');
  const client = new ImapFlow({
    host: value.imapHost || 'imap.hostinger.com',
    port: Number(value.imapPort) || 993,
    secure: value.imapSecure !== false,
    auth: { user: value.user, pass: value.pass },
    logger: false,
  });
  await client.connect();
  return { client, account: value.user, from: value.from || value.user };
}

export async function mailboxList({ mailbox = 'INBOX', limit = 10, unseen_only = false } = {}) {
  const { client, account } = await mailboxClient();
  try {
    const lock = await client.getMailboxLock(mailbox);
    try {
      const total = client.mailbox.exists;
      const take = Math.max(1, Math.min(Number(limit) || 10, 25));
      const messages = [];
      if (total > 0) {
        const from = Math.max(1, total - take + 1);
        for await (const message of client.fetch(`${from}:*`, { envelope: true, flags: true })) {
          messages.push({
            uid: message.uid,
            seq: message.seq,
            subject: (message.envelope && message.envelope.subject) || '(no subject)',
            from: message.envelope && message.envelope.from ? message.envelope.from.map((entry) => entry.address || entry.name).join(', ') : '',
            date: message.envelope && message.envelope.date ? new Date(message.envelope.date).toISOString() : null,
            seen: message.flags ? message.flags.has('\\Seen') : null,
          });
        }
      }
      const ordered = messages.reverse();
      return { account, mailbox, total, messages: unseen_only ? ordered.filter((entry) => entry.seen === false) : ordered };
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}

export async function mailboxRead({ uid, mailbox = 'INBOX' } = {}) {
  if (!uid) throw new Error('uid is required');
  const { client, account } = await mailboxClient();
  try {
    const lock = await client.getMailboxLock(mailbox);
    try {
      const message = await client.fetchOne(String(uid), { source: true, envelope: true }, { uid: true });
      if (!message || !message.source) throw new Error('Message not found');
      const parsed = await simpleParser(message.source);
      return {
        account,
        mailbox,
        uid: Number(uid),
        subject: parsed.subject || '',
        from: parsed.from ? parsed.from.text : '',
        to: parsed.to ? parsed.to.text : '',
        date: parsed.date ? parsed.date.toISOString() : null,
        text: String(parsed.text || '').slice(0, 12000),
        attachments: (parsed.attachments || []).map((entry) => ({ filename: entry.filename, size: entry.size, contentType: entry.contentType })),
      };
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
}
