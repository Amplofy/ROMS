import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, api, type Dip, type Master, type Me } from "../api";
import { Badge, Banner, Drawer, Field, Readout, Tabs, n, signed, toast, todayISO } from "../ui";

interface SplitRow {
  key: string;
  materialId: string;
  counterpartyId: string;
  volumeL: number;
  locked: boolean;
}

let rowSeq = 0;
const newRow = (materialId = "", volumeL = 0): SplitRow => ({
  key: `row-${++rowSeq}`,
  materialId,
  counterpartyId: "",
  volumeL,
  locked: false,
});

function rebalance(rows: SplitRow[], totalL: number, changedKey?: string): SplitRow[] {
  if (rows.length === 0) return rows;
  if (rows.length === 1) return [{ ...rows[0]!, volumeL: Math.round(totalL * 1000) / 1000 }];
  const changed = changedKey ? rows.find((r) => r.key === changedKey) : undefined;
  const pool = rows.filter((r) => !r.locked && r.key !== changedKey);
  const lockedTotal = rows.filter((r) => r.locked).reduce((s, r) => s + r.volumeL, 0);
  const remaining = totalL - lockedTotal - (changed ? changed.volumeL : 0);
  if (pool.length === 0) return rows;
  const weight = pool.reduce((s, r) => s + Math.max(0, r.volumeL), 0);
  const next = new Map<string, number>();
  let assigned = 0;
  pool.forEach((row, index) => {
    const share = weight > 0 ? (Math.max(0, row.volumeL) / weight) * remaining : remaining / pool.length;
    const value = index === pool.length - 1 ? remaining - assigned : Math.round(share * 1000) / 1000;
    assigned += value;
    next.set(row.key, Math.round(value * 1000) / 1000);
  });
  return rows.map((row) => (next.has(row.key) ? { ...row, volumeL: next.get(row.key)! } : row));
}

interface Preview {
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
}

