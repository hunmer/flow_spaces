import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { getDataDir, readJsonFile, writeJsonFile } from '../storage/json-store.js';
import { getAccessToken, getPassword } from './auth-store.js';

export const roles = ['guest', 'user', 'admin', 'root'] as const;
export type Role = typeof roles[number];
export type Identity = { username: string | null; role: Role };
type Account = { username: string; role: Exclude<Role, 'guest'>; salt: string; hash: string };
const root = { username: 'root', role: 'root' } as const;
const guest = { username: null, role: 'guest' } as const;
const accountsPath = () => join(getDataDir(), 'accounts.json');
const accounts = () => readJsonFile<Account[]>(accountsPath()) ?? [];
type Session = { username: string; timer: NodeJS.Timeout; disconnect: Set<() => void> };
const sessions = new Map<string, Session>();
const derive = promisify(scrypt);
const identity = ({ username, role }: Identity): Identity => ({ username, role });

export function listAccounts() {
  return [root, ...accounts().map(identity)];
}

export function changeRole(username: string, role: Account['role']) {
  const rows = accounts();
  const row = rows.find(a => a.username === username);
  if (!row) return false;
  row.role = role;
  writeJsonFile(accountsPath(), rows);
  if (role !== 'root') {
    for (const session of sessions.values()) {
      if (session.username === username) disconnect(session);
    }
  }
  return true;
}

export async function register(username: string, password: string) {
  const salt = randomBytes(16).toString('hex');
  const hash = (await derive(password, salt, 64) as Buffer).toString('hex');
  // Re-read after the asynchronous hash to serialize competing registrations.
  const rows = accounts();
  if (rows.some(a => a.username === username)) return false;
  rows.push({ username, role: 'user', salt, hash });
  writeJsonFile(accountsPath(), rows);
  return true;
}

export async function authenticate(username: string, password: string) {
  if (username === 'root') return password !== '' && password === getPassword();
  const row = accounts().find(a => a.username === username);
  const hash = await derive(password, row?.salt ?? 'unknown', 64) as Buffer;
  return !!row && timingSafeEqual(hash, Buffer.from(row.hash, 'hex'));
}

export function startSession(username: string) {
  const token = randomBytes(32).toString('hex');
  const timer = setTimeout(() => logout(token), 86400000).unref();
  sessions.set(token, { username, timer, disconnect: new Set() });
  return token;
}

export function onSessionRevoked(token: string, close: () => void) {
  const session = sessions.get(token);
  session?.disconnect.add(close);
  return () => session?.disconnect.delete(close);
}

function disconnect(session: Session) {
  for (const close of session.disconnect) close();
  session.disconnect.clear();
}

export function logout(token: string) {
  const session = sessions.get(token);
  if (!session) return;
  clearTimeout(session.timer);
  sessions.delete(token);
  disconnect(session);
}

export function currentUser(token?: string | null): Identity {
  if (!token) return guest;
  const session = sessions.get(token);
  if (!session) return token === getAccessToken() ? root : guest;
  if (session.username === 'root') return root;
  const row = accounts().find(a => a.username === session.username);
  return row ? identity(row) : guest;
}
