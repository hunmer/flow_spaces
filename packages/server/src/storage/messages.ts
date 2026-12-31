import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { ensureDir, getDataDir } from './json-store.js';
import type { MiniAppProject } from './mini-app-store.js';

export function appKey(app: MiniAppProject) {
  return JSON.stringify([app.id, app.createdAt]);
}

function withDb<T>(run: (db: DatabaseSync) => T) {
  ensureDir(getDataDir());
  const db = new DatabaseSync(join(getDataDir(), 'messages.sqlite'));
  try {
    db.exec(`CREATE TABLE IF NOT EXISTS collaboration (
      app TEXT, project TEXT, owner TEXT, members TEXT, PRIMARY KEY (app, project)
    );
    CREATE TABLE IF NOT EXISTS inbox (
      id INTEGER PRIMARY KEY, recipient TEXT NOT NULL, sender TEXT NOT NULL,
      body TEXT NOT NULL, source TEXT, project TEXT, createdAt INTEGER NOT NULL, seen INTEGER DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS recipient_messages ON inbox(recipient, id);
    CREATE INDEX IF NOT EXISTS unread_messages ON inbox(recipient) WHERE seen=0;`);
    return run(db);
  } finally { db.close(); }
}

export function isMember(app: MiniAppProject, project: string, id: string) {
  return withDb(db => {
    const row = db.prepare('SELECT members FROM collaboration WHERE app=? AND project=?').get(appKey(app), project);
    return !!row && JSON.parse(String(row.members)).includes(id);
  });
}

// Return only this account's active projects for this installation, newest first.
export function collaborationProjects(app: MiniAppProject, id: string) {
  return withDb(db => db.prepare(`SELECT project FROM collaboration
    WHERE app=? AND EXISTS (SELECT 1 FROM json_each(members) WHERE value=?)
    ORDER BY rowid DESC`).all(appKey(app), id).map(row => String(row.project)));
}

export function collaborationInfo(app: MiniAppProject, project: string, id: string) {
  return withDb(db => {
    const row = db.prepare('SELECT owner,members FROM collaboration WHERE app=? AND project=?').get(appKey(app), project);
    const members: string[] = row ? JSON.parse(String(row.members)) : [];
    const owner = row?.owner === id && members.length > 0;
    return { member: members.includes(id), owner, userIds: owner ? members.filter(user => user !== id) : undefined };
  });
}

export function closeCollaboration(app: MiniAppProject, project: string, owner: string) {
  // Keep the owner so a different account cannot reopen an existing managed document.
  return withDb(db => !!db.prepare("UPDATE collaboration SET members='[]' WHERE app=? AND project=? AND owner=? RETURNING project")
    .get(appKey(app), project, owner));
}

export function deliver(sender: string, recipients: string[], body: string, app?: MiniAppProject, project?: string, update = false) {
  return withDb(db => {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (app && project) {
        const members = JSON.stringify([sender, ...recipients].sort());
        const key = appKey(app);
        const existing = db.prepare('SELECT owner,members FROM collaboration WHERE app=? AND project=?').get(key, project);
        const closed = existing?.members === '[]';
        if (update || closed) {
          if (!existing || existing.owner !== sender || (update && closed)) {
            db.exec('ROLLBACK');
            return false;
          }
          const previous = new Set<string>(JSON.parse(String(existing.members)));
          recipients = recipients.filter(id => !previous.has(id));
          db.prepare('UPDATE collaboration SET members=? WHERE app=? AND project=?').run(members, key, project);
        } else if (existing) {
          db.exec('ROLLBACK');
          return existing.owner === sender && existing.members === members ? [] : false;
        } else {
          db.prepare('INSERT INTO collaboration VALUES (?,?,?,?)').run(key, project, sender, members);
        }
      }
      const insert = db.prepare('INSERT INTO inbox(recipient,sender,body,source,project,createdAt) VALUES (?,?,?,?,?,?) RETURNING id');
      const source = app ? JSON.stringify({ id: app.id, name: app.name, createdAt: app.createdAt }) : null;
      const delivered = recipients.map(recipient => {
        const result = insert.get(recipient, sender, body, source, project ?? null, Date.now())!;
        return { recipient, id: Number(result.id) };
      });
      db.exec('COMMIT');
      return delivered;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  });
}

function unreadCount(db: DatabaseSync, user: string) {
  return db.prepare('SELECT COUNT(*) AS count FROM inbox WHERE recipient=? AND seen=0').get(user)!.count;
}

export function unread(user: string) {
  return withDb(db => unreadCount(db, user));
}

export function inbox(user: string, before: number) {
  return withDb(db => ({
    unread: unreadCount(db, user),
    messages: db.prepare(`SELECT id,sender,body,source,project,createdAt,seen FROM inbox
      WHERE recipient=? AND id<? ORDER BY id DESC LIMIT 31`).all(user, before),
  }));
}

export function markRead(user: string, id: number | 'all') {
  withDb(db => db.prepare("UPDATE inbox SET seen=1 WHERE recipient=? AND (id=? OR ?='all')").run(user, id, id));
}
