import type { SyncPacket, SyncRequest, SyncData } from '@flow-spaces/shared';
import { commitDocument, createDocumentSync, rebaseDocument, type DocumentOptions } from './document-sync';
import { create } from 'zustand';
import { fetchWithAuth, getToken } from './auth';
import { getActiveServerUrl } from './server';
import { WorkspaceWS } from './ws';
import { shareCursors, type CursorPoint } from '@/components/mini-apps/shared-cursors';

export type Member = { id: string; name: string; avatarUrl?: string };
type UserEvent = 'direct' | 'join' | 'leave' | 'message' | 'cursor' | 'cursors';
type Envelope = { appId: string; projectId: string; group: string; from: Member; payload: unknown };
export const usePresence = create<{ users: Member[] }>(() => ({ users: [] }));

let socket: WorkspaceWS<UserEvent> | undefined;
let session: string;
export function userSocket() {
  const key = JSON.stringify([getActiveServerUrl(), getToken()]);
  if (!socket || key !== session) {
    socket?.disconnect();
    session = key;
    socket = new WorkspaceWS<UserEvent>('', true);
    socket.connect();
  }
  return socket;
}

export async function messages<T>(path: string, data?: object): Promise<T> {
  const response = await fetchWithAuth('/api/messages/' + path, data && {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    throw Object.assign(Error(error?.error || '消息服务不可用，请检查账号与应用权限'), { status: response.status });
  }
  return response.json();
}

function transport(appId: string, projectId: string) {
  const path = 'apps/' + encodeURIComponent(appId) + '/projects/' + encodeURIComponent(projectId) + '/sync';
  return (input: SyncRequest) => messages<SyncPacket>(path, input);
}

let active: (() => void) | undefined;
function join(appId: string, projectId: string, group: string) {
  active?.();
  const socket = userSocket();
  const room = { appId, projectId, group };
  const matches = (msg: Envelope) => msg.appId === appId && msg.projectId === projectId && msg.group === group;
  const listeners = new Set<(msg: Envelope) => void>();
  const revoked = new Set<() => void>();
  let cursors: ReturnType<typeof shareCursors> | undefined;
  const documents = new Map<string, ReturnType<typeof createDocumentSync>>();
  function reload() {
    if (!document.hidden) for (const doc of documents.values()) doc.reload();
  }
  document.addEventListener('visibilitychange', reload);
  window.addEventListener('online', reload);
  let ready = false;
  const connect = () => socket.send('join', { ...room, cursors: !!cursors });
  function clear() {
    ready = false;
    usePresence.setState({ users: [] });
    cursors?.clear();
  }
  const off = [
    socket.on('connected', connect),
    socket.on('disconnected', clear),
    socket.on('denied', data => {
      if (!matches(data as Envelope)) return;
      if (!revoked.size) for (const doc of documents.values()) doc.deny();
      const listeners = [...revoked];
      leave();
      for (const listener of listeners) listener();
    }),
    socket.on('presence', data => {
      const msg = data as Envelope & { users: Member[] };
      if (!matches(msg)) return;
      if (!ready) reload();
      ready = true;
      usePresence.setState({ users: msg.users });
    }),
    socket.on('document', data => {
      const packet = data as SyncPacket & { appId: string; projectId: string; documentId: string };
      if (packet.appId === appId && packet.projectId === projectId) documents.get(packet.documentId)?.receive(packet);
    }),
    socket.on('message', data => {
      const msg = data as Envelope;
      if (ready && matches(msg)) for (const listener of listeners) listener(msg);
    }),
    socket.on('cursor', data => {
      const msg = data as Envelope;
      if (ready && matches(msg)) cursors?.receive(msg.from, msg.payload as CursorPoint | null);
    }),
  ];
  function leave() {
    if (active !== leave) return;
    active = undefined;
    socket.send('leave', room);
    off.forEach(unsubscribe => unsubscribe());
    document.removeEventListener('visibilitychange', reload);
    window.removeEventListener('online', reload);
    for (const doc of documents.values()) doc.api.destroy();
    listeners.clear();
    revoked.clear();
    clear();
    cursors?.dispose();
    cursors = undefined;
  }
  active = leave;
  if (socket.connected) connect();
  return {
    leave,
    sync(options: DocumentOptions) {
      if (active !== leave) throw Error('协同频道已退出');
      const id = options.documentId;
      if (documents.has(id)) throw Error('协同文档已打开');
      const doc = createDocumentSync(options, transport(appId, projectId), () => documents.delete(id));
      documents.set(id, doc);
      return doc.api;
    },
    setCursors(element: HTMLElement | null) {
      if (active !== leave) return;
      cursors?.dispose();
      cursors = element ? shareCursors(element, payload => {
        if (ready) socket.send('cursor', { ...room, payload });
      }) : undefined;
      socket.send('cursors', { ...room, enabled: !!cursors });
    },
    onRevoked(listener: () => void) {
      revoked.add(listener);
      return () => { revoked.delete(listener); };
    },
    onMessage(listener: (msg: Envelope) => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    send(payload: unknown, to?: string) {
      if (!ready) return false;
      socket.send('message', { ...room, payload, to });
      return true;
    },
  };
}

export function createMiniAppMessaging(appId: string, enabled: boolean) {
  const path = 'apps/' + encodeURIComponent(appId) + '/';
  const projectPath = (id: string) => path + 'projects/' + encodeURIComponent(id);
  const project = (id: string) => messages<{ member: boolean; owner: boolean; userIds?: string[] }>(projectPath(id));
  let channel: ReturnType<typeof join> | undefined;
  return {
    api: {
      sendInboxMessage: (to: string, body: string) => messages('send', { appId, to, body }),
      collaboration: enabled ? {
        users: () => messages<Member[]>(path + 'users'),
        create: (input: { projectId: string; title: string; userIds: string[] }) => messages(path + 'projects', input),
        projects: () => messages<string[]>(path + 'projects'),
        project,
        isMember: async (id: string) => (await project(id)).member,
        updateMembers: (id: string, title: string, userIds: string[]) => messages(projectPath(id) + '/members', { title, userIds }),
        close: (id: string) => messages(projectPath(id) + '/close', {}),
        rebase: rebaseDocument,
        commit: (id: string, options: DocumentOptions, before: SyncData, after: SyncData) =>
          commitDocument(options, before, after, transport(appId, id)),
        join(projectId: string, group: string) {
          channel = join(appId, projectId, group);
          return channel;
        },
      } : undefined,
    },
    dispose: () => channel?.leave(),
  };
}
