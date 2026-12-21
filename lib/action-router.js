import { query } from './db.js';
import {
  resolveDeleteTarget,
  makeDeleteConfirmation,
  measurePathBytes,
  deleteAllowedTarget,
  DELETE_ALLOW_ROOTS,
} from './delete-target.js';

export {
  resolveDeleteTarget,
  makeDeleteConfirmation,
  measurePathBytes,
  deleteAllowedTarget,
  DELETE_ALLOW_ROOTS,
};

export const ROUTER_LOG_COLUMNS = ['id','ts','source','tool','args_json','resolved_target','decision','reason','job_id','exit_code','output_excerpt','duration_ms','bytes_freed'];

let routerLogReady = false;
export async function ensureRouterLogTable() {
  if (routerLogReady) return 'runtime';
  await query(`CREATE TABLE IF NOT EXISTS router_log (
    id bigserial PRIMARY KEY,
    ts timestamptz NOT NULL DEFAULT now(),
    source text NOT NULL DEFAULT '',
    tool text NOT NULL DEFAULT '',
    args_json jsonb NOT NULL DEFAULT '{}'::jsonb,
    resolved_target text NOT NULL DEFAULT '',
    decision text NOT NULL DEFAULT '',
    reason text,
    job_id text,
    exit_code integer,
    output_excerpt text,
    duration_ms integer,
    bytes_freed bigint
  )`);
  routerLogReady = true;
  return 'runtime';
}

export async function logRouterRow(row) {
  await ensureRouterLogTable();
  const result = await query(`INSERT INTO router_log
    (ts,source,tool,args_json,resolved_target,decision,reason,job_id,exit_code,output_excerpt,duration_ms,bytes_freed)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [
      row.ts || new Date().toISOString(),
      String(row.source || ''),
      String(row.tool || ''),
      JSON.stringify(row.args_json || {}),
      String(row.resolved_target || ''),
      String(row.decision || ''),
      row.reason ?? null,
      row.job_id ?? null,
      row.exit_code == null ? null : Number(row.exit_code),
      row.output_excerpt ?? null,
      row.duration_ms == null ? null : Number(row.duration_ms),
      row.bytes_freed == null ? null : Number(row.bytes_freed),
    ]);
  return result.rows[0];
}

export async function logRouterEvent(row = {}) {
  // Legacy call sites pass request_id/input_summary/extracted_fields/exit_status.
  // Normalize them into the requested router_log schema.
  return logRouterRow({
    source: row.source || 'chat',
    tool: row.matched_action || row.tool || 'unknown',
    args_json: {
      request_id: row.request_id ?? null,
      input_summary: row.input_summary ?? null,
      extracted_fields: row.extracted_fields ?? {},
    },
    resolved_target: row.resolved_target || String(row.input_summary || ''),
    decision: row.decision || row.exit_status || 'unknown',
    reason: row.reason ?? row.refusal_reason ?? null,
    job_id: row.job_id ?? null,
    exit_code: row.exit_code ?? null,
    output_excerpt: row.output_excerpt || row.output_ref || null,
    duration_ms: row.duration_ms ?? null,
    bytes_freed: row.bytes_freed ?? null,
  });
}

export function validateAction(name, input = {}) {
  if (name === 'delete_mac_path') {
    if (String(input.host || 'mac') !== 'mac') return { ok: false, refusal_reason: 'delete_mac_path only supports host=mac' };
    if (!input.path && !input.resolved_target) return { ok: false, refusal_reason: 'path is required' };
    return {
      ok: true,
      action: name,
      host: 'mac',
      destructive: true,
      fields: { path: String(input.path || input.resolved_target), host: 'mac' },
    };
  }
  return { ok: true, action: name, host: /mac/i.test(name) ? 'mac' : 'vps', destructive: false, fields: input };
}
