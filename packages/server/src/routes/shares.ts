import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { join, sep } from 'node:path';
import { realpathSync } from 'node:fs';
import { getDataDir, readJsonFile, writeJsonFile } from '../storage/json-store.js';
import * as apps from '../storage/mini-app-store.js';
import { getWorkflow } from '../storage/workflow-store.js';
import { currentUser, listAccounts, roles, type Identity, type Role } from '../services/accounts.js';

const router = Router();
type Share = { kind: 'workflow' | 'miniapp'; id: string; createdAt: string | number; key: string; role: Role; userIds?: string[]; allowAssistant?: boolean };
const path = () => join(getDataDir(), 'shares.json');
const activeChats = new Set<() => void>();
function saveShares(items: Share[]) {
  writeJsonFile(path(), items);
  for (const recheck of activeChats) recheck();
}

const shares = () => readJsonFile<Share[]>(path()) ?? [];
const key = () => randomBytes(24).toString('hex');
const allowed = (role: Role, minimum: Role) => roles.includes(minimum) && roles.indexOf(role) >= roles.indexOf(minimum);

function canView(user: Identity, share: Share) {
  if (share.userIds === undefined) return allowed(user.role, share.role);
  return !!user.id && Array.isArray(share.userIds) && share.userIds.includes(user.id);
}

function visibleAppLink(user: Identity) {
  const links = new Map(shares().filter(s => s.kind === 'miniapp' && canView(user, s)).map(s => [s.id, s]));
  return ({ id, enabled, createdAt }: apps.MiniAppProject) => {
    if (enabled === false) return;
    if (user.role === 'root') return '/mini-apps-preview/' + encodeURIComponent(id);
    const link = links.get(id);
    if (link && link.createdAt === createdAt) return '/share/' + link.key;
  };
}

router.get('/mini-apps', (_req, res) => {
  const linkFor = visibleAppLink(res.locals.user);
  res.json(apps.listProjects().flatMap(project => {
    const href = linkFor(project);
    if (!href) return [];
    const { id, name, icon, tags, avatarUrl, backgroundUrl } = project;
    const base = '/api/shares/mini-apps/' + encodeURIComponent(id);
    return [{ id, name, icon, tags, href,
      ...(allowed(res.locals.user.role, 'admin') && project.adminView && { hasAdminView: true }),
      avatarUrl: avatarUrl ? base + '/avatar' : undefined,
      backgroundUrl: backgroundUrl ? base + '/background' : undefined }];
  }));
});

// Expose only the declared view and its actions, never the general workspace RPC.
router.post('/mini-apps/:id/admin-view', async (req, res) => {
  const user = res.locals.user;
  if (!allowed(user.role, 'admin')) return void res.sendStatus(403);
  const project = apps.getProject(req.params.id);
  if (!project?.adminView || !visibleAppLink(user)(project)) return void res.sendStatus(404);
  const { file, actions } = project.adminView;
  const { action, params } = req.body ?? {};
  if (action === undefined) {
    try {
      if (!/^[\w-]+\.html$/.test(file)) return void res.sendStatus(400);
      source(project.id, file);
      return void res.json({ html: apps.readFile(project.id, file) });
    } catch { return void res.sendStatus(404); }
  }
  if (typeof action !== 'string' || !Array.isArray(actions) || !actions.includes(action)) return void res.sendStatus(403);
  try {
    const { invokeService } = await import('../services/mini-app-services.js');
    res.json({ result: await invokeService(project.id, action, params, user) });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : '操作失败' });
  }
});

router.get('/mini-apps/:id/:asset', (req, res) => {
  const project = apps.getProject(req.params.id);
  if (!project || !visibleAppLink(res.locals.user)(project)) return void res.sendStatus(404);
  const file = req.params.asset === 'avatar' ? project.avatarUrl
    : req.params.asset === 'background' ? project.backgroundUrl : undefined;
  if (!file || !/\.(png|jpe?g|gif|webp|svg)$/i.test(file)) return void res.sendStatus(404);
  try {
    const dir = realpathSync(apps.getProjectDir(project.id));
    const target = realpathSync(join(dir, file));
    if (!target.startsWith(dir + sep)) return void res.sendStatus(404);
    res.set('Content-Security-Policy', 'sandbox');
    res.set('X-Content-Type-Options', 'nosniff');
    res.sendFile(target, { cacheControl: false });
  } catch { res.sendStatus(404); }
});

