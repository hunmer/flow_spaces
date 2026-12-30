import { Router, type Request, type Response, type NextFunction } from 'express';
import multer from 'multer';
import { avatarKey, getProfile, setAvatarFromBuffer, removeAvatar, readAvatarFile } from '../services/user-profile-store.js';
import { currentUser, setDisplayName, type Identity } from '../services/accounts.js';

const router = Router();

const MAX_AVATAR_SIZE = 5 * 1024 * 1024; // 5MB
const ALLOWED_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const avatarUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_AVATAR_SIZE },
});

// multer 出错（如超 5MB、缺字段）统一 400，避免落到全局 500
function withAvatarUpload(req: Request, res: Response, next: NextFunction) {
  avatarUpload.single('file')(req, res, (err?: unknown) => {
    if (err) {
      const message = err instanceof Error ? err.message : 'avatar upload failed';
      res.status(400).json({ error: message });
      return;
    }
    next();
  });
}

function profile(user: Identity) {
  return {
    name: user.displayName || user.username,
    displayName: user.displayName,
    avatarUrl: getProfile(avatarKey(user.username!)).avatarUrl,
  };
}

router.get('/profile', (_req, res) => {
  res.json(profile(res.locals.user));
});

router.put('/profile', (req, res) => {
  const name = req.body?.displayName ?? req.body?.name;
  if (typeof name !== 'string' || name.trim().length > 32) {
    res.status(400).json({ error: '显示名称最多 32 位' });
    return;
  }
  const displayName = name.trim();
  setDisplayName(res.locals.user.username, displayName);
  res.json(profile({ ...res.locals.user, displayName: displayName || null }));
});

router.post('/avatar', withAvatarUpload, async (req, res) => {
  const file = req.file;
  if (!file) {
    res.status(400).json({ error: 'file is required' });
    return;
  }
  const ext = ALLOWED_MIME[(file.mimetype ?? '').toLowerCase()];
  if (!ext) {
    res.status(400).json({ error: 'Unsupported avatar image type (png/jpg/jpeg/webp/gif only)' });
    return;
  }
  const sharp = (await import('sharp')).default;
  const metadata = await sharp(file.buffer).metadata().catch(() => null);
  if (metadata?.format !== (ext === 'jpg' ? 'jpeg' : ext)) {
    return void res.status(400).json({ error: 'Invalid avatar image' });
  }
  // The account may have been removed during upload or image validation.
  if (currentUser(res.locals.token).username !== res.locals.user.username) return void res.sendStatus(401);
  const url = setAvatarFromBuffer(file.buffer, ext, avatarKey(res.locals.user.username));
  res.json({ url });
});

router.delete('/avatar', (_req, res) => {
  removeAvatar(avatarKey(res.locals.user.username));
  res.json({ ok: true });
});

// 静态头像：免鉴权放行（见 middleware/auth.ts openPaths），供 <img src> 直接引用
router.get('/avatar', (req, res) => {
  const id = req.query.id ?? '';
  if (typeof id !== 'string' || (id && !/^[a-f0-9]{64}$/.test(id))) return void res.sendStatus(404);
  const avatar = readAvatarFile(id);
  if (!avatar) {
    res.status(404).json({ error: 'Avatar not found' });
    return;
  }
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Type', avatar.contentType);
  res.setHeader('Cache-Control', 'no-cache');
  res.end(avatar.data);
});

export default router;
