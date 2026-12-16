import type { FastifyInstance } from "fastify";
import { randomUUID } from "node:crypto";
import { all, one, putSetting, run, tx } from "../db.ts";
import { hashPassword, requireRole } from "../auth.ts";
import { audit } from "../dips.ts";

type Body = Record<string, unknown>;
const str = (v: unknown, fallback = "") => (v === undefined || v === null ? fallback : String(v));
const num = (v: unknown, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
};

const SETTING_KEYS = new Set([
  "company_name", "company_code", "cost_center_default", "loss_tolerance_pct", "approval_required_above_pct",
  "ref1_label", "ref1_temp_c", "ref2_label", "ref2_temp_c", "ref3_label", "ref3_temp_c",
  "primary_ref", "shift_codes", "transfer_tolerance_pct", "transfer_pairing_required",
]);

function registerSettings(app: FastifyInstance): void {
  app.get("/api/admin/settings", async (req, reply) => {
    const session = requireRole(req, reply, "admin");
    if (!session) return;
    const rows = all<{ key: string; value: string }>(
      "SELECT key, value FROM settings WHERE org_id = ? ORDER BY key",
      session.orgId,
    );
    return Object.fromEntries(rows.map((r) => [r.key, r.value]));
  });

  app.put("/api/admin/settings", async (req, reply) => {
    const session = requireRole(req, reply, "admin");
    if (!session) return;
    const body = (req.body ?? {}) as Body;
    tx(() => {
      for (const [key, value] of Object.entries(body)) {
        if (!SETTING_KEYS.has(key)) continue;
        putSetting(session.orgId, key, String(value));
      }
    });
    audit(session.orgId, { id: session.userId, name: session.name }, "settings.update", "settings", null, body);
    return { ok: true };
  });

  app.get("/api/admin/plants", async (req, reply) => {
    const session = requireRole(req, reply, "admin");
    if (!session) return;
    return all("SELECT id, code, name, location, timezone, active FROM plants WHERE org_id = ? ORDER BY code", session.orgId);
  });

  app.post("/api/admin/plants", async (req, reply) => {
    const session = requireRole(req, reply, "admin");
    if (!session) return;
    const body = (req.body ?? {}) as Body;
    const id = randomUUID();
    run(
      "INSERT INTO plants (id, org_id, code, name, location, timezone, active) VALUES (?,?,?,?,?,?,1)",
      id, session.orgId, str(body.code).toUpperCase(), str(body.name),
      str(body.location, "") || null, str(body.timezone, "Asia/Karachi"),
    );
    audit(session.orgId, { id: session.userId, name: session.name }, "plant.create", "plant", id, body);
    return reply.code(201).send({ id });
  });

  app.put<{ Params: { id: string } }>("/api/admin/plants/:id", async (req, reply) => {
    const session = requireRole(req, reply, "admin");
    if (!session) return;
    const body = (req.body ?? {}) as Body;
    run(
      "UPDATE plants SET code = ?, name = ?, location = ?, timezone = ?, active = ? WHERE id = ? AND org_id = ?",
      str(body.code).toUpperCase(), str(body.name), str(body.location, "") || null,
      str(body.timezone, "Asia/Karachi"), body.active === false ? 0 : 1, req.params.id, session.orgId,
    );
    audit(session.orgId, { id: session.userId, name: session.name }, "plant.update", "plant", req.params.id, body);
    return { ok: true };
  });
}

