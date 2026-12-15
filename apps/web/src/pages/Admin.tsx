import { useEffect, useState } from "react";
import { api, type Master, type Me } from "../api";
import { Badge, Card, Field, Tabs, n, toast } from "../ui";

interface DictRow {
  id: string;
  [key: string]: unknown;
}

interface DictConfig {
  path: string;
  title: string;
  fields: Array<{ key: string; label: string; options?: string[]; wide?: boolean }>;
}

const DICTS: Record<string, DictConfig> = {
  materials: {
    path: "materials",
    title: "Materials & grades",
    fields: [
      { key: "code", label: "Code" },
      { key: "name", label: "Name", wide: true },
      { key: "kind", label: "Kind", options: ["crude", "product", "additive", "gas"] },
      { key: "group_code", label: "Group" },
      { key: "api_gravity", label: "API" },
      { key: "density15", label: "Density @15" },
    ],
  },
  "movement-types": {
    path: "movement-types",
    title: "Movement types",
    fields: [
      { key: "code", label: "Code" },
      { key: "text", label: "Text", wide: true },
      { key: "sub_type", label: "Sub type" },
      { key: "direction", label: "Direction", options: ["receipt", "issue", "transfer", "adjustment", "loss", "gain"] },
    ],
  },
  counterparties: {
    path: "counterparties",
    title: "Counterparties",
    fields: [
      { key: "code", label: "Code" },
      { key: "name", label: "Name", wide: true },
      { key: "kind", label: "Kind", options: ["vendor", "omc", "customer", "carrier"] },
    ],
  },
  departments: {
    path: "departments",
    title: "Departments",
    fields: [
      { key: "code", label: "Code" },
      { key: "name", label: "Name", wide: true },
    ],
  },
};

