// A Postgres server in memory, for local runs on a machine with no Postgres.
// PGlite shares one session across connections: see serve-web.cjs for why the
// web proxy sends API requests one at a time.
import { PGlite } from "@electric-sql/pglite";
import { pg_trgm } from "@electric-sql/pglite/contrib/pg_trgm";
import { PGLiteSocketServer } from "@electric-sql/pglite-socket";

const port = Number(process.argv[2] ?? 55432);
const db = await PGlite.create("memory://", { extensions: { pg_trgm } });
const server = new PGLiteSocketServer({ db, port, host: "127.0.0.1", maxConnections: 50 });
await server.start();
console.log(`pglite listening on 127.0.0.1:${port}`);

for (const signal of ["SIGTERM", "SIGINT"]) {
  process.on(signal, async () => {
    await server.stop();
    await db.close();
    process.exit(0);
  });
}
