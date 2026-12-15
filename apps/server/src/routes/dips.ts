import type { FastifyInstance } from "fastify";
import { all, one, run, settingNumber } from "../db.ts";
import { requireRole, requireSession } from "../auth.ts";
import {
  audit,
  computeFor,
  escalationTargets,
  evaluateLoss,
  movementDirection,
  insertDip,
  lastPostedDip,
  loadCalibration,
  loadUnit,
  notify,
  replaceLines,
  validateInput,
  type DipInput,
  type Reading,
} from "../dips.ts";
import { dipDocument, type DipRow } from "../serialize.ts";

interface DipQuery {
  unitId?: string;
  status?: string;
  from?: string;
  to?: string;
  q?: string;
  movementTypeId?: string;
  materialId?: string;
  breach?: string;
  sort?: string;
  dir?: string;
  limit?: string;
  offset?: string;
}

const SORTABLE: Record<string, string> = {
  date: "d.business_date",
  docNo: "d.doc_no",
  unit: "u.code",
  net: "d.net_l",
  loss: "d.loss_pct",
  created: "d.created_at",
  status: "d.status",
};

function parseInput(body: Record<string, unknown>): DipInput {
  const reading = (value: unknown): Reading => {
    const v = (value ?? {}) as Record<string, unknown>;
    return {
      oilMm: Number(v.oilMm),
      waterMm: Number(v.waterMm ?? 0),
      tempC: Number(v.tempC),
      density15: Number(v.density15),
    };
  };
  const lines = Array.isArray(body.lines) ? body.lines : [];
  return {
    unitId: String(body.unitId ?? ""),
    businessDate: String(body.businessDate ?? ""),
    shiftCode: String(body.shiftCode ?? ""),
    movementTypeId: String(body.movementTypeId ?? ""),
    operatorId: body.operatorId ? String(body.operatorId) : null,
    supervisorId: body.supervisorId ? String(body.supervisorId) : null,
    otFlag: Boolean(body.otFlag),
    remarks: body.remarks ? String(body.remarks) : null,
    before: reading(body.before),
    after: reading(body.after),
    bookedL: body.bookedL === undefined || body.bookedL === null ? 0 : Number(body.bookedL),
    lines: (lines as Array<Record<string, unknown>>).map((l) => ({
      materialId: String(l.materialId ?? ""),
      counterpartyId: l.counterpartyId ? String(l.counterpartyId) : null,
      volumeL: Number(l.volumeL ?? 0),
      note: l.note ? String(l.note) : null,
    })),
  };
}

