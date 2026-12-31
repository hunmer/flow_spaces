import { applyDocument, diffDocument, syncSchema, syncSnapshot,
  type SyncData, type SyncPacket, type SyncRequest, type SyncSchema } from '@flow-spaces/shared';

export type DocumentOptions = Partial<SyncSchema> & {
  documentId: string;
  mode?: 'managed' | 'adapter';
  initial?: SyncData;
  conflict?: 'overwrite';
  debounce?: number;
  onChange?(value: SyncData, info: { revision: number; rebase: (value: SyncData) => SyncData }): void;
  onStatus?(status: 'saving' | 'saved' | 'failed'): void;
  onError?(error: Error): void;
};
type Request = (body: SyncRequest) => Promise<SyncPacket>;

function configuration(options: DocumentOptions) {
  const { documentId, mode = 'managed', fields = [], collections = {} } = options;
  return { documentId, mode, schema: syncSchema({ fields, collections }) };
}
const unique = () => crypto.randomUUID?.() ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');

// Also usable after reopening an inactive tab whose undo history is still in memory.
export function rebaseDocument(options: DocumentOptions, before: SyncData, after: SyncData) {
  const { schema } = configuration(options);
  const ops = diffDocument(before, after, schema);
  return (snapshot: SyncData) => snapshot === before ? after
    : ops.length ? applyDocument(snapshot, ops, schema) : snapshot;
}

// One-off edits to a different document must not switch the active presence channel.
export async function commitDocument(options: DocumentOptions, before: SyncData, after: SyncData, request: Request) {
  const config = configuration(options);
  const operations = diffDocument(before, after, config.schema);
  if (!operations.length) return;
  return request({ ...config, revision: -1, operations, requestId: unique(),
    initial: config.mode === 'managed' ? syncSnapshot(before, config.schema) : undefined });
}

export function createDocumentSync(options: DocumentOptions, request: Request, onDestroy?: () => void) {
  const config = configuration(options);
  const { schema } = config;
  let base = options.initial ?? {};
  let local = base;
  let revision = -1, wanted = -1, retryDelay = 1000;
  let stopped = false, refresh = true, write = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;
  let batch: { body: SyncRequest; snapshot: SyncData } | undefined;

  // Preserve edits typed after submission. Remote changes are never queued as local edits.
  function accept(packet: SyncPacket, submitted: SyncData) {
    if (stopped || packet.revision < revision) return;
    const server = packet.data ? applyDocument(base, [{ op: 'replace', data: packet.data }], schema)
      : applyDocument(base, packet.operations!, schema);
    const pending = diffDocument(submitted, local, schema);
    const merged = pending.length ? applyDocument(server, pending, schema) : server;
    const changes = diffDocument(local, merged, schema);
    const previous = local;
    const next = changes.length ? applyDocument(previous, changes, schema) : previous;
    const rebase = (value: SyncData) => value === previous ? next : applyDocument(value, changes, schema);
    revision = packet.revision;
    local = next;
    base = pending.length ? server : local;
    if (changes.length) options.onChange?.(local, { revision, rebase });
  }

  function schedule(ms: number) {
    clearTimeout(timer);
    timer = setTimeout(() => { void flush().catch(() => {}); }, ms);
  }

  async function drain() {
    while (!stopped && (refresh || write || batch || wanted > revision)) {
      const read = refresh || wanted > revision;
      refresh = false;
      if (!batch && write) {
        write = false;
        const operations = diffDocument(base, local, schema);
        if (operations.length) {
          batch = { snapshot: local, body: { ...config, revision, operations, requestId: unique() } };
        } else {
          base = local;
          options.onStatus?.('saved');
        }
      }
      if (!batch && !read) continue;
      const outgoing = batch;
      const body = outgoing?.body ?? { ...config, revision };
      if (revision === -1 && config.mode === 'managed') body.initial = syncSnapshot(base, schema);
      const packet = await request(body);
      if (stopped) return;
      batch = undefined;
      retryDelay = 1000;
      accept(packet, outgoing?.snapshot ?? base);
      if (outgoing && local === base) options.onStatus?.('saved');
    }
  }

  function run(): Promise<void> {
    if (stopped) return Promise.reject(Error('协同文档已关闭'));
    if (!running) {
      running = drain().catch(error => {
        if (!stopped) {
          refresh = true;
          // Retain the exact request ID after a lost acknowledgement. A rejected
          // validation can instead be corrected by the next local update.
          if (error.status >= 400 && error.status < 500) batch = undefined;
          else {
            schedule(retryDelay);
            retryDelay = Math.min(30000, retryDelay * 2);
          }
          options.onStatus?.('failed');
          options.onError?.(error);
        }
        throw error;
      }).finally(() => { running = undefined; });
    }
    return running;
  }

  function flush() {
    clearTimeout(timer);
    write = true;
    return run();
  }

  function reload() {
    if (stopped) return;
    refresh = true;
    void run().catch(() => {});
  }

  function receive(packet: SyncPacket) {
    if (stopped || packet.revision <= revision) return;
    if (!running && !batch && revision >= 0 && packet.revision === revision + 1 && packet.operations) {
      accept(packet, base);
    } else {
      wanted = Math.max(wanted, packet.revision);
      void run().catch(() => {});
    }
  }

  function destroy() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    onDestroy?.();
  }

  const ready = run().then(() => local);
  void ready.catch(() => {});
  const api = {
    ready, flush, destroy,
    get revision() { return revision; },
    update(value: SyncData) {
      if (stopped || local === value) return;
      local = value;
      options.onStatus?.('saving');
      schedule(options.debounce ?? 350);
    },
  };
  function deny() {
    destroy();
    options.onStatus?.('failed');
    options.onError?.(Error('协同权限已撤销，已停止同步'));
  }
  return { api, reload, receive, deny };
}
