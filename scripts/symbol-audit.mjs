import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const ts = createRequire(new URL('../apps/web/package.json', import.meta.url))('typescript');
const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { definitions: { type: 'string' }, absent: { type: 'boolean' } },
});
const [name, dir = '.'] = positionals;
if (!name || !ts.isIdentifierText(name, ts.ScriptTarget.Latest) || positionals.length > 2 ||
    (values.definitions !== undefined && (values.absent || !/^\d+$/.test(values.definitions)))) {
  console.error('Usage: node scripts/symbol-audit.mjs <name> [dir] [--definitions=N | --absent]');
  process.exit(2);
}

// Include untracked work and textual references (e.g. registration by string).
const search = spawnSync('git', ['grep', '--untracked', '-IlzF', '-e', name], { cwd: dir, encoding: 'utf8' });
if (search.error) throw search.error;
if (search.status !== 0 && search.status !== 1) throw new Error(search.stderr);

function functionOffsets(file, source) {
  const offsets = new Set();
  if (!/\.[cm]?[jt]sx?$/i.test(file)) return offsets;
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest);
  const seen = new Set(); // const f = function f() {} has one implementation.
  function visit(node) {
    if (node.name?.text === name) {
      const fn = ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node)
        ? node.initializer && ts.skipOuterExpressions(node.initializer) : node;
      if (fn && ts.isFunctionLike(fn) && fn.body && !seen.has(fn)) {
        seen.add(fn);
        offsets.add(node.name.getStart(tree) + Number(ts.isStringLiteralLike(node.name)));
      }
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return offsets;
}

const boundary = String.raw`[\p{ID_Continue}$\u200C\u200D]`;
const exact = new RegExp(`(?<!${boundary})${name.replaceAll('$', '\\$')}(?!${boundary})`, 'gu');
const definitions = [], mentions = [];
for (const file of search.stdout.split('\0').filter(Boolean).sort()) {
  const source = readFileSync(join(dir, file), 'utf8');
  const offsets = functionOffsets(file, source);
  const lines = ts.computeLineStarts(source);
  for (const match of source.matchAll(exact)) {
    const { line, character } = ts.computeLineAndCharacterOfPosition(lines, match.index);
    const hits = offsets.has(match.index) ? definitions : mentions;
    hits.push(`${file}:${line + 1}:${character + 1}`);
  }
}
console.log(JSON.stringify({ definitions, mentions }, null, 2));
if (values.absent && definitions.length + mentions.length > 0) process.exitCode = 1;
if (values.definitions !== undefined && definitions.length !== Number(values.definitions)) process.exitCode = 1;
