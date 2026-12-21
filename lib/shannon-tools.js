import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

function run(cmd, args, opts={}) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: opts.timeout || 120000, maxBuffer: 4 * 1024 * 1024, env: { ...process.env, ...(opts.env||{}) } }, (error, stdout, stderr) => {
      resolve({ ok: !error, exit_code: error ? (error.code ?? 1) : 0, stdout: String(stdout||''), stderr: String(stderr||error?.message||''), error: error ? String(error.message||error) : null });
    });
  });
}

export async function shannonStatus() {
  const candidates = [process.env.SHANNON_BIN, '/opt/security/shannon/shannon', '/opt/security/shannon/bin/shannon', '/usr/local/bin/shannon'].filter(Boolean);
  let found = null;
  for (const c of candidates) { try { await fs.access(c, fs.constants.X_OK); found = c; break; } catch {} }
  // also look for repo clone
  let repo = null;
  for (const c of ['/opt/security/shannon', path.resolve(process.env.HOME||'', 'security/shannon')]) {
    try { const st = await fs.stat(c); if (st.isDirectory()) { repo = c; break; } } catch {}
  }
  return { installed: Boolean(found || repo), binary: found, repo, needs: found || repo ? [] : ['Install Shannon native (https://github.com/us/shannon-on-claude-code) to a user-owned path and set SHANNON_BIN or place binary at /opt/security/shannon/shannon'] };
}

export async function runShannonScan({ target, mode = 'headless' } = {}, actor='jarvis') {
  const status = await shannonStatus();
  if (!status.installed) {
    return { ok:false, tool:'shannon', target, mode, exit_code:null, stdout:'', stderr:'Shannon is not installed on this host.', missing: status.needs, invocation:null };
  }
  // Best-effort: prefer explicit binary; else try common entrypoints in repo.
  const cmd = status.binary || 'bash';
  const args = status.binary ? ['--target', String(target), '--mode', String(mode)] : ['-lc', `cd ${JSON.stringify(status.repo)} && ./shannon --target ${JSON.stringify(String(target))} --mode ${JSON.stringify(String(mode))}`];
  const started = Date.now();
  const res = status.binary ? await run(cmd, args, { timeout: 300000 }) : await run('bash', ['-lc', `cd ${JSON.stringify(status.repo)} && (test -x ./shannon && ./shannon --target ${JSON.stringify(String(target))} --mode ${JSON.stringify(String(mode))} || echo "SHANNON_ENTRYPOINT_MISSING: no ./shannon binary in repo" >&2; exit 127)`], { timeout: 300000 });
  try {
    const { query } = await import('./db.js');
    await query('INSERT INTO audit_events (actor,action,entity_type,entity_id,detail) VALUES ($1,$2,$3,$4,$5)', [actor,'shannon_scan.run','shannon_scan',String(target).slice(0,200),{mode,exit_code:res.exit_code,ok:res.ok,duration_ms:Date.now()-started,output_ref:null}]).catch(()=>{});
  } catch {}
  return { ok: res.ok, tool:'shannon', target, mode, exit_code: res.exit_code, duration_ms: Date.now()-started, stdout: res.stdout.slice(0,20000), stderr: res.stderr.slice(0,4000), invocation: status.binary ? `${status.binary} --target <target> --mode ${mode}` : `cd ${status.repo} && ./shannon --target <target> --mode ${mode}`, missing: res.ok?[]:['Verify Shannon entrypoint/args for pinned commit; set SHANNON_BIN if needed'] };
}
