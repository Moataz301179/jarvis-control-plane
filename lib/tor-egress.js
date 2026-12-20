// Tor egress for every JARVIS action that reaches a third-party site.
// The owner's rule: no automated lookup may reveal the server's own address.
// Fail closed: when Tor is not usable, the action refuses instead of leaking.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const exec = promisify(execFile);
export const TOR_SOCKS = process.env.JARVIS_TOR_SOCKS || '127.0.0.1:9050';
let cache = { at: 0, ok: false, ip: null, error: null };

export async function torStatus({ fresh = false } = {}) {
  if (!fresh && Date.now() - cache.at < 60000) return cache;
  try {
    const { stdout } = await exec('curl', ['-s', '-m', '25', '--socks5-hostname', TOR_SOCKS, 'https://check.torproject.org/api/ip'], { timeout: 35000, maxBuffer: 1024 * 1024 });
    const data = JSON.parse(stdout);
    cache = { at: Date.now(), ok: data.IsTor === true, ip: data.IP || null, error: null };
  } catch (error) {
    cache = { at: Date.now(), ok: false, ip: null, error: String(error.message || error).slice(0, 200) };
  }
  return cache;
}

export async function assertTorEgress() {
  const status = await torStatus();
  if (!status.ok) {
    throw Object.assign(new Error(`Tor egress is not available (${status.error || 'no circuit'}), so this lookup is refused rather than run from the server's own IP.`), { statusCode: 503, torDown: true });
  }
  return status;
}

export async function torCurl(url, { timeoutMs = 45000, headers = {} } = {}) {
  const args = ['-s', '-m', String(Math.ceil(timeoutMs / 1000)), '--socks5-hostname', TOR_SOCKS, '-w', '\n%{http_code}', url];
  for (const [key, value] of Object.entries(headers)) args.unshift('-H', `${key}: ${value}`);
  const { stdout } = await exec('curl', args, { timeout: timeoutMs + 10000, maxBuffer: 16 * 1024 * 1024 });
  const cut = stdout.lastIndexOf('\n');
  return { body: cut >= 0 ? stdout.slice(0, cut) : stdout, status: Number((cut >= 0 ? stdout.slice(cut + 1) : '').trim()) || 0 };
}

export async function torCurlJson(url, options) {
  const { body, status } = await torCurl(url, options);
  let data = null;
  try { data = JSON.parse(body); } catch { data = null; }
  return { status, data, body };
}
