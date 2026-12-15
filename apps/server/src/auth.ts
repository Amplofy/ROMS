import { randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import type { FastifyReply, FastifyRequest } from "fastify";
import { one, run } from "./db.ts";

export type Role = "owner" | "admin" | "manager" | "supervisor" | "operator" | "viewer";

export interface Session {
  readonly userId: string;
  readonly orgId: string;
  readonly name: string;
  readonly email: string;
  readonly role: Role;
  readonly department: string | null;
  readonly plantId: string | null;
  readonly demo: boolean;
}

const ROLE_RANK: Record<Role, number> = {
  owner: 6,
  admin: 5,
  manager: 4,
  supervisor: 3,
  operator: 2,
  viewer: 1,
};

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const candidate = scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, "hex");
  return candidate.length === expected.length && timingSafeEqual(candidate, expected);
}

export function createSession(userId: string): { token: string; expiresAt: string } {
  const token = randomBytes(32).toString("hex");
  const now = new Date();
  const expires = new Date(now.getTime() + 1000 * 60 * 60 * 12);
  run(
    "INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
    token,
    userId,
    now.toISOString(),
    expires.toISOString(),
  );
  return { token, expiresAt: expires.toISOString() };
}

export function destroySession(token: string): void {
  run("DELETE FROM sessions WHERE token = ?", token);
}

interface SessionRow {
  user_id: string;
  org_id: string;
  name: string;
  email: string;
  role: Role;
  department: string | null;
  plant_id: string | null;
  kind: string;
}

export function sessionFromToken(token: string | undefined): Session | null {
  if (!token) return null;
  const row = one<SessionRow>(
    `SELECT s.user_id, u.org_id, u.name, u.email, u.role, d.name AS department, u.plant_id, o.kind
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       JOIN orgs o ON o.id = u.org_id
       LEFT JOIN departments d ON d.id = u.department_id
      WHERE s.token = ? AND s.expires_at > ? AND u.active = 1`,
    token,
    new Date().toISOString(),
  );
  if (!row) return null;
  return {
    userId: row.user_id,
    orgId: row.org_id,
    name: row.name,
    email: row.email,
    role: row.role,
    department: row.department,
    plantId: row.plant_id,
    demo: row.kind === "demo",
  };
}

export function requestSession(req: FastifyRequest): Session | null {
  return sessionFromToken(req.cookies?.roms_session);
}

export function requireSession(req: FastifyRequest, reply: FastifyReply): Session | null {
  const session = requestSession(req);
  if (!session) {
    reply.code(401).send({ error: "sign in required" });
    return null;
  }
  return session;
}

/** Minimum role, and never on the demo tenant. */
export function requireRole(req: FastifyRequest, reply: FastifyReply, minimum: Role): Session | null {
  const session = requireSession(req, reply);
  if (!session) return null;
  if (session.demo) {
    reply.code(403).send({ error: "the demo tenant is read-only" });
    return null;
  }
  if (ROLE_RANK[session.role] < ROLE_RANK[minimum]) {
    reply.code(403).send({ error: `requires the ${minimum} role` });
    return null;
  }
  return session;
}

export const can = {
  write: (role: Role) => ROLE_RANK[role] >= ROLE_RANK.operator,
  post: (role: Role) => ROLE_RANK[role] >= ROLE_RANK.operator,
  approve: (role: Role) => ROLE_RANK[role] >= ROLE_RANK.supervisor,
  admin: (role: Role) => ROLE_RANK[role] >= ROLE_RANK.admin,
  amend: (role: Role) => ROLE_RANK[role] >= ROLE_RANK.admin,
};

export function permissions(role: Role, demo: boolean): Record<string, boolean> {
  if (demo) {
    return { write: false, post: false, approve: false, admin: false, amend: false };
  }
  return {
    write: can.write(role),
    post: can.post(role),
    approve: can.approve(role),
    admin: can.admin(role),
    amend: can.amend(role),
  };
}

export function newId(): string {
  return randomUUID();
}
