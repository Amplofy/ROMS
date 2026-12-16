export interface Me {
  user: { id: string; name: string; email: string; role: string; department: string | null };
  org: { code: string; name: string; demo: boolean };
  permissions: { write: boolean; post: boolean; approve: boolean; admin: boolean; amend: boolean };
  plants: Array<{ id: string; code: string; name: string; location: string | null }>;
  clock: { today: string; timezone: string };
  settings: {
    lossTolerancePct: number;
    approvalThresholdPct: number;
    transferTolerancePct: number;
    transferPairingRequired: boolean;
    references: Array<{ key: string; label: string; tempC: number }>;
    primaryRef: string;
    shiftCodes: string[];
    companyName: string;
  };
}

export interface Material {
  id: string;
  code: string;
  name: string;
  kind: string;
  groupCode: string | null;
  api: number | null;
  density15: number;
}

export interface MovementType {
  id: string;
  code: string;
  text: string;
  subType: string | null;
  direction: string;
  requiresApproval: number;
}

export interface Counterparty {
  id: string;
  code: string;
  name: string;
  kind: string;
}

export interface UnitSummary {
  id: string;
  code: string;
  name: string;
  kind: string;
  plant: string;
  capacityL: number;
  productGroup: string | null;
  roofType: string;
  costCenter: string | null;
  calibration: { method: string | null; litresPerMm: number | null; roofDisplacementL: number };
  latest: {
    id: string;
    date: string;
    oilMm: number;
    waterMm: number;
    tempC: number;
    productL: number;
    ullageL: number;
    netL: number;
    netMt: number;
    lossPct: number;
    density15: number;
    stockMt: number;
    breach: boolean;
  } | null;
  fillPct: number;
  breachCount: number;
}

export interface Master {
  plants: Array<{ id: string; code: string; name: string; location: string | null }>;
  units: UnitSummary[];
  materials: Material[];
  movementTypes: MovementType[];
  counterparties: Counterparty[];
  users: Array<{ id: string; name: string; email: string; role: string }>;
  departments: Array<{ id: string; code: string; name: string }>;
  references: Array<{ key: string; label: string; tempC: number }>;
  primaryRef: string;
  shiftCodes: string[];
  lossTolerancePct: number;
}

export interface DipLine {
  lineNo: number;
  materialId: string;
  materialCode: string;
  materialName: string;
  counterpartyId: string | null;
  counterpartyName: string | null;
  volumeL: number;
  mt: number;
  bbl: number;
  lt: number;
  note: string | null;
}

export interface DipSide {
  oilMm: number;
  waterMm: number;
  tempC: number;
  density15: number;
  grossL: number;
  waterL: number;
  roofL: number;
  productL: number;
  ullageL: number;
}

export interface Dip {
  id: string;
  docNo: string;
  docYear: string;
  itemNo: number;
  businessDate: string;
  shift: string;
  status: "draft" | "posted" | "void";
  movementType: { code: string; text: string; direction: string; subType: string | null } | null;
  plant: { code: string; name: string } | null;
  unit: { id: string; code: string; name: string; kind: string; capacityL: number; roofType: string } | null;
  operator: string | null;
  supervisor: string | null;
  otFlag: boolean;
  remarks: string | null;
  before: DipSide;
  after: DipSide;
  net: { volumeL: number; mt: number; bbl: number; lt: number; vcf: number; basis: string };
  bookedL: number;
  loss: { volumeL: number; mt: number; pct: number };
  tolerancePct: number;
  breach: boolean;
  locked: boolean;
  approval: {
    state: "draft" | "submitted" | "approved";
    note: string | null;
    submittedAt: string | null;
    submittedBy: string | null;
    approvedAt: string | null;
    approvedBy: string | null;
  };
  transfer: { group: string | null; peerId: string | null; peerDocNo: string | null; imbalanceL: number | null };
  createdAt: string;
  postedAt: string | null;
  voidReason: string | null;
  lines: DipLine[];
}

export interface Dashboard {
  kpis: {
    stockL: number;
    stockMt: number;
    dips30: number;
    netL30: number;
    netMt30: number;
    breaches30: number;
    openBreaches: number;
    pendingDrafts: number;
    tankCount: number;
    avgFillPct: number;
  };
  tanks: UnitSummary[];
  activity: Dip[];
  notifications: Array<{ id: string; title: string; body: string; severity: string; created_at: string }>;
}

