import { openDb } from "./db.ts";
import { isSeeded, seed } from "./seed.ts";
import { buildServer } from "./server.ts";

const port = Number(process.env.PORT ?? 12000);
const host = process.env.HOST ?? "0.0.0.0";

const db = openDb();
if (!isSeeded(db)) {
  seed(db);
  console.log("seeded demo and live tenants");
}

const app = await buildServer({ db });
await app.listen({ port, host });
console.log(`oil-erp listening on http://${host}:${port}`);
