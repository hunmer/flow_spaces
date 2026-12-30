import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { existsSync, readdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { readJsonFile, writeJsonFile, getDataDir, ensureDir } from '../storage/json-store.js';

export interface UserProfile {
  name: string;
  avatarUrl: string | null;
}

export function avatarKey(username: string) {
  return username === 'root' ? '' : createHash('sha256').update(username).digest('hex');
}

// Keep the original root paths and URLs.
const AVATAR_DIR = (key = '') => join(getDataDir(), 'user-profile', key);
const PROFILE_FILE = (key = '') => key ? join(AVATAR_DIR(key), 'profile.json') : join(getDataDir(), 'user-profile.json');
const AVATAR_RE = /^avatar\.(png|jpg|jpeg|webp|gif)$/;

const CONTENT_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
};

export function getProfile(key = ''): UserProfile {
  const data = readJsonFile<Partial<UserProfile>>(PROFILE_FILE(key));
  return {
    name: typeof data?.name === 'string' ? data.name.trim() : '',
    avatarUrl: typeof data?.avatarUrl === 'string' ? data.avatarUrl : null,
  };
}

export function updateName(name: string): UserProfile {
  const profile = getProfile();
  profile.name = name;
  writeJsonFile(PROFILE_FILE(), profile);
  return profile;
}

/** 删除旧头像文件（存在时） */
function deleteOldAvatar(key: string): void {
  try {
    if (!existsSync(AVATAR_DIR(key))) return;
    for (const f of readdirSync(AVATAR_DIR(key))) {
      if (AVATAR_RE.test(f)) unlinkSync(join(AVATAR_DIR(key), f));
    }
  } catch {
    // 删除失败不阻断主流程
  }
}

/** 写入头像二进制（<dataDir>/user-profile/avatar.<ext>），替换旧文件并更新 profile，返回带 cache-bust 的 url */
export function setAvatarFromBuffer(buffer: Buffer, ext: string, key = ''): string {
  const safeExt = ext.replace(/^\./, '').toLowerCase();
  deleteOldAvatar(key);
  ensureDir(AVATAR_DIR(key));
  writeFileSync(join(AVATAR_DIR(key), `avatar.${safeExt}`), buffer);

  const url = `/api/account/avatar?${key ? 'id=' + key + '&' : ''}v=${Date.now()}`;
  const profile = getProfile(key);
  profile.avatarUrl = url;
  writeJsonFile(PROFILE_FILE(key), profile);
  return url;
}

export function removeAvatar(key = ''): void {
  deleteOldAvatar(key);
  const profile = getProfile(key);
  profile.avatarUrl = null;
  writeJsonFile(PROFILE_FILE(key), profile);
}

/** 读取当前头像文件；无头像返回 null */
export function readAvatarFile(key = ''): { data: Buffer; contentType: string } | null {
  try {
    if (!existsSync(AVATAR_DIR(key))) return null;
    const fileName = readdirSync(AVATAR_DIR(key)).find(f => AVATAR_RE.test(f));
    if (!fileName) return null;
    const ext = fileName.split('.').pop()?.toLowerCase() ?? '';
    const contentType = CONTENT_TYPES[ext] ?? 'application/octet-stream';
    return { data: readFileSync(join(AVATAR_DIR(key), fileName)), contentType };
  } catch {
    return null;
  }
}
