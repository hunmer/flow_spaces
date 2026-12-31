/** JSON snapshots. Collections are ordered by stable entity IDs, never by array index. */
export type SyncData = Record<string, unknown>;
export type SyncSchema = { fields: string[]; collections: Record<string, string> };
type Id = string | number;
export type SyncOperation =
  | { op: 'set'; field: string; path?: string[]; value?: unknown }
  | { op: 'insert'; collection: string; item: SyncData; after: Id | null }
  | { op: 'remove'; collection: string; id: Id }
  | { op: 'move'; collection: string; id: Id; after: Id | null }
  | { op: 'update'; collection: string; id: Id; path?: string[]; changes: SyncData; unset?: string[] }
  | { op: 'replace'; data: SyncData };
export type SyncPacket = { revision: number; data?: SyncData; operations?: SyncOperation[] };
export type SyncRequest = {
  documentId: string; schema: SyncSchema; mode: 'managed' | 'adapter'; revision: number;
  initial?: SyncData; requestId?: string; operations?: SyncOperation[];
};

function check(ok: unknown): asserts ok {
  if (!ok) throw Error('无效的协同数据、字段或实体 ID');
}
const object = (v: unknown): v is SyncData => !!v && typeof v === 'object' && !Array.isArray(v);
const key = (k: unknown): k is string => typeof k === 'string' && !!k && !['__proto__', 'constructor', 'prototype'].includes(k);
const id = (v: unknown): v is Id => typeof v === 'string' ? !!v : Number.isSafeInteger(v);

export function syncSchema(schema: SyncSchema): SyncSchema {
  check(object(schema) && Array.isArray(schema.fields) && object(schema.collections));
  const names = [...schema.fields, ...Object.keys(schema.collections)];
  check(names.length && names.every(key) && new Set(names).size === names.length && Object.values(schema.collections).every(key));
  return {
    fields: [...schema.fields].sort(),
    collections: Object.fromEntries(Object.keys(schema.collections).sort().map(k => [k, schema.collections[k]])),
  };
}

function index(items: unknown, by: string) {
  const result = new Map<Id, SyncData>();
  if (items === undefined) return result;
  check(Array.isArray(items));
  for (const item of items) {
    check(object(item));
    const value = item[by];
    check(id(value) && !result.has(value));
    result.set(value, item);
  }
  return result;
}

// Only declared keys cross the wire. Local UI state can live beside the document.
export function syncSnapshot(data: SyncData, schema: SyncSchema): SyncData {
  check(object(data));
  const result: SyncData = {};
  for (const field of schema.fields) if (Object.hasOwn(data, field) && data[field] !== undefined) result[field] = data[field];
  for (const [name, by] of Object.entries(schema.collections)) {
    index(data[name], by);
    result[name] = data[name] ?? [];
  }
  return result;
}

function changes(before: SyncData, after: SyncData, emit: (path: string[], values: SyncData, unset: string[]) => void, path: string[] = []) {
  if (before === after) return;
  const values: SyncData = {}, unset: string[] = [];
  for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
    check(key(k));
    const a = before[k], b = after[k];
    if (a === b) continue;
    if (object(a) && object(b)) changes(a, b, emit, [...path, k]);
    else if (b === undefined) unset.push(k);
    else if (!Array.isArray(b) || JSON.stringify(a) !== JSON.stringify(b)) values[k] = b;
  }
  if (unset.length || Object.keys(values).length) emit(path, values, unset);
}

