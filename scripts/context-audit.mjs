import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { buildSync } from 'esbuild';
import { getEncoding } from 'js-tiktoken';

const { values: { base, files } } = parseArgs({ options: {
  base: { type: 'string' }, files: { type: 'boolean' },
} });
const encoding = getEncoding('o200k_base');
const git = (args, input) => execFileSync('git', args, { input, maxBuffer: 64 * 1024 * 1024 });
const count = text => encoding.encode(text, [], []).length;

// Replay only repo-owned files. No user/global instructions or machine-specific paths.
const loader = buildSync({
  entryPoints: ['packages/server/src/services/persistent-agent-context.ts'],
  bundle: true, write: false, platform: 'node', format: 'esm',
});
const { buildPersistentAgentContext } = await import('data:text/javascript;base64,' +
  Buffer.from(loader.outputFiles[0].contents).toString('base64'));

function measureLoaded(instructions) {
  const root = mkdtempSync(join(tmpdir(), 'context-audit-'));
  const previous = process.env.FLOW_SPACES_DATA_DIR;
  process.env.FLOW_SPACES_DATA_DIR = join(root, 'empty-global');
  try {
    for (const [file, text] of instructions) {
      const path = join(root, file);
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    }
    const dirs = ['.', 'apps/web', 'packages/sdk', 'packages/server', 'packages/shared', 'packages/templates'];
    return Object.fromEntries(dirs.map(dir => {
      const options = { workspaceId: 'audit', boundDirs: [root], workingDir: join(root, dir) };
      // Parent labels contain absolute paths. Normalize those labels across machines.
      const prompt = buildPersistentAgentContext(options).replace(/^--- .* ---$/gm,
        label => label.replace(root, '<repo>').replaceAll('\\', '/'));
      return [dir, count(prompt)];
    }));
  } finally {
    if (previous === undefined) delete process.env.FLOW_SPACES_DATA_DIR;
    else process.env.FLOW_SPACES_DATA_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  }
}

// Categories are disjoint. Count each file once, never treat the entire repo as a prompt.
function classify(path) {
  if (/(^|\/)\.cursor\/rules\/|(^|\/)\.cursorrules$/i.test(path)) return 'cursor';
  if (!/\.(?:md|mdc|markdown|mdx)$/i.test(path)) return;
  if (/^packages\/templates\/(agents|skills|output-styles|prompt)\//.test(path)) return 'store';
  if (/(^|\/)AGENTS(?:\.override)?\.md$/i.test(path)) return 'agents';
  if (/(^|\/)CLAUDE(?:\.local)?\.md$/i.test(path)) return 'claude';
  if (/(^|\/)skills?\/|(^|\/)SKILL\.md$/i.test(path)) return 'skill';
  if (/(^|\/)\.?claude\//i.test(path)) return 'reference';
  if (/^docs\/(?:workflow\/|miniapp\/|agent-tools-mcp\.md)/.test(path)) return 'spec';
  if (/(^|\/)README\.md$|^docs\/docker-deployment\.md$/i.test(path)) return 'guide';
  return 'other';
}

// Read Git blobs in one subprocess. Sizes are bytes, including for Chinese content.
function snapshot(ref) {
  const tree = ref && git(['rev-parse', '--verify', '--end-of-options', ref + '^{tree}']).toString().trim();
  const paths = git(tree ? ['ls-tree', '-r', '-z', '--name-only', tree] :
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard']).toString().split('\0')
    .filter(p => classify(p) && (tree || existsSync(p)));
  const data = tree && git(['cat-file', '--batch'], paths.map(p => tree + ':' + p + '\n').join(''));
  let start = 0;
  const instructions = new Map();
  const tokens = new Map(paths.map(path => {
    let bytes;
    if (data) {
      const end = data.indexOf(10, start);
      const header = data.toString('utf8', start, end).match(/ blob (\d+)$/);
      if (!header) throw Error('Missing text blob: ' + path);
      start = end + 1;
      bytes = data.subarray(start, start + Number(header[1]));
      start += bytes.length + 1;
    } else bytes = readFileSync(path);
    const text = bytes.toString('utf8').replaceAll('\r\n', '\n');
    if (['agents', 'claude'].includes(classify(path))) instructions.set(path, text);
    return [path, count(text)];
  }));
  return { tokens, loaded: measureLoaded(instructions) };
}

const { tokens: before, loaded: baseLoaded } = base ? snapshot(base) : { tokens: new Map() };
const { tokens: after, loaded } = snapshot();
const groups = { cursor: { files: 0, tokens: 0, baseFiles: 0, baseTokens: 0 } };
const rows = [];
for (const path of [...new Set([...before.keys(), ...after.keys()])].sort()) {
  const group = classify(path);
  const row = groups[group] ??= { files: 0, tokens: 0, baseFiles: 0, baseTokens: 0 };
  row.files += Number(after.has(path));
  row.tokens += after.get(path) ?? 0;
  row.baseFiles += Number(before.has(path));
  row.baseTokens += before.get(path) ?? 0;
  if (files) rows.push({ path, group, tokens: after.get(path), baseTokens: before.get(path) });
}
console.log(JSON.stringify({ encoding: 'o200k_base', base, baseLoaded, loaded, groups, files: files ? rows : undefined }, null, 2));
