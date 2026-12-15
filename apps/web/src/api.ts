export interface Me {
  user: { id: string; name: string; email: string; role: string };
  tenant: { id: string; name: string; kind: string };
  permissions: string[];
  demo: boolean;
}

export interface StockRow {
  materialId: string;
  code: string;
  name: string;
  api: number | null;
  volume15M3: number;
  massKg: number;
  bbl: number;
}

export interface Tank {
  code: string;
  name: string;
  locationId: string;
  capacityM3: number;
  fillPct: number;
  levelMm: number;
  freeWaterMm: number;
  tempC: number;
  ctl: number;
  productObservedM3: number;
  volume15M3: number;
  massKg: number;
  bookM3: number;
  varianceM3: number;
  variancePct: number;
  takenAt: string;
}

export interface Summary {
  generatedAt: string;
  stock: StockRow[];
  tanks: Tank[];
  nominations: { total: number; pending: number; atRisk: number };
  invoices: { count: number; valueMinor: number; currency: string };
  production: { month: string; oilBbl: number; gasMcf: number };
  ledger: { movements: number; chainValid: boolean; brokenAt: number | null };
}

export interface Movement {
  id: string;
  seq: number;
  kind: string;
  material: string;
  from: string | null;
  to: string | null;
  occurredAt: string;
  reference: string | null;
  observedVolumeM3: number;
  tempC: number;
  volume15M3: number;
  massKg: number;
  ctl: number;
  bbl: number;
  hash: string;
}

export interface Nomination {
  id: string;
  code: string;
  material: string;
  from: string;
  to: string;
  counterparty: string;
  windowStart: string;
  windowEnd: string;
  nominatedM3: number;
  deliveredM3: number;
  variancePct: number;
  withinTolerance: boolean;
  status: "pending" | "match" | "over" | "under";
  tickets: number;
  ticketsOutsideWindow: number;
  shortfallM3: number;
  excessM3: number;
}

export interface Contract {
  id: string;
  code: string;
  type: "purchase" | "sale";
  material: string;
  counterparty: string;
  volume15M3: number;
  pricing: { kind: string; index?: string; premiumPerBbl?: number; pricePerBbl?: number; days?: number };
  incoterm: string;
  currency: string;
  tolerancePct: number;
  invoices: {
    deliveryDate: string;
    deliveredVolumeM3: number;
    volumeBbl: number;
    pricePerBbl: number;
    amountMinor: number;
    currency: string;
    withinTolerance: boolean;
  }[];
}

export interface Quote {
  index: string;
  date: string;
  pricePerBbl: number;
}

export interface ProductionPayload {
  months: { month: string; oilBbl: number; gasMcf: number; waterBbl: number }[];
  wells: { wellId: string; wellName: string; leaseId: string; month: string; oilBbl: number; gasMcf: number; waterBbl: number }[];
  totals: { leaseId: string; oilBbl: number; gasMcf: number; waterBbl: number }[];
  doi: { ownerId: string; ownerName: string; interest: number }[];
  revenue: {
    oilPricePerBbl: number;
    grossValueMinor: number;
    severanceMinor: number;
    royaltyMinor: number;
    distributableMinor: number;
    ownerShares: { ownerId: string; interest: number; netMinor: number }[];
    currency: string;
  } | null;
}

export interface Setting {
  key: string;
  value: unknown;
  updatedAt: string;
  updatedBy: string;
}

export interface AuditEntry {
  at: string;
  actor: string;
  action: string;
  detail: Record<string, unknown>;
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = { ...((init?.headers as Record<string, string> | undefined) ?? {}) };
  if (init?.body !== undefined) headers["content-type"] = "application/json";

  const res = await fetch(path, { credentials: "include", ...init, headers });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({ error: res.statusText }))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return (await res.json()) as T;
}

export function post<T>(path: string, body?: unknown): Promise<T> {
  return api<T>(path, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });
}

export function put<T>(path: string, body: unknown): Promise<T> {
  return api<T>(path, { method: "PUT", body: JSON.stringify(body) });
}

export const nf = (n: number, d = 0): string =>
  Number.isFinite(n) ? n.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }) : "—";

export const money = (minor: number, currency: string): string =>
  `${(minor / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`;

export const shortDate = (iso: string): string =>
  new Date(iso).toLocaleDateString("en-GB", { day: "2-digit", month: "short" });

export const dateTime = (iso: string): string =>
  new Date(iso).toLocaleString("en-GB", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });

export function formulaText(c: Contract): string {
  const p = c.pricing;
  if (p.kind === "fixed") return `Fixed ${nf(p.pricePerBbl ?? 0, 2)} / bbl`;
  if (p.kind === "index") return `${p.index} ${p.premiumPerBbl! >= 0 ? "+" : ""}${nf(p.premiumPerBbl ?? 0, 2)} / bbl`;
  return `${p.index} ${p.days}-day avg ${p.premiumPerBbl! >= 0 ? "+" : ""}${nf(p.premiumPerBbl ?? 0, 2)} / bbl`;
}

export interface MasterData {
  materials: { id: string; code: string; name: string; density15: number; api: number }[];
  locations: { id: string; code: string; name: string; kind: string }[];
  counterparties: { id: string; code: string; name: string }[];
}

export function master(): Promise<MasterData> {
  return api<MasterData>("/api/master");
}

export interface LossLine {
  cause: "evaporative" | "ocean" | "pumping" | "shrinkage" | "unaccounted";
  label: string;
  volumeM3: number;
  pctOfLoss: number;
  pctOfThroughput: number;
}

export interface LossReport {
  id: string;
  locationCode: string;
  locationName: string;
  materialCode: string;
  periodStart: string;
  periodEnd: string;
  note: string;
  evidence: { openingM3: number; receiptsM3: number; issuesM3: number; closingM3: number };
  throughputM3: number;
  expectedClosingM3: number;
  totalLossM3: number;
  totalLossPct: number;
  accountedM3: number;
  unaccountedM3: number;
  unaccountedPct: number;
  lines: LossLine[];
  withinTolerance: boolean;
  tolerancePct: number;
  lossPerDayM3: number | null;
  flags: string[];
}

export function losses(): Promise<{ reports: LossReport[] }> {
  return api<{ reports: LossReport[] }>("/api/operations/losses");
}

export interface PlantProduct {
  productId: string;
  name: string;
  volumePct: number;
  volume15M3: number;
  bbl: number;
  massKg: number;
}

export interface PlantRun {
  id: string;
  code: string;
  plant: string;
  startedAt: string;
  endedAt: string;
  note: string;
  components: { crudeId: string; name: string; sharePct: number; api: number; sulphurPct: number }[];
  yields: { productId: string; name: string; volumePct: number }[];
  intakeM3: number;
  intakeBbl: number;
  intakeMassKg: number;
  diet: { api: number; density15KgM3: number; sulphurPct: number; costPerBbl: number | null };
  products: PlantProduct[];
  productVolumePct: number;
  fuelLossPct: number;
  fuelLossM3: number;
  fuelLossMassKg: number;
  massClosurePct: number;
  balanced: boolean;
  flags: string[];
  error?: string;
}

export function plantRuns(): Promise<{ runs: PlantRun[] }> {
  return api<{ runs: PlantRun[] }>("/api/plant/runs");
}
