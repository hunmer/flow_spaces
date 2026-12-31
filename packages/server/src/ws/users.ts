import type { SyncPacket } from '@flow-spaces/shared';
import { WebSocket, WebSocketServer } from 'ws';
import { currentUser, executionCaller, onSessionRevoked, type Identity } from '../services/accounts.js';
import { visibleAppLink } from '../services/share-access.js';
import { getProject } from '../storage/mini-app-store.js';
import { appKey, isMember } from '../storage/messages.js';

type Channel = { appId: string; key: string; projectId: string; group: string; cursors: boolean };
type Client = {
  ws: WebSocket; user: Identity; profile: { id: string; name: string; avatarUrl?: string };
  channel?: Channel;
};
const clients = new Set<Client>();

function send(client: Client, event: string, data: unknown) {
  const { ws } = client;
  if (ws.readyState !== WebSocket.OPEN) return;
  if (ws.bufferedAmount > 512 * 1024) return ws.terminate();
  ws.send(JSON.stringify({ event, data }));
}

export function notifyInbox(id: string, notice?: (recipient: Identity) => object) {
  for (const client of clients) {
    if (client.user.id === id) send(client, 'inbox', notice?.(client.user) ?? null);
  }
}

// A document belongs to the project, across cursor groups and devices of the same account.
export function documentChanged(key: string, projectId: string, documentId: string, change: SyncPacket) {
  const packet = Buffer.byteLength(JSON.stringify(change)) > 24 * 1024 ? { revision: change.revision } : change;
  for (const client of clients) {
    if (client.channel?.key !== key || client.channel.projectId !== projectId) continue;
    send(client, 'document', { appId: client.channel.appId, projectId, documentId, ...packet });
  }
}

function sameProject(a: Channel, b?: Channel) {
  return b?.key === a.key && a.projectId === b.projectId;
}

function presence(channel: Channel) {
  const online = [...clients].filter(c => sameProject(channel, c.channel));
  const users = [...new Map(online.map(c => [c.user.id, c.profile])).values()];
  for (const peer of online) {
    const { appId, projectId, group } = peer.channel!;
    send(peer, 'presence', { appId, projectId, group, users });
  }
}

function relay(client: Client, event: 'message' | 'cursor', payload: unknown, to?: string) {
  const channel = client.channel!;
  for (const peer of clients) {
    if (peer.user.id === client.user.id || (to && peer.user.id !== to)) continue;
    if (!sameProject(channel, peer.channel) || peer.channel?.group !== channel.group) continue;
    if (event === 'cursor' && !peer.channel.cursors) continue;
    const { appId, projectId, group } = channel;
    send(peer, event, { appId, projectId, group, from: client.profile, payload });
  }
}

function leave(client: Client) {
  const channel = client.channel;
  if (!channel) return;
  if (channel.cursors) relay(client, 'cursor', null);
  client.channel = undefined;
  presence(channel);
}

function canJoin(client: Client, appId: string, projectId: string) {
  const app = getProject(appId);
  if (app?.allowCollaboration === true && visibleAppLink(client.user)(app) && isMember(app, projectId, client.profile.id)) {
    return appKey(app);
  }
}

export function recheckChannels() {
  for (const client of clients) {
    const room = client.channel;
    if (room && canJoin(client, room.appId, room.projectId) !== room.key) {
      leave(client);
      send(client, 'denied', room);
    }
  }
}

function cursorPoint(value: unknown): value is { x: number; y: number } {
  return !!value && typeof value === 'object' && 'x' in value && 'y' in value &&
    [value.x, value.y].every(n => typeof n === 'number' && n >= 0 && n <= 1);
}

const valid = (value: unknown): value is string => typeof value === 'string' && !!value.trim() && value.length <= 160;
function receive(client: Client, event: string, data: Record<string, unknown>) {
  if (event === 'leave') return leave(client);
  if (!data || typeof data !== 'object') return;
  const { appId, projectId, group, payload, to } = data;
  if (event === 'direct' && valid(to) && payload !== undefined) {
    for (const peer of clients) {
      if (peer.user.id === to) send(peer, 'direct', { from: client.profile, payload });
    }
    return;
  }
  if (event === 'join') {
    leave(client);
    if (!valid(appId) || !valid(projectId) || !valid(group)) return;
    const key = canJoin(client, appId, projectId);
    if (!key) return send(client, 'denied', { appId, projectId, group });
    client.channel = { appId, key, projectId, group, cursors: data.cursors === true };
    presence(client.channel);
    return;
  }
  const room = client.channel;
  if (!room || room.appId !== appId || room.projectId !== projectId || room.group !== group) return;
  if (event === 'message' && payload !== undefined && (to === undefined || valid(to))) relay(client, event, payload, to);
  if (event === 'cursors') {
    if (room.cursors && data.enabled !== true) relay(client, 'cursor', null);
    room.cursors = data.enabled === true;
  }
  if (event === 'cursor' && room.cursors) {
    if (payload === null) return relay(client, event, null);
    if (!cursorPoint(payload)) return;
    const { x, y } = payload;
    const anchor = 'anchor' in payload && payload.anchor;
    const scroll = 'scroll' in payload && payload.scroll;
    const point: Record<string, unknown> = { x, y };
    if (cursorPoint(anchor) && 'id' in anchor && valid(anchor.id)) {
      point.anchor = { id: anchor.id, x: anchor.x, y: anchor.y };
    }
    if (cursorPoint(scroll) && 'id' in scroll && valid(scroll.id) && 'view' in scroll && cursorPoint(scroll.view)) {
      point.scroll = { id: scroll.id, x: scroll.x, y: scroll.y, view: { x: scroll.view.x, y: scroll.view.y } };
    }
    relay(client, event, point);
  }
}

// User sockets never enter the privileged workspace command dispatcher.
export function createUserSockets() {
  const server = new WebSocketServer({ noServer: true, maxPayload: 32 * 1024 });
  server.on('connection', (ws, req) => {
    const token = new URL(req.url!, 'http://localhost').searchParams.get('token');
    const user = currentUser(token);
    if (!token || !user.id) return ws.close(4003, 'Unauthorized');
    const { name, avatarUrl } = executionCaller(user)!;
    const client: Client = { ws, user, profile: { id: user.id, name, avatarUrl } };
    clients.add(client);
    const unsubscribe = onSessionRevoked(token, () => ws.terminate());
    let alive = true;
    ws.on('pong', () => { alive = true; });
    const timer = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
    }, 25000);
    ws.once('close', () => {
      clearInterval(timer);
      unsubscribe();
      clients.delete(client);
      leave(client);
    });
    ws.on('error', () => ws.terminate());
    let start = Date.now(), count = 0;
    ws.on('message', (raw, binary) => {
      if (binary) return ws.close(1003);
      if (Date.now() - start >= 1000) { start = Date.now(); count = 0; }
      if (++count > 80) return ws.close(1008);
      try {
        const { event, data } = JSON.parse(raw.toString());
        receive(client, event, data);
      } catch { ws.close(1007); }
    });
  });
  return server;
}