function DictEditor({ kind }: { kind: keyof typeof DICTS }) {
  const config = DICTS[kind]!;
  const [rows, setRows] = useState<DictRow[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});

  const load = async () => {
    try {
      setRows(await api.admin.list<DictRow>(config.path));
    } catch (error) {
      toast((error as Error).message, "bad");
    }
  };

  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind]);

  const create = async () => {
    try {
      await api.admin.create(config.path, draft);
      toast(`${config.title}: entry added`, "ok");
      setDraft({});
      await load();
    } catch (error) {
      toast((error as Error).message, "bad");
    }
  };

  return (
    <Card
      title={config.title}
      actions={
        <div className="row" style={{ gap: 6 }}>
          {config.fields.map((field) =>
            field.options ? (
              <select
                key={field.key}
                className="select"
                style={{ width: 130 }}
                value={draft[field.key] ?? ""}
                onChange={(e) => setDraft({ ...draft, [field.key]: e.target.value })}
              >
                <option value="">{field.label}</option>
                {field.options.map((option) => (
                  <option key={option} value={option}>
                    {option}
                  </option>
                ))}
              </select>
            ) : (
              <input
                key={field.key}
                className="input"
                style={{ width: field.wide ? 170 : 100 }}
                placeholder={field.label}
                value={draft[field.key] ?? ""}
                onChange={(e) => setDraft({ ...draft, [field.key]: e.target.value })}
              />
            ),
          )}
          <button className="btn primary sm" onClick={() => void create()}>
            Add
          </button>
        </div>
      }
      padded={false}
    >
      <div className="table-wrap" style={{ maxHeight: 440 }}>
        <table className="data">
          <thead>
            <tr>
              {config.fields.map((field) => (
                <th key={field.key}>{field.label}</th>
              ))}
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                {config.fields.map((field) => (
                  <td key={field.key} className={field.key === "code" ? "mono" : ""}>
                    {row[field.key] === null || row[field.key] === undefined ? "—" : String(row[field.key])}
                  </td>
                ))}
                <td>{row.active ? <Badge tone="ok">active</Badge> : <Badge>inactive</Badge>}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={config.fields.length + 1} className="empty">
                  Nothing defined yet.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

export default function Admin({
  me,
  master,
  refreshMaster,
  onSettingsChanged,
}: {
  me: Me;
  master: Master;
  refreshMaster: () => Promise<void>;
  onSettingsChanged: () => void;
}) {
  const [tab, setTab] = useState("settings");
  const [settings, setSettings] = useState<Record<string, string>>({});
  const [users, setUsers] = useState<Array<Record<string, unknown>>>([]);
  const [userDraft, setUserDraft] = useState({ name: "", email: "", password: "", role: "operator", departmentId: "" });
  const [unitDraft, setUnitDraft] = useState({
    code: "",
    name: "",
    kind: "tank",
    capacityL: "",
    productGroup: "",
    roofType: "fixed",
    roofLandingMm: "0",
    costCenter: "",
    litresPerMm: "",
    roofDisplacementL: "0",
  });

  useEffect(() => {
    if (!me.permissions.admin) return;
    api.admin
      .settings()
      .then(setSettings)
      .catch((error: Error) => toast(error.message, "bad"));
    api.admin
      .list<Record<string, unknown>>("users")
      .then(setUsers)
      .catch((error: Error) => toast(error.message, "bad"));
  }, [me.permissions.admin]);

  if (!me.permissions.admin) {
    return (
      <Card title="Administration">
        <div className="empty">Administration is restricted to administrators and owners.</div>
      </Card>
    );
  }

  const saveSettings = async () => {
    try {
      await api.admin.saveSettings(settings);
      onSettingsChanged();
    } catch (error) {
      toast((error as Error).message, "bad");
    }
  };

  const createUser = async () => {
    try {
      await api.admin.create("users", userDraft);
      toast("User created", "ok");
      setUserDraft({ name: "", email: "", password: "", role: "operator", departmentId: "" });
      setUsers(await api.admin.list<Record<string, unknown>>("users"));
    } catch (error) {
      toast((error as Error).message, "bad");
    }
  };

  const createUnit = async () => {
    try {
      await api.admin.create("units", {
        ...unitDraft,
        calibration: {
          method: "litres_per_mm",
          litresPerMm: unitDraft.litresPerMm,
          roofDisplacementL: unitDraft.roofDisplacementL,
          effectiveFrom: new Date().toISOString().slice(0, 10),
        },
      });
      toast("Unit created", "ok");
      setUnitDraft({ ...unitDraft, code: "", name: "", capacityL: "", litresPerMm: "" });
      await refreshMaster();
    } catch (error) {
      toast((error as Error).message, "bad");
    }
  };

  const SETTINGS_FIELDS: Array<[string, string]> = [
    ["company_name", "Company name"],
    ["company_code", "Company code"],
    ["loss_tolerance_pct", "Loss tolerance %"],
    ["approval_required_above_pct", "Approval above %"],
    ["shift_codes", "Shift codes"],
    ["primary_ref", "Primary basis (v15/v60/v85)"],
    ["ref1_label", "Reference 1 label"],
    ["ref1_temp_c", "Reference 1 temp °C"],
    ["ref2_label", "Reference 2 label"],
    ["ref2_temp_c", "Reference 2 temp °C"],
    ["ref3_label", "Reference 3 label"],
    ["ref3_temp_c", "Reference 3 temp °C"],
  ];

  return (
    <>
      <Tabs
        tabs={[
          { key: "settings", label: "Plant settings" },
          { key: "units", label: "Tanks & units" },
          { key: "materials", label: "Materials" },
          { key: "movement-types", label: "Movements" },
          { key: "counterparties", label: "Counterparties" },
          { key: "users", label: "Users" },
          { key: "departments", label: "Departments" },
        ]}
        active={tab}
        onChange={setTab}
      />

      {tab === "settings" && (
        <Card
          title="Plant settings"
          actions={
            <button className="btn primary sm" onClick={() => void saveSettings()}>
              Save settings
            </button>
          }
        >
          <div className="grid c3">
            {SETTINGS_FIELDS.map(([key, label]) => (
              <Field key={key} label={label}>
                <input
                  className="input"
                  value={settings[key] ?? ""}
                  onChange={(e) => setSettings({ ...settings, [key]: e.target.value })}
                />
              </Field>
            ))}
          </div>
          <div className="tiny faint" style={{ marginTop: 10 }}>
            Reference bases drive every volume and mass column in the dip register. Changing the primary basis changes
            which one is stored as the document net.
          </div>
        </Card>
      )}

      {tab === "units" && (
        <div className="grid c2" style={{ alignItems: "start" }}>
          <Card title="New tank / unit">
            <div className="grid c2">
              <Field label="Code">
                <input className="input" value={unitDraft.code} onChange={(e) => setUnitDraft({ ...unitDraft, code: e.target.value })} />
              </Field>
              <Field label="Name">
                <input className="input" value={unitDraft.name} onChange={(e) => setUnitDraft({ ...unitDraft, name: e.target.value })} />
              </Field>
              <Field label="Kind">
                <select className="select" value={unitDraft.kind} onChange={(e) => setUnitDraft({ ...unitDraft, kind: e.target.value })}>
                  <option value="tank">Tank</option>
                  <option value="bowser">Bowser</option>
                  <option value="vessel">Vessel</option>
                  <option value="gantry">Gantry</option>
                </select>
              </Field>
              <Field label="Capacity (L)">
                <input className="input" value={unitDraft.capacityL} onChange={(e) => setUnitDraft({ ...unitDraft, capacityL: e.target.value })} />
              </Field>
              <Field label="Product group">
                <input className="input" value={unitDraft.productGroup} onChange={(e) => setUnitDraft({ ...unitDraft, productGroup: e.target.value })} />
              </Field>
              <Field label="Roof">
                <select className="select" value={unitDraft.roofType} onChange={(e) => setUnitDraft({ ...unitDraft, roofType: e.target.value })}>
                  <option value="fixed">Fixed</option>
                  <option value="floating">Floating</option>
                </select>
              </Field>
              <Field label="Roof landing (mm)">
                <input className="input" value={unitDraft.roofLandingMm} onChange={(e) => setUnitDraft({ ...unitDraft, roofLandingMm: e.target.value })} />
              </Field>
              <Field label="Cost centre">
                <input className="input" value={unitDraft.costCenter} onChange={(e) => setUnitDraft({ ...unitDraft, costCenter: e.target.value })} />
              </Field>
              <Field label="Litres per mm">
                <input className="input" value={unitDraft.litresPerMm} onChange={(e) => setUnitDraft({ ...unitDraft, litresPerMm: e.target.value })} />
              </Field>
              <Field label="Roof displacement (L)">
                <input
                  className="input"
                  value={unitDraft.roofDisplacementL}
                  onChange={(e) => setUnitDraft({ ...unitDraft, roofDisplacementL: e.target.value })}
                />
              </Field>
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              <span className="tiny faint">A strapping table can be loaded afterwards in Tank data.</span>
              <span className="spacer" />
              <button className="btn primary" onClick={() => void createUnit()} disabled={!unitDraft.code || !unitDraft.capacityL}>
                Create unit
              </button>
            </div>
          </Card>

          <Card title="Units" padded={false}>
            <div className="table-wrap" style={{ maxHeight: 460 }}>
              <table className="data">
                <thead>
                  <tr>
                    <th>Code</th>
                    <th>Name</th>
                    <th>Kind</th>
                    <th className="num">Capacity L</th>
                    <th>Calibration</th>
                  </tr>
                </thead>
                <tbody>
                  {master.units.map((unit) => (
                    <tr key={unit.id}>
                      <td className="mono">{unit.code}</td>
                      <td className="dim">{unit.name}</td>
                      <td className="faint">{unit.kind}</td>
                      <td className="num">{n(unit.capacityL, 0)}</td>
                      <td className="faint">
                        {unit.calibration.method === "strapping"
                          ? "strapping"
                          : unit.calibration.litresPerMm
                            ? `${n(unit.calibration.litresPerMm, 2)} L/mm`
                            : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}

      {tab === "materials" && <DictEditor kind="materials" />}
      {tab === "movement-types" && <DictEditor kind="movement-types" />}
      {tab === "counterparties" && <DictEditor kind="counterparties" />}
      {tab === "departments" && <DictEditor kind="departments" />}

      {tab === "users" && (
        <div className="grid c2" style={{ alignItems: "start" }}>
          <Card title="Create user">
            <div className="grid c2">
              <Field label="Name">
                <input className="input" value={userDraft.name} onChange={(e) => setUserDraft({ ...userDraft, name: e.target.value })} />
              </Field>
              <Field label="Email">
                <input className="input" value={userDraft.email} onChange={(e) => setUserDraft({ ...userDraft, email: e.target.value })} />
              </Field>
              <Field label="Password" hint="at least 8 characters">
                <input
                  className="input"
                  type="password"
                  value={userDraft.password}
                  onChange={(e) => setUserDraft({ ...userDraft, password: e.target.value })}
                />
              </Field>
              <Field label="Role">
                <select className="select" value={userDraft.role} onChange={(e) => setUserDraft({ ...userDraft, role: e.target.value })}>
                  {["owner", "admin", "manager", "supervisor", "operator", "viewer"].map((role) => (
                    <option key={role} value={role}>
                      {role}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Department">
                <select
                  className="select"
                  value={userDraft.departmentId}
                  onChange={(e) => setUserDraft({ ...userDraft, departmentId: e.target.value })}
                >
                  <option value="">—</option>
                  {master.departments.map((department) => (
                    <option key={department.id} value={department.id}>
                      {department.name}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
            <div className="row" style={{ marginTop: 12 }}>
              <span className="tiny faint">Operators post; supervisors and managers receive breach escalations.</span>
              <span className="spacer" />
              <button className="btn primary" onClick={() => void createUser()} disabled={!userDraft.email || !userDraft.password}>
                Create user
              </button>
            </div>
          </Card>

          <Card title="Users" padded={false}>
            <div className="table-wrap">
              <table className="data">
                <thead>
                  <tr>
                    <th>Name</th>
                    <th>Email</th>
                    <th>Role</th>
                    <th>Department</th>
                    <th>Last login</th>
                  </tr>
                </thead>
                <tbody>
                  {users.map((user) => (
                    <tr key={String(user.id)}>
                      <td>{String(user.name)}</td>
                      <td className="dim mono tiny">{String(user.email)}</td>
                      <td>
                        <Badge tone={user.role === "owner" || user.role === "admin" ? "warn" : "info"}>{String(user.role)}</Badge>
                      </td>
                      <td className="faint">{user.department ? String(user.department) : "—"}</td>
                      <td className="faint tiny">
                        {user.lastLoginAt ? String(user.lastLoginAt).slice(0, 16).replace("T", " ") : "never"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        </div>
      )}
    </>
  );
}
