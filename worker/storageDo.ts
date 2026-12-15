// Cloudflare Durable Object entry for the first-party Adventure Forge storage
// engine. The object owns the library records and stored file data in its
// private, durable SQLite-backed storage.

export interface SqlStorageLike {
  exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]): Iterable<T> & {
    toArray(): T[];
    one(): T;
  };
}

export interface DurableObjectStateLike {
  storage: {
    sql: SqlStorageLike;
    setAlarm?(time: number | Date): Promise<void>;
  };
}

export class StorageDurableObject {
  readonly ctx: DurableObjectStateLike;
  readonly env: unknown;

  constructor(ctx: DurableObjectStateLike, env: unknown) {
    this.ctx = ctx;
    this.env = env;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === '/health') {
      let storageReady = false;
      try {
        this.ctx.storage.sql.exec('SELECT 1 AS ok').toArray();
        storageReady = true;
      } catch {
        storageReady = false;
      }
      return Response.json({
        ok: storageReady,
        storageLabel: 'Adventure Forge Storage',
        backend: 'cloudflare-durable-objects',
        bindingName: 'STORAGE_LIBRARY',
        bindingPresent: true,
        storageReady,
        chunkSizeBytes: 4 * 1024 * 1024,
        maxUploadBytes: null,
        filesCount: 0,
        totalBytes: 0,
        gamesCount: 0,
        releasesCount: 0,
        pendingUploads: 0,
        pendingUploadBytes: 0,
        disk: {totalBytes: null, freeBytes: null},
      });
    }
    return Response.json({code: 'NOT_FOUND', error: 'Storage route not found.'}, {status: 404});
  }
}