// Bind links to the original resource, even if a deleted ID is later reused.
router.all('/manage/:kind/:id', (req, res) => {
  const { kind, id } = req.params;
  if ((kind !== 'miniapp' && kind !== 'workflow') || /[\\/:]/.test(id) || /^\.+$/.test(id)) return void res.sendStatus(400);
  const items = shares();
  const other = items.filter(s => s.kind !== kind || s.id !== id);
  if (req.method === 'DELETE') {
    saveShares(other);
    return void res.json({ ok: true });
  }
  const workflow = kind === 'workflow' ? getWorkflow(id) : null;
  const resource = kind === 'miniapp' ? apps.getProject(id) : workflow;
  if (!resource) return void res.sendStatus(404);
  const createdAt = resource.createdAt;
  const existing = items.find(s => s.kind === kind && s.id === id && s.createdAt === createdAt);
  if (req.method === 'GET') return void res.json(existing ?? null);
  if (req.method !== 'PUT') return void res.sendStatus(400);
  const ids = req.body?.userIds;
  let userIds: string[] | undefined;
  if (ids !== undefined) {
    const accounts = new Set(listAccounts().map(account => account.id));
    if (!Array.isArray(ids) || !ids.length || ids.some(id => typeof id !== 'string' || !accounts.has(id))) {
      return void res.status(400).json({ error: '请选择有效的账号' });
    }
    userIds = [...new Set<string>(ids)];
  } else if (!roles.includes(req.body?.role)) return void res.sendStatus(400);
  if (workflow && !workflow.published) return void res.status(409).json({ error: '请先在工作流信息中开启发布' });
  const allowAssistant = kind === 'miniapp' && req.body?.allowAssistant === true;
  if (allowAssistant && !apps.getProject(id)?.enableAgents) {
    return void res.status(409).json({ error: '请先在应用中启用 AI 助手' });
  }
  const share: Share = { kind, id, createdAt, ...(allowAssistant && { allowAssistant }), key: existing?.key ?? key(), role: userIds ? 'user' : req.body.role, userIds };
  saveShares([...other, share]);
  res.json(share);
});

// Module imports cannot attach Bearer headers. Issue a short-lived, project-only
// URL and recheck the session and link on every asset request.
const tickets = new Map<string, { id: string; token: string; link?: string; expires: number }>();
function issueTicket(id: string, token: string, link?: string) {
  const now = Date.now();
  // Workspace requests move renewed tickets to the end.
  for (const [k, t] of tickets) {
    if (t.expires > now && tickets.size < 4096) break;
    tickets.delete(k);
  }
  const ticket = key();
  tickets.set(ticket, { id, token, link, expires: now + 3600000 });
  return ticket;
}
router.post('/preview/:id', (req, res) => {
  const project = apps.getProject(req.params.id);
  if (!project) return void res.sendStatus(404);
  if (project.enabled === false) return void res.sendStatus(403);
  res.json({ ticket: issueTicket(req.params.id, res.locals.token) });
});
function source(id: string, file: string) {
  const dir = realpathSync(join(apps.getProjectDir(id), 'src'));
  const target = realpathSync(apps.resolveSrcPath(id, file));
  if (!target.startsWith(dir + sep)) throw new Error('Invalid source path');
  return target;
}
router.get('/assets/:ticket/*file', (req, res) => {
  const ticket = tickets.get(req.params.ticket);
  if (!ticket || ticket.expires <= Date.now()) return void res.sendStatus(404);
  const user = currentUser(ticket.token);
  const { role } = user;
  const project = apps.getProject(ticket.id);
  if (!project) return void res.sendStatus(404);
  if (project.enabled === false) return void res.sendStatus(403);
  if (ticket.link) {
    const share = shares().find(s => s.key === ticket.link && s.createdAt === project.createdAt);
    if (!share || !canView(user, share) || (project.requireLogin && role === 'guest')) return void res.sendStatus(403);
  } else if (role !== 'root') return void res.sendStatus(403);
  try {
    res.set('Content-Security-Policy', 'sandbox');
    const file = source(ticket.id, req.params.file.join('/'));
    if (project.adminView && file === source(ticket.id, project.adminView.file)) return void res.sendStatus(404);
    res.sendFile(file, { cacheControl: false });
  } catch { res.sendStatus(404); }
});

// Media elements cannot set Authorization. Recheck the session and grant on every request.
router.get('/media/:ticket', async (req, res) => {
  const ticket = tickets.get(req.params.ticket);
  if (!ticket?.link || ticket.expires <= Date.now()) return void res.sendStatus(404);
  const user = currentUser(ticket.token);
  const app = apps.getProject(ticket.id);
  const link = shares().find(s => s.key === ticket.link && s.kind === 'miniapp' && s.id === ticket.id);
  if (!app?.requireLogin || app.enabled === false || !link || app.createdAt !== link.createdAt ||
      !user.id || !canView(user, link)) return void res.sendStatus(403);
  try {
    const { invokeService } = await import('../services/mini-app-services.js');
    const path = await invokeService(ticket.id, 'sharedMedia', req.query.path, user);
    if (typeof path !== 'string') return void res.sendStatus(404);
    const dir = realpathSync(join(apps.getProjectDir(ticket.id), 'data'));
    const file = realpathSync(apps.resolveDataPath(ticket.id, path));
    if (!file.startsWith(dir + sep)) return void res.sendStatus(404);
    res.set('Content-Security-Policy', 'sandbox');
    res.set('X-Content-Type-Options', 'nosniff');
    res.sendFile(file, { cacheControl: false });
  } catch { res.sendStatus(404); }
});