function registerUnits(app: FastifyInstance): void {
  app.post("/api/admin/units", async (req, reply) => {
    const session = requireRole(req, reply, "admin");
    if (!session) return;
    const body = (req.body ?? {}) as Body;
    const plant = one<{ id: string }>("SELECT id FROM plants WHERE org_id = ? ORDER BY code LIMIT 1", session.orgId);
    if (!plant) return reply.code(400).send({ error: "create a plant first" });
    const id = randomUUID();
    const calibration = (body.calibration ?? {}) as Body;
    try {
      tx(() => {
        run(
          `INSERT INTO units (id, org_id, plant_id, code, name, kind, capacity_l, product_group, roof_type,
            roof_landing_mm, cost_center, active) VALUES (?,?,?,?,?,?,?,?,?,?,?,1)`,
          id, session.orgId, str(body.plantId, plant.id), str(body.code).toUpperCase(), str(body.name),
          str(body.kind, "tank"), num(body.capacityL), str(body.productGroup, "") || null,
          str(body.roofType, "fixed"), num(body.roofLandingMm), str(body.costCenter, "") || null,
        );
        if (str(body.kind, "tank") === "tank") {
          run(
            `INSERT INTO calibrations (id, unit_id, method, litres_per_mm, roof_displacement_l, effective_from, notes)
             VALUES (?,?,?,?,?,?,?)`,
            randomUUID(), id, str(calibration.method, "litres_per_mm"),
            calibration.litresPerMm === undefined || calibration.litresPerMm === null || calibration.litresPerMm === ""
              ? null
              : num(calibration.litresPerMm),
            num(calibration.roofDisplacementL),
            str(calibration.effectiveFrom, new Date().toISOString().slice(0, 10)),
            str(calibration.notes, "") || null,
          );
        }
      });
    } catch (error) {
      return reply.code(400).send({ error: (error as Error).message });
    }
    audit(session.orgId, { id: session.userId, name: session.name }, "unit.create", "unit", id, body);
    return reply.code(201).send({ id });
  });

  app.put<{ Params: { id: string } }>("/api/admin/units/:id", async (req, reply) => {
    const session = requireRole(req, reply, "admin");
    if (!session) return;
    const body = (req.body ?? {}) as Body;
    run(
      `UPDATE units SET code = ?, name = ?, kind = ?, capacity_l = ?, product_group = ?, roof_type = ?,
        roof_landing_mm = ?, cost_center = ?, active = ? WHERE id = ? AND org_id = ?`,
      str(body.code).toUpperCase(), str(body.name), str(body.kind, "tank"), num(body.capacityL),
      str(body.productGroup, "") || null, str(body.roofType, "fixed"), num(body.roofLandingMm),
      str(body.costCenter, "") || null, body.active === false ? 0 : 1, req.params.id, session.orgId,
    );
    audit(session.orgId, { id: session.userId, name: session.name }, "unit.update", "unit", req.params.id, body);
    return { ok: true };
  });

  app.put<{ Params: { id: string } }>("/api/admin/units/:id/calibration", async (req, reply) => {
    const session = requireRole(req, reply, "admin");
    if (!session) return;
    const body = (req.body ?? {}) as Body;
    const unit = one<{ id: string }>("SELECT id FROM units WHERE id = ? AND org_id = ?", req.params.id, session.orgId);
    if (!unit) return reply.code(404).send({ error: "unknown unit" });
    const method = str(body.method, "litres_per_mm");
    if (method === "litres_per_mm" && num(body.litresPerMm) <= 0) {
      return reply.code(400).send({ error: "litres per mm must be greater than zero" });
    }
    const points = Array.isArray(body.points) ? (body.points as Body[]) : [];
    if (method === "strapping" && points.length < 2) {
      return reply.code(400).send({ error: "a strapping table needs at least two points" });
    }
    const id = randomUUID();
    tx(() => {
      run(
        `INSERT INTO calibrations (id, unit_id, method, litres_per_mm, roof_displacement_l, effective_from, notes)
         VALUES (?,?,?,?,?,?,?)`,
        id, unit.id, method,
        method === "litres_per_mm" ? num(body.litresPerMm) : null,
        num(body.roofDisplacementL),
        str(body.effectiveFrom, new Date().toISOString().slice(0, 10)),
        str(body.notes, "") || null,
      );
      for (const point of points) {
        run(
          "INSERT INTO calibration_points (id, calibration_id, level_mm, volume_l) VALUES (?,?,?,?)",
          randomUUID(), id, num(point.levelMm), num(point.volumeL),
        );
      }
    });
    audit(session.orgId, { id: session.userId, name: session.name }, "calibration.create", "unit", unit.id, {
      method,
      points: points.length,
    });
    return { ok: true };
  });
}

