import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import { assertTorEgress } from './tor-egress.js';

const execAsync = promisify(exec);
const BIN = '/srv/jarvis/skills-tools/osint-lookup.sh';

export function validateOsintRequest({ kind, value } = {}) {
  const normalizedKind = String(kind || '').toLowerCase();
  if (!['username', 'email'].includes(normalizedKind)) {
    throw Object.assign(new Error('kind must be username or email'), { statusCode: 400 });
  }
  const normalizedValue = String(value || '').trim();
  if (!normalizedValue || normalizedValue.length > 120 || !/^[A-Za-z0-9._%+@-]+$/.test(normalizedValue)) {
    throw Object.assign(new Error('value format is invalid'), { statusCode: 400 });
  }
  return { kind: normalizedKind, value: normalizedValue };
}

export async function runOsintLookup({ kind, value } = {}, actor = 'jarvis') {
  const request = validateOsintRequest({ kind, value });
  await assertTorEgress();
  const started = Date.now();
  let stdout = '';
  let stderr = '';
  let exitCode = null;
  let timedOut = false;
  try {
    const result = await execAsync(`torsocks "${BIN}" ${request.kind} ${request.value}`, { timeout: 180000, maxBuffer: 8 * 1024 * 1024 });
    stdout = result.stdout;
    stderr = result.stderr;
    exitCode = 0;
  } catch (error) {
    stdout = String(error.stdout || '');
    stderr = String(error.stderr || error.message || '');
    exitCode = typeof error.code === 'number' ? error.code : null;
    timedOut = /timed out/i.test(String(error.message || ''));
  }
  const { query } = await import('./db.js');
  await query('INSERT INTO audit_events (actor,action,entity_type,entity_id,detail) VALUES ($1,$2,$3,$4,$5)', [actor, 'osint_lookup.run', 'osint_lookup', request.kind, { value: request.value, exit_code: exitCode, timed_out: timedOut, bytes: stdout.length }]).catch(() => {});
  return {
    kind: request.kind,
    value: request.value,
    exit_code: exitCode,
    timed_out: timedOut,
    duration_ms: Date.now() - started,
    stdout: String(stdout).slice(0, 20000),
    stderr: String(stderr).slice(0, 4000),
  };
}
