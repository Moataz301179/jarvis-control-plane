import fs from 'node:fs/promises';
import path from 'node:path';

/* Teaching topics are vault files, one per topic, six fixed sections.
   Progress lives in the frontmatter so a topic can be resumed on the step
   he was on. Nothing here writes the body: the lesson text is his to edit. */

export const TEACHING_DIR = process.env.JARVIS_TEACHING_DIR || '/srv/jarvis/shared/vault/teaching';
export const STEPS = 6;

function parse(raw) {
  const parts = raw.split('---');
  const fm = parts[1] || '';
  const field = (k) => {
    const m = fm.match(new RegExp('^' + k + ':\\s*(.*)$', 'm'));
    return m ? m[1].trim() : '';
  };
  const list = (k) => {
    const v = field(k);
    if (!v || v === '[]') return [];
    return v.replace(/^\[|\]$/g, '').split(',').map((x) => x.trim()).filter(Boolean);
  };
  const body = parts.slice(2).join('---').trim();
  const section = (n) => {
    const m = body.match(new RegExp('^## ' + n + '\\. ([^\\n]*)\\n([\\s\\S]*?)(?=^## |\\Z)', 'm'));
    return m ? { title: m[1].trim(), text: m[2].trim() } : null;
  };
  return {
    id: field('id').replace(/^teaching-/, ''),
    title: field('title'),
    dualUse: field('dual_use') === 'true',
    prereq: field('prereq') === 'none' ? '' : field('prereq'),
    currentStep: Number(field('current_step') || 1),
    completed: list('completed'),
    answers: list('answers'),
    updated: field('updated'),
    steps: [1, 2, 3, 4, 5, 6].map((n) => Object.assign({ step: n }, section(n) || { title: '', text: '' }))
  };
}

export async function listTopics() {
  const files = await fs.readdir(TEACHING_DIR).catch(() => []);
  const out = [];
  for (const f of files) {
    if (!f.endsWith('.md') || f.toLowerCase() === 'readme.md') continue;
    const raw = await fs.readFile(path.join(TEACHING_DIR, f), 'utf8').catch(() => '');
    if (!raw) continue;
    const t = parse(raw);
    out.push({ id: t.id, title: t.title, dualUse: t.dualUse, prereq: t.prereq, currentStep: t.currentStep, completed: t.completed.length, totalSteps: STEPS, updated: t.updated });
  }
  out.sort((a, b) => (a.prereq ? 1 : 0) - (b.prereq ? 1 : 0) || a.title.localeCompare(b.title));
  return out;
}

export async function getTopic(id) {
  const safe = String(id || '').replace(/[^a-z0-9_-]/gi, '');
  if (!safe) return null;
  const file = path.join(TEACHING_DIR, `${safe}.md`);
  const raw = await fs.readFile(file, 'utf8').catch(() => null);
  if (!raw) return null;
  return Object.assign({ file }, parse(raw));
}

/* Advance, or record a checkpoint answer. The gate is enforced by the caller:
   a step only moves forward when the answer passed. */
export async function setProgress(id, { step, completed, answer, passed } = {}) {
  const topic = await getTopic(id);
  if (!topic) return null;
  let raw = await fs.readFile(topic.file, 'utf8');
  const nextCompleted = Array.isArray(completed) ? completed.slice() : topic.completed.slice();
  let nextStep = topic.currentStep;
  if (passed && Number(step) && !nextCompleted.includes(String(step))) nextCompleted.push(String(step));
  if (passed && Number(step)) nextStep = Math.min(STEPS, Math.max(topic.currentStep, Number(step) + 1));
  if (Number(step) && !passed) nextStep = Math.min(nextStep, Number(step));
  const answers = topic.answers.slice();
  if (answer) answers.push(`${new Date().toISOString().slice(0, 10)} step${step || topic.currentStep}: ${String(answer).replace(/\s+/g, ' ').slice(0, 200)}`);
  const stamp = new Date().toISOString();
  const set = (key, value) => {
    const re = new RegExp('^' + key + ':.*$', 'm');
    raw = re.test(raw) ? raw.replace(re, `${key}: ${value}`) : raw.replace(/^---$/m, `${key}: ${value}\n---`);
  };
  set('current_step', String(nextStep));
  set('completed', `[${nextCompleted.join(', ')}]`);
  set('answers', `[${answers.map((a) => a.replace(/[\[\]]/g, '')).join(', ')}]`);
  set('updated', stamp);
  raw = raw.replace(/^## History$/m, '## History') + `\n- ${stamp} · step ${step || topic.currentStep} ${passed ? 'passed' : 'attempted'}${answer ? ' · answer recorded' : ''}`;
  await fs.writeFile(topic.file, raw, 'utf8');
  return getTopic(id);
}
