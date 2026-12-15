import { buildServer } from "./server.ts";
import { seedIfEmpty } from "./seed.ts";

const PORT = Number(process.env.PORT ?? 12000);

seedIfEmpty();

const app = await buildServer();
await app.listen({ port: PORT, host: "0.0.0.0" });
console.log(`ROMS listening on http://0.0.0.0:${PORT}`);
