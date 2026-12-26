import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('index check detects stale content and duplicate skill ids without writing', t => {
  const root = mkdtempSync(join(tmpdir(), 'templates-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  copyFileSync(new URL('../packages/templates/generate-index.mjs', import.meta.url), join(root, 'generate-index.mjs'));
  const run = (...args) => spawnSync(process.execPath, ['generate-index.mjs', ...args], { cwd: root, encoding: 'utf8' });
  const create = (group, text) => {
    const dir = join(root, 'skills', group, 'example');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'SKILL.md'), text);
  };
  const content = '---\nname: example\ndescription: test\n---\nHello\n';
  create('one', content);
  assert.equal(run().status, 0);
  const index = () => readFileSync(join(root, 'skills/index.json'), 'utf8');
  const original = index();
  create('one', content.replaceAll('\n', '\r\n'));
  assert.equal(run('--check').status, 0);
  create('one', content + 'new text');
  const stale = run('--check');
  assert.equal(stale.status, 1);
  assert.match(stale.stderr, /stale/);
  create('two', content);
  assert.match(run('--check').stderr, /duplicate id example/);
  assert.equal(index(), original);
});

test('distributed skills and agents all have discoverable index entries and metadata', () => {
  for (const kind of ['skills', 'agents']) {
    const dir = 'packages/templates/' + kind;
    const items = JSON.parse(readFileSync(dir + '/index.json', 'utf8'));
    const files = items.map(item => item.path + (kind === 'skills' ? '/SKILL.md' : '.md'));
    const entries = readdirSync(dir, { recursive: true }).map(f => f.replaceAll('\\', '/'))
      .filter(f => kind === 'skills' ? f.endsWith('/SKILL.md') : f.endsWith('.md'));
    assert.deepEqual(files.sort(), entries.sort());
    for (const path of files) {
      const text = readFileSync(dir + '/' + path, 'utf8');
      const header = text.match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
      for (const field of ['name', 'description']) assert.match(header, new RegExp('^' + field + ':[ \\t]*\\S', 'm'), path);
    }
  }
});
