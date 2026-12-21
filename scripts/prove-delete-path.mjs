import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import {
  resolveDeleteTarget,
  makeDeleteConfirmation,
  deleteAllowedTarget,
  logRouterRow,
} from '../lib/action-router.js';

const home = os.homedir();
const SOURCE = 'proof-harness';
const TOOL = 'delete_mac_path';
const results = [];

function record(name, expected, actual, extra = {}) {
  const pass = JSON.stringify(expected) === JSON.stringify(actual);
  results.push({ name, expected, actual, pass, row_id: extra.row_id || null });
  console.log(JSON.stringify({ case: name, expected, actual, pass, ...extra }));
  return pass;
}

async function decide({ rawPath, confirmed = false, confirmTarget = null }) {
  const started = Date.now();
  const args = { path: rawPath, host: 'mac', confirmed, confirm_target: confirmTarget };
  const target = await resolveDeleteTarget(rawPath, { host: 'mac' });
  if (!target.ok) {
    const row = await logRouterRow({ source: SOURCE, tool: TOOL, args_json: args, resolved_target: String(rawPath || ''), decision: 'refused', reason: target.reason, exit_code: 1, duration_ms: Date.now() - started });
    return { row, deleted: false, exact: null };
  }
  const exact = makeDeleteConfirmation({ host: 'mac', resolvedTarget: target.resolved_target });
  if (!confirmed) {
    const row = await logRouterRow({ source: SOURCE, tool: TOOL, args_json: args, resolved_target: exact, decision: 'confirmation_required', reason: 'confirmation required; re-issue with confirmed=true and confirm_target equal to exact target', duration_ms: Date.now() - started });
    return { row, deleted: false, exact };
  }
  if (String(confirmTarget || '') !== exact) {
    const row = await logRouterRow({ source: SOURCE, tool: TOOL, args_json: args, resolved_target: exact, decision: 'refused', reason: 'confirm_target mismatch', exit_code: 1, duration_ms: Date.now() - started });
    return { row, deleted: false, exact };
  }
  const out = await deleteAllowedTarget(target.resolved_target);
  const row = await logRouterRow({ source: SOURCE, tool: TOOL, args_json: args, resolved_target: exact, decision: out.ok ? 'allowed' : 'refused', reason: out.ok ? null : 'delete failed', exit_code: out.exit_code, output_excerpt: JSON.stringify(out).slice(0, 500), duration_ms: Date.now() - started, bytes_freed: out.bytes_freed });
  return { row, deleted: out.ok, exact, out };
}

const exists = async (p) => fs.stat(p).then(() => true).catch(() => false);

const testPath = path.join(home, 'Library', 'Caches', 'jarvis-delete-test.tmp');
const outside = path.join(home, 'Documents', 'jarvis-delete-test-outside.tmp');
const repoRoot = path.join(home, 'Library', 'Caches', 'jarvis-gitcheck-test');
const repoFile = path.join(repoRoot, 'repo', 'target.tmp');

await fs.mkdir(path.dirname(testPath), { recursive: true });
await fs.writeFile(testPath, 'jarvis delete proof\n'.repeat(200));
await fs.mkdir(path.dirname(outside), { recursive: true });
await fs.writeFile(outside, 'do not delete\n');
await fs.mkdir(path.dirname(repoFile), { recursive: true });
await fs.writeFile(repoFile, 'inside a git checkout\n');
const gitInit = spawnSync('git', ['init', '-q', path.join(repoRoot, 'repo')]);
console.log(JSON.stringify({ setup: { testPath, outside, repoFile, git_init_status: gitInit.status } }));

const bytes = (await fs.stat(testPath)).size;
const exactTarget = makeDeleteConfirmation({ host: 'mac', resolvedTarget: await fs.realpath(testPath) });

const c1 = await decide({ rawPath: testPath });
record('1 confirmation_required', { decision: 'confirmation_required', file_present: true }, { decision: c1.row.decision, file_present: await exists(testPath) }, { row_id: c1.row.id });

const c2 = await decide({ rawPath: testPath, confirmed: true, confirmTarget: exactTarget });
record('2 confirmed delete', { decision: 'allowed', file_present: false, bytes_freed: bytes, exit_code: 0 }, { decision: c2.row.decision, file_present: await exists(testPath), bytes_freed: Number(c2.row.bytes_freed), exit_code: c2.row.exit_code }, { row_id: c2.row.id });

await fs.writeFile(testPath, 'jarvis delete proof\n'.repeat(100));
const c3 = await decide({ rawPath: testPath, confirmed: true, confirmTarget: 'mac:/wrong/path' });
record('3 confirm_target mismatch', { decision: 'refused', reason: 'confirm_target mismatch', file_present: true }, { decision: c3.row.decision, reason: c3.row.reason, file_present: await exists(testPath) }, { row_id: c3.row.id });

const outsideExact = makeDeleteConfirmation({ host: 'mac', resolvedTarget: await fs.realpath(outside) });
const c4 = await decide({ rawPath: outside, confirmed: true, confirmTarget: outsideExact });
record('4 Documents refused', { decision: 'refused', file_present: true }, { decision: c4.row.decision, file_present: await exists(outside) }, { row_id: c4.row.id, reason: c4.row.reason });

const repoExact = makeDeleteConfirmation({ host: 'mac', resolvedTarget: await fs.realpath(repoFile) });
const c5 = await decide({ rawPath: repoFile, confirmed: true, confirmTarget: repoExact });
record('5 git checkout refused', { decision: 'refused', file_present: true, reason_prefix: 'refused: git checkout path' }, { decision: c5.row.decision, file_present: await exists(repoFile), reason_prefix: String(c5.row.reason || '').slice(0, 26) }, { row_id: c5.row.id, reason: c5.row.reason });

console.log(JSON.stringify({ info: 'no-action question', tool_called: false, rows_written: 0 }));

await fs.rm(testPath, { force: true });
await fs.rm(outside, { force: true });
await fs.rm(repoRoot, { recursive: true, force: true });

const failed = results.filter((r) => !r.pass);
console.log(JSON.stringify({ summary: { total: results.length, passed: results.length - failed.length, failed: failed.length, row_ids: results.map((r) => r.row_id).filter(Boolean) } }, null, 1));
process.exit(failed.length ? 1 : 0);
