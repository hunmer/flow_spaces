import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

function fixture(t, files) {
  const cwd = mkdtempSync(join(tmpdir(), 'symbol-audit-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  assert.equal(spawnSync('git', ['init', '--quiet'], { cwd }).status, 0);
  mkdirSync(join(cwd, 'src'));
  for (const [path, source] of Object.entries(files)) writeFileSync(join(cwd, path), source);
  const script = fileURLToPath(new URL('./symbol-audit.mjs', import.meta.url));
  return (status, ...args) => {
    const result = spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
    assert.equal(result.status, status, result.stderr || result.stdout);
    return JSON.parse(result.stdout);
  };
}

test('counts implementations across packages, excluding overloads, comments and longer names', t => {
  const audit = fixture(t, {
    'src/api.ts': 'function walk(n: number): void;\r\nfunction walk(n: number) { walkMore(); }',
    'other.tsx': '/* function walk() {} */\nconst walk = () => <main/>;',
    'helper.js': 'const walk = function walk() {}',
  });
  const all = audit(1, 'walk', '--definitions=1');
  assert.deepEqual(all.definitions, ['helper.js:1:7', 'other.tsx:2:7', 'src/api.ts:2:10']);
  assert.deepEqual(all.mentions, ['helper.js:1:23', 'other.tsx:1:13', 'src/api.ts:1:10']);
  assert.deepEqual(audit(0, 'walk', 'src', '--definitions=1').definitions, ['api.ts:2:10']);
});

test('absence fails on dynamic strings and docs, respects ignored files and identifier boundaries', t => {
  const audit = fixture(t, {
    'src/a.ts': 'const $runMore = 1, _$run = 2;',
    'consumer.js': "invoke('$run')",
    'readme.md': 'Use $run',
    '.gitignore': 'generated.ts',
    'generated.ts': 'function $run() {}',
  });
  assert.deepEqual(audit(1, '$run', '--absent'), {
    definitions: [], mentions: ['consumer.js:1:9', 'readme.md:1:5'],
  });
  assert.deepEqual(audit(0, '$run', 'src', '--absent'), { definitions: [], mentions: [] });
});
