import { Router, type RequestHandler } from 'express';
import { getSecret, setSecret, getPassword, getAccessToken } from '../services/auth-store.js';
import { authenticate, changePassword, changeRole, currentUser, deleteAccount, listAccounts, logout, register, startSession } from '../services/accounts.js';

const router = Router();
const attempts = new Map<string, number>();
setInterval(() => attempts.clear(), 60_000).unref();
const limitAttempts: RequestHandler = (req, res, next) => {
  const ip = req.ip ?? 'unknown';
  const count = (attempts.get(ip) ?? 0) + 1;
  if (count > 30) return void res.status(429).json({ error: '请求过于频繁，请稍后重试' });
  attempts.set(ip, count);
  next();
};
router.put('/password', limitAttempts, async (req, res) => {
  const { currentPassword, newPassword } = req.body ?? {};
  const { username } = res.locals.user;
  if (username === 'root' && process.env.FLOW_SPACES_PASSWORD) {
    return void res.status(409).json({ error: 'root 密码由环境变量 FLOW_SPACES_PASSWORD 管理' });
  }
  if (typeof currentPassword !== 'string' || !currentPassword || currentPassword.length > 1024 ||
      typeof newPassword !== 'string' || newPassword.length < 8 || newPassword.length > 1024) {
    return void res.status(400).json({ error: '请输入当前密码，新密码需为 8–1024 位' });
  }
  if (!await changePassword(username, currentPassword, newPassword)) {
    return void res.status(403).json({ error: '当前密码错误' });
  }
  res.sendStatus(204);
});

router.post(['/login', '/register'], limitAttempts, async (req, res) => {
  const signup = req.path.toLowerCase().startsWith('/register');
  const name = req.body?.username ?? (signup ? '' : 'root');
  const username = typeof name === 'string' ? name.trim().toLowerCase() : '';
  const password = req.body?.password ?? req.body?.secret;
  if (!username || typeof password !== 'string' || !password || password.length > 1024) {
    return void res.status(400).json({ error: '请输入用户名和密码' });
  }
  if (signup) {
    if (!/^[\p{L}\p{N}_.-]{2,32}$/u.test(username) || ['root', 'guest', 'admin'].includes(username) || password.length < 8) {
      return void res.status(400).json({ error: '用户名需为 2–32 位非保留名称，密码至少 8 位' });
    }
    const name = req.body.displayName ?? '';
    if (typeof name !== 'string' || name.trim().length > 32) return void res.status(400).json({ error: '显示名称最多 32 位' });
    if (!await register(username, password, name.trim())) return void res.status(409).json({ error: '用户名已被使用' });
  } else if (!await authenticate(username, password)) {
    return void res.status(403).json({ error: '用户名或密码错误' });
  }
  const token = startSession(username);
  res.json({ ok: true, token, user: currentUser(token) });
});

router.get('/check', (_req, res) => {
  const user = res.locals.user;
  res.json({ authenticated: user.role !== 'guest', user, secretSet: !!getSecret(), passwordSet: !!getPassword(), tokenSet: !!getAccessToken() });
});
router.get('/me', (_req, res) => res.json(res.locals.user));
router.post('/logout', (_req, res) => {
  logout(res.locals.token);
  res.sendStatus(204);
});

// All remaining routes are root-only under authMiddleware.
router.post('/access-token', (_req, res) => {
  res.json({ token: getAccessToken() || null });
});
router.get('/users', (_req, res) => res.json(listAccounts()));
router.delete('/users/:username', (req, res) => {
  res.sendStatus(deleteAccount(res.locals.user, req.params.username));
});
router.put('/users/:username', (req, res) => {
  const role = req.body?.role;
  if (!['user', 'admin', 'root'].includes(role) || !changeRole(req.params.username, role)) {
    return void res.status(400).json({ error: '无效账号或角色' });
  }
  res.json({ ok: true });
});

router.post('/change-secret', (req, res) => {
  const { newSecret, currentToken } = req.body ?? {};
  if ((currentToken ?? '') !== getSecret() || typeof newSecret !== 'string' || !newSecret) {
    return void res.status(403).json({ error: 'Unauthorized' });
  }
  setSecret(newSecret);
  res.json({ ok: true });
});
export default router;
