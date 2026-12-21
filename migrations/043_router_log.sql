CREATE TABLE IF NOT EXISTS router_log (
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
);

CREATE INDEX IF NOT EXISTS router_log_ts_idx ON router_log (ts DESC);
CREATE INDEX IF NOT EXISTS router_log_tool_idx ON router_log (tool);
CREATE INDEX IF NOT EXISTS router_log_decision_idx ON router_log (decision);
