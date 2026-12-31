import test from 'node:test';
import type { MiniAppInstallProgress } from '../src/services/mini-apps.js';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('store installs runtime files by default, adds development on request, and resumes incrementally', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'mini-app-store-install-'));
  const previousDataDir = process.env.FLOW_SPACES_DATA_DIR;
  process.env.FLOW_SPACES_DATA_DIR = dataDir;
  const originalFetch = globalThis.fetch;
  try {
    const { installFromStore, store } = await import('../src/services/mini-apps.js');
    const runtimePath = 'src/vendor/editor/dist/index.html';
    const sourcePath = 'src/vendor/editor/src/main.ts';
    const configPath = 'src/vendor/editor/package.json';
    const contents = new Map([
      [runtimePath, '<html>built</html>'],
      [sourcePath, 'console.log("source")'],
      [configPath, '{"scripts":{"build":"vite build"}}'],
    ]);
    const entry = (path: string) => ({ path, md5: createHash('md5').update(contents.get(path)!).digest('hex') });
    const requested: string[] = [];
    globalThis.fetch = (async (url: string | URL | Request) => {
      const path = String(url).replace('https://store.example/app/', '');
      requested.push(path);
      assert.ok(contents.has(path), `unexpected download: ${path}`);
      return new Response(contents.get(path));
    }) as typeof fetch;
    const input = {
      id: 'test-development', baseUrl: 'https://store.example/app',
      storeUrl: 'https://store.example/app/app.json', storeChecksum: 'a'.repeat(32),
      manifest: { name: 'test-development', type: 'html' as const, mainFile: 'index.html' },
      // 模拟旧 files 中仍有源码，development 仍须仅在明确选择后下载。
      files: [entry(runtimePath), entry(sourcePath)],
      development: [entry(sourcePath), entry(configPath), { path: '../escape.ts', md5: '0'.repeat(32) }],
    };
    const regular = await installFromStore(input);
    assert.equal(regular.downloaded, 1);
    assert.deepEqual(requested, [runtimePath]);
    const root = store.getProjectDir(regular.project.id);
    assert.equal(existsSync(join(root, sourcePath)), false);
    requested.length = 0;
    const developmentProgress: MiniAppInstallProgress[] = [];
    const development = await installFromStore({ ...input, installDevelopment: true }, update => developmentProgress.push(update));
    assert.deepEqual(developmentProgress.map(update => update.completed), [0, 1, 2, 3]);
    assert.ok(developmentProgress.every(update => update.total === 3 && update.installDevelopment));
    assert.equal(developmentProgress.at(-1)?.skipped, 1);
    assert.equal(developmentProgress.at(-1)?.downloaded, 2);
    assert.equal(development.downloaded, 2);
    assert.equal(development.skipped, 1);
    assert.deepEqual(requested, [sourcePath, configPath]);
    assert.equal(readFileSync(join(root, sourcePath), 'utf8'), contents.get(sourcePath));
    requested.length = 0;
    const repeated = await installFromStore({ ...input, installDevelopment: true });
    assert.equal(repeated.downloaded, 0);
    assert.equal(repeated.skipped, 3);
    assert.deepEqual(requested, []);
    assert.equal(repeated.project.storeDevelopment, true);
    assert.equal(repeated.project.storeChecksum, input.storeChecksum);
    // 后续更新不传模式时继续下载开发源码。
    contents.set(sourcePath, 'console.log("updated source")');
    const sourceUpdate = await installFromStore({ ...input, development: [entry(sourcePath), entry(configPath)] });
    assert.equal(sourceUpdate.downloaded, 1);
    assert.equal(sourceUpdate.project.storeDevelopment, true);
    // 服务重启重建索引后来源、MD5、开发模式仍存在。
    const rebuilt = store.rebuildIndex().find(project => project.id === input.id)!;
    assert.equal(rebuilt.storeUrl, input.storeUrl);
    assert.equal(rebuilt.storeChecksum, input.storeChecksum);
    assert.equal(rebuilt.storeDevelopment, true);
    // 下载失败不能提交新 checksum，下一次检查仍应提示更新。
    await assert.rejects(installFromStore({
      ...input, storeChecksum: 'b'.repeat(32),
      files: [{ path: runtimePath, md5: '0'.repeat(32) }],
    }), /checksum mismatch/);
    assert.equal(store.getProject(input.id)?.storeChecksum, input.storeChecksum);
    // 没有 development 的旧应用继续按原清单安装。
    const legacy = await installFromStore({ ...input, id: 'test-legacy', manifest: { ...input.manifest, name: 'test-legacy' }, files: [entry(runtimePath), entry(sourcePath)], development: undefined });
    assert.equal(legacy.downloaded, 2);

    // 同时发布源码和根目录 dist，未声明 development 的应用也可安装开发版。
    const bundle = 'dist/index.cjs';
    const css = 'dist/index.css';
    const main = 'src/index.jsx';
    const helper = 'src/components/helper.js';
    const api = 'src/api.js';
    const background = 'src/background.js';
    const apiHelper = 'src/utils/api-helper.js';
    const asset = 'src/assets/logo.svg';
    contents.set(bundle, 'module.exports.default = () => null');
    contents.set(css, '.app {}');
    contents.set(main, 'export default () => null');
    contents.set(helper, 'export const value = 1');
    contents.set(api, 'import { value } from "./utils/api-helper.js";\nexport default { value };');
    contents.set(apiHelper, 'export const value = 42');
    contents.set(background, 'export default () => null');
    contents.set(asset, '<svg/>');
    const reactInput = {
      id: 'test-bundle', baseUrl: input.baseUrl,
      manifest: { name: 'test-bundle', type: 'react' as const, mainFile: 'index.jsx' },
      files: [bundle, css, main, helper, api, apiHelper, background, asset, runtimePath].map(entry),
    };

    requested.length = 0;
    const release = await installFromStore(reactInput);
    assert.deepEqual(requested.sort(), [bundle, css, api, apiHelper, background, asset, runtimePath].sort());
    assert.equal(release.project.storeDist, true);
    assert.equal(existsSync(join(store.getProjectDir(release.project.id), main)), false);
    assert.deepEqual(store.readDistBundle(release.project.id), { code: contents.get(bundle), css: contents.get(css) });
    assert.equal(store.rebuildIndex().find(project => project.id === release.project.id)?.storeDist, true);

    requested.length = 0;
    const reactDevelopment = await installFromStore({ ...reactInput, installDevelopment: true });
    assert.deepEqual(requested.sort(), [main, helper].sort());
    assert.equal(reactDevelopment.project.storeDist, false);
    assert.equal(reactDevelopment.project.storeDevelopment, true);

    contents.set(main, 'export default () => "new source"');
    const updatedReactInput = { ...reactInput, files: reactInput.files.map(file => entry(file.path)) };
    const sourceOnly = await installFromStore({
      ...updatedReactInput,
      id: 'test-source-only',
      manifest: { ...reactInput.manifest, name: 'test-source-only' },
      files: [entry(main)],
    });
    assert.equal(sourceOnly.project.storeDist, false);
    assert.equal(sourceOnly.downloaded, 1);

    requested.length = 0;
    const switchedToRelease = await installFromStore({ ...updatedReactInput, installDevelopment: false });
    assert.deepEqual(requested, []);
    assert.equal(switchedToRelease.project.storeDevelopment, false);
    assert.equal(switchedToRelease.project.storeDist, true);
  } finally {
    globalThis.fetch = originalFetch;
    if (previousDataDir === undefined) delete process.env.FLOW_SPACES_DATA_DIR;
    else process.env.FLOW_SPACES_DATA_DIR = previousDataDir;
    rmSync(dataDir, { recursive: true, force: true });
  }
});

