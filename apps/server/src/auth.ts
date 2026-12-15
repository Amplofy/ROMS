import { randomBytes, scryptSync, timingSafeEqual, createHmac } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

export type Role = "owner" | "admin" | "operator" | "viewer" | "demo";

export type Permission = "read" | "write" | "config:write" | "users:write" | "audit:read";

const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  owner: ["read", "write", "config:write", "users:write", "audit:read"],
  admin: ["read", "write", "config:write", "users:write", "audit:read"],
  operator: ["read", "write"],
  viewer: ["read"],
  demo: ["read"],
};

export function permissionsFor(role: Role): Permission[] {
  return ROLE_PERMISSIONS[role] ?? [];
}

export function can(role: Role, permission: Permission): boolean {
  return permissionsFor(role).includes(permission);
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const derived = scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, expected] = stored.split(":");
  if (!salt || !expected) return false;
  const derived = scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expected, "hex");
  return derived.length === expectedBuf.length && timingSafeEqual(derived, expectedBuf);
}

const SECRET_PATH = process.env.SESSION_SECRET_PATH ?? resolve(import.meta.dirname, "../data/session.secret");

function loadSecret(): string {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  if (existsSync(SECRET_PATH)) return readFileSync(SECRET_PATH, "utf8").trim();
  const secret = randomBytes(48).toString("hex");
  mkdirSync(dirname(SECRET_PATH), { recursive: true });
  writeFileSync(SECRET_PATH, secret, { mode: 0o600 });
  return secret;
}

const SECRET = loadSecret();

export interface Session {
  sub: string;
  tenantId: string;
  role: Role;
  demo: boolean;
  exp: number;
}

const b64url = (input: Buffer | string): string =>
  Buffer.from(input).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const fromB64url = (input: string): Buffer => Buffer.from(input.replace(/-/g, "+").replace(/_/g, "/"), "base64");

function sign(data: string): string {
  return b64url(createHmac("sha256", SECRET).update(data).digest());
}

export function issueSession(session: Omit<Session, "exp">, ttlSeconds = 60 * 60 * 12): string {
  const payload: Session = { ...session, exp: Math.floor(Date.now() / 1000) + ttlSeconds };
  const body = `${b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }))}.${b64url(JSON.stringify(payload))}`;
  return `${body}.${sign(body)}`;
}

export function readSession(token: string | undefined): Session | undefined {
  if (!token) return undefined;
  const parts = token.split(".");
  if (parts.length !== 3) return undefined;

  const expected = sign(`${parts[0]}.${parts[1]}`);
  const actual = parts[2]!;
  if (expected.length !== actual.length) return undefined;
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(actual))) return undefined;

  try {
    const payload = JSON.parse(fromB64url(parts[1]!).toString("utf8")) as Session;
    if (payload.exp * 1000 < Date.now()) return undefined;
    return payload;
  } catch {
    return undefined;
  }
}
