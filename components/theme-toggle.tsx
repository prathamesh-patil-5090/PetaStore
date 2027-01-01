"use client";

import { useLayoutEffect } from "react";

import { MaterialIcon } from "@/components/material-icon";
import { RAIL_COLLAPSED_KEY } from "@/lib/nav";
import {
  THEME_STORAGE_KEY,
  applyColorTheme,
  resolveColorTheme,
  type ColorTheme,
} from "@/lib/theme";

type ThemeToggleProps = {
  compact?: boolean;
  className?: string;
};

function persistTheme(theme: ColorTheme) {
  applyColorTheme(theme);
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, theme);
  } catch {
    // Preference stays in-memory for this tab if storage is blocked.
  }
}

export function ThemeBoot() {
  useLayoutEffect(() => {
    applyColorTheme(resolveColorTheme());
    try {
      document.documentElement.setAttribute(
        "data-rail-collapsed",
        window.localStorage.getItem(RAIL_COLLAPSED_KEY) === "1" ? "1" : "0",
      );
    } catch {
      document.documentElement.setAttribute("data-rail-collapsed", "0");
    }

    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const syncFromSystem = () => {
      try {
        if (window.localStorage.getItem(THEME_STORAGE_KEY)) {
          return;
        }
      } catch {
        return;
      }
      applyColorTheme(resolveColorTheme());
    };
    const syncFromStorage = (event: StorageEvent) => {
      if (event.key === THEME_STORAGE_KEY || event.key === null) {
        applyColorTheme(resolveColorTheme());
      }
    };

    media.addEventListener("change", syncFromSystem);
    window.addEventListener("storage", syncFromStorage);
    return () => {
      media.removeEventListener("change", syncFromSystem);
      window.removeEventListener("storage", syncFromStorage);
    };
  }, []);

  return null;
}

export function ThemeToggle({ compact = false, className = "" }: ThemeToggleProps) {
  function toggleTheme() {
    const next: ColorTheme = document.documentElement.classList.contains("dark")
      ? "light"
      : "dark";
    persistTheme(next);
  }

  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-label="Switch between light and dark theme"
      title="Switch theme"
      className={`inline-flex h-9 shrink-0 items-center justify-center gap-xs rounded-button border border-border-subtle bg-surface-elevated text-text-muted transition-colors duration-120 ease-out hover:bg-surface-hover hover:text-text-primary focus-visible:ring-2 focus-visible:ring-electric-indigo focus-visible:outline-none ${
        compact ? "w-9 px-0" : "px-sm min-[480px]:px-md"
      } ${className}`}
    >
      <span className="hidden dark:inline-flex">
        <MaterialIcon name="light_mode" size={18} />
      </span>
      <span className="inline-flex dark:hidden">
        <MaterialIcon name="dark_mode" size={18} />
      </span>
      {compact ? null : (
        <>
          <span className="hidden font-label text-label-md dark:inline">Light</span>
          <span className="font-label text-label-md dark:hidden">Dark</span>
        </>
      )}
    </button>
  );
}
