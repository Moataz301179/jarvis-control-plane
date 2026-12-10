// Shodan integration for JARVIS.
//
// The API key lives in one env slot, SHODAN_API_KEY. With a key the full
// Shodan API is used (host lookup, search, DNS resolve). Without a key the
// keyless InternetDB endpoint still answers host lookups, so the code path is
// live and provable before the owner pastes a key; pasting one into the slot
// upgrades the same tool with no further work.

const API_BASE = 'https://api.shodan.io';
const KEYLESS_BASE = 'https://internetdb.shodan.io';
const REQUEST_TIMEOUT_MS = 20000;

const KINDS = new Set(['ip', 'search', 'dns']);

function apiKey() {
  return String(process.env.SHODAN_API_KEY || '').trim();
}

export function validateShodanRequest({ kind, value } = {}) {
  const normalizedKind = String(kind || 'ip').toLowerCase();
  if (!KINDS.has(normalizedKind)) {
    throw Object.assign(new Error('kind must be one of ip, search, dns'), { statusCode: 400 });
  }
  const normalizedValue = String(value || '').trim();
  if (!normalizedValue || normalizedValue.length > 200) {
    throw Object.assign(new Error('value is required and must be under 200 characters'), { statusCode: 400 });
  }
  if (normalizedKind === 'ip' && !/^[0-9a-fA-F.:]{3,45}$/.test(normalizedValue)) {
    throw Object.assign(new Error('value must be an IPv4 or IPv6 address for kind=ip'), { statusCode: 400 });
  }
  return { kind: normalizedKind, value: normalizedValue };
}

async function getJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal, headers: { accept: 'application/json' } });
    const text = await response.text();
    let body;
    try { body = JSON.parse(text); } catch { body = { raw: text.slice(0, 4000) }; }
    if (!response.ok) {
      const message = body?.error || `Shodan returned HTTP ${response.status}`;
      throw Object.assign(new Error(String(message).slice(0, 300)), { statusCode: response.status === 401 ? 400 : 502 });
    }
    return body;
  } finally {
    clearTimeout(timer);
  }
}

export async function runShodanLookup({ kind, value } = {}, actor = 'jarvis') {
  const request = validateShodanRequest({ kind, value });
  const key = apiKey();
  const started = Date.now();
  let mode = key ? 'api' : 'keyless';
  let data = null;
  let error = null;

  try {
    if (key) {
      if (request.kind === 'ip') data = await getJson(`${API_BASE}/shodan/host/${encodeURIComponent(request.value)}?key=${encodeURIComponent(key)}`);
      else if (request.kind === 'search') data = await getJson(`${API_BASE}/shodan/host/search?key=${encodeURIComponent(key)}&query=${encodeURIComponent(request.value)}`);
      else data = await getJson(`${API_BASE}/dns/resolve?key=${encodeURIComponent(key)}&hostnames=${encodeURIComponent(request.value)}`);
    } else if (request.kind === 'ip') {
      data = await getJson(`${KEYLESS_BASE}/${encodeURIComponent(request.value)}`);
    } else {
      throw Object.assign(new Error('SHODAN_API_KEY is not set on this box. Without a key only kind=ip lookups work, through Shodan\'s keyless InternetDB endpoint. Paste a key into the SHODAN_API_KEY slot in /srv/jarvis/shared/.env and restart jarvis-api to unlock search and dns.'), { statusCode: 400 });
    }
  } catch (failure) {
    error = failure.message;
    if (mode === 'keyless' && /ENOTFOUND|fetch failed|abort/i.test(error)) mode = 'keyless-unreachable';
  }

  try {
    const { query } = await import('./db.js');
    await query(
      'INSERT INTO audit_events (actor,action,entity_type,entity_id,detail) VALUES ($1,$2,$3,$4,$5)',
      [actor, 'shodan_lookup.run', 'shodan_lookup', request.kind, { value: request.value, mode, key_present: Boolean(key), error, duration_ms: Date.now() - started }],
    );
  } catch (auditError) {
    console.error(`shodan audit row failed: ${auditError.message}`);
  }

  if (error) throw Object.assign(new Error(error), { statusCode: 502 });
  return {
    kind: request.kind,
    value: request.value,
    mode,
    key_present: Boolean(key),
    duration_ms: Date.now() - started,
    data,
  };
}

export function shodanStatus() {
  return { key_present: Boolean(apiKey()), keyless_kinds: ['ip'], api_kinds: ['ip', 'search', 'dns'] };
}