function registerList(app: FastifyInstance): void {
  app.get<{ Querystring: DipQuery }>("/api/dips", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    const q = req.query;
    const where: string[] = ["d.org_id = ?"];
    const params: unknown[] = [session.orgId];
    if (q.unitId) {
      where.push("d.unit_id = ?");
      params.push(q.unitId);
    }
    if (q.status) {
      where.push("d.status = ?");
      params.push(q.status);
    }
    if (q.movementTypeId) {
      where.push("d.movement_type_id = ?");
      params.push(q.movementTypeId);
    }
    if (q.from) {
      where.push("d.business_date >= ?");
      params.push(q.from);
    }
    if (q.to) {
      where.push("d.business_date <= ?");
      params.push(q.to);
    }
    if (q.breach === "1") where.push("d.breach = 1");
    if (q.q) {
      where.push("(d.doc_no LIKE ? OR u.code LIKE ? OR u.name LIKE ? OR d.remarks LIKE ? OR mt.code LIKE ?)");
      const like = `%${q.q}%`;
      params.push(like, like, like, like, like);
    }
    if (q.materialId) {
      where.push("EXISTS (SELECT 1 FROM dip_lines l WHERE l.dip_id = d.id AND l.material_id = ?)");
      params.push(q.materialId);
    }
    const sortColumn = SORTABLE[q.sort ?? "date"] ?? SORTABLE.date;
    const dir = q.dir === "asc" ? "ASC" : "DESC";
    const limit = Math.min(200, Math.max(1, Number(q.limit ?? 50)));
    const offset = Math.max(0, Number(q.offset ?? 0));

    const from = `FROM dips d
      JOIN units u ON u.id = d.unit_id
      JOIN movement_types mt ON mt.id = d.movement_type_id
      WHERE ${where.join(" AND ")}`;

    const rows = all<DipRow>(
      `SELECT d.* ${from} ORDER BY ${sortColumn} ${dir}, d.created_at DESC LIMIT ? OFFSET ?`,
      ...params,
      limit,
      offset,
    );
    const count = one<{ n: number }>(`SELECT COUNT(*) AS n ${from}`, ...params);
    const summary = one<{ net_l: number; net_mt: number; loss_l: number; breaches: number }>(
      `SELECT COALESCE(SUM(d.net_l),0) AS net_l, COALESCE(SUM(d.net_mt),0) AS net_mt,
              COALESCE(SUM(d.loss_l),0) AS loss_l, COALESCE(SUM(d.breach),0) AS breaches ${from}`,
      ...params,
    );

    return {
      rows: rows.map(dipDocument),
      total: count?.n ?? 0,
      summary: {
        netL: summary?.net_l ?? 0,
        netMt: summary?.net_mt ?? 0,
        lossL: summary?.loss_l ?? 0,
        breaches: summary?.breaches ?? 0,
      },
      limit,
      offset,
    };
  });

  app.get<{ Querystring: DipQuery }>("/api/dips/export.csv", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    const q = req.query;
    const where: string[] = ["d.org_id = ?"];
    const params: unknown[] = [session.orgId];
    if (q.unitId) {
      where.push("d.unit_id = ?");
      params.push(q.unitId);
    }
    if (q.from) {
      where.push("d.business_date >= ?");
      params.push(q.from);
    }
    if (q.to) {
      where.push("d.business_date <= ?");
      params.push(q.to);
    }
    const rows = all<DipRow & { unit_code: string; movement_code: string }>(
      `SELECT d.*, u.code AS unit_code, mt.code AS movement_code
         FROM dips d JOIN units u ON u.id = d.unit_id JOIN movement_types mt ON mt.id = d.movement_type_id
        WHERE ${where.join(" AND ")}
        ORDER BY d.business_date DESC, d.created_at DESC LIMIT 5000`,
      ...params,
    );
    const header = [
      "Document", "Year", "Date", "Shift", "Unit", "Movement", "Status",
      "BeforeDip", "AfterDip", "NetL", "NetMT", "NetBBL", "NetLT", "LossPct", "Breach",
    ];
    const lines = rows.map((r) =>
      [
        r.doc_no, r.doc_year, r.business_date, r.shift_code, r.unit_code, r.movement_code, r.status,
        r.before_oil_mm, r.after_oil_mm, r.net_l.toFixed(2), r.net_mt.toFixed(3), r.net_bbl.toFixed(2),
        r.net_lt.toFixed(3), r.loss_pct.toFixed(4), r.breach ? "YES" : "NO",
      ].join(","),
    );
    reply.header("content-type", "text/csv; charset=utf-8");
    reply.header("content-disposition", `attachment; filename="dip-register-${Date.now()}.csv"`);
    return [header.join(","), ...lines].join("\n");
  });

  app.get<{ Querystring: { unitId?: string } }>("/api/dips/last", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    if (!req.query.unitId) return reply.code(400).send({ error: "unitId is required" });
    const row = lastPostedDip(session.orgId, req.query.unitId);
    if (!row) return { dip: null };
    return { dip: dipDocument(row as unknown as DipRow) };
  });
}

function registerDetail(app: FastifyInstance): void {
  app.get<{ Params: { id: string } }>("/api/dips/:id", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    const row = one<DipRow>("SELECT * FROM dips WHERE id = ? AND org_id = ?", req.params.id, session.orgId);
    if (!row) return reply.code(404).send({ error: "unknown dip document" });
    const history = all<DipRow>(
      `SELECT * FROM dips WHERE unit_id = ? AND id <> ? AND status = 'posted'
        ORDER BY business_date DESC LIMIT 10`,
      row.unit_id,
      row.id,
    ).map(dipDocument);
    return { dip: dipDocument(row), history };
  });

  app.post("/api/dips/preview", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    const input = parseInput((req.body ?? {}) as Record<string, unknown>);
    if (!input.unitId) return reply.code(400).send({ error: "unitId is required" });
    const unit = loadUnit(session.orgId, input.unitId);
    const { calibration } = loadCalibration(unit.id);
    const computed = computeFor(session.orgId, unit, calibration, input.before, input.after);
    const tolerance = settingNumber(session.orgId, "loss_tolerance_pct", 0.5);
    const loss = evaluateLoss({
      direction: movementDirection(session.orgId, input.movementTypeId),
      netL: computed.netL,
      netMt: computed.netMt,
      bookedL: input.bookedL ?? 0,
      beforeProductL: computed.beforeProductL,
      tolerancePct: tolerance,
    });
    return { computed, tolerancePct: tolerance, ...loss };
  });

  app.post("/api/dips", async (req, reply) => {
    const session = requireRole(req, reply, "operator");
    if (!session) return;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const input = parseInput(body);
    validateInput(session.orgId, input);
    const post = Boolean(body.post);
    const id = insertDip(session, input, { status: post ? "posted" : "draft" });
    const row = one<DipRow>("SELECT * FROM dips WHERE id = ?", id)!;
    const doc = dipDocument(row);
    audit(session.orgId, { id: session.userId, name: session.name }, post ? "dip.post" : "dip.create", "dip", id, {
      docNo: row.doc_no,
      unit: doc.unit?.code,
      netL: row.net_l,
      breach: row.breach === 1,
    });
    if (post && row.breach === 1) {
      notify(session.orgId, escalationTargets(session.orgId, row.plant_id, session.userId), {
        kind: "loss_breach",
        severity: "critical",
        title: `Loss beyond tolerance on ${doc.unit?.code} (${row.loss_pct.toFixed(3)}%)`,
        body: `Document ${row.doc_no} on ${row.business_date} shift ${row.shift_code} posted a variance of ${row.loss_pct.toFixed(3)}% against a ${row.tolerance_pct}% tolerance. Review and approve.`,
        entity: "dip",
        entityId: id,
      });
    }
    return reply.code(201).send({ dip: doc });
  });
}

