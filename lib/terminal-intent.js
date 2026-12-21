// Classifies a shell command before it reaches the Mac. Destructive intents must be
// confirmed against an exact resolved target; everything else runs as before.
const RULES = [
  { id: 'rm', kind: 'delete', re: /(?:^|[;&|]\s*)rm\s+([^;&|]*)/ },
  { id: 'mv', kind: 'move', re: /(?:^|[;&|]\s*)mv\s+([^;&|]*)/ },
  { id: 'truncate', kind: 'truncate', re: /(?:^|[;&|]\s*)truncate\s+([^;&|]*)/ },
  { id: 'redirect_overwrite', kind: 'overwrite', re: /(?:^|[^0-9&])>(?!>)\s*([^\s;&|]+)/ },
  { id: 'chmod', kind: 'chmod', re: /(?:^|[;&|]\s*)chmod\s+([^;&|]*)/ },
  { id: 'chown', kind: 'chown', re: /(?:^|[;&|]\s*)chown\s+([^;&|]*)/ },
  { id: 'kill', kind: 'kill', re: /(?:^|[;&|]\s*)(?:kill|pkill|killall)\s+([^;&|]*)/ },
  { id: 'dd', kind: 'dd', re: /(?:^|[;&|]\s*)dd\s+([^;&|]*)/ },
  { id: 'mkfs', kind: 'mkfs', re: /\bmkfs(?:\.|\s)/ },
  { id: 'power', kind: 'power', re: /\b(?:shutdown|reboot|halt|poweroff)\b/ },
  { id: 'sudo', kind: 'sudo', re: /(?:^|[;&|]\s*)sudo\s+([^;&|]*)/ },
];

function pathTokens(rest) {
  return String(rest || '')
    .trim()
    .split(/\s+/)
    .filter((token) => token && !token.startsWith('-'))
    .filter((token) => token.includes('/') || token.startsWith('.') || token.startsWith('~') || token === '*');
}

export function classifyTerminalCommand(command) {
  const value = String(command || '');
  for (const rule of RULES) {
    const match = value.match(rule.re);
    if (!match) continue;
    const targets = pathTokens(match[1]);
    if (rule.id === 'redirect_overwrite' && targets.length && targets.every((t) => t.startsWith('/tmp/'))) continue;
    return {
      destructive: true,
      rule: rule.id,
      kind: rule.kind,
      targets,
      matched: String(match[0]).trim().slice(0, 200),
    };
  }
  return { destructive: false, rule: null, kind: null, targets: [], matched: null };
}

export function terminalConfirmTarget(target) {
  return 'mac:' + String(target || '');
}
