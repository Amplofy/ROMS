import type { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import {
  appendMovement,
  balances,
  convertVolume,
  ctl,
  density15FromApi,
  invoiceDelivery,
  levelFromVolume,
  volumeFromLevel,
  type Movement,
  type StrapPoint,
} from "@oilerp/core";
import { all, run } from "./db.ts";
import { hashPassword } from "./auth.ts";

const DAY = 86_400_000;

function iso(daysAgo: number, hour = 8): string {
  const d = new Date(Date.now() - daysAgo * DAY);
  d.setUTCHours(hour, 0, 0, 0);
  return d.toISOString();
}

export function strappingTable(capacityM3: number) {
  return [
    { levelMm: 0, volumeM3: 0 },
    { levelMm: 3000, volumeM3: Math.round(capacityM3 * 0.225) },
    { levelMm: 6000, volumeM3: Math.round(capacityM3 * 0.47) },
    { levelMm: 9000, volumeM3: Math.round(capacityM3 * 0.725) },
    { levelMm: 12000, volumeM3: capacityM3 },
  ];
}

export function isSeeded(db: DatabaseSync): boolean {
  const rows = all(db, "SELECT COUNT(*) AS n FROM tenants");
  return Number(rows[0]?.n ?? 0) > 0;
}

export function seed(db: DatabaseSync): void {
  const now = new Date().toISOString();

  const tenants = [
    { id: "t-demo", name: "North Sea Demo", kind: "demo" },
    { id: "t-live", name: "PRL Energy", kind: "live" },
  ];
  for (const t of tenants) run(db, "INSERT INTO tenants VALUES (?,?,?,?)", t.id, t.name, t.kind, now);

  // ---- users -------------------------------------------------------------
  const users = [
    {
      id: "u-owner",
      tenant: "t-live",
      email: "admin@prl.example",
      name: "Amara Okonjo",
      role: "owner",
      password: "prl-admin-2026",
    },
    {
      id: "u-ops",
      tenant: "t-live",
      email: "operator@prl.example",
      name: "Tomas Reiter",
      role: "operator",
      password: "prl-operator-2026",
    },
    {
      id: "u-demo",
      tenant: "t-demo",
      email: "demo@oilerp.example",
      name: "Demo Visitor",
      role: "demo",
      password: "demo-visitor",
    },
  ];
  for (const u of users) {
    run(
      db,
      "INSERT INTO users (id,tenant_id,email,name,password_hash,role,active) VALUES (?,?,?,?,?,?,1)",
      u.id,
      u.tenant,
      u.email,
      u.name,
      hashPassword(u.password),
      u.role,
    );
  }

  // ---- demo master data --------------------------------------------------
  const materials = [
    { id: "m-crude", code: "CRUDE-BRENT", name: "Brent Blend Crude", api: 38.2 },
    { id: "m-diesel", code: "DIESEL-10", name: "ULSD 10ppm", api: 36.4 },
    { id: "m-jet", code: "JETA1", name: "Jet A-1", api: 42.0 },
  ];
  for (const m of materials) {
    run(
      db,
      "INSERT INTO materials (id,tenant_id,code,name,density15,api,uom) VALUES (?,?,?,?,?,?,?)",
      m.id,
      "t-demo",
      m.code,
      m.name,
      density15FromApi(m.api),
      m.api,
      "bbl",
    );
  }

  const locations = [
    { id: "l-term", code: "TERM-SV", name: "Sullom Voe Terminal", kind: "terminal", cap: null },
    { id: "l-tk101", code: "TK-101", name: "Tank 101 — Crude", kind: "tank", cap: 60_000 },
    { id: "l-tk102", code: "TK-102", name: "Tank 102 — Diesel", kind: "tank", cap: 45_000 },
    { id: "l-tk103", code: "TK-103", name: "Tank 103 — Crude", kind: "tank", cap: 60_000 },
    { id: "l-tk104", code: "TK-104", name: "Tank 104 — Jet", kind: "tank", cap: 30_000 },
    { id: "l-vsl", code: "VSL-ATLANTIC", name: "MT Atlantic Dawn", kind: "vessel", cap: 90_000 },
    { id: "l-w1", code: "W-14/9-A", name: "Well 14/9-A", kind: "well", cap: null },
    { id: "l-w2", code: "W-14/9-B", name: "Well 14/9-B", kind: "well", cap: null },
    { id: "l-lease", code: "LSE-PL208", name: "Licence PL208", kind: "lease", cap: null },
    { id: "l-batt", code: "BATT-PL208", name: "PL208 Tank Battery", kind: "battery", cap: 8_000 },
  ];
  for (const l of locations) {
    run(
      db,
      "INSERT INTO locations (id,tenant_id,code,name,kind,capacity_m3) VALUES (?,?,?,?,?,?)",
      l.id,
      "t-demo",
      l.code,
      l.name,
      l.kind,
      l.cap,
    );
  }

  const tanks = [
    { id: "tk-101", loc: "l-tk101", code: "TK-101", cap: 60_000 },
    { id: "tk-102", loc: "l-tk102", code: "TK-102", cap: 45_000 },
    { id: "tk-103", loc: "l-tk103", code: "TK-103", cap: 60_000 },
    { id: "tk-104", loc: "l-tk104", code: "TK-104", cap: 30_000 },
  ];
  for (const t of tanks) {
    run(db, "INSERT INTO tanks VALUES (?,?,?,?,?)", t.id, "t-demo", t.loc, t.code, JSON.stringify(strappingTable(t.cap)));
  }

  const densityOf: Record<string, number> = {
    "m-crude": density15FromApi(38.2),
    "m-diesel": density15FromApi(36.4),
    "m-jet": density15FromApi(42.0),
  };

  const counterparties = [
    { id: "cp-shell", code: "SHELL", name: "Shell Trading", roles: ["customer", "supplier"] },
    { id: "cp-vitol", code: "VITOL", name: "Vitol SA", roles: ["customer"] },
    { id: "cp-bp", code: "BP", name: "BP Oil International", roles: ["customer", "partner"] },
    { id: "cp-nord", code: "NORD", name: "Nord Logistics AS", roles: ["carrier"] },
  ];
  for (const c of counterparties) {
    run(db, "INSERT INTO counterparties VALUES (?,?,?,?,?)", c.id, "t-demo", c.code, c.name, JSON.stringify(c.roles));
  }

  // ---- live tenant master data -------------------------------------------
  // Configuration, not history. A new tenant starts with its materials, routes,
  // counterparties and empty tanks in place, and no operational records.
  for (const m of materials) {
    run(
      db,
      "INSERT INTO materials (id,tenant_id,code,name,density15,api,uom) VALUES (?,?,?,?,?,?,?)",
      `live-${m.id}`,
      "t-live",
      m.code,
      m.name,
      density15FromApi(m.api),
      m.api,
      "bbl",
    );
  }

  const liveLocations = [
    { id: "live-l-term", code: "TERM-SV", name: "Sullom Voe Terminal", kind: "terminal", cap: null },
    { id: "live-l-tk101", code: "TK-101", name: "Tank 101 — Crude", kind: "tank", cap: 60_000 },
    { id: "live-l-tk102", code: "TK-102", name: "Tank 102 — Diesel", kind: "tank", cap: 45_000 },
    { id: "live-l-vsl", code: "VSL-ATLANTIC", name: "MT Atlantic Dawn", kind: "vessel", cap: 90_000 },
    { id: "live-l-w1", code: "W-14/9-A", name: "Well 14/9-A", kind: "well", cap: null },
    { id: "live-l-lease", code: "LSE-PL208", name: "Licence PL208", kind: "lease", cap: null },
  ];
  for (const l of liveLocations) {
    run(
      db,
      "INSERT INTO locations (id,tenant_id,code,name,kind,capacity_m3) VALUES (?,?,?,?,?,?)",
      l.id,
      "t-live",
      l.code,
      l.name,
      l.kind,
      l.cap,
    );
  }

  const liveTanks = [
    { id: "live-tk-101", loc: "live-l-tk101", code: "TK-101", cap: 60_000, density: density15FromApi(38.2) },
    { id: "live-tk-102", loc: "live-l-tk102", code: "TK-102", cap: 45_000, density: density15FromApi(36.4) },
  ];
  for (const t of liveTanks) {
    run(db, "INSERT INTO tanks VALUES (?,?,?,?,?)", t.id, "t-live", t.loc, t.code, JSON.stringify(strappingTable(t.cap)));
    run(
      db,
      "INSERT INTO tank_gauges (location_id,level_mm,free_water_mm,temp_c,density15,taken_at) VALUES (?,?,?,?,?,?)",
      t.loc,
      0,
      0,
      15,
      t.density,
      now,
    );
  }

  for (const c of counterparties) {
    run(db, "INSERT INTO counterparties VALUES (?,?,?,?,?)", `live-${c.id}`, "t-live", c.code, c.name, JSON.stringify(c.roles));
  }

  // ---- movements ---------------------------------------------------------
  const crude = densityOf["m-crude"]!;
  const diesel = densityOf["m-diesel"]!;
  const jet = densityOf["m-jet"]!;

  const chain: Movement[] = [];
  let seq = 0;

  const post = (input: {
    kind: "receipt" | "issue" | "transfer" | "adjustment";
    materialId: string;
    from?: string;
    to?: string;
    volumeM3: number;
    tempC: number;
    density15: number;
    occurredAt: string;
    reference: string;
  }) => {
    const movement = appendMovement(chain, {
      id: `mv-${++seq}`,
      kind: input.kind,
      materialId: input.materialId,
      occurredAt: input.occurredAt,
      ...(input.from ? { fromLocation: input.from } : {}),
      ...(input.to ? { toLocation: input.to } : {}),
      observedVolumeM3: input.volumeM3,
      observedTempC: input.tempC,
      density15KgM3: input.density15,
      reference: input.reference,
    });
    chain.push(movement);
    run(
      db,
      `INSERT INTO movements (id,tenant_id,seq,kind,material_id,from_location_id,to_location_id,
        observed_volume_m3,observed_temp_c,density15,volume15_m3,mass_kg,ctl,occurred_at,reference,prev_hash,hash)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      movement.id,
      "t-demo",
      seq,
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
  };

  // Opening stock is a movement like any other: the ledger is the only truth.
  const opening = [
    { materialId: "m-crude", to: "l-tk101", volumeM3: 30_000, tempC: 27.1, density15: crude },
    { materialId: "m-diesel", to: "l-tk102", volumeM3: 24_000, tempC: 22.0, density15: diesel },
    { materialId: "m-crude", to: "l-tk103", volumeM3: 30_000, tempC: 26.5, density15: crude },
    { materialId: "m-jet", to: "l-tk104", volumeM3: 12_000, tempC: 21.2, density15: jet },
  ];
  for (const o of opening) {
    post({
      kind: "receipt",
      materialId: o.materialId,
      to: o.to,
      volumeM3: o.volumeM3,
      tempC: o.tempC,
      density15: o.density15,
      occurredAt: iso(31, 0),
      reference: "OPENING-BALANCE",
    });
  }

  for (let d = 30; d >= 0; d--) {
    const produced = 1_180 + ((d * 37) % 90);
    post({
      kind: "receipt",
      materialId: "m-crude",
      to: "l-batt",
      volumeM3: produced,
      tempC: 61.5,
      density15: crude,
      occurredAt: iso(d, 5),
      reference: `PROD-${iso(d, 5).slice(0, 10)}`,
    });
    if (d % 2 === 0) {
      post({
        kind: "transfer",
        materialId: "m-crude",
        from: "l-batt",
        to: "l-tk101",
        volumeM3: produced * 1.94,
        tempC: 44.2,
        density15: crude,
        occurredAt: iso(d, 9),
        reference: `TRF-${iso(d, 9).slice(0, 10)}`,
      });
    }
  }

  post({
    kind: "receipt",
    materialId: "m-diesel",
    to: "l-tk102",
    volumeM3: 7_400,
    tempC: 24.0,
    density15: diesel,
    occurredAt: iso(18, 11),
    reference: "IMP-8841",
  });
  post({
    kind: "receipt",
    materialId: "m-jet",
    to: "l-tk104",
    volumeM3: 4_100,
    tempC: 22.6,
    density15: jet,
    occurredAt: iso(16, 12),
    reference: "IMP-8852",
  });
  post({
    kind: "issue",
    materialId: "m-crude",
    from: "l-tk101",
    volumeM3: 18_400,
    tempC: 28.9,
    density15: crude,
    occurredAt: iso(11, 19),
    reference: "SHIP-2401",
  });
  post({
    kind: "issue",
    materialId: "m-diesel",
    from: "l-tk102",
    volumeM3: 6_150,
    tempC: 23.4,
    density15: diesel,
    occurredAt: iso(6, 20),
    reference: "SHIP-2402",
  });
  post({
    kind: "adjustment",
    materialId: "m-crude",
    to: "l-tk103",
    volumeM3: -64.5,
    tempC: 26.8,
    density15: crude,
    occurredAt: iso(3, 7),
    reference: "ADJ-SHRINKAGE",
  });

  // Gauges are derived from the book with a small deliberate drift, so that
  // reconciliation has a real variance to report rather than a perfect zero.
  const bookByLocation = new Map(balances(chain).map((b) => [b.locationId, b.volume15M3]));
  const tankGauges = [
    { loc: "l-tk101", tank: "tk-101", capacity: 60_000, tempC: 27.4, waterMm: 120, density15: crude, driftPct: 0.18 },
    { loc: "l-tk102", tank: "tk-102", capacity: 45_000, tempC: 22.1, waterMm: 60, density15: diesel, driftPct: -0.42 },
    { loc: "l-tk103", tank: "tk-103", capacity: 60_000, tempC: 26.8, waterMm: 90, density15: crude, driftPct: 0.07 },
    { loc: "l-tk104", tank: "tk-104", capacity: 30_000, tempC: 21.5, waterMm: 30, density15: jet, driftPct: -0.9 },
  ];
  for (const g of tankGauges) {
    const book = bookByLocation.get(g.loc) ?? 0;
    const physical15 = book * (1 + g.driftPct / 100);
    const strapping = strappingTable(g.capacity) as StrapPoint[];
    const spec = { id: g.tank, strapping };
    // A gauge reports gross level: the water bottom has to be added on top of
    // the product volume or the drift target is lost inside the water.
    const waterVolume = volumeFromLevel(spec, g.waterMm);
    const observed = physical15 / ctl(g.density15, g.tempC) + waterVolume;
    const levelMm = Math.round(levelFromVolume(spec, observed));
    run(
      db,
      "INSERT INTO tank_gauges (location_id,level_mm,free_water_mm,temp_c,density15,taken_at) VALUES (?,?,?,?,?,?)",
      g.loc,
      levelMm,
      g.waterMm,
      g.tempC,
      g.density15,
      iso(0, 6),
    );
  }

  // ---- nominations & tickets --------------------------------------------
  const nominations = [
    {
      id: "nom-2401",
      code: "NOM-2401",
      material: "m-diesel",
      from: "l-tk102",
      to: "l-vsl",
      cp: "cp-shell",
      volume: 9_500,
      start: iso(3, 0),
      end: iso(1, 23),
      tol: 2,
      tickets: [
        { code: "TKT-9001", at: iso(2, 4), gross: 4_760, water: 12, temp: 24.1 },
        { code: "TKT-9002", at: iso(2, 14), gross: 4_745, water: 8, temp: 24.4 },
      ],
    },
    {
      id: "nom-2402",
      code: "NOM-2402",
      material: "m-crude",
      from: "l-tk101",
      to: "l-vsl",
      cp: "cp-vitol",
      volume: 18_000,
      start: iso(6, 0),
      end: iso(4, 23),
      tol: 1.5,
      tickets: [
        { code: "TKT-9010", at: iso(5, 2), gross: 6_120, water: 40, temp: 28.2 },
        { code: "TKT-9011", at: iso(5, 10), gross: 6_090, water: 35, temp: 28.6 },
        { code: "TKT-9012", at: iso(5, 18), gross: 6_140, water: 38, temp: 28.9 },
      ],
    },
    {
      id: "nom-2403",
      code: "NOM-2403",
      material: "m-crude",
      from: "l-batt",
      to: "l-tk103",
      cp: "cp-bp",
      volume: 8_000,
      start: iso(9, 0),
      end: iso(7, 23),
      tol: 1,
      tickets: [
        { code: "TKT-9020", at: iso(8, 6), gross: 3_880, water: 60, temp: 45.0 },
        { code: "TKT-9021", at: iso(8, 16), gross: 3_820, water: 55, temp: 45.4 },
      ],
    },
    {
      id: "nom-2404",
      code: "NOM-2404",
      material: "m-jet",
      from: "l-tk104",
      to: "l-vsl",
      cp: "cp-shell",
      volume: 5_000,
      start: iso(0, 0),
      end: iso(-2, 23),
      tol: 2,
      tickets: [],
    },
    {
      id: "nom-2405",
      code: "NOM-2405",
      material: "m-diesel",
      from: "l-tk102",
      to: "l-tk104",
      cp: "cp-nord",
      volume: 3_000,
      start: iso(12, 0),
      end: iso(11, 23),
      tol: 2,
      tickets: [{ code: "TKT-9030", at: iso(10, 3), gross: 2_980, water: 5, temp: 22.8 }],
    },
  ];

  for (const n of nominations) {
    run(
      db,
      `INSERT INTO nominations (id,tenant_id,code,material_id,from_location_id,to_location_id,counterparty_id,
        nominated_volume15_m3,window_start,window_end,tolerance_pct,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      n.id,
      "t-demo",
      n.code,
      n.material,
      n.from,
      n.to,
      n.cp,
      n.volume,
      n.start,
      n.end,
      n.tol,
      iso(13, 9),
    );
    let i = 0;
    for (const t of n.tickets) {
      run(
        db,
        "INSERT INTO tickets VALUES (?,?,?,?,?,?,?,?,?)",
        `tkt-${n.id}-${++i}`,
        "t-demo",
        n.id,
        t.code,
        t.at,
        t.gross,
        t.water,
        t.temp,
        densityOf[n.material]!,
      );
    }
  }

  // ---- contracts, quotes, invoices --------------------------------------
  const contracts = [
    {
      id: "ctr-sale-1",
      code: "CTR-S-1001",
      type: "sale",
      cp: "cp-shell",
      material: "m-crude",
      volume15: 30_000,
      pricing: { kind: "index", index: "BRENT", premiumPerBbl: 0.85 },
      incoterm: "FOB",
      currency: "USD",
      tol: 2,
    },
    {
      id: "ctr-sale-2",
      code: "CTR-S-1002",
      type: "sale",
      cp: "cp-vitol",
      material: "m-diesel",
      volume15: 12_000,
      pricing: { kind: "indexAverage", index: "BRENT", premiumPerBbl: 12.5, days: 5 },
      incoterm: "CIF",
      currency: "USD",
      tol: 1.5,
    },
    {
      id: "ctr-buy-1",
      code: "CTR-P-2001",
      type: "purchase",
      cp: "cp-bp",
      material: "m-jet",
      volume15: 8_000,
      pricing: { kind: "fixed", pricePerBbl: 92.4 },
      incoterm: "FCA",
      currency: "USD",
      tol: 3,
    },
  ];

  for (const c of contracts) {
    run(
      db,
      `INSERT INTO contracts (id,tenant_id,code,type,counterparty_id,material_id,volume15_m3,pricing,incoterm,currency,tolerance_pct)
       VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      c.id,
      "t-demo",
      c.code,
      c.type,
      c.cp,
      c.material,
      c.volume15,
      JSON.stringify(c.pricing),
      c.incoterm,
      c.currency,
      c.tol,
    );
  }

  const quotes: { index: string; date: string; price: number }[] = [];
  for (let d = 20; d >= 0; d--) {
    const wobble = Math.sin(d / 2.4) * 2.6 + Math.cos(d / 1.7) * 1.1;
    quotes.push({
      index: "BRENT",
      date: iso(d, 0).slice(0, 10),
      price: Math.round((81.4 + wobble) * 100) / 100,
    });
  }
  for (const q of quotes) {
    run(db, "INSERT INTO quotes VALUES (?,?,?,?,?)", randomUUID(), "t-demo", q.index, q.date, q.price);
  }

  const quoteRows = quotes.map((q) => ({ index: q.index, date: q.date, pricePerBbl: q.price }));
  const deliveryDate = iso(4, 0).slice(0, 10);
  const invoiceSpecs = [
    { contract: contracts[0]!, delivered: 29_760, date: deliveryDate },
    { contract: contracts[1]!, delivered: 12_080, date: deliveryDate },
  ];
  for (const spec of invoiceSpecs) {
    const invoice = invoiceDelivery(
      {
        id: spec.contract.id,
        type: spec.contract.type as "sale" | "purchase",
        counterpartyId: spec.contract.cp,
        materialId: spec.contract.material,
        volume15M3: spec.contract.volume15,
        pricing: spec.contract.pricing as never,
        incoterm: spec.contract.incoterm as never,
        currency: spec.contract.currency,
        tolerancePct: spec.contract.tol,
      },
      spec.delivered,
      quoteRows,
      spec.date,
    );
    run(
      db,
      `INSERT INTO invoices (id,tenant_id,contract_id,delivery_date,delivered_volume_m3,volume_bbl,
        price_per_bbl,amount_minor,currency,within_tolerance,created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
      randomUUID(),
      "t-demo",
      spec.contract.id,
      spec.date,
      invoice.volume15M3,
      invoice.volumeBbl,
      invoice.pricePerBbl,
      invoice.amount.minor,
      invoice.amount.currency,
      invoice.withinTolerance ? 1 : 0,
      iso(3, 15),
    );
  }

  // ---- upstream ----------------------------------------------------------
  const production = [
    { well: "l-w1", name: "14/9-A", lease: "LSE-PL208", month: "2026-09", oil: 24_800, gas: 31_200, water: 2_100 },
    { well: "l-w2", name: "14/9-B", lease: "LSE-PL208", month: "2026-09", oil: 18_400, gas: 22_900, water: 3_450 },
    { well: "l-w1", name: "14/9-A", lease: "LSE-PL208", month: "2026-10", oil: 25_600, gas: 32_800, water: 2_250 },
    { well: "l-w2", name: "14/9-B", lease: "LSE-PL208", month: "2026-10", oil: 17_900, gas: 21_600, water: 3_900 },
    { well: "l-w1", name: "14/9-A", lease: "LSE-PL208", month: "2026-11", oil: 26_100, gas: 33_400, water: 2_480 },
    { well: "l-w2", name: "14/9-B", lease: "LSE-PL208", month: "2026-11", oil: 18_100, gas: 22_100, water: 4_200 },
  ];
  for (const p of production) {
    run(
      db,
      "INSERT INTO production VALUES (?,?,?,?,?,?,?,?,?)",
      randomUUID(),
      "t-demo",
      p.well,
      p.name,
      p.lease,
      p.month,
      p.oil,
      p.gas,
      p.water,
    );
  }

  const interests = [
    { lease: "LSE-PL208", owner: "PRL", name: "PRL Energy", interest: 0.55 },
    { lease: "LSE-PL208", owner: "PARTNER-A", name: "Northwind Petroleum", interest: 0.3 },
    { lease: "LSE-PL208", owner: "PARTNER-B", name: "Caledonia Resources", interest: 0.15 },
  ];
  for (const i of interests) {
    run(db, "INSERT INTO interests VALUES (?,?,?,?,?,?)", randomUUID(), "t-demo", i.lease, i.owner, i.name, i.interest);
  }

  const jvs = [
    {
      id: "jv-pl208",
      code: "JV-PL208",
      name: "PL208 Joint Venture",
      partners: [
        { ownerId: "PRL", interest: 0.55 },
        { ownerId: "PARTNER-A", interest: 0.3 },
        { ownerId: "PARTNER-B", interest: 0.15 },
      ],
    },
    {
      id: "jv-sv",
      code: "JV-SV-TERMINAL",
      name: "Sullom Voe Terminal JV",
      partners: [
        { ownerId: "PRL", interest: 0.4 },
        { ownerId: "PARTNER-A", interest: 0.35 },
        { ownerId: "PARTNER-B", interest: 0.25 },
      ],
    },
  ];
  for (const j of jvs) {
    run(db, "INSERT INTO joint_ventures VALUES (?,?,?,?,?)", j.id, "t-demo", j.code, j.name, JSON.stringify(j.partners));
  }

  // ---- loss & gain reports ----------------------------------------------
  const lossReports = [
    {
      loc: "l-tk101",
      mat: "m-crude",
      start: iso(31, 0),
      end: iso(1, 23),
      opening: 30_000,
      receipts: 34_400,
      issues: 18_400,
      closing: 45_880,
      evap: 38,
      ocean: 0,
      pumping: 52,
      shrinkage: 18,
      tol: 0.5,
      note: "Tank 101 monthly stock reconciliation",
    },
    {
      loc: "l-tk102",
      mat: "m-diesel",
      start: iso(31, 0),
      end: iso(1, 23),
      opening: 24_000,
      receipts: 7_400,
      issues: 6_150,
      closing: 25_235,
      evap: 6,
      ocean: 0,
      pumping: 7,
      shrinkage: 2,
      tol: 0.5,
      note: "Tank 102 monthly stock reconciliation",
    },
    {
      loc: "l-tk103",
      mat: "m-crude",
      start: iso(31, 0),
      end: iso(1, 23),
      opening: 30_000,
      receipts: 0,
      issues: 0,
      closing: 29_935,
      evap: 22,
      ocean: 0,
      pumping: 0,
      shrinkage: 8,
      tol: 0.5,
      note: "Tank 103 — static tank, loss not fully explained",
    },
    {
      loc: "l-tk104",
      mat: "m-jet",
      start: iso(31, 0),
      end: iso(1, 23),
      opening: 12_000,
      receipts: 4_100,
      issues: 0,
      closing: 16_090,
      evap: 4,
      ocean: 0,
      pumping: 0,
      shrinkage: 1,
      tol: 0.5,
      note: "Tank 104 monthly stock reconciliation",
    },
    {
      loc: "l-vsl",
      mat: "m-crude",
      start: iso(11, 0),
      end: iso(6, 23),
      opening: 0,
      receipts: 18_400,
      issues: 18_270,
      closing: 0,
      evap: 0,
      ocean: 128,
      pumping: 0,
      shrinkage: 0,
      tol: 0.5,
      note: "SHIP-2401 — Sullom Voe to Rotterdam, in-transit loss",
    },
  ];

  for (const l of lossReports) {
    run(
      db,
      `INSERT INTO loss_reports (id,tenant_id,location_id,material_id,period_start,period_end,
        opening_m3,receipts_m3,issues_m3,closing_m3,evaporative_m3,ocean_m3,pumping_m3,shrinkage_m3,
        tolerance_pct,note,created_at,created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      randomUUID(),
      "t-demo",
      l.loc,
      l.mat,
      l.start,
      l.end,
      l.opening,
      l.receipts,
      l.issues,
      l.closing,
      l.evap,
      l.ocean,
      l.pumping,
      l.shrinkage,
      l.tol,
      l.note,
      iso(1, 8),
      "u-ops",
    );
  }

  // ---- plant runs --------------------------------------------------------
  const runs = [
    {
      code: "CDU-2601",
      plant: "Crude Distillation Unit 1",
      start: iso(2, 6),
      end: iso(2, 18),
      intake: 28_500,
      fuel: 9.3,
      diet: [
        { code: "BRENT", name: "Brent Blend", share: 62, api: 38.2, sulphur: 0.37 },
        { code: "ARAB-H", name: "Arab Heavy", share: 38, api: 27.7, sulphur: 2.9 },
      ],
      yields: [
        { code: "LPG", name: "LPG", pct: 2.8 },
        { code: "NAPHTHA", name: "Naphtha", pct: 17.5 },
        { code: "JET", name: "Jet A-1", pct: 10.8 },
        { code: "DIESEL", name: "Diesel", pct: 26.4 },
        { code: "VGO", name: "VGO", pct: 33.2 },
      ],
      note: "Baseline day, light-heavy blend",
    },
    {
      code: "CDU-2602",
      plant: "Crude Distillation Unit 1",
      start: iso(1, 6),
      end: iso(1, 18),
      intake: 29_200,
      fuel: 9.0,
      diet: [
        { code: "BRENT", name: "Brent Blend", share: 55, api: 38.2, sulphur: 0.37 },
        { code: "ARAB-H", name: "Arab Heavy", share: 45, api: 27.7, sulphur: 2.9 },
      ],
      yields: [
        { code: "LPG", name: "LPG", pct: 2.6 },
        { code: "NAPHTHA", name: "Naphtha", pct: 16.9 },
        { code: "JET", name: "Jet A-1", pct: 10.5 },
        { code: "DIESEL", name: "Diesel", pct: 26.9 },
        { code: "VGO", name: "VGO", pct: 34.1 },
      ],
      note: "Heavier diet, higher VGO make",
    },
  ];

  for (const r of runs) {
    const runId = randomUUID();
    run(
      db,
      `INSERT INTO plant_runs (id,tenant_id,code,plant,started_at,ended_at,intake_m3,intake_temp_c,
        fuel_loss_pct,note,created_at,created_by) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
      runId,
      "t-demo",
      r.code,
      r.plant,
      r.start,
      r.end,
      r.intake,
      15,
      r.fuel,
      r.note,
      iso(1, 19),
      "u-ops",
    );
    for (const c of r.diet) {
      run(
        db,
        "INSERT INTO plant_diet VALUES (?,?,?,?,?,?,?)",
        randomUUID(),
        runId,
        c.code,
        c.name,
        c.share,
        c.api,
        c.sulphur,
      );
    }
    for (const y of r.yields) {
      run(
        db,
        "INSERT INTO plant_yields VALUES (?,?,?,?,?,?)",
        randomUUID(),
        runId,
        y.code,
        y.name,
        y.pct,
        null,
      );
    }
  }

  // ---- settings & audit --------------------------------------------------
  const settings: [string, string][] = [
    ["defaultCurrency", JSON.stringify("USD")],
    ["vcfTable", JSON.stringify("54B")],
    ["tankTolerancePct", JSON.stringify(0.5)],
    ["nominationTolerancePct", JSON.stringify(2)],
    ["demoReadOnly", JSON.stringify(true)],
  ];
  for (const [key, value] of settings) {
    run(db, "INSERT INTO settings VALUES (?,?,?,?,?)", "t-demo", key, value, now, "system:seed");
    run(db, "INSERT INTO settings VALUES (?,?,?,?,?)", "t-live", key, value, now, "system:seed");
  }

  const audit = [
    { actor: "system:seed", action: "tenant.created", detail: { tenant: "North Sea Demo" } },
    { actor: "system:seed", action: "settings.initialised", detail: { keys: settings.length } },
    { actor: "admin@prl.example", action: "auth.login", detail: { ip: "10.0.4.19" } },
  ];
  for (const a of audit) {
    run(db, "INSERT INTO audit_log VALUES (?,?,?,?,?,?)", randomUUID(), "t-demo", iso(1, 7), a.actor, a.action, JSON.stringify(a.detail));
  }
}
