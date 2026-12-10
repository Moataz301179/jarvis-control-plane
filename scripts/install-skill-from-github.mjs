#!/usr/bin/env node
// Install one skill into JARVIS from a public GitHub repository.
//
//   node scripts/install-skill-from-github.mjs \
//     --repo jeffallan/claude-skills \
//     --path plugin/skills/monitoring-expert/SKILL.md \
//     [--ref main] [--category devops] [--api http://127.0.0.1:13100] [--dry-run]
import fs from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { resolveSkillFromGitHub } from '../lib/skill-source.js';

const exec = promisify(execFile);
const args = process.argv.slice(2);
const flag = (name, fallback = '') => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] && !args[index + 1].startsWith('--') ? args[index + 1] : fallback;
};
const has = (name) => args.includes(`--${name}`);

const repo = flag('repo');
const skillPath = flag('path');
if (!repo || !skillPath) {
  console.error('usage: install-skill-from-github.mjs --repo owner/repo --path path/to/SKILL.md [--ref main] [--category x] [--dry-run]');
  process.exit(2);
}

const resolved = await resolveSkillFromGitHub({ repo, path: skillPath, ref: flag('ref') });
console.log(`resolved ${resolved.repository} ${resolved.path} @ ${resolved.commit.slice(0, 12)} (${resolved.commit_date || 'unknown date'})`);
console.log(`name=${resolved.name} category=${resolved.category} license=${resolved.license || 'unknown'} instructions=${resolved.instructions.length} chars sha256=${resolved.sha256.slice(0, 16)}`);
if (has('dry-run')) {
  await fs.writeFile('/tmp/skill-preview.md', resolved.instructions);
  console.log('dry run: wrote /tmp/skill-preview.md, nothing installed');
  process.exit(0);
}

let token = process.env.JARVIS_OWNER_TOKEN || '';
if (!token) {
  const { stdout } = await exec('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', 'hv-vps',
    "awk -F= '/^JARVIS_OWNER_TOKEN=/{print substr($0,index($0,\"=\")+1)}' /srv/jarvis/shared/.env"], { timeout: 15000 });
  token = stdout.trim();
}
if (!token) throw new Error('Owner token unavailable; set JARVIS_OWNER_TOKEN');

const api = flag('api', 'http://127.0.0.1:13100');
const response = await fetch(`${api}/v1/skills/install-github`, {
  method: 'POST',
  headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  body: JSON.stringify({ repo, path: skillPath, ref: flag('ref'), category: flag('category') }),
  signal: AbortSignal.timeout(60000),
});
const body = await response.json().catch(() => ({}));
if (!response.ok) throw new Error(body.error || `install failed with HTTP ${response.status}`);
console.log(`installed slug=${body.slug} source=${body.source} enabled=${body.enabled}`);
