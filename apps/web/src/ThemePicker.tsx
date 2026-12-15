import { useEffect, useRef, useState } from "react";
import { MODES, PALETTES, setTheme, useTheme } from "./theme";

export default function ThemePicker() {
  const theme = useTheme();
  const [open, setOpen] = useState(false);
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onClick = (event: MouseEvent) => {
      if (!host.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("mousedown", onClick);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("mousedown", onClick);
    };
  }, [open]);

  return (
    <div className="theme-picker" ref={host}>
      <button
        className="btn icon ghost"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label="Appearance"
        title="Appearance"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="swatch-dot" aria-hidden="true" />
        <span className="tiny upper faint">Appearance</span>
      </button>

      {open && (
        <div className="theme-panel" role="dialog" aria-label="Appearance">
          <div className="theme-group">
            <div className="theme-label">Mode</div>
            <div className="segmented">
              {MODES.map((mode) => (
                <button
                  key={mode.id}
                  className={theme.mode === mode.id ? "active" : undefined}
                  aria-pressed={theme.mode === mode.id}
                  onClick={() => setTheme({ mode: mode.id })}
                >
                  <span aria-hidden="true">{mode.icon}</span>
                  {mode.label}
                </button>
              ))}
            </div>
          </div>

          <div className="theme-group">
            <div className="theme-label">Palette</div>
            <div className="palette-grid">
              {PALETTES.map((palette) => (
                <button
                  key={palette.id}
                  className={`palette${theme.palette === palette.id ? " active" : ""}`}
                  aria-pressed={theme.palette === palette.id}
                  onClick={() => setTheme({ palette: palette.id })}
                >
                  <span className="palette-swatch" style={{ background: palette.swatch }} aria-hidden="true" />
                  {palette.label}
                </button>
              ))}
            </div>
          </div>

          <div className="theme-group">
            <div className="theme-label">Density</div>
            <div className="segmented">
              <button
                className={theme.density === "comfortable" ? "active" : undefined}
                aria-pressed={theme.density === "comfortable"}
                onClick={() => setTheme({ density: "comfortable" })}
              >
                Comfortable
              </button>
              <button
                className={theme.density === "compact" ? "active" : undefined}
                aria-pressed={theme.density === "compact"}
                onClick={() => setTheme({ density: "compact" })}
              >
                Compact
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
