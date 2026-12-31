import type { Request, Response, NextFunction } from 'express';
import { currentUser } from '../services/accounts.js';

const open = new Set(['/health', '/auth/login', '/auth/register', '/auth/check', '/auth/me', '/auth/logout']);
export function authMiddleware(req: Request, res: Response, next: NextFunction) {
  const auth = req.headers.authorization;
  const asset = /^\/mini-apps\/[^/]+\/(local-file|data\/file|proxy-image|src\/file)$/.test(req.path);
  const token = auth?.startsWith('Bearer ') ? auth.slice(7)
    : asset && req.method === 'GET' && typeof req.query.token === 'string' ? req.query.token : '';
  const user = currentUser(token);
  res.locals.user = user;
  res.locals.token = token;
  if (req.path.startsWith('/auth/') || req.path.startsWith('/shares/')) res.set('Cache-Control', 'no-store');
  if (open.has(req.path) || user.role === 'root') return next();
  if (user.username && req.path.startsWith('/messages/')) {
    res.set('Cache-Control', 'no-store');
    return next();
  }
  if (user.username && req.path === '/account/profile' && ['GET', 'PUT'].includes(req.method)) return next();
  if (user.username && req.path === '/account/avatar' && ['POST', 'DELETE'].includes(req.method)) return next();
  if (user.username && req.path === '/auth/password' && req.method === 'PUT') return next();
  if (user.username && req.method === 'POST' && /^\/shares\/[a-f0-9]{48}\/(?:workspace|assistant)$/.test(req.path)) return next();
  if (user.role === 'admin' && req.method === 'POST' && /^\/shares\/mini-apps\/[^/]+\/admin-view$/.test(req.path)) return next();
  if (req.method === 'GET') {
    if (/^\/shares\/media\/[a-f0-9]{48}$/.test(req.path)) return next();
    if (user.username && /^\/shares\/mini-apps(?:\/[^/]+\/(?:avatar|background))?$/.test(req.path)) return next();
    if (/^\/shares\/assets\/[a-f0-9]{48}\//.test(req.path)) return next();
    if (/^\/shares\/[a-f0-9]{48}(?:\/stats)?$/.test(req.path)) return next();
    if (/^\/(account|mini-apps\/[^/]+)\/avatar$/.test(req.path)) return next();
  }
  res.status(user.role === 'guest' ? 401 : 403).json({ error: '需要 root 权限' });
}

export function verifyToken(token: string | null): boolean {
  return currentUser(token).role === 'root';
}