function registerWriteback(app: FastifyInstance): void {
  app.put<{ Params: { id: string } }>("/api/dips/:id", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    const existing = one<DipRow>("SELECT * FROM dips WHERE id = ? AND org_id = ?", req.params.id, session.orgId);
    if (!existing) return reply.code(404).send({ error: "unknown dip document" });
    if (existing.status === "void") return reply.code(409).send({ error: "a void document cannot be edited" });

    const isAdmin = session.role === "admin" || session.role === "owner";
    if (existing.status === "posted") {
      if (session.demo) return reply.code(403).send({ error: "the demo tenant is read-only" });
      if (!isAdmin) {
        return reply.code(403).send({ error: "a posted document is locked; only an administrator can amend it" });
      }
    } else if (session.demo) {
      return reply.code(403).send({ error: "the demo tenant is read-only" });
    }

    const input = parseInput((req.body ?? {}) as Record<string, unknown>);
    input.unitId = existing.unit_id;
    validateInput(session.orgId, input);
    const unit = loadUnit(session.orgId, existing.unit_id);
    const { calibration } = loadCalibration(unit.id);
    const computed = computeFor(session.orgId, unit, calibration, input.before, input.after);
    const tolerance = settingNumber(session.orgId, "loss_tolerance_pct", 0.5);
    const loss = evaluateLoss({
      direction: movementDirection(session.orgId, input.movementTypeId),
      netL: computed.netL,
      netMt: computed.netMt,
      bookedL: input.bookedL ?? 0,
      beforeProductL: computed.beforeProductL,
      tolerancePct: tolerance,
    });

    run(
      `UPDATE dips SET business_date = ?, shift_code = ?, movement_type_id = ?, operator_id = ?, supervisor_id = ?,
        ot_flag = ?, remarks = ?, before_oil_mm = ?, before_water_mm = ?, before_temp_c = ?, before_density15 = ?,
        before_gross_l = ?, before_water_l = ?, before_roof_l = ?, before_product_l = ?, before_ullage_l = ?,
        after_oil_mm = ?, after_water_mm = ?, after_temp_c = ?, after_density15 = ?, after_gross_l = ?,
        after_water_l = ?, after_roof_l = ?, after_product_l = ?, after_ullage_l = ?, net_l = ?, net_mt = ?,
        net_bbl = ?, net_lt = ?, booked_l = ?, vcf = ?, loss_l = ?, loss_mt = ?, loss_pct = ?, tolerance_pct = ?,
        breach = ?
       WHERE id = ?`,
      input.businessDate, input.shiftCode, input.movementTypeId,
      input.operatorId ?? existing.operator_id, input.supervisorId ?? existing.supervisor_id,
      input.otFlag ? 1 : 0, input.remarks,
      input.before.oilMm, input.before.waterMm, input.before.tempC, input.before.density15,
      computed.beforeGrossL, computed.beforeWaterL, computed.beforeRoofL, computed.beforeProductL, computed.beforeUllageL,
      input.after.oilMm, input.after.waterMm, input.after.tempC, input.after.density15,
      computed.afterGrossL, computed.afterWaterL, computed.afterRoofL, computed.afterProductL, computed.afterUllageL,
      computed.netL, computed.netMt, computed.netBbl, computed.netLt, input.bookedL ?? 0, computed.vcf,
      loss.lossL, loss.lossMt, loss.lossPct, tolerance, loss.breach ? 1 : 0,
      existing.id,
    );
    replaceLines(existing.id, input.after.density15, input.after.tempC, input.lines);
    audit(
      session.orgId,
      { id: session.userId, name: session.name },
      existing.status === "posted" ? "dip.amend" : "dip.update",
      "dip",
      existing.id,
      { docNo: existing.doc_no, netL: computed.netL },
    );
    const row = one<DipRow>("SELECT * FROM dips WHERE id = ?", existing.id)!;
    return { dip: dipDocument(row) };
  });
}

