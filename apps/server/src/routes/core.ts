import type { FastifyInstance } from "fastify";
import {
  all,
  one,
  setting,
  settingNumber,
  run,
} from "../db.ts";
import {
  createSession,
  destroySession,
  hashPassword,
  permissions,
  requestSession,
  requireSession,
  verifyPassword,
  type Role,
} from "../auth.ts";
import { referencesFor, primaryRef, loadCalibration } from "../dips.ts";
import { orgTimezone, orgToday } from "../clock.ts";
import { dipDocument, unitSummary, type DipRow } from "../serialize.ts";
import { shiftDays, volumeAtLevel } from "@roms/core";

const COOKIE = "roms_session";

export function registerCore(app: FastifyInstance): void {
  app.post("/api/auth/login", async (req, reply) => {
    const body = (req.body ?? {}) as { email?: string; password?: string };
    const email = String(body.email ?? "").trim().toLowerCase();
    const user = one<{ id: string; password_hash: string; active: number }>(
      "SELECT id, password_hash, active FROM users WHERE lower(email) = ?",
      email,
    );
    if (!user || user.active !== 1 || !verifyPassword(String(body.password ?? ""), user.password_hash)) {
      return reply.code(401).send({ error: "email or password is incorrect" });
    }
    run("UPDATE users SET last_login_at = ? WHERE id = ?", new Date().toISOString(), user.id);
    const { token } = createSession(user.id);
    reply.setCookie(COOKIE, token, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 60 * 60 * 12,
    });
    return { ok: true };
  });

  app.post("/api/auth/demo", async (_req, reply) => {
    const user = one<{ id: string }>(
      `SELECT u.id FROM users u JOIN orgs o ON o.id = u.org_id WHERE o.kind = 'demo' ORDER BY u.created_at LIMIT 1`,
    );
    if (!user) return reply.code(503).send({ error: "the demo tenant is not available" });
    const { token } = createSession(user.id);
    reply.setCookie(COOKIE, token, { httpOnly: true, sameSite: "lax", path: "/", maxAge: 60 * 60 * 12 });
    return { ok: true };
  });

  app.post("/api/auth/logout", async (req, reply) => {
    const token = req.cookies?.[COOKIE];
    if (token) destroySession(token);
    reply.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  });

  app.get("/api/me", async (req, reply) => {
    const session = requestSession(req);
    if (!session) return reply.code(401).send({ error: "sign in required" });
    const org = one<{ code: string; name: string; kind: string }>(
      "SELECT code, name, kind FROM orgs WHERE id = ?",
      session.orgId,
    );
    const plants = all<{ id: string; code: string; name: string; location: string | null }>(
      "SELECT id, code, name, location FROM plants WHERE org_id = ? AND active = 1",
      session.orgId,
    );
    return {
      user: {
        id: session.userId,
        name: session.name,
        email: session.email,
        role: session.role,
        department: session.department,
      },
      org: { code: org?.code ?? "", name: org?.name ?? "", demo: session.demo },
      permissions: permissions(session.role, session.demo),
      plants,
      clock: { today: orgToday(session.orgId), timezone: orgTimezone(session.orgId) },
      settings: {
        lossTolerancePct: settingNumber(session.orgId, "loss_tolerance_pct", 0.5),
        approvalThresholdPct: settingNumber(session.orgId, "approval_required_above_pct", 0.5),
        transferTolerancePct: settingNumber(session.orgId, "transfer_tolerance_pct", 0.5),
        transferPairingRequired: setting(session.orgId, "transfer_pairing_required", "1") === "1",
        references: referencesFor(session.orgId),
        primaryRef: primaryRef(session.orgId),
        shiftCodes: setting(session.orgId, "shift_codes", "A,B,C").split(","),
        companyName: setting(session.orgId, "company_name", org?.name ?? ""),
      },
    };
  });

  app.get("/api/master", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    return {
      plants: all("SELECT id, code, name, location FROM plants WHERE org_id = ? AND active = 1 ORDER BY code", session.orgId),
      units: unitSummary(session.orgId),
      materials: all(
        "SELECT id, code, name, kind, group_code AS groupCode, api_gravity AS api, density15 FROM materials WHERE org_id = ? AND active = 1 ORDER BY kind, code",
        session.orgId,
      ),
      movementTypes: all(
        "SELECT id, code, text, sub_type AS subType, direction, requires_approval AS requiresApproval FROM movement_types WHERE org_id = ? AND active = 1 ORDER BY code",
        session.orgId,
      ),
      counterparties: all(
        "SELECT id, code, name, kind FROM counterparties WHERE org_id = ? AND active = 1 ORDER BY kind, code",
        session.orgId,
      ),
      users: all(
        "SELECT id, name, email, role FROM users WHERE org_id = ? AND active = 1 ORDER BY role, name",
        session.orgId,
      ),
      departments: all("SELECT id, code, name FROM departments WHERE org_id = ? ORDER BY name", session.orgId),
      references: referencesFor(session.orgId),
      primaryRef: primaryRef(session.orgId),
      shiftCodes: setting(session.orgId, "shift_codes", "A,B,C").split(","),
      lossTolerancePct: settingNumber(session.orgId, "loss_tolerance_pct", 0.5),
      approvalThresholdPct: settingNumber(session.orgId, "approval_required_above_pct", 0.5),
      transferTolerancePct: settingNumber(session.orgId, "transfer_tolerance_pct", 0.5),
      transferPairingRequired: setting(session.orgId, "transfer_pairing_required", "1") === "1",
      today: orgToday(session.orgId),
    };
  });

  app.get("/api/dashboard", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    const units = unitSummary(session.orgId);
    const tanks = units.filter((u) => u.kind === "tank");

    const totals = one<{ net_l: number; net_mt: number; dips: number; breaches: number }>(
      `SELECT COALESCE(SUM(net_l),0) AS net_l, COALESCE(SUM(net_mt),0) AS net_mt,
              COUNT(*) AS dips, COALESCE(SUM(breach),0) AS breaches
         FROM dips WHERE org_id = ? AND status = 'posted' AND business_date >= ?`,
      session.orgId,
      shiftDays(orgToday(session.orgId), -30),
    );
    const stockL = tanks.reduce((s, t) => s + (t.latest?.productL ?? 0), 0);
    const stockMt = tanks.reduce((s, t) => s + (t.latest?.stockMt ?? 0), 0);
    const openBreaches = one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM dips WHERE org_id = ? AND breach = 1 AND status = 'posted'",
      session.orgId,
    );
    const pending = one<{ n: number }>(
      "SELECT COUNT(*) AS n FROM dips WHERE org_id = ? AND status = 'draft'",
      session.orgId,
    );
    const activity = all<DipRow>(
      `SELECT * FROM dips WHERE org_id = ? ORDER BY created_at DESC LIMIT 8`,
      session.orgId,
    ).map(dipDocument);
    const notifications = all<{ id: string; title: string; body: string; severity: string; created_at: string }>(
      `SELECT MIN(id) AS id, title, body, severity, MAX(created_at) AS created_at
         FROM notifications
        WHERE org_id = ? AND ack_at IS NULL
        GROUP BY title, body, severity
        ORDER BY created_at DESC LIMIT 6`,
      session.orgId,
    );

    return {
      kpis: {
        stockL,
        stockMt,
        dips30: totals?.dips ?? 0,
        netL30: totals?.net_l ?? 0,
        netMt30: totals?.net_mt ?? 0,
        breaches30: totals?.breaches ?? 0,
        openBreaches: openBreaches?.n ?? 0,
        pendingDrafts: pending?.n ?? 0,
        tankCount: tanks.length,
        avgFillPct: tanks.length ? tanks.reduce((s, t) => s + t.fillPct, 0) / tanks.length : 0,
      },
      tanks,
      activity,
      notifications,
    };
  });

  app.get("/api/units", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return unitSummary("");
    return unitSummary(session.orgId);
  });

  app.get<{ Params: { id: string } }>("/api/units/:id", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    const unit = one<{
      id: string;
      code: string;
      name: string;
      kind: string;
      capacity_l: number;
      product_group: string | null;
      roof_type: string;
      roof_landing_mm: number;
      cost_center: string | null;
      plant_id: string;
    }>("SELECT * FROM units WHERE id = ? AND org_id = ?", req.params.id, session.orgId);
    if (!unit) return reply.code(404).send({ error: "unknown unit" });

    const calibration = one<{ id: string; method: string; litres_per_mm: number | null; roof_displacement_l: number; effective_from: string; notes: string | null }>(
      "SELECT * FROM calibrations WHERE unit_id = ? ORDER BY effective_from DESC LIMIT 1",
      unit.id,
    );
    const points = calibration
      ? all("SELECT level_mm AS levelMm, volume_l AS volumeL FROM calibration_points WHERE calibration_id = ? ORDER BY level_mm", calibration.id)
      : [];
    const dips = all<DipRow>(
      "SELECT * FROM dips WHERE unit_id = ? ORDER BY business_date DESC, created_at DESC LIMIT 40",
      unit.id,
    ).map(dipDocument);

    // Calibration curve sample for the UI chart.
    const curve: Array<{ levelMm: number; volumeL: number }> = [];
    if (calibration) {
      const cal = loadCalibration(unit.id).calibration;
      for (let mm = 0; mm <= Math.min(30_000, unit.capacity_l > 0 && calibration.method === "litres_per_mm" && calibration.litres_per_mm ? unit.capacity_l / calibration.litres_per_mm : 10_000); mm += Math.max(1, Math.round((unit.capacity_l / (calibration.litres_per_mm || 1000)) / 40))) {
        curve.push({ levelMm: mm, volumeL: volumeAtLevel(cal, mm) });
      }
    }

    return {
      unit: {
        id: unit.id,
        code: unit.code,
        name: unit.name,
        kind: unit.kind,
        capacityL: unit.capacity_l,
        productGroup: unit.product_group,
        roofType: unit.roof_type,
        roofLandingMm: unit.roof_landing_mm,
        costCenter: unit.cost_center,
        plantId: unit.plant_id,
      },
      calibration: calibration
        ? {
            method: calibration.method,
            litresPerMm: calibration.litres_per_mm,
            roofDisplacementL: calibration.roof_displacement_l,
            effectiveFrom: calibration.effective_from,
            notes: calibration.notes,
            points,
          }
        : null,
      curve,
      dips,
    };
  });

  app.get("/api/notifications", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    return all(
      `SELECT id, kind, severity, title, body, entity, entity_id AS entityId, created_at AS createdAt, ack_at AS ackAt
         FROM notifications WHERE org_id = ? AND user_id = ? ORDER BY created_at DESC LIMIT 50`,
      session.orgId,
      session.userId,
    );
  });

  app.post<{ Params: { id: string } }>("/api/notifications/:id/ack", async (req, reply) => {
    const session = requireSession(req, reply);
    if (!session) return;
    run(
      "UPDATE notifications SET ack_at = ? WHERE id = ? AND org_id = ? AND user_id = ?",
      new Date().toISOString(),
      req.params.id,
      session.orgId,
      session.userId,
    );
    return { ok: true };
  });

  // Kept for the first-run admin bootstrap story: an org with no users can create its owner.
  app.post("/api/auth/bootstrap", async (req, reply) => {
    const body = (req.body ?? {}) as { orgCode?: string; email?: string; password?: string; name?: string };
    const org = one<{ id: string }>("SELECT id FROM orgs WHERE code = ?", String(body.orgCode ?? ""));
    if (!org) return reply.code(404).send({ error: "unknown organisation" });
    const count = one<{ n: number }>("SELECT COUNT(*) AS n FROM users WHERE org_id = ?", org.id);
    if ((count?.n ?? 0) > 0) return reply.code(409).send({ error: "this organisation already has users" });
    run(
      `INSERT INTO users (id, org_id, email, name, password_hash, role, active, created_at)
       VALUES (?,?,?,?,?,?,1,?)`,
      crypto.randomUUID(),
      org.id,
      String(body.email ?? ""),
      String(body.name ?? "Owner"),
      hashPassword(String(body.password ?? "")),
      "owner" satisfies Role,
      new Date().toISOString(),
    );
    return { ok: true };
  });
}
