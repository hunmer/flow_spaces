import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WebSocket } from 'ws';
import { InteractionManager } from '../src/services/interaction-manager.js';
import { addConnection, handleInteractionResponse, removeConnection } from '../src/ws/connection-manager.js';

test('MCP card accepts only owner calls and resolves only with the server result', async () => {
  const messages: any[] = [];
  const socket = { readyState: 1, on() {}, send(value: string) { messages.push(JSON.parse(value)); } } as unknown as WebSocket;
  const manager = new InteractionManager();
  const clientId = addConnection(socket, 'workspace');
  const calls: string[] = [];
  const result = manager.request({
    clientId, executionId: 'execution', workflowId: 'flow', nodeId: 'node',
    interactionType: 'mcp_card', schema: {}, timeoutMs: 1000,
    async cardCall(name) {
      calls.push(name);
      return { result: { fromServer: name }, done: name === 'confirm' };
    },
  });
  const reply = (name: string, owner = clientId) => handleInteractionResponse({
    ...messages[0], type: 'interaction_response', data: { name, callId: name, args: {} },
  }, owner);
  reply('confirm', 'another-client');
  reply('update');
  await Promise.resolve();
  assert.equal(messages[1].data.done, false);
  reply('confirm');
  assert.deepEqual(await result, { fromServer: 'confirm' });
  reply('confirm');
  assert.deepEqual(calls, ['update', 'confirm']);
  removeConnection(socket);
});
