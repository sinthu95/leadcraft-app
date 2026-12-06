/**
 * Dateispeicher: privater R2-Bucket, wenn gebunden; sonst Ersatz in D1 (für Demo ohne aktiviertes R2).
 * Bietet nur die Teile der R2-Schnittstelle, die die App nutzt.
 */
export interface FileStore {
  readonly kind: 'r2' | 'd1';
  readonly maxBytes: number;
  put(key: string, data: Uint8Array, opts?: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> }): Promise<unknown>;
  get(key: string): Promise<{ body: ReadableStream | Uint8Array } | null>;
  delete(key: string): Promise<void>;
  list(opts: { prefix: string }): Promise<{ objects: { key: string }[] }>;
}

export function r2Store(b: R2Bucket): FileStore {
  return {
    kind: 'r2',
    maxBytes: 20 * 1024 * 1024,
    put: (k, d, o) => b.put(k, d, o),
    get: async (k) => {
      const o = await b.get(k);
      return o ? { body: o.body } : null;
    },
    delete: (k) => b.delete(k),
    list: async (o) => ({ objects: (await b.list(o)).objects.map((x) => ({ key: x.key })) }),
  };
}

export function d1Store(db: D1Database): FileStore {
  return {
    kind: 'd1',
    maxBytes: 1_500_000,
    put: (k, d, o) =>
      db
        .prepare(`INSERT INTO file_blobs (key, data, content_type, created_at) VALUES (?,?,?,?) ON CONFLICT(key) DO UPDATE SET data=excluded.data, content_type=excluded.content_type`)
        .bind(k, d, o?.httpMetadata?.contentType ?? null, new Date().toISOString())
        .run(),
    get: async (k) => {
      const r = await db.prepare(`SELECT data FROM file_blobs WHERE key=?`).bind(k).first<{ data: ArrayBuffer | number[] }>();
      if (!r) return null;
      return { body: r.data instanceof ArrayBuffer ? new Uint8Array(r.data) : new Uint8Array(r.data) };
    },
    delete: async (k) => {
      await db.prepare(`DELETE FROM file_blobs WHERE key=?`).bind(k).run();
    },
    list: async (o) => ({ objects: (await db.prepare(`SELECT key FROM file_blobs WHERE key LIKE ?`).bind(o.prefix + '%').all<{ key: string }>()).results }),
  };
}