export function diffDocument(before: SyncData, after: SyncData, schema: SyncSchema): SyncOperation[] {
  const ops: SyncOperation[] = [];
  for (const field of schema.fields) {
    changes({ [field]: before[field] }, { [field]: after[field] }, (parent, values, unset) => {
      for (const k of [...Object.keys(values), ...unset]) {
        ops.push({ op: 'set', field, path: [...parent, k].slice(1), value: values[k] });
      }
    });
  }
  for (const [collection, by] of Object.entries(schema.collections)) {
    if (before[collection] === after[collection]) continue;
    const prev = index(before[collection], by), next = index(after[collection], by);
    const order: Id[] = [];
    for (const id of prev.keys()) {
      if (next.has(id)) order.push(id);
      else ops.push({ op: 'remove', collection, id });
    }
    let i = 0;
    for (const [id, item] of next) {
      const old = prev.get(id), after = order[i - 1] ?? null;
      if (!old) {
        ops.push({ op: 'insert', collection, item, after });
        order.splice(i, 0, id);
      } else {
        changes(old, item, (path, changes, unset) => {
          ops.push({ op: 'update', collection, id, path, changes, ...(unset.length && { unset }) });
        });
        if (order[i] !== id) {
          ops.push({ op: 'move', collection, id, after });
          order.splice(order.indexOf(id, i), 1);
          order.splice(i, 0, id);
        }
      }
      i++;
    }
  }
  return ops;
}

function patch(source: unknown, path: string[], values: SyncData, unset: string[]): SyncData {
  check(Array.isArray(path) && path.length <= 64 && path.every(key));
  const result = object(source) ? { ...source } : {};
  if (path.length) {
    const [head, ...rest] = path;
    result[head] = patch(result[head], rest, values, unset);
  } else {
    check(object(values) && Object.keys(values).every(key) && Array.isArray(unset) && unset.every(key));
    Object.assign(result, values);
    for (const k of unset) delete result[k];
  }
  return result;
}

export function applyDocument(source: SyncData, ops: SyncOperation[], schema: SyncSchema): SyncData {
  let result = { ...source };
  const lists = new Map<string, Map<Id, SyncData>>();
  const orders = new Map<string, Id[]>();
  for (const op of ops) {
    check(object(op));
    if (op.op === 'replace') {
      check(ops.length === 1);
      for (const field of schema.fields) delete result[field];
      return { ...result, ...syncSnapshot(op.data, schema) };
    }
    if (op.op === 'set') {
      check(schema.fields.includes(op.field));
      const path = op.path ?? [];
      check(Array.isArray(path) && path.every(key));
      const last = path.at(-1) ?? op.field;
      const values = op.value === undefined ? {} : { [last]: op.value };
      result = patch(result, path.length ? [op.field, ...path.slice(0, -1)] : [], values, op.value === undefined ? [last] : []);
      continue;
    }
    const name = op.collection;
    check(key(name) && Object.hasOwn(schema.collections, name));
    const by = schema.collections[name];
    if (!lists.has(name)) {
      const list = index(source[name], by);
      lists.set(name, list);
      orders.set(name, [...list.keys()]);
    }
    const list = lists.get(name)!, order = orders.get(name)!;
    const itemId = op.op === 'insert' ? op.item?.[by] : op.id;
    check(id(itemId));
    const old = list.get(itemId);
    if (op.op === 'update') {
      if (!old) continue; // A stale edit must not resurrect a deleted entity.
      const next = patch(old, op.path ?? [], op.changes, op.unset ?? []);
      check(next[by] === itemId);
      list.set(itemId, next);
    } else if (op.op === 'remove') {
      if (list.delete(itemId)) order.splice(order.indexOf(itemId), 1);
    } else {
      check(op.op === 'insert' || op.op === 'move');
      check(op.after === null || (id(op.after) && op.after !== itemId));
      if (op.op === 'insert') {
        check(object(op.item));
        if (old) continue;
        list.set(itemId, op.item);
      } else {
        if (!old) continue;
        order.splice(order.indexOf(itemId), 1);
      }
      const pos = op.after === null ? 0 : order.indexOf(op.after) + 1 || order.length;
      order.splice(pos, 0, itemId);
    }
  }
  for (const [name, list] of lists) result[name] = orders.get(name)!.map(k => list.get(k));
  return result;
}
