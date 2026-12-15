/**
 * Appearance preferences: mode, palette and density.
 *
 * Everything lives on `<html>` as data attributes, so the stylesheet owns the
 * look and React only names the choice. Stored in localStorage and mirrored
 * across tabs; "system" follows the OS and re-resolves when it changes.
 */

import { useSyncExternalStore } from "react";

export type Mode = "dark" | "light" | "system";
export type Palette = "amber" | "teal" | "violet" | "rose" | "blue" | "emerald";
export type Density = "comfortable" | "compact";

export interface ThemePrefs {
  mode: Mode;
  palette: Palette;
  density: Density;
}

export const PALETTES: Array<{ id: Palette; label: string; swatch: string }> = [
  { id: "amber", label: "Amber", swatch: "#f5a623" },
  { id: "teal", label: "Teal", swatch: "#2fd3b5" },
  { id: "emerald", label: "Emerald", swatch: "#4ade80" },
  { id: "blue", label: "Blue", swatch: "#5b9df9" },
  { id: "violet", label: "Violet", swatch: "#a78bfa" },
  { id: "rose", label: "Rose", swatch: "#f472b6" },
];

export const MODES: Array<{ id: Mode; label: string; icon: string }> = [
  { id: "dark", label: "Dark", icon: "◗" },
  { id: "light", label: "Light", icon: "◖" },
  { id: "system", label: "Auto", icon: "◐" },
];

const STORAGE_KEY = "roms.appearance";
const DEFAULTS: ThemePrefs = { mode: "system", palette: "amber", density: "comfortable" };

function isMode(value: unknown): value is Mode {
  return value === "dark" || value === "light" || value === "system";
}

function isPalette(value: unknown): value is Palette {
  return PALETTES.some((palette) => palette.id === value);
}

function isDensity(value: unknown): value is Density {
  return value === "comfortable" || value === "compact";
}

function read(): ThemePrefs {
  if (typeof localStorage === "undefined") return DEFAULTS;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<ThemePrefs>;
    return {
      mode: isMode(parsed.mode) ? parsed.mode : DEFAULTS.mode,
      palette: isPalette(parsed.palette) ? parsed.palette : DEFAULTS.palette,
      density: isDensity(parsed.density) ? parsed.density : DEFAULTS.density,
    };
  } catch {
    return DEFAULTS;
  }
}

export function resolvedMode(mode: Mode): "dark" | "light" {
  if (mode !== "system") return mode;
  if (typeof window === "undefined" || !window.matchMedia) return "dark";
  return window.matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
}

function paint(prefs: ThemePrefs): void {
  const root = document.documentElement;
  const resolved = resolvedMode(prefs.mode);
  root.dataset.theme = resolved;
  root.dataset.accent = prefs.palette;
  root.dataset.density = prefs.density;
  root.style.colorScheme = resolved;
}

let current: ThemePrefs = read();
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function getTheme(): ThemePrefs {
  return current;
}

export function setTheme(patch: Partial<ThemePrefs>): void {
  current = { ...current, ...patch };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    /* private mode: keep the in-memory choice */
  }
  paint(current);
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useTheme(): ThemePrefs {
  return useSyncExternalStore(subscribe, getTheme, getTheme);
}

/** Call once before the first render so the first paint is already themed. */
export function initTheme(): void {
  current = read();
  paint(current);

  const media = window.matchMedia?.("(prefers-color-scheme: light)");
  media?.addEventListener("change", () => {
    if (current.mode === "system") paint(current);
  });

  window.addEventListener("storage", (event) => {
    if (event.key !== STORAGE_KEY) return;
    current = read();
    paint(current);
    emit();
  });
}
