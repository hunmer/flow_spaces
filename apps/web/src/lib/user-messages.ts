import { create } from 'zustand';
import { fetchWithAuth, getToken } from './auth';
import { getActiveServerUrl } from './server';
import { WorkspaceWS } from './ws';
import { shareCursors } from '@/components/mini-apps/shared-cursors';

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
    throw Error(error?.error || '消息服务不可用，请检查账号与应用权限');
  }
  return response.json();
}

let active: (() => void) | undefined;
function join(appId: string, projectId: string, group: string) {
  active?.();
  const socket = userSocket();
  const room = { appId, projectId, group };
  const matches = (msg: Envelope) => msg.appId === appId && msg.projectId === projectId && msg.group === group;
  const listeners = new Set<(msg: Envelope) => void>();
  let cursors: ReturnType<typeof shareCursors> | undefined;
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
    socket.on('denied', data => { if (matches(data as Envelope)) leave(); }),
    socket.on('presence', data => {
      const msg = data as Envelope & { users: Member[] };
      if (!matches(msg)) return;
      ready = true;
      usePresence.setState({ users: msg.users });
    }),
    socket.on('message', data => {
      const msg = data as Envelope;
      if (ready && matches(msg)) for (const listener of listeners) listener(msg);
    }),
    socket.on('cursor', data => {
      const msg = data as Envelope;
      if (ready && matches(msg)) cursors?.receive(msg.from, msg.payload as { x: number; y: number } | null);
    }),
  ];
  function leave() {
    if (active !== leave) return;
    active = undefined;
    socket.send('leave', room);
    off.forEach(unsubscribe => unsubscribe());
    listeners.clear();
    clear();
    cursors?.dispose();
    cursors = undefined;
  }
  active = leave;
  if (socket.connected) connect();
  return {
    leave,
    setCursors(element: HTMLElement | null) {
      if (active !== leave) return;
      cursors?.dispose();
      cursors = element ? shareCursors(element, payload => {
        if (ready) socket.send('cursor', { ...room, payload });
      }) : undefined;
      socket.send('cursors', { ...room, enabled: !!cursors });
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
  let channel: ReturnType<typeof join> | undefined;
  return {
    api: {
      sendInboxMessage: (to: string, body: string) => messages('send', { appId, to, body }),
      collaboration: enabled ? {
        users: () => messages<Member[]>(path + 'users'),
        create: (input: { projectId: string; title: string; userIds: string[] }) => messages(path + 'projects', input),
        isMember: async (id: string) => (await messages<{ member: boolean }>(path + 'projects/' + encodeURIComponent(id))).member,
        join(projectId: string, group: string) {
          channel = join(appId, projectId, group);
          return channel;
        },
      } : undefined,
    },
    dispose: () => channel?.leave(),
  };
}
