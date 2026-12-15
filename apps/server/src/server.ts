import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import {
  appendMovement,
  balances,
  computePlantRun,
  convertVolume,
  distributeRevenue,
  invoiceDelivery,
  leaseTotals,
  reconcileLoss,
  reconcileNomination,
  reconcileTank,
  tankStock,
  verifyChain,
  type Movement,
  type Nomination,
  type Quote,
  type StrapPoint,
  type Ticket,
} from "@oilerp/core";
import { all, one, run, type Row } from "./db.ts";
import { strappingTable } from "./seed.ts";
import { can, issueSession, permissionsFor, readSession, verifyPassword, type Permission, type Role, type Session } from "./auth.ts";

const COOKIE = "session";
const DAY = 86_400_000;

interface Ctx {
  db: DatabaseSync;
}

function num(value: unknown): number {
  return typeof value === "number" ? value : Number(value ?? 0);
}

function str(value: unknown): string {
  return value === null || value === undefined ? "" : String(value);
}

function sessionOf(req: FastifyRequest): Session | undefined {
  return readSession(req.cookies[COOKIE]);
}

function deny(reply: FastifyReply, code: number, message: string) {
  return reply.code(code).send({ error: message });
}

function requireSession(req: FastifyRequest, reply: FastifyReply): Session | undefined {
  const session = sessionOf(req);
  if (!session) {
    deny(reply, 401, "authentication required");
    return undefined;
  }
  return session;
}

function requirePermission(req: FastifyRequest, reply: FastifyReply, permission: Permission): Session | undefined {
  const session = requireSession(req, reply);
  if (!session) return undefined;
  if (!can(session.role, permission)) {
    deny(reply, 403, `role ${session.role} lacks permission ${permission}`);
    return undefined;
  }
  return session;
}

/** Rebuild the exact sealed body so stored hashes can be re-verified. */
function loadChain(db: DatabaseSync, tenantId: string): Movement[] {
  const rows = all(db, "SELECT * FROM movements WHERE tenant_id = ? ORDER BY seq", tenantId);
  return rows.map((r) => {
    const movement: Record<string, unknown> = {
      id: str(r.id),
      kind: str(r.kind),
      materialId: str(r.material_id),
      occurredAt: str(r.occurred_at),
      observedVolumeM3: num(r.observed_volume_m3),
      observedTempC: num(r.observed_temp_c),
      density15KgM3: num(r.density15),
      volume15M3: num(r.volume15_m3),
      massKg: num(r.mass_kg),
      ctl: num(r.ctl),
      prevHash: str(r.prev_hash),
      hash: str(r.hash),
    };
    if (r.from_location_id) movement.fromLocation = str(r.from_location_id);
    if (r.to_location_id) movement.toLocation = str(r.to_location_id);
    if (r.reference) movement.reference = str(r.reference);
    return movement as unknown as Movement;
  });
}

function tanksWithStock(db: DatabaseSync, tenantId: string) {
  const tanks = all(
    db,
    `SELECT t.id, t.code, l.id AS location_id, l.name, l.capacity_m3, t.strapping,
            g.level_mm, g.free_water_mm, g.temp_c, g.density15, g.taken_at
       FROM tanks t
       JOIN locations l ON l.id = t.location_id
       LEFT JOIN tank_gauges g ON g.location_id = t.location_id
      WHERE t.tenant_id = ? ORDER BY t.code`,
    tenantId,
  );

  const book = new Map<string, number>();
  for (const b of balances(loadChain(db, tenantId))) book.set(b.locationId, b.volume15M3);

  return tanks.map((t) => {
    const strapping = JSON.parse(str(t.strapping)) as StrapPoint[];
    const spec = { id: str(t.id), strapping };
    const gauge = {
      levelMm: num(t.level_mm),
      freeWaterMm: num(t.free_water_mm),
      tempC: num(t.temp_c),
      density15KgM3: num(t.density15),
    };
    const stock = tankStock(spec, gauge);
    const capacity = num(t.capacity_m3);
    const bookM3 = book.get(str(t.location_id)) ?? 0;
    const reconciliation = reconcileTank(
      {
        openingBookM3: bookM3,
        receiptsM3: 0,
        issuesM3: 0,
        physicalM3: stock.volume15M3,
      },
      0.5,
    );

    return {
      code: str(t.code),
      name: str(t.name),
      locationId: str(t.location_id),
      capacityM3: capacity,
      fillPct: capacity > 0 ? (stock.volume15M3 / capacity) * 100 : 0,
      levelMm: gauge.levelMm,
      freeWaterMm: gauge.freeWaterMm,
      tempC: gauge.tempC,
      ctl: stock.ctl,
      productObservedM3: stock.productObservedM3,
      volume15M3: stock.volume15M3,
      massKg: stock.massKg,
      bookM3,
      varianceM3: reconciliation.varianceM3,
      variancePct: reconciliation.variancePct,
      takenAt: str(t.taken_at),
    };
  });
}

