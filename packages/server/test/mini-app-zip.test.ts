import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import archiver from 'archiver';
import { importZip, exportZip, store } from '../src/services/mini-apps.js';

test('ZIP uses manifest ID and bundled artwork, replacing source only after confirmation', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'mini-zip-'));
  const previous = process.env.FLOW_SPACES_MINI_APPS_DIR;
  process.env.FLOW_SPACES_MINI_APPS_DIR = root;
  t.after(() => {
    if (previous === undefined) delete process.env.FLOW_SPACES_MINI_APPS_DIR;
    else process.env.FLOW_SPACES_MINI_APPS_DIR = previous;
    rmSync(root, { recursive: true, force: true });
  });

  const zip = archiver('zip');
  const chunks: Buffer[] = [];
  zip.on('data', chunk => chunks.push(chunk));
  const id = 'stable-id';
  zip.append(JSON.stringify({ id, name: '应用', version: '1.2.0', requireLogin: true, icon: '📷' }), { name: 'app/manifest.json' });
  zip.append('picture', { name: 'app/icon.png' });
  zip.append('cover', { name: 'app/cover.jpg' });
  zip.append('new', { name: 'app/src/index.jsx' });
  await zip.finalize();
  const bytes = Buffer.concat(chunks);
  const app = await importZip(bytes, { fallbackName: 'renamed-archive' });
  assert.equal(app.id, id);
  assert.equal(app.requireLogin, true);
  assert.equal(app.name, '应用');
  assert.equal(app.version, '1.2.0');
  assert.equal(app.avatarUrl, 'icon.png');
  assert.equal(app.backgroundUrl, 'cover.jpg');
  assert.equal(readFileSync(join(root, id, 'icon.png'), 'utf8'), 'picture');
  store.writeConfig(id, 'settings.json', { saved: true });
  store.writeFile(id, 'index.jsx', 'edited');
  mkdirSync(join(root, id, 'dist'));
  writeFileSync(join(root, id, 'dist/index.cjs'), 'old');
  for (const overwriteId of [undefined, 'another-id']) {
    await assert.rejects(importZip(bytes, { overwriteId }), store.ZipOverwriteRequired);
    assert.equal(store.readFile(id, 'index.jsx'), 'edited');
    assert.equal(store.readDistBundle(id)?.code, 'old');
  }
  store.updateProject(id, { requireLogin: false });
  await importZip(bytes, { overwriteId: id });
  assert.equal(store.getProject(id)?.requireLogin, true);
  assert.equal(store.listProjects().length, 1);
  assert.equal(store.readFile(id, 'index.jsx'), 'new');
  assert.equal(store.readDistBundle(id), null);
  assert.deepEqual(store.readConfig(id, 'settings.json'), { saved: true });
  await assert.rejects(importZip(await exportZip(id), {}), store.ZipOverwriteRequired);
});