test('updating a store app restores declared builtin tools and workflows without granting new third-party plugins', async t => {
  const root = mkdtempSync(join(tmpdir(), 'mini-app-dependencies-'));
  const prev = process.env.FLOW_SPACES_MINI_APPS_DIR;
  process.env.FLOW_SPACES_MINI_APPS_DIR = root;
  t.after(() => {
    if (prev === undefined) delete process.env.FLOW_SPACES_MINI_APPS_DIR;
    else process.env.FLOW_SPACES_MINI_APPS_DIR = prev;
    rmSync(root, { recursive: true, force: true });
  });
  const { installFromStore, store } = await import('../src/services/mini-apps.js');
  const id = 'ai_image_video';
  const baseUrl = 'https://store.example/app';
  const manifest = { id, name: 'AI', type: 'react' as const, mainFile: 'index.jsx' };
  const saved = store.upsertStoreProject({
    ...manifest, storeUrl: baseUrl, enabledPlugins: ['workflow.local'], enabledWorkflows: ['old'],
  });
  const published = JSON.stringify({
    ...manifest, requireLogin: true, allowCollaboration: true, enabledPlugins: ['@flow-spaces/builtin', 'workflow.other'], enabledWorkflows: ['new'],
  });
  t.mock.method(globalThis, 'fetch', async () => new Response(published));
  const files = [{ path: 'manifest.json', md5: createHash('md5').update(published).digest('hex') }];
  for (const downloaded of [1, 0]) {
    const result = await installFromStore({ id, baseUrl, manifest, files });
    assert.equal(result.downloaded, downloaded);
    assert.deepEqual(result.project.enabledPlugins, ['workflow.local', '@flow-spaces/builtin']);
    assert.equal(store.getProject(id)?.requireLogin, true);
    assert.equal(store.getProject(id)?.allowCollaboration, true);
    assert.deepEqual(store.getProject(id)?.enabledWorkflows, ['new']);
  }
  const rebuilt = store.rebuildIndex().find(app => app.id === id)!;
  assert.equal(rebuilt.createdAt, saved.createdAt);
  assert.deepEqual(rebuilt.enabledPlugins, ['workflow.local', '@flow-spaces/builtin']);
  assert.equal(rebuilt.requireLogin, true);
  assert.equal(rebuilt.allowCollaboration, true);
  assert.deepEqual(rebuilt.enabledWorkflows, ['new']);
  assert.equal(readFileSync(join(root, id, 'manifest.json'), 'utf8'), published);
  store.updateProject(id, { allowCollaboration: false });
  await installFromStore({ id, baseUrl, manifest, files });
  assert.equal(store.rebuildIndex().find(app => app.id === id)?.allowCollaboration, false);
});
