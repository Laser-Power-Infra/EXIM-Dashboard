import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { Pool } from "pg";

const globalForDb = globalThis as unknown as { eximPool?: Pool; eximReady?: Promise<void> };

function pool(): Pool {
  if (!globalForDb.eximPool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    globalForDb.eximPool = new Pool({ connectionString: url, max: 10 });
  }
  return globalForDb.eximPool;
}

/** The pool, with the schema applied once per process. */
export async function db(): Promise<Pool> {
  const p = pool();
  if (!globalForDb.eximReady) {
    // schema.sql first, then each feature's own tables (db/features/*.sql), in name order.
    const dir = path.join(process.cwd(), "db");
    const features = path.join(dir, "features");
    const files = [
      path.join(dir, "schema.sql"),
      ...(existsSync(features)
        ? readdirSync(features)
            .filter((f) => f.endsWith(".sql"))
            .sort()
            .map((f) => path.join(features, f))
        : []),
    ];
    const sql = files.map((f) => readFileSync(f, "utf8")).join("\n");
    globalForDb.eximReady = p.query(sql).then(
      () => undefined,
      (err) => {
        globalForDb.eximReady = undefined;
        throw err;
      },
    );
  }
  await globalForDb.eximReady;
  return p;
}
