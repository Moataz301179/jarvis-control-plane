import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

export const DELETE_ALLOW_ROOTS = [
  path.join(os.homedir(), 'Library', 'Caches'),
  path.join(os.homedir(), 'Library', 'Developer', 'Xcode', 'DerivedData'),
  path.join(os.homedir(), '.npm'),
  path.join(os.homedir(), 'Library', 'pnpm'),
  path.join(os.homedir(), '.local', 'share', 'pnpm', 'store'),
  path.join(os.homedir(), 'Library', 'Logs'),
];

const DOWNLOADS = path.join(os.homedir(), 'Downloads');

const PROTECTED_ROOTS = [
  { name: 'Pictures', root: path.join(os.homedir(), 'Pictures') },
  { name: 'Archives', root: path.join(os.homedir(), 'Archives') },
  { name: 'Documents', root: path.join(os.homedir(), 'Documents') },
  { name: 'Desktop', root: path.join(os.homedir(), 'Desktop') },
];

const NAMED_BLOCKS = [
  { name: 'Cursor', root: path.join(os.homedir(), '.cursor') },
  { name: 'Cursor', root: path.join(os.homedir(), 'Library', 'Application Support', 'Cursor') },
  { name: 'Cursor', root: path.join(os.homedir(), 'Library', 'Caches', 'Cursor') },
  { name: 'Android SDK', root: path.join(os.homedir(), 'Library', 'Android', 'sdk') },
  { name: 'Android SDK', root: path.join(os.homedir(), 'Android', 'Sdk') },
  { name: 'Android SDK', root: path.join(os.homedir(), '.android') },
  { name: 'Steam', root: path.join(os.homedir(), 'Library', 'Application Support', 'Steam') },
  { name: 'Steam', root: path.join(os.homedir(), '.steam') },
  { name: 'Steam', root: path.join(os.homedir(), 'Steam') },
];

function isUnder(root, target) {
  const r = path.resolve(root);
  const t = path.resolve(target);
  return t === r || t.startsWith(r + path.sep);
}

function sameOrUnder(root, target) {
  return isUnder(root, target);
}

async function rejectSymlinkComponents(absolute) {
  const root = path.parse(absolute).root;
  let current = root;
  for (const part of absolute.split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink()) throw new Error(`refused: symlink path component (${current})`);
    } catch (error) {
      if (error && error.code === 'ENOENT') break;
      throw error;
    }
  }
}

async function gitCheckoutViolation(resolved, stopAt = os.homedir()) {
  let current = resolved;
  const stop = stopAt ? path.resolve(stopAt) : null;
  for (;;) {
    try {
      await fs.lstat(path.join(current, '.git'));
      return `refused: git checkout path (${resolved})`;
    } catch {}
    if (current === stop || current === path.parse(current).root) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return null;
}

export async function resolveDeleteTarget(rawPath, { host = 'mac', now = Date.now() } = {}) {
  if (String(host || 'mac') !== 'mac') return { ok: false, reason: 'refused: delete path only supports host mac' };
  if (typeof rawPath !== 'string' || !rawPath.trim()) return { ok: false, reason: 'missing path' };

  const expanded = rawPath.startsWith('~/') ? path.join(os.homedir(), rawPath.slice(2)) : rawPath;
  const absolute = path.resolve(expanded);

  try {
    await rejectSymlinkComponents(absolute);
  } catch (error) {
    return { ok: false, reason: String(error && error.message || error) };
  }

  let lst;
  try {
    lst = await fs.lstat(absolute);
  } catch {
    return { ok: false, reason: `path does not exist: ${absolute}` };
  }
  if (lst.isSymbolicLink()) return { ok: false, reason: `refused: symlink target not allowed (${absolute})` };

  let resolved;
  try {
    resolved = await fs.realpath(absolute);
  } catch (error) {
    return { ok: false, reason: `realpath failed: ${String(error && error.message || error)}` };
  }
  let rst;
  try {
    rst = await fs.lstat(resolved);
  } catch {
    return { ok: false, reason: `resolved path missing: ${resolved}` };
  }
  if (rst.isSymbolicLink()) return { ok: false, reason: `refused: resolved path is symlink (${resolved})` };

  for (const blocked of NAMED_BLOCKS) {
    if (sameOrUnder(blocked.root, resolved)) return { ok: false, reason: `refused: ${blocked.name} path (${resolved})` };
  }
  for (const protectedRoot of PROTECTED_ROOTS) {
    if (sameOrUnder(protectedRoot.root, resolved)) return { ok: false, reason: `refused: protected ${protectedRoot.name} path (${resolved})` };
  }
  const inAllowed = DELETE_ALLOW_ROOTS.some((root) => sameOrUnder(root, resolved));
  const inDownloads = sameOrUnder(DOWNLOADS, resolved);
  if (!inAllowed && !inDownloads) return { ok: false, reason: `refused: outside allowlist (${resolved})` };

  if (inDownloads && !inAllowed) {
    const ext = path.extname(resolved).toLowerCase();
    if (!['.dmg', '.zip'].includes(ext)) return { ok: false, reason: `refused: Downloads deletes only for .dmg/.zip (${resolved})` };
    if (!rst.isFile()) return { ok: false, reason: `refused: Downloads target must be a file (${resolved})` };
    if (now - rst.mtimeMs < 30 * 24 * 60 * 60 * 1000) return { ok: false, reason: `refused: Downloads .dmg/.zip must be older than 30 days (${resolved})` };
  }

  const roots = inDownloads && !inAllowed ? [DOWNLOADS] : DELETE_ALLOW_ROOTS.filter((root) => sameOrUnder(root, resolved));
  let contained = false;
  for (const root of roots) {
    try {
      const realRoot = await fs.realpath(root);
      if (isUnder(realRoot, resolved)) {
        contained = true;
        break;
      }
    } catch {}
  }
  if (!contained) return { ok: false, reason: `refused: resolved path escapes allowlisted root (${resolved})` };

  const matchedRoot = roots.find((root) => sameOrUnder(root, resolved)) || null;
  const gitViolation = await gitCheckoutViolation(resolved, matchedRoot);
  if (gitViolation) return { ok: false, reason: gitViolation };

  return { ok: true, host: 'mac', resolved_target: resolved, stat: { isFile: rst.isFile(), isDirectory: rst.isDirectory(), size: rst.size } };
}

export function makeDeleteConfirmation({ host = 'mac', resolvedTarget } = {}) {
  return `${host}:${resolvedTarget}`;
}

export async function measurePathBytes(target) {
  const stat = await fs.lstat(target);
  if (!stat.isDirectory()) return stat.size || 0;
  let total = 0;
  for (const entry of await fs.readdir(target, { withFileTypes: true })) {
    const full = path.join(target, entry.name);
    try {
      if (entry.isSymbolicLink()) total += (await fs.lstat(full)).size || 0;
      else if (entry.isFile()) total += (await fs.stat(full)).size || 0;
      else if (entry.isDirectory()) total += await measurePathBytes(full);
    } catch {}
  }
  return total;
}

export async function deleteAllowedTarget(resolvedTarget) {
  const bytesFreed = await measurePathBytes(resolvedTarget);
  await fs.rm(resolvedTarget, { recursive: true, force: false });
  let existsAfter = true;
  try {
    await fs.access(resolvedTarget);
  } catch {
    existsAfter = false;
  }
  return {
    ok: !existsAfter,
    host: 'mac',
    resolved_target: resolvedTarget,
    removed_paths: [resolvedTarget],
    bytes_freed: bytesFreed,
    exit_code: existsAfter ? 1 : 0,
  };
}
