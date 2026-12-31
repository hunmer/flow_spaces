import { applyDocument, diffDocument, syncSchema, syncSnapshot, type SyncData,
  type SyncRequest, type SyncSchema, type SyncPacket } from '@flow-spaces/shared';
import { openDb } from '../storage/mini-app-db.js';
import { appKey } from '../storage/messages.js';
import type { MiniAppProject } from '../storage/mini-app-store.js';
import type { Identity } from './accounts.js';
import { documentChanged } from '../ws/users.js';
import { hasService, invokeService } from './mini-app-services.js';

type Adapter = {
  database: string;
  schema: SyncSchema;
  read(): SyncData;
  write(data: SyncData): void;
};
type Row = { revision: number; schema: string; body: string | null; recent: string };

function snapshot(data: SyncData, schema: SyncSchema) {
  if (!data || typeof data.then === 'function') throw Error('适配器必须同步读写');
  return syncSnapshot(data, schema);
}

// The app supplies only synchronous storage hooks. The host owns the transaction,
// revision and receipt, so a failed hook cannot publish a partial write.
export async function syncDocument(app: MiniAppProject, user: Identity, projectId: string, input: SyncRequest,
  authorized: () => boolean): Promise<SyncPacket> {
  const { documentId, mode, revision, operations = [], requestId } = input;
  if (typeof documentId !== 'string' || !documentId.trim() || documentId.length > 160 ||
      !Number.isSafeInteger(revision) || revision < -1 || !Array.isArray(operations) || operations.length > 20000 ||
      (operations.length && (typeof requestId !== 'string' || !requestId || requestId.length > 128))) {
    throw Error('无效的协同请求');
  }
  const schema = syncSchema(input.schema);
  const definition = JSON.stringify(schema);
  const custom = hasService(app.id, 'collaborationAdapter');
  if (mode !== (custom ? 'adapter' : 'managed')) throw Error('协同存储模式不匹配');
  const adapter = custom ? await invokeService(app.id, 'collaborationAdapter', { projectId, documentId }, user) as Adapter : null;
  if (custom && (!adapter || JSON.stringify(syncSchema(adapter.schema)) !== definition)) throw Error('协同文档结构不匹配');
  if (adapter && [adapter.read, adapter.write].some(fn => typeof fn !== 'function' || fn.constructor.name === 'AsyncFunction')) {
    throw Error('适配器必须提供同步 read 和 write');
  }
  if (!authorized()) throw Error('协同权限已变更');
  const db = openDb(app.id, adapter ? adapter.database : 'collaboration');
  const key = JSON.stringify([appKey(app), projectId, documentId]);
  db.exec(`CREATE TABLE IF NOT EXISTS flow_sync_documents (
    id TEXT PRIMARY KEY, revision INTEGER NOT NULL, schema TEXT NOT NULL, body TEXT, recent TEXT NOT NULL
  )`);
  let change: SyncPacket | undefined;
  const reply = db.transaction(() => {
    const row = db.prepare('SELECT * FROM flow_sync_documents WHERE id=?').get(key) as Row | undefined;
    if (row && (row.schema !== definition || (row.body === null) !== !!adapter)) throw Error('协同文档结构已变化');
    const old = snapshot(adapter ? adapter.read() : row ? JSON.parse(row.body!) : input.initial ?? {}, schema);
    let version = row?.revision ?? 0;
    const recent: string[] = row ? JSON.parse(row.recent) : [];
    const receipt = JSON.stringify([user.id, requestId]);
    let data = old;
    const commit = operations.length > 0 && !recent.includes(receipt);
    if (commit) {
      data = applyDocument(old, operations, schema);
      if (adapter) {
        if (adapter.write(structuredClone(data)) !== undefined) throw Error('适配器 write 必须同步执行且无返回值');
        data = snapshot(adapter.read(), schema);
      }
      const applied = diffDocument(old, data, schema);
      if (applied.length) change = { revision: ++version, operations: applied };
      recent.push(receipt);
    }
    if (!row || commit) {
      db.prepare('INSERT OR REPLACE INTO flow_sync_documents (id,revision,schema,body,recent) VALUES (?,?,?,?,?)')
        .run(key, version, definition, adapter ? null : JSON.stringify(data), JSON.stringify(recent.slice(-128)));
    }
    if (change && revision === version - 1) return change;
    return { revision: version, data };
  }).immediate();
  if (change) documentChanged(appKey(app), projectId, documentId, change);
  return reply;
}
