import { join } from 'node:path';
import { getDataDir, readJsonFile } from '../storage/json-store.js';
import type * as apps from '../storage/mini-app-store.js';
import { roles, type Identity, type Role } from './accounts.js';

export type Share = { kind: 'workflow' | 'miniapp'; id: string; createdAt: string | number; key: string; role: Role; userIds?: string[]; allowAssistant?: boolean };
export const sharePath = () => join(getDataDir(), 'shares.json');
export const shares = () => readJsonFile<Share[]>(sharePath()) ?? [];
export const allowed = (role: Role, minimum: Role) => roles.includes(minimum) && roles.indexOf(role) >= roles.indexOf(minimum);

export function canView(user: Identity, share: Share) {
  if (share.userIds === undefined) return allowed(user.role, share.role);
  return !!user.id && Array.isArray(share.userIds) && share.userIds.includes(user.id);
}

export function visibleAppLink(user: Identity, available = shares()) {
  const links = new Map(available.filter(s => s.kind === 'miniapp' && canView(user, s)).map(s => [s.id, s]));
  return ({ id, enabled, createdAt }: apps.MiniAppProject) => {
    if (enabled === false) return;
    if (user.role === 'root') return '/mini-apps-preview/' + encodeURIComponent(id);
    const link = links.get(id);
    if (link && link.createdAt === createdAt) return '/share/' + link.key;
  };
}
