import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, relative, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { buildSync } from 'esbuild';

const ts = createRequire(new URL('../apps/web/package.json', import.meta.url))('typescript');
const read = file => readFileSync(file, 'utf8');
const files = dir => readdirSync(dir, { recursive: true }).filter(f => /\.tsx?$/.test(f)).map(f => dir + '/' + f);
const imports = file => ts.preProcessFile(read(file), true, true).importedFiles.map(entry => entry.fileName);

test('package dependencies and source imports respect workspace boundaries', () => {
  const layers = {
    'packages/shared': [], 'packages/sdk': ['@flow-spaces/shared'],
    'packages/server': ['@flow-spaces/shared'], 'apps/web': ['@flow-spaces/shared', '@flow-spaces/sdk'],
  };
  for (const [dir, allowed] of Object.entries(layers)) {
    const pkg = JSON.parse(read(dir + '/package.json'));
    const dependencies = Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies, ...pkg.peerDependencies });
    const closed = dir === 'packages/shared' || dir === 'packages/sdk';
    const check = (name, from) => {
      if (closed || name.startsWith('@flow-spaces/')) assert.ok(allowed.includes(name), from + ' → ' + name);
    };
    for (const name of dependencies) check(name, dir);
    for (const file of files(dir + '/src')) {
      for (const name of imports(file)) {
        if (name.startsWith('.')) {
          const target = relative(dir, resolve(dirname(file), name));
          assert.ok(target !== '..' && !target.startsWith('..' + sep), file + ' → ' + name);
        } else check(name, file);
      }
    }
  }
});

test('developer guides still point to real sources, examples and tests', () => {
  const docs = readdirSync('docs', { recursive: true }).filter(f => f.endsWith('.md'));
  for (const file of ['README.md', 'packages/sdk/demo/README.md', ...docs.map(f => 'docs/' + f)]) {
    for (const [, href] of read(file).matchAll(/\]\(([^\s)]+)\)/g)) {
      if (/^(?:[a-z]+:|#|\/)/i.test(href)) continue;
      const path = decodeURIComponent(href.split(/[?#]/)[0]);
      assert.ok(existsSync(resolve(dirname(file), path)), file + ' → ' + href);
    }
  }
});

test('shared domains are kebab-case and re-exported through both public barrels', () => {
  const root = 'packages/shared/src/';
  for (const [dir, expected] of [['', ['types/index.ts']], ['types/', readdirSync(root + 'types')]]) {
    const tree = ts.createSourceFile('index.ts', read(root + dir + 'index.ts'), ts.ScriptTarget.Latest);
    const stars = tree.statements.filter(s => ts.isExportDeclaration(s) && !s.exportClause && !s.isTypeOnly)
      .map(s => s.moduleSpecifier.text);
    for (const name of expected.filter(f => f.endsWith('.ts') && f !== 'index.ts')) {
      if (dir) assert.match(name, /^[a-z][a-z0-9]*(-[a-z0-9]+)*\.ts$/);
      assert.ok(stars.includes('./' + name.replace(/\.ts$/, '.js')), dir + name + ' missing from index.ts');
    }
  }
});

test('SDK demos can load the built SDK in browsers without an import map', () => {
  const { metafile } = buildSync({
    entryPoints: ['packages/sdk/dist/index.js'], bundle: true, write: false, metafile: true,
    packages: 'external', platform: 'browser', format: 'esm',
  });
  for (const [file, input] of Object.entries(metafile.inputs)) {
    for (const dep of input.imports) assert.ok(!dep.external, file + ' → ' + dep.path);
  }
});

test('runtime data stays untracked and external stores stay outside templates', () => {
  const git = args => execFileSync('git', args, { encoding: 'utf8' });
  const excluded = ['packages/server/.env', 'packages/server/flow-spaces-data/auth.json',
    'packages/server/public/uploads/asset', 'packages/logs/server.log'];
  assert.deepEqual(git(['check-ignore', '--no-index', ...excluded]).trim().split(/\r?\n/), excluded);
  assert.equal(git(['ls-files', '--', 'packages/server/.env', 'packages/server/flow-spaces-data',
    'packages/server/public/uploads', 'packages/logs']), '');
  const entries = readdirSync('packages/templates');
  for (const name of ['plugins', 'workflows', 'mini-app', 'mini-apps']) assert.ok(!entries.includes(name), name);
});

test('locale entry points actually expose all JSON namespaces with their original content', async () => {
  for (const lang of ['en', 'zh']) {
    const dir = 'apps/web/src/locales/' + lang;
    const { outputFiles } = buildSync({
      entryPoints: [dir + '/index.ts'], bundle: true, write: false, format: 'esm',
      logOverride: { 'duplicate-object-key': 'error' },
    });
    const { default: messages } = await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
    const json = readdirSync(dir).filter(name => name.endsWith('.json'));
    assert.deepEqual(Object.keys(messages).sort(), json.map(name => name.slice(0, -5)).sort());
    for (const name of json) assert.deepEqual(messages[name.slice(0, -5)], JSON.parse(read(dir + '/' + name)));
  }
});