export async function buildServer({ db }: Ctx): Promise<FastifyInstance> {
  const app = Fastify({ logger: false });
  await app.register(cookie);

  // Tolerate an empty JSON body: sign-out and demo entry carry no payload.
  app.addContentTypeParser("application/json", { parseAs: "string" }, (_req, body, done) => {
    const raw = String(body ?? "").trim();
    if (!raw) return done(null, {});
    try {
      done(null, JSON.parse(raw));
    } catch (error) {
      done(error as Error, undefined);
    }
  });

  // ---- auth --------------------------------------------------------------
  app.post("/api/auth/login", async (req, reply) => {
    const body = (req.body ?? {}) as { email?: string; password?: string };
    const email = str(body.email).trim().toLowerCase();
    const password = str(body.password);

    const user = one(db, "SELECT * FROM users WHERE lower(email) = ? AND active = 1", email);
    if (!user || !verifyPassword(password, str(user.password_hash))) {
      return deny(reply, 401, "invalid credentials");
    }

    const token = issueSession({
      sub: str(user.id),
      tenantId: str(user.tenant_id),
      role: str(user.role) as Role,
      demo: false,
    });
    reply.setCookie(COOKIE, token, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 12 });
    run(db, "INSERT INTO audit_log VALUES (?,?,?,?,?,?)", randomUUID(), str(user.tenant_id), new Date().toISOString(), email, "auth.login", JSON.stringify({}));
    return { ok: true };
  });

  app.post("/api/auth/demo", async (_req, reply) => {
    const tenant = one(db, "SELECT * FROM tenants WHERE kind = 'demo' LIMIT 1");
    if (!tenant) return deny(reply, 503, "demo tenant not provisioned");
    const token = issueSession({
      sub: "demo-visitor",
      tenantId: str(tenant.id),
      role: "demo",
      demo: true,
    });
    reply.setCookie(COOKIE, token, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 4 });
    return { ok: true };
  });

  app.post("/api/auth/logout", async (_req, reply) => {
    reply.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/api/me", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;

    const tenant = one(db, "SELECT * FROM tenants WHERE id = ?", session.tenantId);
    const user = one(db, "SELECT id, name, email, role FROM users WHERE id = ?", session.sub);
    return {
      user: {
        id: session.sub,
        name: user ? str(user.name) : "Demo Visitor",
        email: user ? str(user.email) : "demo@oilerp.example",
        role: session.role,
      },
      tenant: { id: session.tenantId, name: tenant ? str(tenant.name) : "Demo", kind: tenant ? str(tenant.kind) : "demo" },
      permissions: permissionsFor(session.role),
      demo: session.demo,
    };
  });

  // ---- summary -----------------------------------------------------------
  app.get("/api/summary", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;

    const chain = loadChain(db, session.tenantId);
    const materials = all(db, "SELECT * FROM materials WHERE tenant_id = ?", session.tenantId);
    const materialById = new Map(materials.map((m) => [str(m.id), m]));

    const byMaterial = new Map<string, { volume15M3: number; massKg: number }>();
    for (const b of balances(chain)) {
      const acc = byMaterial.get(b.materialId) ?? { volume15M3: 0, massKg: 0 };
      acc.volume15M3 += b.volume15M3;
      acc.massKg += b.massKg;
      byMaterial.set(b.materialId, acc);
    }

    const stock = [...byMaterial.entries()].map(([materialId, q]) => {
      const m = materialById.get(materialId);
      return {
        materialId,
        code: m ? str(m.code) : materialId,
        name: m ? str(m.name) : materialId,
        api: m ? num(m.api) : null,
        volume15M3: q.volume15M3,
        massKg: q.massKg,
        bbl: convertVolume(q.volume15M3, "m3", "bbl"),
      };
    });

    const tanks = tanksWithStock(db, session.tenantId);

    const nominations = all(db, "SELECT * FROM nominations WHERE tenant_id = ?", session.tenantId);
    const tickets = all(db, "SELECT * FROM tickets WHERE tenant_id = ?", session.tenantId);
    const ticketList: Ticket[] = tickets.map((t) => ({
      id: str(t.id),
      nominationId: str(t.nomination_id),
      measuredAt: str(t.measured_at),
      grossObservedM3: num(t.gross_observed_m3),
      freeWaterM3: num(t.free_water_m3),
      tempC: num(t.temp_c),
      density15KgM3: num(t.density15),
    }));

    let atRisk = 0;
    let pending = 0;
    for (const n of nominations) {
      const rec = reconcileNomination(
        {
          id: str(n.id),
          materialId: str(n.material_id),
          fromLocationId: str(n.from_location_id),
          toLocationId: str(n.to_location_id),
          counterpartyId: str(n.counterparty_id),
          nominatedVolume15M3: num(n.nominated_volume15_m3),
          windowStart: str(n.window_start),
          windowEnd: str(n.window_end),
          tolerancePct: num(n.tolerance_pct),
        },
        ticketList,
      );
      if (rec.status === "pending") pending++;
      else if (!rec.withinTolerance) atRisk++;
    }

    const invoiceRows = all(db, "SELECT amount_minor, currency FROM invoices WHERE tenant_id = ?", session.tenantId);
    const valueMinor = invoiceRows.reduce((s, r) => s + num(r.amount_minor), 0);

    const production = all(db, "SELECT * FROM production WHERE tenant_id = ?", session.tenantId);
    const months = [...new Set(production.map((p) => str(p.month)))].sort();
    const latest = months[months.length - 1] ?? "";
    const latestProduction = production.filter((p) => str(p.month) === latest);

    const chainCheck = verifyChain(chain);

    return {
      generatedAt: new Date().toISOString(),
      stock,
      tanks,
      nominations: { total: nominations.length, pending, atRisk },
      invoices: { count: invoiceRows.length, valueMinor, currency: invoiceRows[0] ? str(invoiceRows[0].currency) : "USD" },
      production: {
        month: latest,
        oilBbl: latestProduction.reduce((s, p) => s + num(p.oil_bbl), 0),
        gasMcf: latestProduction.reduce((s, p) => s + num(p.gas_mcf), 0),
      },
      ledger: { movements: chain.length, chainValid: chainCheck.valid, brokenAt: chainCheck.brokenAt ?? null },
    };
  });

  // ---- tanks -------------------------------------------------------------
  app.get("/api/tanks", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    return { tanks: tanksWithStock(db, session.tenantId) };
  });

  // ---- movements ---------------------------------------------------------
  app.get("/api/movements", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;

    const limit = Math.min(Number((req.query as { limit?: string }).limit ?? 40) || 40, 200);
    const rows = all(
      db,
      `SELECT m.*, mat.code AS material_code, f.code AS from_code, t.code AS to_code
         FROM movements m
         JOIN materials mat ON mat.id = m.material_id
         LEFT JOIN locations f ON f.id = m.from_location_id
         LEFT JOIN locations t ON t.id = m.to_location_id
        WHERE m.tenant_id = ? ORDER BY m.occurred_at DESC, m.seq DESC LIMIT ?`,
      session.tenantId,
      limit,
    );

    return {
      movements: rows.map((r) => ({
        id: str(r.id),
        seq: num(r.seq),
        kind: str(r.kind),
        material: str(r.material_code),
        from: r.from_code ? str(r.from_code) : null,
        to: r.to_code ? str(r.to_code) : null,
        occurredAt: str(r.occurred_at),
        reference: r.reference ? str(r.reference) : null,
        observedVolumeM3: num(r.observed_volume_m3),
        tempC: num(r.observed_temp_c),
        volume15M3: num(r.volume15_m3),
        massKg: num(r.mass_kg),
        ctl: num(r.ctl),
        bbl: convertVolume(num(r.volume15_m3), "m3", "bbl"),
        hash: str(r.hash).slice(0, 12),
      })),
    };
  });

  app.post("/api/movements", async (req, reply) => {
    const session = requirePermission(req, reply, "write");
    if (!session) return;

    const body = (req.body ?? {}) as Record<string, unknown>;
    const chain = loadChain(db, session.tenantId);
    const material = one(db, "SELECT * FROM materials WHERE id = ? AND tenant_id = ?", str(body.materialId), session.tenantId);
    if (!material) return deny(reply, 400, "unknown material");

    try {
      const movement = appendMovement(chain, {
        id: randomUUID(),
        kind: str(body.kind) as Movement["kind"],
        materialId: str(body.materialId),
        occurredAt: new Date().toISOString(),
        ...(body.fromLocation ? { fromLocation: str(body.fromLocation) } : {}),
        ...(body.toLocation ? { toLocation: str(body.toLocation) } : {}),
        observedVolumeM3: num(body.observedVolumeM3),
        observedTempC: num(body.observedTempC),
        density15KgM3: num(material.density15),
        reference: str(body.reference || "manual"),
      });

      run(
        db,
        `INSERT INTO movements (id,tenant_id,seq,kind,material_id,from_location_id,to_location_id,
          observed_volume_m3,observed_temp_c,density15,volume15_m3,mass_kg,ctl,occurred_at,reference,prev_hash,hash)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
        movement.id,
        session.tenantId,
        chain.length + 1,
        movement.kind,
        movement.materialId,
        movement.fromLocation ?? null,
        movement.toLocation ?? null,
        movement.observedVolumeM3,
        movement.observedTempC,
        movement.density15KgM3,
        movement.volume15M3,
        movement.massKg,
        movement.ctl,
        movement.occurredAt,
        movement.reference ?? null,
        movement.prevHash,
        movement.hash,
      );

      run(db, "INSERT INTO audit_log VALUES (?,?,?,?,?,?)", randomUUID(), session.tenantId, new Date().toISOString(), session.sub, "movement.posted", JSON.stringify({ id: movement.id, kind: movement.kind }));

      return { ok: true, id: movement.id, volume15M3: movement.volume15M3, massKg: movement.massKg };
    } catch (error) {
      return deny(reply, 400, error instanceof Error ? error.message : "invalid movement");
    }
  });

  // ---- nominations -------------------------------------------------------
  app.get("/api/nominations", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;

    const rows = all(
      db,
      `SELECT n.*, m.code AS material_code, f.code AS from_code, t.code AS to_code, c.name AS cp_name
         FROM nominations n
         JOIN materials m ON m.id = n.material_id
         JOIN locations f ON f.id = n.from_location_id
         JOIN locations t ON t.id = n.to_location_id
         JOIN counterparties c ON c.id = n.counterparty_id
        WHERE n.tenant_id = ? ORDER BY n.window_start DESC`,
      session.tenantId,
    );
    const tickets = all(db, "SELECT * FROM tickets WHERE tenant_id = ?", session.tenantId);
    const ticketList: Ticket[] = tickets.map((t) => ({
      id: str(t.id),
      nominationId: str(t.nomination_id),
      measuredAt: str(t.measured_at),
      grossObservedM3: num(t.gross_observed_m3),
      freeWaterM3: num(t.free_water_m3),
      tempC: num(t.temp_c),
      density15KgM3: num(t.density15),
    }));

    return {
      nominations: rows.map((r) => {
        const nomination: Nomination = {
          id: str(r.id),
          materialId: str(r.material_id),
          fromLocationId: str(r.from_location_id),
          toLocationId: str(r.to_location_id),
          counterpartyId: str(r.counterparty_id),
          nominatedVolume15M3: num(r.nominated_volume15_m3),
          windowStart: str(r.window_start),
          windowEnd: str(r.window_end),
          tolerancePct: num(r.tolerance_pct),
        };
        const rec = reconcileNomination(nomination, ticketList);
        const own = ticketList.filter((t) => t.nominationId === nomination.id);
        return {
          id: nomination.id,
          code: str(r.code),
          material: str(r.material_code),
          from: str(r.from_code),
          to: str(r.to_code),
          counterparty: str(r.cp_name),
          windowStart: nomination.windowStart,
          windowEnd: nomination.windowEnd,
          nominatedM3: rec.nominatedM3,
          deliveredM3: rec.deliveredM3,
          variancePct: rec.variancePct,
          withinTolerance: rec.withinTolerance,
          status: rec.status,
          tickets: own.length,
          ticketsOutsideWindow: rec.ticketsOutsideWindow,
          shortfallM3: rec.shortfallM3,
          excessM3: rec.excessM3,
        };
      }),
    };
  });

  // ---- commercial --------------------------------------------------------
  app.get("/api/contracts", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;

    const rows = all(
      db,
      `SELECT c.*, m.code AS material_code, cp.name AS cp_name
         FROM contracts c
         JOIN materials m ON m.id = c.material_id
         JOIN counterparties cp ON cp.id = c.counterparty_id
        WHERE c.tenant_id = ? ORDER BY c.code`,
      session.tenantId,
    );
    const invoices = all(db, "SELECT * FROM invoices WHERE tenant_id = ? ORDER BY created_at DESC", session.tenantId);
    const quotes = all(db, "SELECT * FROM quotes WHERE tenant_id = ? ORDER BY quote_date", session.tenantId);

    return {
      contracts: rows.map((r) => {
        const own = invoices.filter((i) => str(i.contract_id) === str(r.id));
        return {
          id: str(r.id),
          code: str(r.code),
          type: str(r.type),
          material: str(r.material_code),
          counterparty: str(r.cp_name),
          volume15M3: num(r.volume15_m3),
          pricing: JSON.parse(str(r.pricing)),
          incoterm: str(r.incoterm),
          currency: str(r.currency),
          tolerancePct: num(r.tolerance_pct),
          invoices: own.map((i) => ({
            deliveryDate: str(i.delivery_date),
            deliveredVolumeM3: num(i.delivered_volume_m3),
            volumeBbl: num(i.volume_bbl),
            pricePerBbl: num(i.price_per_bbl),
            amountMinor: num(i.amount_minor),
            currency: str(i.currency),
            withinTolerance: num(i.within_tolerance) === 1,
          })),
        };
      }),
      quotes: quotes.map((q) => ({ index: str(q.index_name), date: str(q.quote_date), pricePerBbl: num(q.price_per_bbl) })),
    };
  });

  app.post("/api/contracts/:id/invoice", async (req, reply) => {
    const session = requirePermission(req, reply, "write");
    if (!session) return;

    const { id } = req.params as { id: string };
    const contract = one(db, "SELECT * FROM contracts WHERE id = ? AND tenant_id = ?", id, session.tenantId);
    if (!contract) return deny(reply, 404, "contract not found");

    const body = (req.body ?? {}) as { deliveredVolumeM3?: number; deliveryDate?: string };
    const delivered = num(body.deliveredVolumeM3);
    const deliveryDate = str(body.deliveryDate) || new Date().toISOString().slice(0, 10);

    const quotes: Quote[] = all(db, "SELECT * FROM quotes WHERE tenant_id = ?", session.tenantId).map((q) => ({
      index: str(q.index_name),
      date: str(q.quote_date),
      pricePerBbl: num(q.price_per_bbl),
    }));

    try {
      const invoice = invoiceDelivery(
        {
          id: str(contract.id),
          type: str(contract.type) as "sale" | "purchase",
          counterpartyId: str(contract.counterparty_id),
          materialId: str(contract.material_id),
          volume15M3: num(contract.volume15_m3),
          pricing: JSON.parse(str(contract.pricing)),
          incoterm: str(contract.incoterm) as never,
          currency: str(contract.currency),
          tolerancePct: num(contract.tolerance_pct),
        },
        delivered,
        quotes,
        deliveryDate,
      );

      run(
        db,
        `INSERT INTO invoices (id,tenant_id,contract_id,delivery_date,delivered_volume_m3,volume_bbl,
          price_per_bbl,amount_minor,currency,within_tolerance,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
        randomUUID(),
        session.tenantId,
        invoice.contractId,
        deliveryDate,
        invoice.volume15M3,
        invoice.volumeBbl,
        invoice.pricePerBbl,
        invoice.amount.minor,
        invoice.amount.currency,
        invoice.withinTolerance ? 1 : 0,
        new Date().toISOString(),
      );

      run(db, "INSERT INTO audit_log VALUES (?,?,?,?,?,?)", randomUUID(), session.tenantId, new Date().toISOString(), session.sub, "invoice.issued", JSON.stringify({ contract: invoice.contractId, amountMinor: invoice.amount.minor }));

      return { ok: true, invoice };
    } catch (error) {
      return deny(reply, 400, error instanceof Error ? error.message : "invalid invoice");
    }
  });

  // ---- upstream ----------------------------------------------------------
  app.get("/api/production", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;

    const rows = all(db, "SELECT * FROM production WHERE tenant_id = ? ORDER BY month", session.tenantId);
    const totals = leaseTotals(
      rows.map((r) => ({
        wellId: str(r.well_id),
        leaseId: str(r.lease_id),
        month: str(r.month),
        oilBbl: num(r.oil_bbl),
        gasMcf: num(r.gas_mcf),
        waterBbl: num(r.water_bbl),
      })),
    );

    const interests = all(db, "SELECT * FROM interests WHERE tenant_id = ?", session.tenantId);
    const doi = interests.map((i) => ({ ownerId: str(i.owner_id), interest: num(i.interest) }));

    const latestQuote = one(db, "SELECT price_per_bbl FROM quotes WHERE tenant_id = ? AND index_name = 'BRENT' ORDER BY quote_date DESC LIMIT 1", session.tenantId);
    const oilPrice = latestQuote ? num(latestQuote.price_per_bbl) : 80;
    const totalOil = totals.reduce((s, t) => s + t.oilBbl, 0);
    const totalGas = totals.reduce((s, t) => s + t.gasMcf, 0);

    const revenue =
      doi.length === 0
        ? null
        : distributeRevenue(
            { oilBbl: totalOil, gasMcf: totalGas },
            doi,
            { oilPricePerBbl: oilPrice, gasPricePerMcf: 3.1, royaltyRate: 0.125, severanceRate: 0.05 },
            "USD",
          );

    const months = [...new Set(rows.map((r) => str(r.month)))].sort();
    return {
      months: months.map((month) => ({
        month,
        oilBbl: rows.filter((r) => str(r.month) === month).reduce((s, r) => s + num(r.oil_bbl), 0),
        gasMcf: rows.filter((r) => str(r.month) === month).reduce((s, r) => s + num(r.gas_mcf), 0),
        waterBbl: rows.filter((r) => str(r.month) === month).reduce((s, r) => s + num(r.water_bbl), 0),
      })),
      wells: rows.map((r) => ({
        wellId: str(r.well_id),
        wellName: str(r.well_name),
        leaseId: str(r.lease_id),
        month: str(r.month),
        oilBbl: num(r.oil_bbl),
        gasMcf: num(r.gas_mcf),
        waterBbl: num(r.water_bbl),
      })),
      totals,
      doi: interests.map((i) => ({
        ownerId: str(i.owner_id),
        ownerName: str(i.owner_name),
        interest: num(i.interest),
      })),
      revenue: revenue && {
        oilPricePerBbl: oilPrice,
        grossValueMinor: revenue.grossValue.minor,
        severanceMinor: revenue.severance.minor,
        royaltyMinor: revenue.royalty.minor,
        distributableMinor: revenue.distributable.minor,
        ownerShares: revenue.ownerShares.map((s) => ({ ownerId: s.ownerId, interest: s.interest, netMinor: s.net.minor })),
        currency: "USD",
      },
    };
  });

  app.get("/api/jvs", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    const rows = all(db, "SELECT * FROM joint_ventures WHERE tenant_id = ?", session.tenantId);
    return {
      jointVentures: rows.map((r) => ({
        id: str(r.id),
        code: str(r.code),
        name: str(r.name),
        partners: JSON.parse(str(r.partners)),
      })),
    };
  });

  // ---- admin -------------------------------------------------------------
  app.get("/api/admin/users", async (req, reply) => {
    const session = requirePermission(req, reply, "users:write");
    if (!session) return;
    const rows = all(db, "SELECT id, name, email, role, active FROM users WHERE tenant_id = ? ORDER BY role, name", session.tenantId);
    return {
      users: rows.map((r) => ({
        id: str(r.id),
        name: str(r.name),
        email: str(r.email),
        role: str(r.role),
        active: num(r.active) === 1,
      })),
    };
  });

  app.get("/api/admin/settings", async (req, reply) => {
    const session = requirePermission(req, reply, "config:write");
    if (!session) return;
    const rows = all(db, "SELECT * FROM settings WHERE tenant_id = ? ORDER BY key", session.tenantId);
    return {
      settings: rows.map((r) => ({
        key: str(r.key),
        value: JSON.parse(str(r.value)),
        updatedAt: str(r.updated_at),
        updatedBy: str(r.updated_by),
      })),
    };
  });

  app.put("/api/admin/settings/:key", async (req, reply) => {
    const session = requirePermission(req, reply, "config:write");
    if (!session) return;

    const { key } = req.params as { key: string };
    const body = (req.body ?? {}) as { value?: unknown };
    if (body.value === undefined) return deny(reply, 400, "value is required");

    const before = one(db, "SELECT * FROM settings WHERE tenant_id = ? AND key = ?", session.tenantId, key);
    const encoded = JSON.stringify(body.value);
    const now = new Date().toISOString();

    if (before) {
      run(db, "UPDATE settings SET value = ?, updated_at = ?, updated_by = ? WHERE tenant_id = ? AND key = ?", encoded, now, session.sub, session.tenantId, key);
    } else {
      run(db, "INSERT INTO settings VALUES (?,?,?,?,?)", session.tenantId, key, encoded, now, session.sub);
    }

    run(
      db,
      "INSERT INTO audit_log VALUES (?,?,?,?,?,?)",
      randomUUID(),
      session.tenantId,
      now,
      session.sub,
      "settings.updated",
      JSON.stringify({ key, before: before ? JSON.parse(str(before.value)) : null, after: body.value }),
    );

    return { ok: true };
  });

  app.get("/api/admin/audit", async (req, reply) => {
    const session = requirePermission(req, reply, "audit:read");
    if (!session) return;
    const rows = all(db, "SELECT * FROM audit_log WHERE tenant_id = ? ORDER BY at DESC LIMIT 60", session.tenantId);
    return {
      entries: rows.map((r: Row) => ({
        at: str(r.at),
        actor: str(r.actor),
        action: str(r.action),
        detail: JSON.parse(str(r.detail)),
      })),
    };
  });

  // ---- master data for form controls -------------------------------------
  app.get("/api/master", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;

    return {
      materials: all(db, "SELECT id, code, name, density15, api FROM materials WHERE tenant_id = ? ORDER BY code", session.tenantId).map(
        (r: Row) => ({ id: str(r.id), code: str(r.code), name: str(r.name), density15: num(r.density15), api: num(r.api) }),
      ),
      locations: all(db, "SELECT id, code, name, kind FROM locations WHERE tenant_id = ? ORDER BY code", session.tenantId).map((r: Row) => ({
        id: str(r.id),
        code: str(r.code),
        name: str(r.name),
        kind: str(r.kind),
      })),
      counterparties: all(db, "SELECT id, code, name FROM counterparties WHERE tenant_id = ? ORDER BY name", session.tenantId).map(
        (r: Row) => ({ id: str(r.id), code: str(r.code), name: str(r.name) }),
      ),
    };
  });

  // ---- tanks: create and gauge -------------------------------------------
  app.post("/api/tanks", async (req, reply) => {
    const session = requirePermission(req, reply, "write");
    if (!session) return;

    const body = (req.body ?? {}) as Record<string, unknown>;
    const code = str(body.code).trim().toUpperCase();
    const capacity = num(body.capacityM3);

    if (!code) return deny(reply, 400, "tank code is required");
    if (!(capacity > 0)) return deny(reply, 400, "capacity must be greater than zero");
    if (one(db, "SELECT id FROM tanks WHERE tenant_id = ? AND code = ?", session.tenantId, code)) {
      return deny(reply, 409, `tank ${code} already exists`);
    }

    const locationId = randomUUID();
    run(
      db,
      "INSERT INTO locations (id,tenant_id,code,name,kind,capacity_m3) VALUES (?,?,?,?,?,?)",
      locationId,
      session.tenantId,
      code,
      str(body.name) || `Tank ${code}`,
      "tank",
      capacity,
    );
    run(
      db,
      "INSERT INTO tanks (id,tenant_id,location_id,code,strapping) VALUES (?,?,?,?,?)",
      randomUUID(),
      session.tenantId,
      locationId,
      code,
      JSON.stringify(strappingTable(capacity)),
    );
    run(
      db,
      "INSERT INTO tank_gauges (location_id,level_mm,free_water_mm,temp_c,density15,taken_at) VALUES (?,?,?,?,?,?)",
      locationId,
      0,
      0,
      15,
      num(body.density15) || 850,
      new Date().toISOString(),
    );
    run(
      db,
      "INSERT INTO audit_log VALUES (?,?,?,?,?,?)",
      randomUUID(),
      session.tenantId,
      new Date().toISOString(),
      session.sub,
      "tank.created",
      JSON.stringify({ code, capacityM3: capacity }),
    );

    return { ok: true, locationId, code, capacityM3: capacity };
  });

  app.put("/api/tanks/:code/gauge", async (req, reply) => {
    const session = requirePermission(req, reply, "write");
    if (!session) return;

    const params = req.params as { code: string };
    const tank = one(db, "SELECT * FROM tanks WHERE tenant_id = ? AND code = ?", session.tenantId, params.code.toUpperCase());
    if (!tank) return deny(reply, 404, "unknown tank");

    const body = (req.body ?? {}) as Record<string, unknown>;
    const levelMm = num(body.levelMm);
    const freeWaterMm = num(body.freeWaterMm);
    const tempC = num(body.tempC);
    const density15 = num(body.density15);

    if (levelMm < 0) return deny(reply, 400, "level cannot be negative");
    if (freeWaterMm < 0) return deny(reply, 400, "free water cannot be negative");
    if (freeWaterMm > levelMm) return deny(reply, 400, "free water cannot exceed the total level");
    if (!(density15 > 500 && density15 < 1200)) return deny(reply, 400, "density at 15 °C looks out of range");
    if (!Number.isFinite(tempC) || tempC < -50 || tempC > 90) return deny(reply, 400, "temperature looks out of range");

    const locationId = str(tank.location_id);
    const strapping = JSON.parse(str(tank.strapping)) as StrapPoint[];
    const stock = tankStock({ id: str(tank.id), strapping }, { levelMm, freeWaterMm, tempC, density15KgM3: density15 });

    run(
      db,
      `INSERT INTO tank_gauges (location_id,level_mm,free_water_mm,temp_c,density15,taken_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT(location_id) DO UPDATE SET level_mm=excluded.level_mm, free_water_mm=excluded.free_water_mm,
         temp_c=excluded.temp_c, density15=excluded.density15, taken_at=excluded.taken_at`,
      locationId,
      levelMm,
      freeWaterMm,
      tempC,
      density15,
      new Date().toISOString(),
    );
    run(
      db,
      "INSERT INTO audit_log VALUES (?,?,?,?,?,?)",
      randomUUID(),
      session.tenantId,
      new Date().toISOString(),
      session.sub,
      "tank.gauged",
      JSON.stringify({ code: str(tank.code), levelMm, volume15M3: stock.volume15M3 }),
    );

    return { ok: true, levelMm, volume15M3: stock.volume15M3, massKg: stock.massKg, ctl: stock.ctl };
  });

  // ---- loss and gain ------------------------------------------------------
  app.get("/api/operations/losses", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;

    const rows = all(
      db,
      `SELECT r.*, l.code AS loc_code, l.name AS loc_name, m.code AS mat_code
         FROM loss_reports r
         JOIN locations l ON l.id = r.location_id
         JOIN materials m ON m.id = r.material_id
        WHERE r.tenant_id = ?
        ORDER BY r.period_end DESC, l.code`,
      session.tenantId,
    );

    const days = (start: string, end: string) =>
      Math.max(1, Math.round((Date.parse(end) - Date.parse(start)) / 86_400_000) + 1);

    return {
      reports: rows.map((r: Row) => {
        const report = reconcileLoss(
          {
            openingM3: num(r.opening_m3),
            receiptsM3: num(r.receipts_m3),
            issuesM3: num(r.issues_m3),
            closingM3: num(r.closing_m3),
          },
          {
            evaporativeM3: num(r.evaporative_m3),
            oceanM3: num(r.ocean_m3),
            pumpingM3: num(r.pumping_m3),
            shrinkageM3: num(r.shrinkage_m3),
          },
          num(r.tolerance_pct),
          days(str(r.period_start), str(r.period_end)),
        );
        return {
          id: str(r.id),
          locationCode: str(r.loc_code),
          locationName: str(r.loc_name),
          materialCode: str(r.mat_code),
          periodStart: str(r.period_start),
          periodEnd: str(r.period_end),
          note: str(r.note),
          evidence: {
            openingM3: num(r.opening_m3),
            receiptsM3: num(r.receipts_m3),
            issuesM3: num(r.issues_m3),
            closingM3: num(r.closing_m3),
          },
          ...report,
        };
      }),
    };
  });

  app.post("/api/operations/losses", async (req, reply) => {
    const session = requirePermission(req, reply, "write");
    if (!session) return;

    const body = (req.body ?? {}) as Record<string, unknown>;
    const location = one(db, "SELECT id, code FROM locations WHERE id = ? AND tenant_id = ?", str(body.locationId), session.tenantId);
    if (!location) return deny(reply, 400, "unknown location");
    const material = one(db, "SELECT id FROM materials WHERE id = ? AND tenant_id = ?", str(body.materialId), session.tenantId);
    if (!material) return deny(reply, 400, "unknown material");

    const evidence = {
      openingM3: num(body.openingM3),
      receiptsM3: num(body.receiptsM3),
      issuesM3: num(body.issuesM3),
      closingM3: num(body.closingM3),
    };
    const causes = {
      evaporativeM3: num(body.evaporativeM3),
      oceanM3: num(body.oceanM3),
      pumpingM3: num(body.pumpingM3),
      shrinkageM3: num(body.shrinkageM3),
    };
    const tolerance = num(body.tolerancePct) || 0.5;

    try {
      reconcileLoss(evidence, causes, tolerance);
    } catch (error) {
      return deny(reply, 400, error instanceof Error ? error.message : "invalid evidence");
    }

    const id = randomUUID();
    run(
      db,
      `INSERT INTO loss_reports (id,tenant_id,location_id,material_id,period_start,period_end,
        opening_m3,receipts_m3,issues_m3,closing_m3,evaporative_m3,ocean_m3,pumping_m3,shrinkage_m3,
        tolerance_pct,note,created_at,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      session.tenantId,
      str(location.id),
      str(material.id),
      str(body.periodStart) || new Date().toISOString().slice(0, 10),
      str(body.periodEnd) || new Date().toISOString().slice(0, 10),
      evidence.openingM3,
      evidence.receiptsM3,
      evidence.issuesM3,
      evidence.closingM3,
      causes.evaporativeM3,
      causes.oceanM3,
      causes.pumpingM3,
      causes.shrinkageM3,
      tolerance,
      str(body.note),
      new Date().toISOString(),
      session.sub,
    );
    run(
      db,
      "INSERT INTO audit_log VALUES (?,?,?,?,?,?)",
      randomUUID(),
      session.tenantId,
      new Date().toISOString(),
      session.sub,
      "loss.reported",
      JSON.stringify({ id, location: str(location.code) }),
    );

    return { ok: true, id };
  });

  // ---- plant operations ---------------------------------------------------
  const plantRuns = (tenantId: string) => {
    const rows = all(db, "SELECT * FROM plant_runs WHERE tenant_id = ? ORDER BY started_at DESC", tenantId);
    return rows.map((r: Row) => {
      const runId = str(r.id);
      const components = all(db, "SELECT * FROM plant_diet WHERE run_id = ? ORDER BY share_pct DESC", runId).map((c: Row) => ({
        crudeId: str(c.crude_code),
        name: str(c.crude_name),
        sharePct: num(c.share_pct),
        api: num(c.api),
        sulphurPct: num(c.sulphur_pct),
      }));
      const yields = all(db, "SELECT * FROM plant_yields WHERE run_id = ? ORDER BY volume_pct DESC", runId).map((y: Row) => ({
        productId: str(y.product_code),
        name: str(y.product_name),
        volumePct: num(y.volume_pct),
        ...(y.density15 === null ? {} : { density15KgM3: num(y.density15) }),
      }));

      try {
        const computed = computePlantRun({
          intakeM3: num(r.intake_m3),
          intakeTempC: num(r.intake_temp_c),
          components,
          yields,
          ...(r.fuel_loss_pct === null ? {} : { fuelLossPct: num(r.fuel_loss_pct) }),
        });
        return {
          id: runId,
          code: str(r.code),
          plant: str(r.plant),
          startedAt: str(r.started_at),
          endedAt: str(r.ended_at),
          note: str(r.note),
          components,
          yields,
          ...computed,
        };
      } catch (error) {
        return {
          id: runId,
          code: str(r.code),
          plant: str(r.plant),
          startedAt: str(r.started_at),
          endedAt: str(r.ended_at),
          note: str(r.note),
          components,
          yields,
          error: error instanceof Error ? error.message : "run cannot be computed",
        };
      }
    });
  };

  app.get("/api/plant/runs", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    return { runs: plantRuns(session.tenantId) };
  });

  app.post("/api/plant/runs", async (req, reply) => {
    const session = requirePermission(req, reply, "write");
    if (!session) return;

    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawComponents = Array.isArray(body.components) ? (body.components as Record<string, unknown>[]) : [];
    const rawYields = Array.isArray(body.yields) ? (body.yields as Record<string, unknown>[]) : [];

    const components = rawComponents.map((c) => ({
      crudeId: str(c.crudeId) || str(c.name),
      name: str(c.name),
      sharePct: num(c.sharePct),
      api: num(c.api),
      sulphurPct: num(c.sulphurPct),
    }));
    const yields = rawYields.map((y) => ({
      productId: str(y.productId) || str(y.name),
      name: str(y.name),
      volumePct: num(y.volumePct),
    }));

    const input = {
      intakeM3: num(body.intakeM3),
      components,
      yields,
      ...(body.fuelLossPct === undefined || body.fuelLossPct === "" ? {} : { fuelLossPct: num(body.fuelLossPct) }),
    };

    try {
      computePlantRun(input);
    } catch (error) {
      return deny(reply, 400, error instanceof Error ? error.message : "invalid plant run");
    }

    const runId = randomUUID();
    run(
      db,
      `INSERT INTO plant_runs (id,tenant_id,code,plant,started_at,ended_at,intake_m3,intake_temp_c,
        fuel_loss_pct,note,created_at,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      runId,
      session.tenantId,
      str(body.code) || `RUN-${Date.now().toString(36).toUpperCase()}`,
      str(body.plant) || "Crude Distillation Unit 1",
      str(body.startedAt) || new Date().toISOString(),
      str(body.endedAt) || new Date().toISOString(),
      input.intakeM3,
      15,
      input.fuelLossPct ?? null,
      str(body.note),
      new Date().toISOString(),
      session.sub,
    );
    for (const c of components) {
      run(db, "INSERT INTO plant_diet VALUES (?,?,?,?,?,?,?)", randomUUID(), runId, c.crudeId, c.name, c.sharePct, c.api, c.sulphurPct);
    }
    for (const y of yields) {
      run(db, "INSERT INTO plant_yields VALUES (?,?,?,?,?,?)", randomUUID(), runId, y.productId, y.name, y.volumePct, null);
    }
    run(
      db,
      "INSERT INTO audit_log VALUES (?,?,?,?,?,?)",
      randomUUID(),
      session.tenantId,
      new Date().toISOString(),
      session.sub,
      "plant.run",
      JSON.stringify({ runId, intakeM3: input.intakeM3, components: components.length, yields: yields.length }),
    );

    return { ok: true, id: runId };
  });

  // ---- entry: logistics, commercial, upstream ----------------------------
  app.post("/api/nominations", async (req, reply) => {
    const session = requirePermission(req, reply, "write");
    if (!session) return;

    const body = (req.body ?? {}) as Record<string, unknown>;
    const material = one(db, "SELECT id FROM materials WHERE id = ? AND tenant_id = ?", str(body.materialId), session.tenantId);
    if (!material) return deny(reply, 400, "unknown material");
    const from = one(db, "SELECT id FROM locations WHERE id = ? AND tenant_id = ?", str(body.fromLocationId), session.tenantId);
    const to = one(db, "SELECT id FROM locations WHERE id = ? AND tenant_id = ?", str(body.toLocationId), session.tenantId);
    if (!from || !to) return deny(reply, 400, "unknown route");
    const counterparty = one(db, "SELECT id FROM counterparties WHERE id = ? AND tenant_id = ?", str(body.counterpartyId), session.tenantId);
    if (!counterparty) return deny(reply, 400, "unknown counterparty");

    const volume = num(body.nominatedVolume15M3);
    if (!(volume > 0)) return deny(reply, 400, "nominated volume must be greater than zero");

    const count = one(db, "SELECT COUNT(*) AS n FROM nominations WHERE tenant_id = ?", session.tenantId);
    const id = randomUUID();
    run(
      db,
      `INSERT INTO nominations (id,tenant_id,code,material_id,from_location_id,to_location_id,counterparty_id,
        nominated_volume15_m3,window_start,window_end,tolerance_pct,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      session.tenantId,
      str(body.code) || `NOM-${2400 + Number(count?.n ?? 0) + 1}`,
      str(material.id),
      str(from.id),
      str(to.id),
      str(counterparty.id),
      volume,
      str(body.windowStart) || new Date().toISOString(),
      str(body.windowEnd) || new Date().toISOString(),
      num(body.tolerancePct) || 2,
      new Date().toISOString(),
    );
    run(
      db,
      "INSERT INTO audit_log VALUES (?,?,?,?,?,?)",
      randomUUID(),
      session.tenantId,
      new Date().toISOString(),
      session.sub,
      "nomination.created",
      JSON.stringify({ id, volume15M3: volume }),
    );

    return { ok: true, id };
  });

  app.post("/api/nominations/:id/tickets", async (req, reply) => {
    const session = requirePermission(req, reply, "write");
    if (!session) return;

    const params = req.params as { id: string };
    const nomination = one(db, "SELECT * FROM nominations WHERE id = ? AND tenant_id = ?", params.id, session.tenantId);
    if (!nomination) return deny(reply, 404, "unknown nomination");

    const body = (req.body ?? {}) as Record<string, unknown>;
    const gross = num(body.grossObservedM3);
    const freeWater = num(body.freeWaterM3);
    if (!(gross > 0)) return deny(reply, 400, "gross observed volume must be greater than zero");
    if (freeWater < 0 || freeWater >= gross) return deny(reply, 400, "free water must be between zero and the gross volume");

    const material = one(db, "SELECT density15 FROM materials WHERE id = ?", str(nomination.material_id));
    const count = one(db, "SELECT COUNT(*) AS n FROM tickets WHERE tenant_id = ? AND nomination_id = ?", session.tenantId, params.id);

    run(
      db,
      `INSERT INTO tickets (id,tenant_id,nomination_id,code,measured_at,gross_observed_m3,free_water_m3,temp_c,density15)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      randomUUID(),
      session.tenantId,
      params.id,
      str(body.code) || `TK-${String(Number(count?.n ?? 0) + 1).padStart(2, "0")}`,
      str(body.measuredAt) || new Date().toISOString(),
      gross,
      freeWater,
      num(body.tempC) || 15,
      num(body.density15) || num(material?.density15) || 850,
    );
    run(
      db,
      "INSERT INTO audit_log VALUES (?,?,?,?,?,?)",
      randomUUID(),
      session.tenantId,
      new Date().toISOString(),
      session.sub,
      "ticket.booked",
      JSON.stringify({ nominationId: params.id, grossObservedM3: gross }),
    );

    return { ok: true };
  });

  app.post("/api/contracts", async (req, reply) => {
    const session = requirePermission(req, reply, "write");
    if (!session) return;

    const body = (req.body ?? {}) as Record<string, unknown>;
    const counterparty = one(db, "SELECT id FROM counterparties WHERE id = ? AND tenant_id = ?", str(body.counterpartyId), session.tenantId);
    if (!counterparty) return deny(reply, 400, "unknown counterparty");
    const material = one(db, "SELECT id FROM materials WHERE id = ? AND tenant_id = ?", str(body.materialId), session.tenantId);
    if (!material) return deny(reply, 400, "unknown material");

    const volume = num(body.volume15M3);
    if (!(volume > 0)) return deny(reply, 400, "contract volume must be greater than zero");
    const type = str(body.type);
    if (type !== "purchase" && type !== "sale") return deny(reply, 400, "contract type must be purchase or sale");

    const pricing = body.pricing ?? { kind: "fixed", pricePerBbl: num(body.pricePerBbl) };
    const id = randomUUID();
    run(
      db,
      `INSERT INTO contracts (id,tenant_id,code,type,counterparty_id,material_id,volume15_m3,pricing,incoterm,currency,tolerance_pct)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      session.tenantId,
      str(body.code) || `CTR-${type === "sale" ? "S" : "P"}-${Date.now().toString(36).toUpperCase()}`,
      type,
      str(counterparty.id),
      str(material.id),
      volume,
      JSON.stringify(pricing),
      str(body.incoterm) || "FOB",
      str(body.currency) || "USD",
      num(body.tolerancePct) || 2,
    );
    run(
      db,
      "INSERT INTO audit_log VALUES (?,?,?,?,?,?)",
      randomUUID(),
      session.tenantId,
      new Date().toISOString(),
      session.sub,
      "contract.created",
      JSON.stringify({ id, type, volume15M3: volume }),
    );

    return { ok: true, id };
  });

  app.post("/api/production", async (req, reply) => {
    const session = requirePermission(req, reply, "write");
    if (!session) return;

    const body = (req.body ?? {}) as Record<string, unknown>;
    const month = str(body.month);
    if (!/^\d{4}-\d{2}$/.test(month)) return deny(reply, 400, "month must be formatted YYYY-MM");
    const oilBbl = num(body.oilBbl);
    if (oilBbl < 0) return deny(reply, 400, "oil volume cannot be negative");

    run(
      db,
      "INSERT INTO production (id,tenant_id,well_id,well_name,lease_id,month,oil_bbl,gas_mcf,water_bbl) VALUES (?,?,?,?,?,?,?,?,?)",
      randomUUID(),
      session.tenantId,
      str(body.wellId) || str(body.wellName),
      str(body.wellName) || str(body.wellId),
      str(body.leaseId) || "LSE-PL208",
      month,
      oilBbl,
      num(body.gasMcf),
      num(body.waterBbl),
    );
    run(
      db,
      "INSERT INTO audit_log VALUES (?,?,?,?,?,?)",
      randomUUID(),
      session.tenantId,
      new Date().toISOString(),
      session.sub,
      "production.recorded",
      JSON.stringify({ month, oilBbl }),
    );

    return { ok: true };
  });

  // ---- static SPA --------------------------------------------------------
  const webDist = resolve(import.meta.dirname, "../../web/dist");
  if (existsSync(webDist)) {
    await app.register(fastifyStatic, { root: webDist });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith("/api/")) return reply.code(404).send({ error: "not found" });
      return reply.sendFile("index.html");
    });
  }

  return app;
}
