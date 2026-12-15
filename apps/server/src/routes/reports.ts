import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { all, one, run } from "../db.ts";
import { requireRole, requireSession } from "../auth.ts";
import { audit } from "../dips.ts";

interface Range {
  from?: string;
  to?: string;
  unitId?: string;
}

function rangeClause(session: string, q: Range): { where: string; params: unknown[] } {
  const where = ["d.org_id = ?", "d.status = 'posted'"];
  const params: unknown[] = [session];
  if (q.from) {
    where.push("d.business_date >= ?");
    params.push(q.from);
  }
  if (q.to) {
    where.push("d.business_date <= ?");
    params.push(q.to);
  }
  if (q.unitId) {
    where.push("d.unit_id = ?");
    params.push(q.unitId);
  }
  return { where: where.join(" AND "), params };
}

export function registerReports(app: FastifyInstance): void {
  app.get<{ Querystring: Range }>("/api/reports/dip-register", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    const { where, params } = rangeClause(session.orgId, req.query);

    const daily = all<{
      day: string;
      unit: string;
      dips: number;
      net_l: number;
      net_mt: number;
      loss_l: number;
      breaches: number;
    }>(
      `SELECT d.business_date AS day, u.code AS unit, COUNT(*) AS dips,
              COALESCE(SUM(d.net_l),0) AS net_l, COALESCE(SUM(d.net_mt),0) AS net_mt,
              COALESCE(SUM(d.loss_l),0) AS loss_l, COALESCE(SUM(d.breach),0) AS breaches
         FROM dips d JOIN units u ON u.id = d.unit_id
        WHERE ${where}
        GROUP BY d.business_date, u.code
        ORDER BY d.business_date DESC, u.code`,
      ...params,
    );

    const byMaterial = all<{ material: string; volume_l: number; mt: number; bbl: number }>(
      `SELECT m.name AS material, COALESCE(SUM(l.volume_l),0) AS volume_l,
              COALESCE(SUM(l.mt),0) AS mt, COALESCE(SUM(l.bbl),0) AS bbl
         FROM dip_lines l JOIN dips d ON d.id = l.dip_id JOIN materials m ON m.id = l.material_id
        WHERE ${where}
        GROUP BY m.name ORDER BY ABS(SUM(l.volume_l)) DESC`,
      ...params,
    );

    const byMovement = all<{ movement: string; direction: string; dips: number; net_l: number }>(
      `SELECT mt.text AS movement, mt.direction, COUNT(*) AS dips, COALESCE(SUM(d.net_l),0) AS net_l
         FROM dips d JOIN movement_types mt ON mt.id = d.movement_type_id
        WHERE ${where}
        GROUP BY mt.text, mt.direction ORDER BY ABS(SUM(d.net_l)) DESC`,
      ...params,
    );

    const totals = one<{ dips: number; net_l: number; net_mt: number; loss_l: number; breaches: number }>(
      `SELECT COUNT(*) AS dips, COALESCE(SUM(d.net_l),0) AS net_l, COALESCE(SUM(d.net_mt),0) AS net_mt,
              COALESCE(SUM(d.loss_l),0) AS loss_l, COALESCE(SUM(d.breach),0) AS breaches
         FROM dips d WHERE ${where}`,
      ...params,
    );

    return { daily, byMaterial, byMovement, totals };
  });

  app.get<{ Querystring: Range }>("/api/reports/loss-gain", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    const { where, params } = rangeClause(session.orgId, req.query);
    const rows = all<{
      unit: string;
      unit_name: string;
      dips: number;
      net_l: number;
      net_mt: number;
      loss_l: number;
      loss_mt: number;
      worst_pct: number;
      breaches: number;
    }>(
      `SELECT u.code AS unit, u.name AS unit_name, COUNT(*) AS dips,
              COALESCE(SUM(d.net_l),0) AS net_l, COALESCE(SUM(d.net_mt),0) AS net_mt,
              COALESCE(SUM(d.loss_l),0) AS loss_l, COALESCE(SUM(d.loss_mt),0) AS loss_mt,
              COALESCE(MAX(ABS(d.loss_pct)),0) AS worst_pct, COALESCE(SUM(d.breach),0) AS breaches
         FROM dips d JOIN units u ON u.id = d.unit_id
        WHERE ${where}
        GROUP BY u.code, u.name ORDER BY u.code`,
      ...params,
    );
    const breaches = all(
      `SELECT d.id, d.doc_no AS docNo, d.business_date AS date, u.code AS unit, d.loss_pct AS lossPct,
              d.loss_l AS lossL, d.loss_mt AS lossMt, d.tolerance_pct AS tolerancePct, d.remarks
         FROM dips d JOIN units u ON u.id = d.unit_id
        WHERE ${where} AND d.breach = 1 ORDER BY d.business_date DESC LIMIT 100`,
      ...params,
    );
    return { rows, breaches };
  });

  app.get<{ Querystring: { limit?: string } }>("/api/reports/audit", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    const limit = Math.min(500, Math.max(1, Number(req.query.limit ?? 100)));
    return all(
      `SELECT id, at, actor_name AS actor, action, entity, entity_id AS entityId, detail
         FROM audit_log WHERE org_id = ? ORDER BY at DESC LIMIT ?`,
      session.orgId,
      limit,
    );
  });

  app.get("/api/reports/stock", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    const tanks = all<{ id: string; code: string; name: string; capacity_l: number; product_group: string | null }>(
      "SELECT id, code, name, capacity_l, product_group FROM units WHERE org_id = ? AND kind = 'tank' AND active = 1 ORDER BY code",
      session.orgId,
    );
    const stock = tanks.map((tank) => {
      const last = one<{
        id: string;
        business_date: string;
        after_product_l: number;
        after_gross_l: number;
        after_ullage_l: number;
        after_oil_mm: number;
        after_temp_c: number;
      }>(
        `SELECT id, business_date, after_product_l, after_gross_l, after_ullage_l, after_oil_mm, after_temp_c
           FROM dips WHERE unit_id = ? AND status = 'posted' ORDER BY business_date DESC, created_at DESC LIMIT 1`,
        tank.id,
      );
      const lines = last
        ? all<{ material: string; counterparty: string | null; volume_l: number; mt: number }>(
            `SELECT m.name AS material, c.name AS counterparty, l.volume_l, l.mt
               FROM dip_lines l JOIN materials m ON m.id = l.material_id
               LEFT JOIN counterparties c ON c.id = l.counterparty_id
              WHERE l.dip_id = ? ORDER BY l.line_no`,
            last.id,
          )
        : [];
      return {
        unit: tank.code,
        name: tank.name,
        capacityL: tank.capacity_l,
        levelMm: last?.after_oil_mm ?? 0,
        tempC: last?.after_temp_c ?? 0,
        productL: last?.after_product_l ?? 0,
        ullageL: last?.after_ullage_l ?? 0,
        fillPct: tank.capacity_l > 0 ? ((last?.after_product_l ?? 0) / tank.capacity_l) * 100 : 0,
        asOf: last?.business_date ?? null,
        lines,
      };
    });
    return { stock };
  });

  // ---- tanker movements ---------------------------------------------------
  app.get("/api/tankers", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    return {
      tankers: all(
        `SELECT t.id, t.code, t.plate_no AS plateNo, t.capacity_l AS capacityL, t.compartments,
                c.name AS carrier, t.active
           FROM tankers t LEFT JOIN counterparties c ON c.id = t.carrier_id
          WHERE t.org_id = ? AND t.active = 1 ORDER BY t.code`,
        session.orgId,
      ),
      loads: all(
        `SELECT l.id, l.doc_no AS docNo, l.loaded_at AS loadedAt, t.plate_no AS plateNo,
                m.name AS material, c.name AS counterparty, l.volume_l AS volumeL, l.mt, l.seal_no AS sealNo,
                l.status
           FROM tanker_loads l
           JOIN tankers t ON t.id = l.tanker_id
           JOIN materials m ON m.id = l.material_id
           LEFT JOIN counterparties c ON c.id = l.counterparty_id
          WHERE l.org_id = ? ORDER BY l.loaded_at DESC LIMIT 100`,
        session.orgId,
      ),
    };
  });

  app.post("/api/tanker-loads", async (req, reply) => {
    const session = requireRole(req, reply, "operator");
    if (!session) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const tanker = one<{ id: string }>("SELECT id FROM tankers WHERE id = ? AND org_id = ?", String(body.tankerId ?? ""), session.orgId);
    if (!tanker) return reply.code(400).send({ error: "unknown tanker" });
    const material = one<{ id: string }>("SELECT id FROM materials WHERE id = ? AND org_id = ?", String(body.materialId ?? ""), session.orgId);
    if (!material) return reply.code(400).send({ error: "unknown material" });
    const volume = Number(body.volumeL);
    if (!Number.isFinite(volume) || volume === 0) return reply.code(400).send({ error: "volume is required" });
    const id = randomUUID();
    const docNo = `TL-${Date.now().toString().slice(-8)}`;
    run(
      `INSERT INTO tanker_loads (id, org_id, tanker_id, gantry_unit_id, doc_no, loaded_at, material_id,
        counterparty_id, volume_l, mt, seal_no, status, created_by, created_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,'loaded',?,?)`,
      id,
      session.orgId,
      tanker.id,
      body.gantryUnitId ? String(body.gantryUnitId) : null,
      docNo,
      String(body.loadedAt ?? new Date().toISOString()),
      material.id,
      body.counterpartyId ? String(body.counterpartyId) : null,
      volume,
      Number(body.mt ?? 0),
      body.sealNo ? String(body.sealNo) : null,
      session.userId,
      new Date().toISOString(),
    );
    audit(session.orgId, { id: session.userId, name: session.name }, "tanker.load", "tanker_load", id, {
      docNo,
      volumeL: volume,
    });
    return reply.code(201).send({ id, docNo });
  });
}
