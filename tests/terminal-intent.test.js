import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyTerminalCommand, terminalConfirmTarget } from '../lib/terminal-intent.js';

const destructive = [
  ['rm -rf ~/Library/Caches/x', 'rm', 'delete', '~/Library/Caches/x'],
  ['ls; rm /Users/m/Library/Caches/a.tmp', 'rm', 'delete', '/Users/m/Library/Caches/a.tmp'],
  ['mv /Users/m/a /Users/m/b', 'mv', 'move', '/Users/m/a'],
  ['truncate -s 0 /Users/m/a.log', 'truncate', 'truncate', '/Users/m/a.log'],
  ['echo hi > /Users/m/a.txt', 'redirect_overwrite', 'overwrite', '/Users/m/a.txt'],
  ['echo hi > /Users/m/Library/Caches/x', 'redirect_overwrite', 'overwrite', '/Users/m/Library/Caches/x'],
  ['chmod 777 /Users/m/a', 'chmod', 'chmod', '/Users/m/a'],
  ['chown root /Users/m/a', 'chown', 'chown', '/Users/m/a'],
  ['kill 1234', 'kill', 'kill', null],
  ['pkill -f node', 'kill', 'kill', null],
  ['dd if=/dev/zero of=/Users/m/x', 'dd', 'dd', null],
  ['mkfs.ext4 /dev/disk2', 'mkfs', 'mkfs', null],
  ['shutdown -h now', 'power', 'power', null],
  ['sudo ls', 'sudo', 'sudo', null],
];

for (const [command, rule, kind, target] of destructive) {
  test('destructive: ' + command, () => {
    const result = classifyTerminalCommand(command);
    assert.equal(result.destructive, true);
    assert.equal(result.rule, rule);
    assert.equal(result.kind, kind);
    if (target) assert.ok(result.targets.includes(target), 'targets=' + JSON.stringify(result.targets));
  });
}

const benign = ['echo x > /tmp/scratch.sh', 'sw_vers', 'ls -la /Users/m', 'git status --short', 'echo hello', 'uname -a; pmset -g batt', 'node scripts/prove.mjs', 'cat /Users/m/a.log'];
for (const command of benign) {
  test('benign: ' + command, () => {
    const result = classifyTerminalCommand(command);
    assert.equal(result.destructive, false, JSON.stringify(result));
  });
}

test('confirm target carries the mac prefix', () => {
  assert.equal(terminalConfirmTarget('/Users/m/Library/Caches/x'), 'mac:/Users/m/Library/Caches/x');
});