const DICTIONARIES = [
  {
    path: "materials",
    table: "materials",
    order: "code",
    columns: ["code", "name", "kind", "group_code", "api_gravity", "density15"],
    insert: `INSERT INTO materials (id, org_id, code, name, kind, group_code, api_gravity, density15, base_uom, active)
             VALUES (?,?,?,?,?,?,?,?,'L',1)`,
    insertValues: (b: Body): unknown[] => [
      str(b.code).toUpperCase(), str(b.name), str(b.kind, "product"), str(b.groupCode, "") || null,
      b.api === "" || b.api === undefined ? null : num(b.api), num(b.density15, 850),
    ],
    update: `UPDATE materials SET code = ?, name = ?, kind = ?, group_code = ?, api_gravity = ?, density15 = ?, active = ?
             WHERE id = ? AND org_id = ?`,
    updateValues: (b: Body, id: string, orgId: string): unknown[] => [
      str(b.code).toUpperCase(), str(b.name), str(b.kind, "product"), str(b.groupCode, "") || null,
      b.api === "" || b.api === undefined ? null : num(b.api), num(b.density15, 850),
      b.active === false ? 0 : 1, id, orgId,
    ],
  },
  {
    path: "movement-types",
    table: "movement_types",
    order: "code",
    columns: ["code", "text", "sub_type", "direction"],
    insert: `INSERT INTO movement_types (id, org_id, code, text, sub_type, direction, affects_stock, requires_approval, active)
             VALUES (?,?,?,?,?,?,1,?,1)`,
    insertValues: (b: Body): unknown[] => [
      str(b.code).toUpperCase(), str(b.text), str(b.subType, "") || null, str(b.direction, "receipt"),
      b.requiresApproval ? 1 : 0,
    ],
    update: `UPDATE movement_types SET code = ?, text = ?, sub_type = ?, direction = ?, requires_approval = ?, active = ?
             WHERE id = ? AND org_id = ?`,
    updateValues: (b: Body, id: string, orgId: string): unknown[] => [
      str(b.code).toUpperCase(), str(b.text), str(b.subType, "") || null, str(b.direction, "receipt"),
      b.requiresApproval ? 1 : 0, b.active === false ? 0 : 1, id, orgId,
    ],
  },
  {
    path: "counterparties",
    table: "counterparties",
    order: "code",
    columns: ["code", "name", "kind"],
    insert: `INSERT INTO counterparties (id, org_id, code, name, kind, active) VALUES (?,?,?,?,?,1)`,
    insertValues: (b: Body): unknown[] => [str(b.code).toUpperCase(), str(b.name), str(b.kind, "vendor")],
    update: `UPDATE counterparties SET code = ?, name = ?, kind = ?, active = ? WHERE id = ? AND org_id = ?`,
    updateValues: (b: Body, id: string, orgId: string): unknown[] => [
      str(b.code).toUpperCase(), str(b.name), str(b.kind, "vendor"), b.active === false ? 0 : 1, id, orgId,
    ],
  },
  {
    path: "departments",
    table: "departments",
    order: "name",
    columns: ["code", "name"],
    insert: `INSERT INTO departments (id, org_id, code, name) VALUES (?,?,?,?)`,
    insertValues: (b: Body): unknown[] => [str(b.code).toUpperCase(), str(b.name)],
    update: `UPDATE departments SET code = ?, name = ? WHERE id = ? AND org_id = ?`,
    updateValues: (b: Body, id: string, orgId: string): unknown[] => [
      str(b.code).toUpperCase(), str(b.name), id, orgId,
    ],
  },
];

function registerDictionaries(app: FastifyInstance): void {
  for (const dict of DICTIONARIES) {
    app.get(`/api/admin/${dict.path}`, async (req, reply) => {
      const session = requireRole(req, reply, "admin");
      if (!session) return;
      return all(
        `SELECT id, ${dict.columns.join(", ")}, active FROM ${dict.table} WHERE org_id = ? ORDER BY ${dict.order}`,
        session.orgId,
      );
    });

    app.post(`/api/admin/${dict.path}`, async (req, reply) => {
      const session = requireRole(req, reply, "admin");
      if (!session) return;
      const body = (req.body ?? {}) as Body;
      const id = randomUUID();
      try {
        run(dict.insert, id, session.orgId, ...dict.insertValues(body));
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }
      audit(session.orgId, { id: session.userId, name: session.name }, `${dict.table}.create`, dict.table, id, body);
      return reply.code(201).send({ id });
    });

    app.put<{ Params: { id: string } }>(`/api/admin/${dict.path}/:id`, async (req, reply) => {
      const session = requireRole(req, reply, "admin");
      if (!session) return;
      const body = (req.body ?? {}) as Body;
      try {
        run(dict.update, ...dict.updateValues(body, req.params.id, session.orgId));
      } catch (error) {
        return reply.code(400).send({ error: (error as Error).message });
      }
      audit(session.orgId, { id: session.userId, name: session.name }, `${dict.table}.update`, dict.table, req.params.id, body);
      return { ok: true };
    });
  }
}