export class ApiError extends Error {
  status: number;
  body: Record<string, unknown> = {};
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "same-origin",
    headers: init?.body ? { "content-type": "application/json" } : undefined,
    ...init,
  });
  if (!response.ok) {
    let message = response.statusText;
    let detail: Record<string, unknown> = {};
    try {
      detail = (await response.json()) as Record<string, unknown>;
      if (typeof detail.error === "string") message = detail.error;
    } catch {
      /* non-JSON error body */
    }
    const failure = new ApiError(message, response.status);
    failure.body = detail;
    throw failure;
  }
  const type = response.headers.get("content-type") ?? "";
  if (type.includes("application/json")) return (await response.json()) as T;
  return (await response.text()) as unknown as T;
}

export const api = {
  me: () => request<Me>("/api/me"),
  login: (email: string, password: string) =>
    request<{ ok: true }>("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }),
  demo: () => request<{ ok: true }>("/api/auth/demo", { method: "POST" }),
  logout: () => request<{ ok: true }>("/api/auth/logout", { method: "POST" }),
  master: () => request<Master>("/api/master"),
  dashboard: () => request<Dashboard>("/api/dashboard"),
  units: () => request<UnitSummary[]>("/api/units"),
  unit: (id: string) =>
    request<{
      unit: UnitSummary & { roofLandingMm: number; plantId: string };
      calibration: {
        method: string;
        litresPerMm: number | null;
        roofDisplacementL: number;
        effectiveFrom: string;
        notes: string | null;
        points: Array<{ levelMm: number; volumeL: number }>;
      } | null;
      curve: Array<{ levelMm: number; volumeL: number }>;
      dips: Dip[];
    }>(`/api/units/${id}`),
  dips: (query: Record<string, string | number | undefined>) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== "") params.set(key, String(value));
    }
    return request<{
      rows: Dip[];
      total: number;
      summary: { netL: number; netMt: number; lossL: number; breaches: number };
      limit: number;
      offset: number;
    }>(`/api/dips?${params.toString()}`);
  },
  dip: (id: string) => request<{ dip: Dip; history: Dip[] }>(`/api/dips/${id}`),
  lastDip: (unitId: string) => request<{ dip: Dip | null }>(`/api/dips/last?unitId=${unitId}`),
  preview: (body: unknown) =>
    request<{
      computed: {
        netL: number;
        netMt: number;
        netBbl: number;
        netLt: number;
        vcf: number;
        beforeProductL: number;
        afterProductL: number;
        afterUllageL: number;
        beforeUllageL: number;
        beforeGrossL: number;
        afterGrossL: number;
        beforeWaterL: number;
        afterWaterL: number;
        beforeRoofL: number;
        afterRoofL: number;
        bases: Record<string, { volumeL: number; mt: number; bbl: number; lt: number; vcf: number; density: number }>;
      };
      tolerancePct: number;
      lossL: number;
      lossPct: number;
      breach: boolean;
      basis: string;
      approval: { required: boolean; reason: string | null };
    }>("/api/dips/preview", { method: "POST", body: JSON.stringify(body) }),
  createDip: (body: unknown) =>
    request<{ dip: Dip; approval?: { required: boolean; reason: string | null } }>("/api/dips", {
      method: "POST",
      body: JSON.stringify(body),
    }),
  updateDip: (id: string, body: unknown) =>
    request<{ dip: Dip }>(`/api/dips/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  postDip: (id: string) =>
    request<{ dip: Dip; peer: Dip | null; transfer: { imbalanceL: number; variancePct: number; ok: boolean } | null }>(
      `/api/dips/${id}/post`,
      { method: "POST" },
    ),
  submitDip: (id: string) => request<{ dip: Dip }>(`/api/dips/${id}/submit`, { method: "POST" }),
  approveDip: (id: string) => request<{ dip: Dip }>(`/api/dips/${id}/approve`, { method: "POST" }),
  rejectDip: (id: string, reason: string) =>
    request<{ dip: Dip }>(`/api/dips/${id}/reject`, { method: "POST", body: JSON.stringify({ reason }) }),
  pairDip: (id: string, peerId: string) =>
    request<{ dip: Dip; peer: Dip }>(`/api/dips/${id}/pair`, { method: "POST", body: JSON.stringify({ peerId }) }),
  unpairDip: (id: string) => request<{ dip: Dip }>(`/api/dips/${id}/pair`, { method: "DELETE" }),
  voidDip: (id: string, reason: string, withPeer = false) =>
    request<{ ok: true; voidedPeer: string | null }>(`/api/dips/${id}/void`, {
      method: "POST",
      body: JSON.stringify({ reason, withPeer }),
    }),
  notifications: () =>
    request<Array<{ id: string; title: string; body: string; severity: string; createdAt: string; ackAt: string | null }>>(
      "/api/notifications",
    ),
  ack: (id: string) => request<{ ok: true }>(`/api/notifications/${id}/ack`, { method: "POST" }),
  report: (path: string, query: Record<string, string | undefined> = {}) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
    return request<Record<string, unknown>>(`/api/reports/${path}?${params.toString()}`);
  },
  tankers: () =>
    request<{
      tankers: Array<{ id: string; code: string; plateNo: string; capacityL: number; compartments: number; carrier: string | null }>;
      loads: Array<{
        id: string;
        docNo: string;
        loadedAt: string;
        plateNo: string;
        material: string;
        counterparty: string | null;
        volumeL: number;
        mt: number;
        sealNo: string | null;
        status: string;
      }>;
    }>("/api/tankers"),
  createLoad: (body: unknown) => request<{ id: string; docNo: string }>("/api/tanker-loads", { method: "POST", body: JSON.stringify(body) }),
  production: {
    list: (query: Record<string, string | undefined> = {}) => {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
      return request<ProductionFeed>(`/api/production?${params.toString()}`);
    },
    create: (body: unknown) => request<ProductionRun>("/api/production", { method: "POST", body: JSON.stringify(body) }),
  },
  forecast: (query: { days?: number; rateM3?: number; windowDays?: number } = {}) => {
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value));
    return request<ForecastReport>(`/api/forecast?${params.toString()}`);
  },
  admin: {
    settings: () => request<Record<string, string>>("/api/admin/settings"),
    saveSettings: (body: Record<string, string>) =>
      request<{ ok: true }>("/api/admin/settings", { method: "PUT", body: JSON.stringify(body) }),
    list: <T>(kind: string) => request<T[]>(`/api/admin/${kind}`),
    create: (kind: string, body: unknown) =>
      request<{ id: string }>(`/api/admin/${kind}`, { method: "POST", body: JSON.stringify(body) }),
    update: (kind: string, id: string, body: unknown) =>
      request<{ ok: true }>(`/api/admin/${kind}/${id}`, { method: "PUT", body: JSON.stringify(body) }),
  },
};

export interface PlantRunResult {
  intakeM3: number;
  intakeBbl: number;
  intakeMassKg: number;
  diet: { api: number; density15KgM3: number; sulphurPct: number; costPerBbl: number | null };
  products: Array<{ productId: string; name: string; volumePct: number; volume15M3: number; bbl: number; massKg: number }>;
  productVolumePct: number;
  fuelLossPct: number;
  fuelLossM3: number;
  fuelLossMassKg: number;
  massClosurePct: number;
  balanced: boolean;
  flags: string[];
}

export interface ProductionRun {
  id: string;
  runDate: string;
  shiftCode: string;
  hours: number;
  intakeM3: number;
  status: string;
  diet: Array<{ materialId: string; sharePct: number }>;
  yields: Array<{ materialId: string; volumePct: number }>;
  result: PlantRunResult;
  remarks: string | null;
  createdBy: string | null;
}

export interface ProductionFeed {
  rows: ProductionRun[];
  summary: {
    runs: number;
    intakeM3: number;
    intakeBbl: number;
    fuelLossM3: number;
    hours: number;
    throughputBblPerDay: number;
    closurePct: number;
    products: Array<{ productId: string; name: string; volumeM3: number; bbl: number; massKg: number; plannedPct: number }>;
  };
}

export interface ForecastSlate {
  productId: string;
  name: string;
  volumePct: number;
  volume15M3: number;
  bbl: number;
  massKg: number;
}

export interface ForecastBasis {
  rateM3PerDay: number;
  rateBblPerDay: number;
  blendApi: number;
  blendDensityKgM3: number;
  products: ForecastSlate[];
  productVolumePct: number;
  fuelLossPct: number;
}

export interface ForecastReport {
  days: number;
  windowDays: number;
  runs: { count: number; from: string | null; to: string | null };
  observed: ForecastBasis | null;
  recent: ForecastBasis | null;
  projection: (ForecastBasis & { days: number; intakeM3: number; intakeBbl: number; fuelLossM3: number; fuelLossMassKg: number; massClosurePct: number; flags: string[] }) | null;
  cover: { crudeStockM3: number; crudeCapacityM3: number; fillPct: number; daysOfCover: number | null };
}
