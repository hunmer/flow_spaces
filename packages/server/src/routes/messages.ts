import { Router } from 'express';
import { currentUser, listAccounts, type Identity } from '../services/accounts.js';
import { shares, visibleAppLink } from '../services/share-access.js';
import { getProject, listProjects, type MiniAppProject } from '../storage/mini-app-store.js';
import { closeCollaboration, collaborationInfo, collaborationProjects, deliver, inbox, isMember, markRead, unread } from '../storage/messages.js';
import { notifyInbox, recheckChannels } from '../ws/users.js';

const router = Router();
const validId = (id: unknown): id is string => typeof id === 'string' && !!id.trim() && id.length <= 160;

router.get('/unread', (_req, res) => {
  res.json({ unread: unread(res.locals.user.id) });
});

function inboxHref(href?: string, project?: string) {
  if (!href || !project) return href;
  const url = new URL(href, 'http://localhost');
  url.searchParams.set('boardId', project);
  return url.pathname + url.search;
}

function sendLetters(sender: string, recipients: string[], body: string, app?: MiniAppProject, project?: string, update = false) {
  const letters = deliver(sender, recipients, body, app, project, update);
  if (!letters) return false;
  for (const { recipient, id } of letters) {
    notifyInbox(recipient, user => ({
      id, sender, body, source: app?.name,
      href: app && inboxHref(visibleAppLink(user)(app), project),
    }));
  }
  return true;
}

router.get('/inbox', (req, res) => {
  const user: Identity = res.locals.user;
  const before = Number(req.query.before ?? Number.MAX_SAFE_INTEGER);
  if (!Number.isSafeInteger(before)) return void res.sendStatus(400);
  const page = inbox(user.id!, before);
  const apps = new Map(listProjects().map(app => [app.id, app]));
  const link = visibleAppLink(user);
  res.json({ unread: page.unread, more: page.messages.length > 30, messages: page.messages.slice(0, 30).map(row => {
    const source = row.source && JSON.parse(String(row.source));
    const app = source && apps.get(source.id);
    const href = app && app.createdAt === source.createdAt ? link(app) : undefined;
    return { ...row, source: source?.name, href: inboxHref(href, row.project ? String(row.project) : undefined) };
  }) });
});

router.post('/read', (req, res) => {
  const id = req.body?.id;
  if (id !== 'all' && !Number.isSafeInteger(id)) return void res.sendStatus(400);
  markRead(res.locals.user.id, id);
  notifyInbox(res.locals.user.id);
  res.json({ ok: true });
});

router.post('/send', (req, res) => {
  const user: Identity = res.locals.user;
  const { to, body, appId } = req.body ?? {};
  if (!validId(to) || typeof body !== 'string' || !body.trim() || body.length > 4000) return void res.sendStatus(400);
  const recipient = listAccounts().find(account => account.id === to);
  if (!recipient) return void res.status(404).json({ error: '收件账号不存在' });
  const app = appId == null ? undefined : getProject(appId);
  if (appId != null && (!app || !visibleAppLink(user)(app) || !visibleAppLink(recipient)(app))) {
    return void res.status(403).json({ error: '双方均需有来源应用的访问权限' });
  }
  sendLetters(user.id!, [to], body.trim(), app ?? undefined);
  res.json({ ok: true });
});

function candidates(app: MiniAppProject, user: Identity) {
  const available = shares().filter(s => s.kind === 'miniapp' && s.id === app.id);
  return listAccounts().filter(u => u.id !== user.id && visibleAppLink(u, available)(app))
    .map(({ id, displayName }) => ({ id, name: displayName || id }));
}

router.use('/apps/:id', (req, res, next) => {
  const app = getProject(req.params.id);
  if (app?.allowCollaboration !== true || !visibleAppLink(res.locals.user)(app)) return void res.sendStatus(403);
  res.locals.app = app;
  next();
});

router.get('/apps/:id/users', (_req, res) => {
  res.json(candidates(res.locals.app, res.locals.user));
});

router.get('/apps/:id/projects', (_req, res) => {
  res.json(collaborationProjects(res.locals.app, res.locals.user.id));
});

router.get('/apps/:id/projects/:project', (req, res) => {
  res.json(collaborationInfo(res.locals.app, req.params.project, res.locals.user.id));
});

router.post('/apps/:id/projects/:project/close', (req, res) => {
  if (!closeCollaboration(res.locals.app, req.params.project, res.locals.user.id)) {
    return void res.status(403).json({ error: '仅创建人可关闭项目协同' });
  }
  recheckChannels();
  res.json({ ok: true });
});

router.post('/apps/:id/projects/:project/sync', async (req, res) => {
  const user: Identity = res.locals.user;
  const app: MiniAppProject = res.locals.app;
  const project = req.params.project;
  if (!isMember(app, project, user.id!)) return void res.sendStatus(403);
  const { syncDocument } = await import('../services/document-sync.js');
  try {
    const result = await syncDocument(app, user, project, req.body, () => {
      const current = getProject(app.id);
      const caller = currentUser(res.locals.token);
      return caller.id === user.id && current?.allowCollaboration === true && current.createdAt === app.createdAt
        && !!visibleAppLink(caller)(current) && isMember(current, project, user.id!);
    });
    res.json(result);
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : '协同保存失败' });
  }
});

router.post(['/apps/:id/projects', '/apps/:id/projects/:project/members'], async (req, res) => {
  const user: Identity = res.locals.user;
  const app: MiniAppProject = res.locals.app;
  const { title, userIds } = req.body ?? {};
  const update = req.params.project !== undefined;
  const projectId = update ? req.params.project : req.body?.projectId;
  if (update && !collaborationInfo(app, projectId, user.id!).owner) {
    return void res.status(403).json({ error: '仅创建人可修改协同成员' });
  }
  if (!validId(projectId) || !validId(title) || !Array.isArray(userIds) || !userIds.length || userIds.length > 100) {
    return void res.status(400).json({ error: '请填写项目名称并选择 1 至 100 位协同成员' });
  }
  const members = [...new Set<string>(userIds)];
  const { hasService, invokeService } = await import('../services/mini-app-services.js');
  // Apps with their own project store can verify ownership before registering a channel.
  if (hasService(app.id, 'collaborationProject')) {
    const verified = await invokeService(app.id, 'collaborationProject', { projectId, title }, user).catch(() => false);
    if (verified !== true) return void res.status(403).json({ error: '仅创建人可管理项目协同，请确认项目已保存' });
  }
  const current = getProject(app.id);
  const allowed = new Set(candidates(app, user).map(u => u.id));
  if (current?.createdAt !== app.createdAt || current.allowCollaboration !== true || !visibleAppLink(user)(current)
    || !members.every(id => validId(id) && allowed.has(id))) {
    return void res.status(403).json({ error: '请选择已获应用访问权限的其他用户' });
  }
  if (!sendLetters(user.id!, members, '你已加入 ' + (user.displayName || user.id) + ' 的协同项目「' + title + '」', app, projectId, update)) {
    return void res.status(409).json({ error: '项目已开启协同' });
  }
  if (update) recheckChannels();
  res.json({ ok: true });
});

export default router;
