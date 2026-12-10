BEGIN;
ALTER TABLE agent_runs ADD COLUMN IF NOT EXISTS archived_at timestamptz;
ALTER TABLE mac_jobs ADD COLUMN IF NOT EXISTS archived_at timestamptz;
CREATE INDEX IF NOT EXISTS agent_runs_active_idx ON agent_runs(updated_at DESC) WHERE archived_at IS NULL;
CREATE INDEX IF NOT EXISTS mac_jobs_active_idx ON mac_jobs(created_at DESC) WHERE archived_at IS NULL;
COMMIT;
