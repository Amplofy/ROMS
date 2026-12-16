import { useCallback, useEffect, useMemo, useState } from "react";
import { api, ApiError, type Master, type Me } from "./api";
import { ToastHost, setPlantTimezone, toast } from "./ui";
import Login from "./pages/Login";
import Dashboard from "./pages/Dashboard";
import DipRegister from "./pages/DipRegister";
import TankData from "./pages/TankData";
import Reports from "./pages/Reports";
import Tankers from "./pages/Tankers";
import Admin from "./pages/Admin";
import Production from "./pages/Production";
import Forecast from "./pages/Forecast";
import ThemePicker from "./ThemePicker";
import ErrorBoundary from "./ErrorBoundary";

export type Page =
  | "dashboard"
  | "dips"
  | "tanks"
  | "production"
  | "forecast"
  | "reports"
  | "tankers"
  | "admin";

const NAV: Array<{ key: Page; label: string; icon: string; group: string; adminOnly?: boolean }> = [
  { key: "dashboard", label: "Control room", icon: "◱", group: "Operations" },
  { key: "dips", label: "Dip register", icon: "⇅", group: "Operations" },
  { key: "tanks", label: "Tank data", icon: "▤", group: "Operations" },
  { key: "production", label: "Production", icon: "⚗", group: "Operations" },
  { key: "tankers", label: "Tankers & gantry", icon: "⛟", group: "Logistics" },
  { key: "forecast", label: "Forecast", icon: "◈", group: "Analysis" },
  { key: "reports", label: "Reports", icon: "≣", group: "Analysis" },
  { key: "admin", label: "Administration", icon: "⚙", group: "Governance", adminOnly: true },
];

const PAGES: Page[] = ["dashboard", "dips", "tanks", "production", "forecast", "tankers", "reports", "admin"];

function pageFromHash(): Page {
  const key = window.location.hash.replace(/^#\/?/, "");
  return PAGES.includes(key as Page) ? (key as Page) : "dashboard";
}

export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [master, setMaster] = useState<Master | null>(null);
  const [page, setPage] = useState<Page>(() => pageFromHash());

  const go = useCallback((next: Page) => {
    setPage(next);
    const hash = `#/${next}`;
    if (window.location.hash !== hash) window.location.hash = hash;
  }, []);

  useEffect(() => {
    const onHash = () => setPage(pageFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [page]);

  const [loading, setLoading] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);

  const loadSession = useCallback(async () => {
    try {
      const session = await api.me();
      const masterData = await api.master();
      setPlantTimezone(session.clock?.timezone);
      setMe(session);
      setMaster(masterData);
      setBootError(null);
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) {
        setMe(null);
        setMaster(null);
      } else {
        setBootError((error as Error).message);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

  const refreshMaster = useCallback(async () => {
    try {
      setMaster(await api.master());
    } catch {
      /* keep the previous master data */
    }
  }, []);

  const signOut = async () => {
    await api.logout().catch(() => undefined);
    setMe(null);
    setMaster(null);
    go("dashboard");
  };

  const visibleNav = useMemo(
    () => NAV.filter((item) => !item.adminOnly || me?.permissions.admin),
    [me],
  );

  const groups = useMemo(() => {
    const map = new Map<string, typeof visibleNav>();
    for (const item of visibleNav) {
      const list = map.get(item.group) ?? [];
      list.push(item);
      map.set(item.group, list);
    }
    return [...map.entries()];
  }, [visibleNav]);

  if (loading) {
    return (
      <div className="center" style={{ paddingTop: "28vh" }}>
        <div className="brand-mark" style={{ margin: "0 auto 14px" }}>R</div>
        <div className="faint small">Starting ROMS…</div>
      </div>
    );
  }

  if (!me || !master) {
    return (
      <>
        <Login
          onSignedIn={loadSession}
          bootError={bootError}
        />
        <ToastHost />
      </>
    );
  }

  const titles: Record<Page, { title: string; crumb: string }> = {
    dashboard: { title: "Control room", crumb: "Operations" },
    dips: { title: "Dip register", crumb: "Operations" },
    tanks: { title: "Tank data", crumb: "Operations" },
    production: { title: "Production", crumb: "Operations" },
    forecast: { title: "Forecast & projections", crumb: "Analysis" },
    reports: { title: "Reports & analysis", crumb: "Analysis" },
    tankers: { title: "Tankers & gantry", crumb: "Logistics" },
    admin: { title: "Administration", crumb: "Governance" },
  };

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">R</div>
          <div>
            <div className="brand-name">ROMS</div>
            <div className="brand-sub">Refinery operations</div>
          </div>
        </div>

        <div className={`tenant-chip${me.org.demo ? " demo" : ""}`}>
          <span className="label">{me.org.demo ? "Demo tenant · read-only" : "Tenant"}</span>
          <span className="value">{me.org.name}</span>
        </div>

        {groups.map(([group, items]) => (
          <div key={group}>
            <div className="nav-group">{group}</div>
            {items.map((item) => (
              <button
                key={item.key}
                className={`nav-item${page === item.key ? " active" : ""}`}
                onClick={() => go(item.key)}
              >
                <span className="ico">{item.icon}</span>
                {item.label}
              </button>
            ))}
          </div>
        ))}

        <div className="sidebar-foot">
          <div className="who">
            <span className="name">{me.user.name}</span>
            <span className="role">
              {me.user.role}
              {me.user.department ? ` · ${me.user.department}` : ""}
            </span>
          </div>
          <button className="btn ghost sm" style={{ marginTop: 10, width: "100%" }} onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <div className="crumb">{titles[page].crumb}</div>
            <h1>{titles[page].title}</h1>
          </div>
          <div className="topbar-actions">
            {me.org.demo && <span className="badge warn">read-only demo</span>}
            <ThemePicker />
            <span className="badge">{me.user.role}</span>
            <span className="tiny faint">{new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}</span>
          </div>
        </header>

        <div className="content">
          <ErrorBoundary key={page}>
          {page === "dashboard" && (
            <Dashboard
              me={me}
              master={master}
              onOpenDips={() => go("dips")}
              onOpenTank={(id) => {
                go("tanks");
                window.dispatchEvent(new CustomEvent("roms:open-tank", { detail: id }));
              }}
            />
          )}
          {page === "dips" && <DipRegister me={me} master={master} refreshMaster={refreshMaster} />}
          {page === "tanks" && <TankData me={me} master={master} refreshMaster={refreshMaster} />}
          {page === "production" && <Production me={me} master={master} />}
          {page === "forecast" && <Forecast />}
          {page === "reports" && <Reports me={me} master={master} />}
          {page === "tankers" && <Tankers me={me} master={master} />}
          {page === "admin" && (
            <Admin
              me={me}
              master={master}
              refreshMaster={refreshMaster}
              onSettingsChanged={() => {
                void loadSession();
                toast("Settings saved", "ok");
              }}
            />
          )}
          </ErrorBoundary>
        </div>
      </main>
      <ToastHost />
    </div>
  );
}
