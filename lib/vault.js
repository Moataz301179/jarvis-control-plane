import fs from 'node:fs/promises';
import path from 'node:path';

/* Durable memory: a plain Obsidian-compatible markdown vault.
   The vault is the store. Anything else is an index that can be rebuilt.
   Rules that matter:
     - the body of a note is the owner's text, verbatim, never paraphrased;
     - history is append-only, one line per change, never rewritten;
     - notes are dated and linked with wiki-links so Obsidian's graph works. */

export const VAULT_DIR = process.env.JARVIS_VAULT_DIR || '/srv/jarvis/shared/vault';

const DIRS = ['tasks', 'sessions', 'projects', 'daily'];

function stamp(date = new Date()) {
  return date.toISOString();
}
function human(date = new Date()) {
  return date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
}
function dayKey(date = new Date()) {
  return date.toISOString().slice(0, 10);
}
export function slugify(value, max = 48) {
  return String(value || 'untitled')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max) || 'untitled';
}

export async function ensureVault() {
  for (const dir of DIRS) await fs.mkdir(path.join(VAULT_DIR, dir), { recursive: true });
  const readme = path.join(VAULT_DIR, 'README.md');
  try {
    await fs.access(readme);
  } catch {
    await fs.writeFile(readme, [
      '# JARVIS vault',
      '',
      'Durable memory for the JARVIS control plane. Plain markdown, Obsidian-compatible.',
      '',
      '- `tasks/` one note per task, history appended under the body',
      '- `sessions/` one note per session',
      '- `projects/` one page per project, linking its tasks and sessions',
      '- `daily/` one note per day, linking what happened',
      '',
      'Open this folder in Obsidian to read or edit it. The agent reads the same files.',
      ''
    ].join('\n'), 'utf8');
  }
}

function frontmatter(fields) {
  const lines = ['---'];
  for (const [key, value] of Object.entries(fields)) {
    if (value == null || value === '') continue;
    if (Array.isArray(value)) lines.push(`${key}: [${value.join(', ')}]`);
    else lines.push(`${key}: ${String(value).replace(/\n/g, ' ')}`);
  }
  lines.push('---');
  return lines.join('\n');
}

async function appendLine(file, line) {
  await fs.appendFile(file, line.endsWith('\n') ? line : line + '\n', 'utf8');
}

export function taskFile(id, title, created) {
  const day = (created ? new Date(created) : new Date()).toISOString().slice(0, 10);
  return path.join(VAULT_DIR, 'tasks', `${day}-${slugify(title)}-${slugify(id, 12)}.md`);
}

/* Create a task note. body is the owner's words, stored verbatim. */
export async function writeTask({ id, title, body, project, session, status = 'open', created, origin }) {
  await ensureVault();
  const file = taskFile(id, title, created);
  const createdIso = created ? new Date(created).toISOString() : stamp();
  const head = frontmatter({
    id,
    type: 'task',
    project: project || '',
    session: session || '',
    status,
    created: createdIso,
    updated: stamp(),
    tags: ['task', status, project].filter(Boolean),
  });
  const links = [
    project ? `Project: [[${project}]]` : 'Project: none',
    session ? `Session: [[${session}]]` : 'Session: none',
  ].join('  \n');
  const text = [
    head,
    '',
    `# ${title || 'Task'}`,
    '',
    links,
    '',
    '## Given',
    '',
    String(body || title || '').trim(),
    '',
    '## History',
    `- ${human()} · created as ${status}${origin ? ' · ' + origin : ''}`,
    ''
  ].join('\n');
  await fs.writeFile(file, text, 'utf8');
  await touchDaily(id, title, project, 'created');
  return file;
}

/* Append one history line. The body is never touched. */
export async function appendTaskHistory(id, { status, actor = 'JARVIS', reason = '' }) {
  await ensureVault();
  const found = await findTaskFile(id);
  if (!found) return null;
  await appendLine(found, `- ${human()} · ${status}${actor ? ' · ' + actor : ''}${reason ? ' · ' + reason : ''}`);
  const raw = await fs.readFile(found, 'utf8');
  const updated = raw.replace(/^status:.*$/m, `status: ${status}`).replace(/^updated:.*$/m, `updated: ${stamp()}`);
  await fs.writeFile(found, updated, 'utf8');
  return found;
}

async function findTaskFile(id) {
  const dir = path.join(VAULT_DIR, 'tasks');
  const files = await fs.readdir(dir).catch(() => []);
  const hit = files.find((f) => f.includes(slugify(id, 12)));
  return hit ? path.join(dir, hit) : null;
}

/* A session note: dated, belongs to a project or to none. */
export async function writeSession({ id, title, project, created }) {
  await ensureVault();
  const day = (created ? new Date(created) : new Date()).toISOString().slice(0, 10);
  const file = path.join(VAULT_DIR, 'sessions', `${day}-${slugify(title)}-${slugify(id, 12)}.md`);
  const head = frontmatter({
    id,
    type: 'session',
    project: project || '',
    status: 'live',
    created: created ? new Date(created).toISOString() : stamp(),
    updated: stamp(),
    tags: ['session', project].filter(Boolean),
  });
  await fs.writeFile(file, [head, '', `# ${title || 'Session'}`, '',
    project ? `Project: [[${project}]]` : 'Project: none', '',
    '## History', `- ${human()} · opened`, ''].join('\n'), 'utf8');
  return file;
}

async function touchDaily(id, title, project, verb) {
  const file = path.join(VAULT_DIR, 'daily', `${dayKey()}.md`);
  try {
    await fs.access(file);
  } catch {
    await fs.writeFile(file, ['---', `id: ${dayKey()}`, 'type: daily', `created: ${stamp()}`, 'tags: [daily]', '---', '', `# ${dayKey()}`, '', '## What happened', ''].join('\n'), 'utf8');
  }
  await appendLine(file, `- ${human()} · ${verb} [[${slugify(title)}]]${project ? ' in [[' + project + ']]' : ''}`);
}

/* Read tasks straight from the files: the vault is the truth at session start. */
export async function listTasks({ project, statuses } = {}) {
  await ensureVault();
  const dir = path.join(VAULT_DIR, 'tasks');
  const files = await fs.readdir(dir).catch(() => []);
  const wanted = statuses && statuses.length ? statuses : null;
  const out = [];
  for (const f of files) {
    if (!f.endsWith('.md')) continue;
    const raw = await fs.readFile(path.join(dir, f), 'utf8').catch(() => '');
    const fm = raw.split('---')[1] || '';
    const field = (k) => (fm.match(new RegExp(`^${k}:\\s*(.*)$`, 'm')) || [])[1] || '';
    const status = field('status');
    const proj = field('project');
    if (project && proj !== project) continue;
    if (wanted && !wanted.includes(status)) continue;
    const title = (raw.match(/^# (.*)$/m) || [])[1] || f;
    const given = (raw.split('## Given')[1] || '').split('## History')[0].trim();
    out.push({ file: path.join(dir, f), id: field('id'), title, project: proj, session: field('session'), status, created: field('created'), body: given });
  }
  out.sort((a, b) => String(b.created).localeCompare(String(a.created)));
  return out;
}

export async function vaultStats() {
  await ensureVault();
  const counts = {};
  for (const dir of DIRS) {
    const files = await fs.readdir(path.join(VAULT_DIR, dir)).catch(() => []);
    counts[dir] = files.filter((f) => f.endsWith('.md')).length;
  }
  return { dir: VAULT_DIR, counts };
}
