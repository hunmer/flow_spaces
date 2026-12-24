import test from 'node:test';
import assert from 'node:assert/strict';
import { createPublicFileUploader } from './mini-app-upload';

const urls = ['https://cdn.example.org/a.png', 'https://cdn.example.org/b.png'];

test('uploads one batch and reads only the outer end in original order', async () => {
  const paths = ['E:/files/a.png', 'https://example.org/b.png'];
  const upload = createPublicFileUploader(async (plugin, tool, args, { meta }) => {
    assert.equal(plugin, '@flow-spaces/builtin');
    assert.equal(tool, 'execute_workflow_sync');
    assert.equal(meta.kind, 'publicUpload');
    assert.equal(args.workflow_id, 'c6730a9e-4ca1-43c7-a46d-121c7b55df7d');
    assert.deepEqual(args.input, { urls: paths });
    return { data: { result: { status: 'completed', steps: [
      { status: 'skipped', error: 'Inactive branch' },
      { nodeId: 'node_1783937424474_end', output: { urls } },
      { nodeType: 'end', output: { url: urls[1] } },
    ] } } };
  });
  assert.deepEqual(await upload(paths), urls);
});

test('rejects unusable input before calling the workflow', async () => {
  let calls = 0;
  const upload = createPublicFileUploader(async () => { calls++; });
  for (const paths of [[], [' '], ['blob:temp'], ['data:image/png;base64,abcd']]) {
    await assert.rejects(upload(paths), /文件地址不可用/);
  }
  assert.equal(calls, 0);
});

test('rejects failed, incomplete and local results', async () => {
  for (const result of [
    { status: 'failed', urls }, { timedOut: true, urls }, { error: 'failed' },
    { steps: [{ status: 'failed' }], urls }, { urls: urls.slice(1) },
    { urls: [urls[0], 'http://127.0.0.1/a'] }, { urls: [urls[0], 'file:///b'] },
  ]) {
    await assert.rejects(createPublicFileUploader(async () => result)(urls));
  }
});
