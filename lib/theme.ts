import { RAIL_COLLAPSED_KEY } from "@/lib/nav";

export const THEME_STORAGE_KEY = "petastore-theme";

export type ColorTheme = "light" | "dark";

export function isColorTheme(value: string | null): value is ColorTheme {
  return value === "light" || value === "dark";
}

export function resolveColorTheme(): ColorTheme {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isColorTheme(stored)) {
      return stored;
    }
    return window.matchMedia("(prefers-color-scheme: dark)").matches
      ? "dark"
      : "light";
  } catch {
    return "dark";
  }
}

export function applyColorTheme(theme: ColorTheme) {
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.style.colorScheme = theme;
}

export const THEME_INIT_SCRIPT = `(function(){try{var k=${JSON.stringify(
  THEME_STORAGE_KEY,
)};var s=localStorage.getItem(k);var d=s==="dark"||(s!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;r.classList.toggle("dark",d);r.style.colorScheme=d?"dark":"light";var c=localStorage.getItem(${JSON.stringify(
  RAIL_COLLAPSED_KEY,
)});r.setAttribute("data-rail-collapsed",c==="1"?"1":"0")}catch(e){}})();`;
