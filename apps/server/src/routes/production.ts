/**
 * Production: the daily plant run — crude diet in, product slate out.
 *
 * The diet and slate are stored as submitted, but every derived number (blended
 * properties, product volumes, mass closure) is recomputed here with the core
 * plant model so a run always closes on mass.
 */

import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { computePlantRun, type CrudeComponent, type YieldSpec } from "@roms/core/plant";
import { all, one, run } from "../db.ts";
import { requireRole, requireSession } from "../auth.ts";
import { audit } from "../dips.ts";

interface DietLine {
  materialId: string;
  sharePct: number;
}

interface YieldLine {
  materialId: string;
  volumePct: number;
}

interface RunInput {
  runDate?: string;
  shiftCode?: string;
  hours?: number;
  intakeM3?: number;
  intakeTempC?: number;
  remarks?: string;
  diet?: DietLine[];
  yields?: YieldLine[];
}

interface RunRow {
  id: string;
  run_date: string;
  shift_code: string;
  hours: number;
  intake_m3: number;
  intake_temp_c: number | null;
  status: string;
  diet_json: string;
  yields_json: string;
  result_json: string;
  remarks: string | null;
  created_at: string;
  actor: string | null;
}

interface MaterialRow {
  id: string;
  code: string;
  name: string;
  kind: string;
  api_gravity: number | null;
  density15: number;
}

function materialMap(orgId: string): Map<string, MaterialRow> {
  return new Map(
    all<MaterialRow>(`SELECT id, code, name, kind, api_gravity, density15 FROM materials WHERE org_id = ?`, orgId).map(
      (row) => [row.id, row],
    ),
  );
}

function buildDiet(orgId: string, lines: DietLine[]): { components: CrudeComponent[]; yields: YieldSpec[] } {
  const materials = materialMap(orgId);
  const components = lines.map((line, index) => {
    const material = materials.get(line.materialId);
    if (!material) throw Object.assign(new Error(`unknown material on diet line ${index + 1}`), { statusCode: 400 });
    return {
      crudeId: material.id,
      name: material.name,
      sharePct: line.sharePct,
      api: material.api_gravity ?? 30,
      sulphurPct: 0,
    };
  });
  return { components, yields: [] };
}

function serialize(row: RunRow) {
  return {
    id: row.id,
    runDate: row.run_date,
    shiftCode: row.shift_code,
    hours: row.hours,
    intakeM3: row.intake_m3,
    intakeTempC: row.intake_temp_c,
    status: row.status,
    diet: JSON.parse(row.diet_json) as DietLine[],
    yields: JSON.parse(row.yields_json) as YieldLine[],
    result: JSON.parse(row.result_json) as ReturnType<typeof computePlantRun>,
    remarks: row.remarks,
    createdAt: row.created_at,
    createdBy: row.actor,
  };
}