function registerActions(app: FastifyInstance): void {
  app.post<{ Params: { id: string } }>("/api/dips/:id/post", async (req, reply) => {
    const session = requireRole(req, reply, "operator");
    if (!session) return;
    const row = one<DipRow>("SELECT * FROM dips WHERE id = ? AND org_id = ?", req.params.id, session.orgId);
    if (!row) return reply.code(404).send({ error: "unknown dip document" });
    if (row.status !== "draft") return reply.code(409).send({ error: `document is already ${row.status}` });

    const unit = loadUnit(session.orgId, row.unit_id);
    const { calibration } = loadCalibration(unit.id);
    const before: Reading = {
      oilMm: row.before_oil_mm,
      waterMm: row.before_water_mm,
      tempC: row.before_temp_c,
      density15: row.before_density15,
    };
    const after: Reading = {
      oilMm: row.after_oil_mm,
      waterMm: row.after_water_mm,
      tempC: row.after_temp_c,
      density15: row.after_density15,
    };
    const computed = computeFor(session.orgId, unit, calibration, before, after);
    const tolerance = settingNumber(session.orgId, "loss_tolerance_pct", 0.5);
    const loss = evaluateLoss({
      direction: movementDirection(session.orgId, row.movement_type_id),
      netL: computed.netL,
      netMt: computed.netMt,
      bookedL: row.booked_l,
      beforeProductL: computed.beforeProductL,
      tolerancePct: tolerance,
    });
    const breach = loss.breach ? 1 : 0;

    run(
      `UPDATE dips SET status = 'posted', posted_at = ?, posted_by = ?, locked = 1,
        net_l = ?, net_mt = ?, net_bbl = ?, net_lt = ?, vcf = ?, loss_l = ?, loss_mt = ?, loss_pct = ?,
        tolerance_pct = ?, breach = ? WHERE id = ?`,
      new Date().toISOString(), session.userId,
      computed.netL, computed.netMt, computed.netBbl, computed.netLt, computed.vcf,
      loss.lossL, loss.lossMt, loss.lossPct, tolerance, breach, row.id,
    );
    audit(session.orgId, { id: session.userId, name: session.name }, "dip.post", "dip", row.id, {
      docNo: row.doc_no,
      netL: computed.netL,
      lossPct: loss.lossPct,
      breach: breach === 1,
    });
    if (breach === 1) {
      notify(session.orgId, escalationTargets(session.orgId, row.plant_id, session.userId), {
        kind: "loss_breach",
        severity: "critical",
        title: `Loss beyond tolerance on ${unit.code} (${loss.lossPct.toFixed(3)}%)`,
        body: `Document ${row.doc_no} on ${row.business_date} shift ${row.shift_code} posted a variance of ${loss.lossPct.toFixed(3)}% against a ${tolerance}% tolerance. Review and approve.`,
        entity: "dip",
        entityId: row.id,
      });
    }
    const updated = one<DipRow>("SELECT * FROM dips WHERE id = ?", row.id)!;
    return { dip: dipDocument(updated) };
  });

  app.post<{ Params: { id: string } }>("/api/dips/:id/void", async (req, reply) => {
    const session = requireRole(req, reply, "admin");
    if (!session) return;
    const row = one<DipRow>("SELECT * FROM dips WHERE id = ? AND org_id = ?", req.params.id, session.orgId);
    if (!row) return reply.code(404).send({ error: "unknown dip document" });
    if (row.status === "void") return reply.code(409).send({ error: "already void" });
    const reason = String((req.body as { reason?: string })?.reason ?? "").trim();
    if (!reason) return reply.code(400).send({ error: "a void reason is required" });
    run(
      "UPDATE dips SET status = 'void', voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?",
      new Date().toISOString(), session.userId, reason, row.id,
    );
    audit(session.orgId, { id: session.userId, name: session.name }, "dip.void", "dip", row.id, {
      docNo: row.doc_no,
      reason,
    });
    return { ok: true };
  });
}

export function registerDips(app: FastifyInstance): void {
  registerList(app);
  registerDetail(app);
  registerWriteback(app);
  registerActions(app);
}
