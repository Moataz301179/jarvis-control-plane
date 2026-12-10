// lib/skill-source.js — install a SKILL.md skill from a public GitHub repository.
// One place that fetches, pins, parses and validates a skill, used by the API route,
// the chat tool and the CLI script so all three behave identically.
import crypto from 'node:crypto';

const MAX_SKILL_BYTES = 200 * 1024;

export function parseGitHubSkillTarget(value) {
  const raw = String(value || '').trim();
  const cleaned = raw.replace(/^https?:\/\/github\.com\//i, '').replace(/^\/+|\/+$/g, '');
  const parts = cleaned.split('/');
  if (parts.length < 2) throw Object.assign(new Error('Use owner/repository or a github.com URL'), { statusCode: 400 });
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/i, '');
  if (!/^[A-Za-z0-9_.-]{1,100}$/.test(owner) || !/^[A-Za-z0-9_.-]{1,100}$/.test(repo)) {
    throw Object.assign(new Error('GitHub owner or repository name is invalid'), { statusCode: 400 });
  }
  return { owner, repo, repository: `${owner}/${repo}` };
}

export function normaliseSkillPath(value) {
  const cleaned = String(value || '').trim().replace(/^\/+/, '');
  if (!cleaned) return 'SKILL.md';
  if (!cleaned.toLowerCase().endsWith('skill.md')) throw Object.assign(new Error('The path must point at a SKILL.md file'), { statusCode: 400 });
  if (!/^[A-Za-z0-9._/-]{3,240}$/.test(cleaned) || cleaned.includes('..')) throw Object.assign(new Error('The skill path is invalid'), { statusCode: 400 });
  return cleaned;
}

export function parseSkillMarkdown(text) {
  const source = String(text || '');
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  const front = match ? match[1] : '';
  const body = (match ? source.slice(match[0].length) : source).trim();
  const field = (key) => {
    const line = front.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'));
    if (!line) return '';
    return line[1].trim().replace(/^["']|["']$/g, '');
  };
  const name = field('name') || '';
  const description = field('description') || '';
  const category = field('category') || ((front.match(/^\s+domain:\s*(.+)$/m)||[])[1] || '').trim().replace(/^["']|["']$/g, '') || 'general';
  const license = field('license') || '';
  if (!body) throw Object.assign(new Error('SKILL.md has no instructions body'), { statusCode: 422 });
  if (!name) throw Object.assign(new Error('SKILL.md frontmatter has no name'), { statusCode: 422 });
  return { name, description, category, license, instructions: body, frontmatter: front };
}

export async function resolveCommit(target, ref = '') {
  const endpoint = ref
    ? `https://api.github.com/repos/${target.owner}/${target.repo}/commits/${encodeURIComponent(ref)}`
    : `https://api.github.com/repos/${target.owner}/${target.repo}/commits/HEAD`;
  const response = await fetch(endpoint, {
    headers: { accept: 'application/vnd.github+json', 'user-agent': 'JARVIS-Skill-Installer/1.0' },
    signal: AbortSignal.timeout(20000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw Object.assign(new Error(body.message || `GitHub lookup failed with HTTP ${response.status}`), { statusCode: response.status === 404 ? 404 : 502 });
  return { commit: body.sha, date: body.commit?.committer?.date || null };
}

export async function fetchSkillFile(target, filePath, commit) {
  const url = `https://raw.githubusercontent.com/${target.owner}/${target.repo}/${commit}/${filePath}`;
  const response = await fetch(url, { headers: { 'user-agent': 'JARVIS-Skill-Installer/1.0' }, signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw Object.assign(new Error(`SKILL.md fetch failed with HTTP ${response.status}`), { statusCode: response.status === 404 ? 404 : 502 });
  const text = await response.text();
  if (text.length > MAX_SKILL_BYTES) throw Object.assign(new Error('SKILL.md is larger than 200 KB'), { statusCode: 413 });
  return { url, text, sha256: crypto.createHash('sha256').update(text).digest('hex') };
}

export async function resolveSkillFromGitHub({ repo, path: filePath, ref }) {
  const target = parseGitHubSkillTarget(repo);
  const cleanPath = normaliseSkillPath(filePath);
  const pinned = await resolveCommit(target, ref);
  const file = await fetchSkillFile(target, cleanPath, pinned.commit);
  const parsed = parseSkillMarkdown(file.text);
  return {
    repository: target.repository,
    path: cleanPath,
    ref: ref || 'HEAD',
    commit: pinned.commit,
    commit_date: pinned.date,
    raw_url: file.url,
    sha256: file.sha256,
    name: parsed.name,
    description: parsed.description,
    category: parsed.category,
    license: parsed.license,
    instructions: parsed.instructions,
  };
}