router.all(['/:key', '/:key/stats', '/:key/workspace', '/:key/assistant'], async (req, res) => {
  const workspace = req.path.endsWith('/workspace');
  const assistant = req.path.endsWith('/assistant');
  if ((workspace || assistant) ? req.method !== 'POST' : req.method !== 'GET') return void res.sendStatus(405);
  const share = shares().find(s => s.key === req.params.key);
  if (!share) return void res.sendStatus(404);
  const role = res.locals.user.role;
  const stats = req.path.endsWith('/stats');
  const deny = () => res.status(role === 'guest' ? 401 : 403).json(share.userIds
    ? { restricted: true, requireLogin: role === 'guest' } : { minimum: share.role });
  const { kind, id, createdAt } = share;
  if (kind === 'workflow') {
    if (stats || workspace || assistant) return void res.sendStatus(404);
    if (!canView(res.locals.user, share)) return void deny();
    const wf = getWorkflow(id);
    if (!wf?.published || wf.createdAt !== createdAt) return void res.sendStatus(404);
    res.json({ kind, name: wf.name,
      nodes: wf.nodes.map(({ id, label, position }) => ({ id, data: { label }, position })),
      edges: wf.edges.map(({ id, source, target }) => ({ id, source, target })) });
    return;
  }
  const app = apps.getProject(id);
  if (!app || app.createdAt !== createdAt) return void res.sendStatus(404);
  if (app.enabled === false) return void res.status(403).json({ disabled: true });
  if (app.requireLogin && role === 'guest') {
    return void res.status(401).json({ minimum: share.role === 'guest' ? 'user' : share.role, requireLogin: true });
  }
  if (!canView(res.locals.user, share)) return void deny();
  const allowAssistant = !!res.locals.user.id && share.allowAssistant === true && app.enableAgents === true;
  if (assistant) {
    if (!allowAssistant) return void res.sendStatus(403);
    const { sharedAssistant } = await import('./shared-assistant.js');
    const authorized = () => {
      const link = shares().find(s => s.key === share.key && s.id === id && s.createdAt === createdAt);
      const user = currentUser(res.locals.token);
      const current = apps.getProject(id);
      return !!link?.allowAssistant && user.id === res.locals.user.id && canView(user, link)
        && current?.createdAt === createdAt && current.enabled !== false && current.enableAgents === true;
    };
    if (!authorized()) return void res.sendStatus(403);
    const stop = sharedAssistant(app, share.key, req.body, res, authorized);
    if (stop) {
      const recheck = () => { if (!authorized()) stop(); };
      activeChats.add(recheck);
      res.once('close', () => activeChats.delete(recheck));
    }
    return;
  }
  if (workspace) {
    if (!app.requireLogin || app.type !== 'react') return void res.sendStatus(403);
    const { invokeService, hasService } = await import('../services/mini-app-services.js');
    if (!hasService(id, 'sharedWorkspace')) return void res.sendStatus(403);
    const token = req.get('X-Share-Ticket') || '';
    const ticket = tickets.get(token);
    if (ticket?.link === share.key && ticket.token === res.locals.token) {
      tickets.delete(token);
      tickets.set(token, { ...ticket, expires: Date.now() + 3600000 });
    }
    try {
      const result = await invokeService(id, 'sharedWorkspace', req.body, res.locals.user);
      return void res.json({ result });
    } catch (error) {
      return void res.status(400).json({ error: error instanceof Error ? error.message : '操作失败' });
    }
  }
  if (stats) {
    // A signed-in viewer may query only the app's opt-in personal report.
    // Never proxy arbitrary workspace service calls or accept a caller-supplied identity.
    if (!app.requireLogin) return void res.sendStatus(403);
    const { start, end } = req.query;
    if (typeof start !== 'string' || typeof end !== 'string') return void res.sendStatus(400);
    const { invokeService } = await import('../services/mini-app-services.js');
    try {
      const report = await invokeService(id, 'getSharedStats', { start: Number(start), end: Number(end) }, res.locals.user);
      return void res.json(report);
    } catch {
      return void res.sendStatus(400);
    }
  }
  const { name, type, mainFile } = app;
  const workspaceTicket = app.requireLogin && type === 'react' &&
    (await import('../services/mini-app-services.js')).hasService(id, 'sharedWorkspace')
    ? issueTicket(id, res.locals.token, share.key) : undefined;
  const dist = app.storeDist && apps.readDistBundle(id);
  if (dist) return void res.json({ kind, name, type, allowAssistant, workspaceTicket, compiled: true, sourceCode: dist.code, compiledCss: dist.css });
  const files: Record<string, string> = Object.create(null);
  for (const file of type === 'html' ? [mainFile] : apps.getFileTree(id)) {
    if (file === app.adminView?.file) continue;
    if (file !== mainFile && !/\.(?:[cm]?[jt]sx?|css|json|svg|html|txt|md)$/i.test(file)) continue;
    source(id, file);
    files[file] = apps.readFile(id, file) ?? '';
  }
  res.json({ kind, name, type, allowAssistant, workspaceTicket, mainFile, files, sourceCode: files[mainFile],
    ticket: type === 'html' ? issueTicket(id, role === 'guest' ? '' : res.locals.token, share.key) : undefined });
});
export default router;