const readNumber = (value: string, fallback = NaN) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export default function DipEntry({
  me,
  master,
  existing,
  presetUnitId,
  onClose,
  onSaved,
}: {
  me: Me;
  master: Master;
  existing: Dip | null;
  presetUnitId?: string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [tab, setTab] = useState("readings");
  const [unitId, setUnitId] = useState(
    existing?.unit?.id ?? presetUnitId ?? (master.units.find((u) => u.kind === "tank") ?? master.units[0])?.id ?? "",
  );
  const [businessDate, setBusinessDate] = useState(existing?.businessDate ?? todayISO());
  const [shiftCode, setShiftCode] = useState(existing?.shift ?? master.shiftCodes[0] ?? "A");
  const [movementTypeId, setMovementTypeId] = useState(existing?.movementType ? "" : master.movementTypes[0]?.id ?? "");
  const [operatorId, setOperatorId] = useState("");
  const [supervisorId, setSupervisorId] = useState("");
  const [otFlag, setOtFlag] = useState(existing?.otFlag ?? false);
  const [remarks, setRemarks] = useState(existing?.remarks ?? "");
  const [before, setBefore] = useState({
    oilMm: existing ? String(existing.before.oilMm) : "",
    waterMm: existing ? String(existing.before.waterMm) : "0",
    tempC: existing ? String(existing.before.tempC) : "",
    density15: existing ? String(existing.before.density15) : "",
  });
  const [after, setAfter] = useState({
    oilMm: existing ? String(existing.after.oilMm) : "",
    waterMm: existing ? String(existing.after.waterMm) : "0",
    tempC: existing ? String(existing.after.tempC) : "",
    density15: existing ? String(existing.after.density15) : "",
  });
  const [bookedL, setBookedL] = useState(existing ? String(existing.bookedL || "") : "");
  const [lines, setLines] = useState<SplitRow[]>(
    existing
      ? existing.lines.map((line) => ({
          key: `row-${++rowSeq}`,
          materialId: line.materialId,
          counterpartyId: line.counterpartyId ?? "",
          volumeL: line.volumeL,
          locked: true,
        }))
      : [newRow()],
  );
  const [preview, setPreview] = useState<Preview | null>(null);
  const [issues, setIssues] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [lastDip, setLastDip] = useState<Dip | null>(null);

  const unit = master.units.find((u) => u.id === unitId);
  const movementType =
    master.movementTypes.find((m) => m.id === movementTypeId) ??
    master.movementTypes.find((m) => m.code === existing?.movementType?.code);
  const readOnly =
    existing?.status === "void" ||
    !me.permissions.write ||
    (existing?.status === "posted" && !me.permissions.amend);
  const beforeEditable = me.permissions.admin && !readOnly;
  const isAmend = existing?.status === "posted" && me.permissions.amend;

  const defaultMaterial = useMemo(() => {
    if (!unit) return master.materials[0]?.id ?? "";
    const match = master.materials.find(
      (m) => m.groupCode === unit.productGroup || m.code === unit.productGroup,
    );
    return match?.id ?? master.materials[0]?.id ?? "";
  }, [unit, master.materials]);

  const applyLastDip = useCallback(
    (dip: Dip) => {
      setBefore({
        oilMm: String(dip.after.oilMm),
        waterMm: String(dip.after.waterMm),
        tempC: String(dip.after.tempC),
        density15: String(dip.after.density15),
      });
      setAfter({
        oilMm: String(dip.after.oilMm),
        waterMm: String(dip.after.waterMm),
        tempC: String(dip.after.tempC),
        density15: String(dip.after.density15),
      });
      setLastDip(dip);
      if (dip.lines[0]) {
        setLines((rows) => {
          const seeded = rows.map((row) => ({ ...row, materialId: row.materialId || dip.lines[0]!.materialId }));
          return seeded;
        });
      }
    },
    [],
  );

  const fetchLastDip = useCallback(
    async (targetUnitId: string, quiet = false) => {
      if (!targetUnitId) return;
      try {
        const result = await api.lastDip(targetUnitId);
        if (result.dip) {
          applyLastDip(result.dip);
          if (!quiet) toast(`Loaded the last posted dip for ${result.dip.unit?.code}`, "ok");
        } else if (!quiet) {
          toast("No posted dip for this tank yet — enter the opening readings by hand.", "info");
        }
      } catch (error) {
        toast((error as Error).message, "bad");
      }
    },
    [applyLastDip],
  );

  useEffect(() => {
    if (existing) return;
    void fetchLastDip(unitId, true);
  }, [unitId, existing, fetchLastDip]);

  useEffect(() => {
    setLines((rows) =>
      rows.map((row) => (row.materialId ? row : { ...row, materialId: defaultMaterial })),
    );
  }, [defaultMaterial]);

  const payload = useMemo(
    () => ({
      unitId,
      businessDate,
      shiftCode,
      movementTypeId: movementTypeId || master.movementTypes.find((m) => m.code === existing?.movementType?.code)?.id || "",
      operatorId: operatorId || null,
      supervisorId: supervisorId || null,
      otFlag,
      remarks: remarks || null,
      before: {
        oilMm: readNumber(before.oilMm),
        waterMm: readNumber(before.waterMm, 0),
        tempC: readNumber(before.tempC),
        density15: readNumber(before.density15),
      },
      after: {
        oilMm: readNumber(after.oilMm),
        waterMm: readNumber(after.waterMm, 0),
        tempC: readNumber(after.tempC),
        density15: readNumber(after.density15),
      },
      bookedL: bookedL === "" ? 0 : readNumber(bookedL, 0),
      lines: lines.map((row) => ({
        materialId: row.materialId,
        counterpartyId: row.counterpartyId || null,
        volumeL: row.volumeL,
      })),
    }),
    [unitId, businessDate, shiftCode, movementTypeId, operatorId, supervisorId, otFlag, remarks, before, after, bookedL, lines, master.movementTypes, existing],
  );

  const previewKey = JSON.stringify(payload);
  const previewTimer = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (!payload.unitId || !Number.isFinite(payload.after.oilMm) || !Number.isFinite(payload.before.oilMm)) {
      setPreview(null);
      return;
    }
    window.clearTimeout(previewTimer.current);
    previewTimer.current = window.setTimeout(() => {
      api
        .preview(payload)
        .then((result) => {
          setPreview(result as Preview);
          setLines((rows) => {
            const total = result.computed.netL;
            const sum = rows.reduce((s, r) => s + r.volumeL, 0);
            if (rows.length > 0 && Math.abs(sum - total) > 0.5 && rows.every((r) => !r.locked)) {
              return rebalance(rows, total);
            }
            return rows;
          });
        })
        .catch(() => setPreview(null));
    }, 260);
    return () => window.clearTimeout(previewTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewKey]);

  const net = preview?.computed.netL ?? 0;
  const allocated = lines.reduce((s, row) => s + row.volumeL, 0);
  const remainder = Math.round((net - allocated) * 1000) / 1000;

  const setLineVolume = (key: string, value: number) => {
    setLines((rows) => rebalance(rows.map((row) => (row.key === key ? { ...row, volumeL: value } : row)), net, key));
  };

  const validate = (): string[] => {
    const found: string[] = [];
    if (!unitId) found.push("Choose the tank or unit being dipped.");
    if (!movementType) found.push("Choose the movement type for this document.");
    if (!businessDate) found.push("Enter the business date.");
    if (!Number.isFinite(readNumber(before.oilMm)) || !Number.isFinite(readNumber(after.oilMm))) {
      found.push("Both the before and after dip readings are required.");
    }
    if (!Number.isFinite(readNumber(after.tempC))) found.push("The after temperature is required.");
    if (!Number.isFinite(readNumber(after.density15))) found.push("The after density at 15 °C is required.");
    if (lines.length === 0) found.push("Split the movement across at least one grade.");
    if (lines.some((row) => !row.materialId)) found.push("Every grade line needs a material.");
    if (lines.length > 0 && Math.abs(remainder) > 0.5) {
      found.push(`The grade split is off by ${n(remainder, 2)} L — it must equal the net movement.`);
    }
    return found;
  };

  const save = async (post: boolean) => {
    const found = validate();
    setIssues(found);
    if (found.length > 0) {
      toast(found[0]!, "bad");
      setTab("readings");
      return;
    }
    setBusy(true);
    try {
      let id = existing?.id;
      if (existing) {
        await api.updateDip(existing.id, payload);
      } else {
        const created = await api.createDip({ ...payload, post });
        id = created.dip.id;
        if (post && created.approval?.required) {
          toast(`Sent for approval — ${created.approval.reason}`, "info");
          await onSaved();
          return;
        }
      }
      if (post && id && (!existing || existing.status === "draft")) {
        let posted;
        try {
          posted = await api.postDip(id);
        } catch (error) {
          const detail = error instanceof ApiError ? error.body : {};
          if (detail.approvalRequired) {
            await api.submitDip(id).catch(() => undefined);
            toast(`Sent for approval — ${String(detail.reason ?? "")}`, "info");
            await onSaved();
            return;
          }
          if (detail.needsPairing) {
            toast("This transfer needs its receiving tank's dip paired before it can post.", "bad");
            await onSaved();
            return;
          }
          throw error;
        }
        if (posted.transfer) {
          toast(
            `Posted ${posted.dip.docNo} and ${posted.peer?.docNo ?? "the pair"} — ${n(Math.abs(posted.transfer.imbalanceL), 1)} L apart.`,
            "ok",
          );
        } else if (posted.dip.breach) {
          toast(`Posted — loss ${n(posted.dip.loss.pct, 3)}% exceeds tolerance, escalated for approval.`, "bad");
        } else {
          toast(`Posted ${posted.dip.docNo}`, "ok");
        }
      } else {
        toast(existing ? "Amendment saved" : "Draft saved", "ok");
      }
      await onSaved();
    } catch (error) {
      toast((error as Error).message, "bad");
      setIssues([(error as Error).message]);
    } finally {
      setBusy(false);
    }
  };

  const voidDocument = async () => {
    if (!existing) return;
    const reason = window.prompt("Reason for voiding this document?");
    if (!reason) return;
    try {
      await api.voidDip(existing.id, reason);
      toast("Document voided", "ok");
      await onSaved();
    } catch (error) {
      toast((error as Error).message, "bad");
    }
  };

  const bases = preview?.computed.bases ?? {};
  const basisRows = master.references.map((ref) => {
    const q = bases[ref.key];
    return { ref, q };
  });

  return (
    <Drawer
      title={existing ? `Dip ${existing.docNo}` : "New dip document"}
      subtitle={
        existing
          ? `${existing.unit?.code} · ${existing.businessDate} · shift ${existing.shift} · ${existing.status}`
          : `${unit?.code ?? "no unit"} · ${businessDate}`
      }
      onClose={onClose}
      headActions={
        <div className="row" style={{ gap: 8 }}>
          {!existing && (
            <button className="btn sm" onClick={() => void fetchLastDip(unitId)} disabled={!unitId || readOnly}>
              ⟲ Get last dip
            </button>
          )}
          {!readOnly && existing?.status !== "posted" && (
            <>
              <button className="btn sm" onClick={() => void save(false)} disabled={busy}>
                Save draft
              </button>
              <button className="btn primary sm" onClick={() => void save(true)} disabled={busy}>
                {busy ? "Saving…" : preview?.approval?.required ? "Submit for approval" : "Post"}
              </button>
            </>
          )}
          {existing?.status === "posted" && me.permissions.amend && (
            <button className="btn primary sm" onClick={() => void save(false)} disabled={busy}>
              {busy ? "Saving…" : "Save amendment"}
            </button>
          )}
          {existing && me.permissions.admin && existing.status !== "void" && (
            <button className="btn sm danger" onClick={() => void voidDocument()}>
              Void
            </button>
          )}
        </div>
      }
    >
      {issues.length > 0 && (
        <Banner tone="bad">
          <div>
            <strong>Cannot post this document</strong>
            <ul style={{ margin: "6px 0 0 16px", padding: 0 }}>
              {issues.map((issue) => (
                <li key={issue}>{issue}</li>
              ))}
            </ul>
          </div>
        </Banner>
      )}

      {existing?.status === "draft" && existing.approval.state === "submitted" && (
        <Banner tone="warn">
          Waiting for approval{existing.approval.submittedBy ? ` — submitted by ${existing.approval.submittedBy}` : ""}. A
          supervisor has to sign this off before it can post.
        </Banner>
      )}
      {existing?.status === "draft" && existing.approval.state === "approved" && (
        <Banner tone="ok">
          Approved{existing.approval.approvedBy ? ` by ${existing.approval.approvedBy}` : ""} — it can be posted now.
        </Banner>
      )}
      {existing?.approval.note && existing.status === "draft" && (
        <Banner tone="bad">Sent back for correction: {existing.approval.note}</Banner>
      )}
      {existing?.transfer.peerDocNo && (
        <Banner tone="ok">
          Paired with {existing.transfer.peerDocNo} — both halves post together, and the pair must balance inside the
          transfer tolerance.
        </Banner>
      )}

      {readOnly && (
        <Banner tone="warn">
          {existing?.status === "void"
            ? `This document is void${existing.voidReason ? `: ${existing.voidReason}` : ""}.`
            : existing?.status === "posted"
              ? "Posted documents are locked. Only an administrator can amend them, and the change is logged."
              : "Your role is read-only."}
        </Banner>
      )}

      {isAmend && (
        <Banner tone="warn">This document is posted and locked. As an administrator you can amend it; the original values stay in the audit log.</Banner>
      )}

      <div className="grid c4">
        <Field label="Tank / unit">
          <select className="select" value={unitId} onChange={(e) => setUnitId(e.target.value)} disabled={readOnly || !!existing}>
            {master.units.map((u) => (
              <option key={u.id} value={u.id}>
                {u.code} — {u.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Business date">
          <input className="input" type="date" value={businessDate} onChange={(e) => setBusinessDate(e.target.value)} disabled={readOnly} />
        </Field>
        <Field label="Shift">
          <select className="select" value={shiftCode} onChange={(e) => setShiftCode(e.target.value)} disabled={readOnly}>
            {master.shiftCodes.map((code) => (
              <option key={code} value={code}>
                Shift {code}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Movement type">
          <select
            className="select"
            value={movementTypeId || movementType?.id || ""}
            onChange={(e) => setMovementTypeId(e.target.value)}
            disabled={readOnly}
          >
            {master.movementTypes.map((m) => (
              <option key={m.id} value={m.id}>
                {m.code} · {m.text}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Operator">
          <select className="select" value={operatorId} onChange={(e) => setOperatorId(e.target.value)} disabled={readOnly}>
            <option value="">Signed-in user</option>
            {master.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Supervisor">
          <select className="select" value={supervisorId} onChange={(e) => setSupervisorId(e.target.value)} disabled={readOnly}>
            <option value="">—</option>
            {master.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Booked / expected L" hint="optional — set it to reconcile a transfer against the ticket">
          <input className="input" value={bookedL} onChange={(e) => setBookedL(e.target.value)} disabled={readOnly} placeholder="0" />
        </Field>
        <Field label="Overtime">
          <label className="row small" style={{ height: 34 }}>
            <input type="checkbox" checked={otFlag} onChange={(e) => setOtFlag(e.target.checked)} disabled={readOnly} />
            OT shift
          </label>
        </Field>
      </div>

      <Tabs
        tabs={[
          { key: "readings", label: "Readings" },
          { key: "split", label: "Grade split", badge: String(lines.length) },
          { key: "document", label: "Document" },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "readings" && (
        <>
          <div className="grid c2">
            <div>
              <div className="card-title" style={{ marginBottom: 8 }}>Before — from the last posted dip</div>
              <div className="grid c2">
                <Field label="Oil dip (mm)">
                  <input
                    className="input"
                    value={before.oilMm}
                    readOnly={!beforeEditable}
                    onChange={(e) => setBefore({ ...before, oilMm: e.target.value })}
                  />
                </Field>
                <Field label="Water dip (mm)">
                  <input
                    className="input"
                    value={before.waterMm}
                    readOnly={!beforeEditable}
                    onChange={(e) => setBefore({ ...before, waterMm: e.target.value })}
                  />
                </Field>
                <Field label="Temperature (°C)">
                  <input
                    className="input"
                    value={before.tempC}
                    readOnly={!beforeEditable}
                    onChange={(e) => setBefore({ ...before, tempC: e.target.value })}
                  />
                </Field>
                <Field label="Density @15 °C">
                  <input
                    className="input"
                    value={before.density15}
                    readOnly={!beforeEditable}
                    onChange={(e) => setBefore({ ...before, density15: e.target.value })}
                  />
                </Field>
              </div>
              <div className="tiny faint" style={{ marginTop: 6 }}>
                {lastDip
                  ? `Opening stock carried from ${lastDip.docNo} (${lastDip.businessDate}).`
                  : "Before values are locked to the previous posted dip."}
              </div>
            </div>

            <div>
              <div className="card-title" style={{ marginBottom: 8 }}>After — the dip just taken</div>
              <div className="grid c2">
                <Field label="Oil dip (mm)">
                  <input className="input" value={after.oilMm} onChange={(e) => setAfter({ ...after, oilMm: e.target.value })} disabled={readOnly} />
                </Field>
                <Field label="Water dip (mm)">
                  <input className="input" value={after.waterMm} onChange={(e) => setAfter({ ...after, waterMm: e.target.value })} disabled={readOnly} />
                </Field>
                <Field label="Temperature (°C)">
                  <input className="input" value={after.tempC} onChange={(e) => setAfter({ ...after, tempC: e.target.value })} disabled={readOnly} />
                </Field>
                <Field label="Density @15 °C">
                  <input className="input" value={after.density15} onChange={(e) => setAfter({ ...after, density15: e.target.value })} disabled={readOnly} />
                </Field>
              </div>
              <div className="tiny faint" style={{ marginTop: 6 }}>
                {unit ? `${unit.code} · capacity ${n(unit.capacityL, 0)} L · ${unit.calibration.method === "strapping" ? "strapping table" : `${n(unit.calibration.litresPerMm ?? 0, 2)} L/mm`}` : ""}
              </div>
            </div>
          </div>

          <div className="grid c2">
            <Readout
              rows={[
                { label: "Before", value: "", head: true },
                { label: "Gross calibrated", value: `${n(preview?.computed.beforeGrossL ?? 0, 1)} L` },
                { label: "Water", value: `${n(preview?.computed.beforeWaterL ?? 0, 1)} L` },
                { label: "Floating roof", value: `${n(preview?.computed.beforeRoofL ?? 0, 1)} L` },
                { label: "Product", value: `${n(preview?.computed.beforeProductL ?? 0, 1)} L`, emphasis: true },
                { label: "Ullage", value: `${n(preview?.computed.beforeUllageL ?? 0, 1)} L` },
              ]}
            />
            <Readout
              rows={[
                { label: "After", value: "", head: true },
                { label: "Gross calibrated", value: `${n(preview?.computed.afterGrossL ?? 0, 1)} L` },
                { label: "Water", value: `${n(preview?.computed.afterWaterL ?? 0, 1)} L` },
                { label: "Floating roof", value: `${n(preview?.computed.afterRoofL ?? 0, 1)} L` },
                { label: "Product", value: `${n(preview?.computed.afterProductL ?? 0, 1)} L`, emphasis: true },
                { label: "Ullage", value: `${n(preview?.computed.afterUllageL ?? 0, 1)} L` },
              ]}
            />
          </div>
        </>
      )}

      {tab === "split" && (
        <>
          <div className="banner">
            <span>
              Net movement <b className="mono">{n(net, 2)} L</b> · allocated <b className="mono">{n(allocated, 2)} L</b> ·
              remainder <b className={`mono ${Math.abs(remainder) > 0.5 ? "neg" : "pos"}`}>{n(remainder, 2)} L</b>
            </span>
            <span className="spacer" />
            <span className="tiny faint">One line takes the whole movement; two lines share it; locked lines are held.</span>
          </div>

          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th style={{ width: 30 }}>#</th>
                  <th>Material / grade</th>
                  <th>Vendor / OMC</th>
                  <th className="num">Litres @ basis</th>
                  <th className="num">MT</th>
                  <th className="num">BBL</th>
                  <th className="num">Share</th>
                  <th style={{ width: 90 }}>Lock</th>
                  <th style={{ width: 40 }} />
                </tr>
              </thead>
              <tbody>
                {lines.map((row, index) => {
                  const share = net !== 0 ? (row.volumeL / net) * 100 : 0;
                  const material = master.materials.find((m) => m.id === row.materialId);
                  const density = readNumber(after.density15, material?.density15 ?? 850);
                  const mt = (row.volumeL / 1000) * (density / 1000);
                  return (
                    <tr key={row.key}>
                      <td className="faint">{index + 1}</td>
                      <td>
                        <select
                          className="select"
                          value={row.materialId}
                          onChange={(e) => setLines((rows) => rows.map((r) => (r.key === row.key ? { ...r, materialId: e.target.value } : r)))}
                          disabled={readOnly}
                        >
                          <option value="">select…</option>
                          {master.materials.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.code} — {m.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <select
                          className="select"
                          value={row.counterpartyId}
                          onChange={(e) => setLines((rows) => rows.map((r) => (r.key === row.key ? { ...r, counterpartyId: e.target.value } : r)))}
                          disabled={readOnly}
                        >
                          <option value="">—</option>
                          {master.counterparties.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>
                        <input
                          className="input"
                          style={{ textAlign: "right" }}
                          value={row.volumeL}
                          onChange={(e) => setLineVolume(row.key, readNumber(e.target.value, 0))}
                          disabled={readOnly || row.locked}
                        />
                      </td>
                      <td className="num">{n(mt, 3)}</td>
                      <td className="num">{n(row.volumeL / 158.987294928, 2)}</td>
                      <td className="num faint">{n(share, 1)}%</td>
                      <td>
                        <label className="row tiny" style={{ gap: 5 }}>
                          <input
                            type="checkbox"
                            checked={row.locked}
                            onChange={(e) =>
                              setLines((rows) => {
                                if (!e.target.checked && rows.filter((r) => !r.locked).length <= 1) {
                                  toast("At least one line must stay editable", "bad");
                                  return rows;
                                }
                                return rows.map((r) => (r.key === row.key ? { ...r, locked: e.target.checked } : r));
                              })
                            }
                            disabled={readOnly}
                          />
                          lock
                        </label>
                      </td>
                      <td>
                        <button
                          className="btn icon ghost sm"
                          title="Remove line"
                          disabled={readOnly || lines.length === 1}
                          onClick={() => setLines((rows) => rebalance(rows.filter((r) => r.key !== row.key), net))}
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3}>
                    <button
                      className="btn sm"
                      disabled={readOnly}
                      onClick={() => setLines((rows) => rebalance([...rows, newRow(defaultMaterial)], net))}
                    >
                      + Add grade
                    </button>
                  </td>
                  <td className="num">{n(allocated, 2)}</td>
                  <td className="num">{n((allocated / 1000) * (readNumber(after.density15, 850) / 1000), 3)}</td>
                  <td className="num">{n(allocated / 158.987294928, 2)}</td>
                  <td className="num">100%</td>
                  <td colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
        </>
      )}

      {tab === "document" && (
        <>
          <div className="grid c2">
            <Readout
              rows={[
                { label: "Net movement", value: `${signed(net, 2)} L`, emphasis: true, className: net < 0 ? "neg" : "pos" },
                { label: "Net mass", value: `${n(preview?.computed.netMt ?? 0, 3)} MT` },
                { label: "Barrels", value: `${n(preview?.computed.netBbl ?? 0, 2)} bbl` },
                { label: "Long tons", value: `${n(preview?.computed.netLt ?? 0, 3)} LT` },
                { label: "VCF", value: n(preview?.computed.vcf ?? 1, 6) },
                { label: "Booked / expected", value: `${n(payload.bookedL, 2)} L` },
              ]}
            />
            <Readout
              rows={[
                { label: "Variance", value: `${signed(preview?.lossL ?? 0, 2)} L`, emphasis: true, className: (preview?.lossL ?? 0) < 0 ? "neg" : "pos" },
                { label: "Variance %", value: `${signed(preview?.lossPct ?? 0, 3)} %` },
                { label: "Tolerance", value: `±${n(preview?.tolerancePct ?? master.lossTolerancePct, 2)} %` },
                {
                  label: "Decision",
                  value: preview?.breach ? <Badge tone="bad">escalate</Badge> : <Badge tone="ok">within tolerance</Badge>,
                },
                { label: "Basis", value: preview?.basis === "booked" ? "booked quantity" : preview?.basis === "inventory" ? "opening stock" : "not applicable" },
                {
                  label: "Approval",
                  value: preview?.approval?.required ? (
                    <span className="tiny">{preview.approval.reason}</span>
                  ) : preview?.breach ? (
                    "shift in-charge + terminal manager"
                  ) : (
                    "not required"
                  ),
                },
              ]}
            />
          </div>

          <div className="table-wrap">
            <table className="data">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th className="num">Volume (L)</th>
                  <th className="num">Mass (MT)</th>
                  <th className="num">Barrels</th>
                  <th className="num">Long tons</th>
                  <th className="num">VCF</th>
                  <th className="num">Density</th>
                </tr>
              </thead>
              <tbody>
                {basisRows.map(({ ref, q }) => (
                  <tr key={ref.key}>
                    <td>
                      {ref.label} <span className="faint tiny">({n(ref.tempC, 4)} °C)</span>
                    </td>
                    <td className={`num ${(q?.volumeL ?? 0) < 0 ? "neg" : "pos"}`}>{n(q?.volumeL ?? 0, 2)}</td>
                    <td className="num">{n(q?.mt ?? 0, 3)}</td>
                    <td className="num">{n(q?.bbl ?? 0, 2)}</td>
                    <td className="num">{n(q?.lt ?? 0, 3)}</td>
                    <td className="num">{n(q?.vcf ?? 1, 6)}</td>
                    <td className="num">{n(q?.density ?? 0, 2)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <Field label="Remarks">
            <textarea
              className="input"
              rows={3}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              disabled={readOnly}
              placeholder="shift notes, line fill, water draw, seal numbers…"
            />
          </Field>

          {existing && (
            <div className="readout">
              <div className="readout-row head">
                <span className="lbl">Document trail</span>
                <span className="lbl">{existing.docNo}</span>
              </div>
              <div className="readout-row">
                <span className="lbl">Created</span>
                <span className="val">{existing.createdAt.slice(0, 19).replace("T", " ")}</span>
              </div>
              <div className="readout-row">
                <span className="lbl">Posted</span>
                <span className="val">{existing.postedAt ? existing.postedAt.slice(0, 19).replace("T", " ") : "—"}</span>
              </div>
              <div className="readout-row">
                <span className="lbl">Locked</span>
                <span className="val">{existing.locked ? "yes — amendment requires an administrator" : "no"}</span>
              </div>
              {existing.lines.map((line) => (
                <div className="readout-row" key={line.lineNo}>
                  <span className="lbl">
                    Line {line.lineNo} · {line.materialCode}
                    {line.counterpartyName ? ` · ${line.counterpartyName}` : ""}
                  </span>
                  <span className="val">{n(line.volumeL, 2)} L</span>
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </Drawer>
  );
}