function registerUsers(app: FastifyInstance): void {
  app.get("/api/admin/users", async (req, reply) => {
    const session = requireRole(req, reply, "admin");
    if (!session) return;
    return all(
      `SELECT u.id, u.name, u.email, u.role, u.active, u.department_id AS departmentId, d.name AS department,
              u.last_login_at AS lastLoginAt
         FROM users u LEFT JOIN departments d ON d.id = u.department_id
        WHERE u.org_id = ? ORDER BY u.role, u.name`,
      session.orgId,
    );
  });

  app.post("/api/admin/users", async (req, reply) => {
    const session = requireRole(req, reply, "admin");
    if (!session) return;
    const body = (req.body ?? {}) as Body;
    const email = str(body.email).trim().toLowerCase();
    const password = str(body.password);
    if (!email.includes("@")) return reply.code(400).send({ error: "a valid email is required" });
    if (password.length < 8) return reply.code(400).send({ error: "the password must be at least 8 characters" });
    if (one("SELECT id FROM users WHERE lower(email) = ?", email)) {
      return reply.code(409).send({ error: "that email already exists" });
    }
    const id = randomUUID();
    run(
      `INSERT INTO users (id, org_id, email, name, password_hash, role, department_id, plant_id, active, created_at)
       VALUES (?,?,?,?,?,?,?,?,1,?)`,
      id, session.orgId, email, str(body.name), hashPassword(password), str(body.role, "operator"),
      str(body.departmentId, "") || null, str(body.plantId, "") || null, new Date().toISOString(),
    );
    audit(session.orgId, { id: session.userId, name: session.name }, "user.create", "user", id, {
      email,
      role: str(body.role, "operator"),
    });
    return reply.code(201).send({ id });
  });

  app.put<{ Params: { id: string } }>("/api/admin/users/:id", async (req, reply) => {
    const session = requireRole(req, reply, "admin");
    if (!session) return;
    const body = (req.body ?? {}) as Body;
    const password = str(body.password);
    if (password) {
      if (password.length < 8) return reply.code(400).send({ error: "the password must be at least 8 characters" });
      run("UPDATE users SET password_hash = ? WHERE id = ? AND org_id = ?", hashPassword(password), req.params.id, session.orgId);
    }
    run(
      "UPDATE users SET name = ?, role = ?, department_id = ?, active = ? WHERE id = ? AND org_id = ?",
      str(body.name), str(body.role, "operator"), str(body.departmentId, "") || null,
      body.active === false ? 0 : 1, req.params.id, session.orgId,
    );
    audit(session.orgId, { id: session.userId, name: session.name }, "user.update", "user", req.params.id, {
      role: str(body.role),
      active: body.active !== false,
    });
    return { ok: true };
  });

  app.get("/api/admin/tankers", async (req, reply) => {
    const session = requireRole(req, reply, "admin");
    if (!session) return;
    return all(
      `SELECT t.id, t.code, t.plate_no AS plateNo, t.capacity_l AS capacityL, t.compartments,
              c.name AS carrier, t.active
         FROM tankers t LEFT JOIN counterparties c ON c.id = t.carrier_id
        WHERE t.org_id = ? ORDER BY t.code`,
      session.orgId,
    );
  });

  app.post("/api/admin/tankers", async (req, reply) => {
    const session = requireRole(req, reply, "admin");
    if (!session) return;
    const body = (req.body ?? {}) as Body;
    const id = randomUUID();
    run(
      `INSERT INTO tankers (id, org_id, code, plate_no, capacity_l, compartments, carrier_id, active)
       VALUES (?,?,?,?,?,?,?,1)`,
      id, session.orgId, str(body.code).toUpperCase(), str(body.plateNo), num(body.capacityL, 45_000),
      num(body.compartments, 1), str(body.carrierId, "") || null,
    );
    audit(session.orgId, { id: session.userId, name: session.name }, "tanker.create", "tanker", id, body);
    return reply.code(201).send({ id });
  });
}

export function registerAdmin(app: FastifyInstance): void {
  registerSettings(app);
  registerUnits(app);
  registerDictionaries(app);
  registerUsers(app);
}
