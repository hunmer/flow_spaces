import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { deleteFile, getDataDir, readJsonFile, writeJsonFile } from '../storage/json-store.js';
import { getAccessToken, getPassword } from './auth-store.js';
import { avatarKey, getProfile, removeAvatar, updateName } from './user-profile-store.js';

export const roles = ['guest', 'user', 'admin', 'root'] as const;
export type Role = typeof roles[number];
export type Identity = { id: string | null; username: string | null; displayName: string | null; role: Role };
type Account = { username: string; displayName?: string | null; role: Exclude<Role, 'guest'>; salt: string; hash: string };
const root = (): Identity => ({ id: 'root', username: 'root', displayName: getProfile().name || null, role: 'root' });
const guest: Identity = { id: null, username: null, displayName: null, role: 'guest' };
const accountsPath = () => join(getDataDir(), 'accounts.json');
// MiniApps use the login as a persistent ID. Never reassign a deleted ID.
const retiredPath = () => join(getDataDir(), 'retired-account-ids.json');
const retiredIds = () => readJsonFile<string[]>(retiredPath()) ?? [];
const accounts = () => readJsonFile<Account[]>(accountsPath()) ?? [];
// Only the browser holds the bearer token. Active sockets are process-local.
const sessionPath = (token: string) => join(getDataDir(), 'sessions', createHash('sha256').update(token).digest('hex') + '.json');
const sockets = new Map<string, { username: string; disconnect: Set<() => void> }>();
const derive = promisify(scrypt);
// The normalized login is immutable and is also the ID for existing accounts.
const identity = ({ username, displayName, role }: Account): Identity => ({ id: username, username, displayName: displayName ?? null, role });

export function listAccounts() {
  return [root(), ...accounts().map(identity)];
}

export function executionCaller(user?: Identity) {
  if (!user?.username || user.role === 'guest') return;
  const { avatarUrl } = getProfile(avatarKey(user.username));
  return { name: user.displayName || user.username, username: user.username, avatarUrl: avatarUrl ?? undefined };
}

export function setDisplayName(username: string, name: string) {
  if (username === 'root') return updateName(name);
  const rows = accounts();
  const row = rows.find(a => a.username === username);
  if (!row) throw new Error('Account not found');
  row.displayName = name || null;
  writeJsonFile(accountsPath(), rows);
}

export function deleteAccount(actor: Identity, username: string) {
  if (actor.role !== 'root' || username === 'root' || username === actor.username) return 403;
  const rows = accounts();
  const index = rows.findIndex(row => row.username === username);
  if (index === -1) return 404;

  const key = avatarKey(username);
  const retired = retiredIds();
  if (!retired.includes(key)) writeJsonFile(retiredPath(), [...retired, key]);
  const dir = join(getDataDir(), 'sessions');
  if (existsSync(dir)) {
    for (const file of readdirSync(dir)) {
      if (!/^[a-f0-9]{64}\.json$/.test(file)) continue;
      const path = join(dir, file);
      if (readJsonFile<{ username: string }>(path)?.username !== username) continue;
      deleteFile(path);
      disconnect(path);
    }
  }
  removeAvatar(key);
  rows.splice(index, 1);
  writeJsonFile(accountsPath(), rows);
  return 204;
}

export function changeRole(username: string, role: Account['role']) {
  const rows = accounts();
  const row = rows.find(a => a.username === username);
  if (!row) return false;
  row.role = role;
  writeJsonFile(accountsPath(), rows);
  if (role !== 'root') {
    for (const [path, session] of sockets) {
      if (session.username === username) disconnect(path);
    }
  }
  return true;
}

const rootPasswordPath = () => join(getDataDir(), 'root-password.json');
type Credentials = Pick<Account, 'salt' | 'hash'>;
function credentialsFor(username: string) {
  return username === 'root' ? readJsonFile<Credentials>(rootPasswordPath())
    : accounts().find(a => a.username === username);
}

async function hashPassword(password: string): Promise<Credentials> {
  const salt = randomBytes(16).toString('hex');
  const hash = (await derive(password, salt, 64) as Buffer).toString('hex');
  return { salt, hash };
}

export async function register(username: string, password: string, displayName: string) {
  const { salt, hash } = await hashPassword(password);
  // Re-read after the asynchronous hash to serialize competing registrations.
  const rows = accounts();
  if (rows.some(a => a.username === username) || retiredIds().includes(avatarKey(username))) return false;
  rows.push({ username, displayName: displayName || null, role: 'user', salt, hash });
  writeJsonFile(accountsPath(), rows);
  return true;
}

export async function authenticate(username: string, password: string) {
  const row = credentialsFor(username);
  if (username === 'root' && (process.env.FLOW_SPACES_PASSWORD || !row)) {
    return password !== '' && password === getPassword();
  }
  const hash = await derive(password, row?.salt ?? 'unknown', 64) as Buffer;
  return !!row && timingSafeEqual(hash, Buffer.from(row.hash, 'hex')) &&
    credentialsFor(username)?.hash === row.hash;
}

export async function changePassword(username: string, current: string, next: string) {
  const previous = credentialsFor(username);
  if (!await authenticate(username, current)) return false;
  const credentials = await hashPassword(next);
  // Reject concurrent changes and preserve unrelated profile edits.
  if (credentialsFor(username)?.hash !== previous?.hash) return false;
  if (username === 'root') {
    if (process.env.FLOW_SPACES_PASSWORD) return false;
    writeJsonFile(rootPasswordPath(), credentials);
  } else {
    const rows = accounts();
    const row = rows.find(a => a.username === username);
    if (!row) return false;
    Object.assign(row, credentials);
    writeJsonFile(accountsPath(), rows);
  }
  return true;
}

export function startSession(username: string) {
  const token = randomBytes(32).toString('hex');
  writeJsonFile(sessionPath(token), { username });
  return token;
}

export function onSessionRevoked(token: string, close: () => void) {
  const path = sessionPath(token);
  const { username } = currentUser(token);
  if (!username) return () => {};
  const session = sockets.get(path) ?? { username, disconnect: new Set<() => void>() };
  sockets.set(path, session);
  session.disconnect.add(close);
  return () => {
    session.disconnect.delete(close);
    if (!session.disconnect.size && sockets.get(path) === session) sockets.delete(path);
  };
}

function disconnect(path: string) {
  const session = sockets.get(path);
  sockets.delete(path);
  if (session) for (const close of session.disconnect) close();
}

export function logout(token: string) {
  const path = sessionPath(token);
  deleteFile(path);
  disconnect(path);
}

export function currentUser(token?: string | null): Identity {
  if (!token) return guest;
  const session = readJsonFile<{ username: string }>(sessionPath(token));
  if (!session) return token === getAccessToken() ? root() : guest;
  if (session.username === 'root') return root();
  const row = accounts().find(a => a.username === session.username);
  return row ? identity(row) : guest;
}
