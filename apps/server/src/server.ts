import Fastify from "fastify";
import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { registerCore } from "./routes/core.ts";
import { registerDips } from "./routes/dips.ts";
import { registerAdmin } from "./routes/admin.ts";
import { registerReports } from "./routes/reports.ts";
import { registerProduction } from "./routes/production.ts";
import { registerForecast } from "./routes/forecast.ts";

const webDist = resolve(import.meta.dirname, "../../web/dist");

export async function buildServer() {
  const app = Fastify({ logger: false, bodyLimit: 2 * 1024 * 1024 });
  await app.register(cookie);

  app.setErrorHandler((error: Error & { statusCode?: number; detail?: Record<string, unknown> }, _req, reply) => {
    const status = error.statusCode ?? 500;
    if (status >= 500) console.error(error);
    reply.code(status).send({
      error: status >= 500 ? "internal error" : error.message,
      ...(status < 500 ? error.detail ?? {} : {}),
    });
  });

  registerCore(app);
  registerDips(app);
  registerAdmin(app);
  registerReports(app);
  registerProduction(app);
  registerForecast(app);

  app.get("/api/health", async () => ({ ok: true, app: "ROMS" }));

  if (existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/")) {
        return reply.code(404).send({ error: "not found" });
      }
      return reply.sendFile("index.html");
    });
  }

  return app;
}