export function registerProduction(app: FastifyInstance): void {
  app.get<{ Querystring: { from?: string; to?: string; limit?: string } }>("/api/production", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return reply;
    const where = ["org_id = ?"];
    const params: unknown[] = [session.orgId];
    if (req.query.from) {
      where.push("run_date >= ?");
      params.push(req.query.from);
    }
    if (req.query.to) {
      where.push("run_date <= ?");
      params.push(req.query.to);
    }
    const limit = Math.min(Number(req.query.limit ?? 60) || 60, 200);
    const rows = all<RunRow>(
      `SELECT r.*, u.name AS actor FROM plant_runs r
         LEFT JOIN users u ON u.id = r.created_by
        WHERE ${where.map((clause) => `r.${clause}`).join(" AND ")}
        ORDER BY r.run_date DESC, r.shift_code DESC LIMIT ${limit}`,
      ...params,
    ).map(serialize);

    const totals = rows.reduce(
      (acc, row) => {
        acc.runs += 1;
        acc.intakeM3 += row.result.intakeM3;
        acc.intakeBbl += row.result.intakeBbl;
        acc.fuelLossM3 += row.result.fuelLossM3;
        acc.hours += row.hours;
        return acc;
      },
      { runs: 0, intakeM3: 0, intakeBbl: 0, fuelLossM3: 0, hours: 0 },
    );

    const byProduct = new Map<string, { name: string; volumeM3: number; bbl: number; massKg: number; plannedPct: number }>();
    for (const row of rows) {
      for (const product of row.result.products) {
        const entry = byProduct.get(product.productId) ?? {
          name: product.name,
          volumeM3: 0,
          bbl: 0,
          massKg: 0,
          plannedPct: product.volumePct,
        };
        entry.volumeM3 += product.volume15M3;
        entry.bbl += product.bbl;
        entry.massKg += product.massKg;
        byProduct.set(product.productId, entry);
      }
    }

    return {
      rows,
      summary: {
        ...totals,
        throughputBblPerDay: totals.hours > 0 ? (totals.intakeBbl / totals.hours) * 24 : 0,
        closurePct: rows.length > 0 ? rows.reduce((sum, row) => sum + row.result.massClosurePct, 0) / rows.length : 0,
        products: [...byProduct.entries()].map(([productId, value]) => ({ productId, ...value })),
      },
    };
  });

  app.post<{ Body: RunInput }>("/api/production", async (req, reply) => {
    const session = requireRole(req, reply, "operator");
    if (!session) return reply;
    const body = req.body ?? {};
    const diet = body.diet ?? [];
    const yields = body.yields ?? [];
    if (diet.length === 0) throw Object.assign(new Error("a run needs at least one crude in the diet"), { statusCode: 400 });
    if (!(Number(body.intakeM3) > 0)) throw Object.assign(new Error("intake must be greater than zero"), { statusCode: 400 });
    const shareTotal = diet.reduce((sum, line) => sum + line.sharePct, 0);
    if (Math.abs(shareTotal - 100) > 0.01) {
      throw Object.assign(new Error(`diet shares must total 100% (they total ${shareTotal.toFixed(2)}%)`), { statusCode: 400 });
    }

    const { components } = buildDiet(session.orgId, diet);
    const materials = materialMap(session.orgId);
    const specs: YieldSpec[] = yields.map((line) => {
      const material = materials.get(line.materialId);
      if (!material) throw Object.assign(new Error("unknown material on the product slate"), { statusCode: 400 });
      return {
        productId: material.id,
        name: material.name,
        volumePct: line.volumePct,
        density15KgM3: material.density15,
      };
    });

    const result = computePlantRun({
      intakeM3: Number(body.intakeM3),
      intakeTempC: body.intakeTempC,
      components,
      yields: specs,
    });

    const id = randomUUID();
    const now = new Date().toISOString();
    const runDate = body.runDate ?? now.slice(0, 10);
    const plant = one<{ id: string }>(`SELECT id FROM plants WHERE org_id = ? ORDER BY code LIMIT 1`, session.orgId);

    run(
      `INSERT INTO plant_runs (
        id, org_id, plant_id, run_date, shift_code, hours, intake_m3, intake_temp_c, status,
        diet_json, yields_json, result_json, remarks, created_by, created_at
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      id,
      session.orgId,
      plant?.id ?? null,
      runDate,
      body.shiftCode ?? "A",
      Number(body.hours ?? 24),
      Number(body.intakeM3),
      body.intakeTempC ?? null,
      "posted",
      JSON.stringify(diet),
      JSON.stringify(yields),
      JSON.stringify(result),
      body.remarks ?? null,
      session.userId,
      now,
    );

    audit(session.orgId, { id: session.userId, name: session.name }, "production.post", "plant_run", id, {
      runDate,
      intakeM3: result.intakeM3,
      closurePct: result.massClosurePct,
      diet: components.map((component) => `${component.name} ${component.sharePct}%`).join(", "),
    });

    const stored = one<RunRow>(
      `SELECT r.*, u.name AS actor FROM plant_runs r LEFT JOIN users u ON u.id = r.created_by WHERE r.id = ?`,
      id,
    );
    return stored ? serialize(stored) : { id };
  });

  app.get<{ Params: { id: string } }>("/api/production/:id", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return reply;
    const row = one<RunRow>(
      `SELECT r.*, u.name AS actor FROM plant_runs r LEFT JOIN users u ON u.id = r.created_by
        WHERE r.id = ? AND r.org_id = ?`,
      req.params.id,
      session.orgId,
    );
    if (!row) throw Object.assign(new Error("run not found"), { statusCode: 404 });
    return serialize(row);
  });
}
