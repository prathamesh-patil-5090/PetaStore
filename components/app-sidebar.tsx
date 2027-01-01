"use client";

import Link from "next/link";
import { useLayoutEffect, useSyncExternalStore } from "react";

import { MaterialIcon } from "@/components/material-icon";
import {
  APP_NAV_GROUPS,
  APP_NAV_ITEMS,
  RAIL_COLLAPSED_KEY,
  type AppNavId,
} from "@/lib/nav";

type AppSidebarProps = {
  active: AppNavId;
  connected: boolean;
  phone?: string | null;
  fingerprint?: string;
  mobileOpen: boolean;
  onMobileOpenChange: (open: boolean) => void;
  viewer?: boolean;
};

const RAIL_EVENT = "petastore-rail";

function subscribeRailCollapsed(onStoreChange: () => void) {
  window.addEventListener("storage", onStoreChange);
  window.addEventListener(RAIL_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStoreChange);
    window.removeEventListener(RAIL_EVENT, onStoreChange);
  };
}

function readRailCollapsed() {
  return window.localStorage.getItem(RAIL_COLLAPSED_KEY) === "1";
}

function writeRailCollapsed(next: boolean) {
  window.localStorage.setItem(RAIL_COLLAPSED_KEY, next ? "1" : "0");
  document.documentElement.setAttribute("data-rail-collapsed", next ? "1" : "0");
  window.dispatchEvent(new Event(RAIL_EVENT));
}

function NavLinks({
  active,
  collapsed,
  onNavigate,
  viewer = false,
}: {
  active: AppNavId;
  collapsed: boolean;
  onNavigate?: () => void;
  viewer?: boolean;
}) {
  const items = viewer
    ? APP_NAV_ITEMS.filter((item) => item.id !== "access-control")
    : APP_NAV_ITEMS;
  return (
    <nav aria-label="Vault sections" className="flex flex-col gap-lg">
      {APP_NAV_GROUPS.map((group) => {
        const groupItems = items.filter((item) => item.group === group.id);
        if (groupItems.length === 0) {
          return null;
        }
        return (
        <div key={group.id} className="flex flex-col gap-xs">
          {collapsed ? (
            <span className="sr-only">{group.label}</span>
          ) : (
            <p className="px-md font-label text-label-sm uppercase tracking-[0.08em] text-text-muted">
              {group.label}
            </p>
          )}
          {groupItems.map((item) => {
            const isActive = active === item.id;
            return (
              <Link
                key={item.id}
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                aria-label={item.label}
                title={item.label}
                onClick={onNavigate}
                className={`relative flex items-center rounded-button text-left transition-colors duration-120 ease-out ${
                  collapsed ? "h-10 w-10 justify-center self-center" : "gap-md px-md py-sm"
                } ${
                  isActive
                    ? "border border-border-subtle bg-surface-hover text-text-primary"
                    : "text-text-muted hover:bg-surface-hover hover:text-text-primary"
                }`}
              >
                {isActive ? (
                  <span
                    className="absolute top-1.5 bottom-1.5 left-0 w-0.5 rounded-full bg-electric-indigo"
                    aria-hidden="true"
                  />
                ) : null}
                <MaterialIcon
                  name={item.icon}
                  filled={isActive}
                  size={18}
                  className={isActive ? "text-electric-indigo" : undefined}
                />
                {collapsed ? (
                  <span className="sr-only">{item.label}</span>
                ) : (
                  <span className="truncate font-label text-label-lg">{item.label}</span>
                )}
              </Link>
            );
          })}
        </div>
        );
      })}
    </nav>
  );
}

export function AppSidebar({
  active,
  connected,
  phone,
  fingerprint = "0x7a2f...c91b",
  mobileOpen,
  onMobileOpenChange,
  viewer = false,
}: AppSidebarProps) {
  const collapsed = useSyncExternalStore(
    subscribeRailCollapsed,
    readRailCollapsed,
    () => false,
  );

  useLayoutEffect(() => {
    try {
      writeRailCollapsed(readRailCollapsed());
    } catch {
      document.documentElement.setAttribute("data-rail-collapsed", "0");
    }
  }, []);

  function updateCollapsed(next: boolean) {
    writeRailCollapsed(next);
  }

  const railWidth = collapsed ? "w-rail-collapsed" : "w-rail-width";

  return (
    <>
      <aside
        className={`vault-rail ${railWidth} sticky top-0 hidden h-screen shrink-0 flex-col justify-between self-start overflow-hidden border-r border-border-subtle bg-surface-elevated md:flex`}
      >
        <div className={`flex flex-col gap-xl ${collapsed ? "items-center px-sm py-lg" : "p-lg"}`}>
          <div
            className={`flex items-center ${collapsed ? "flex-col gap-sm" : "justify-between px-sm pt-xs"}`}
          >
            <Link href="/" className="flex items-center gap-md" aria-label="PetaStore home">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-button bg-primary">
                <MaterialIcon
                  name="enhanced_encryption"
                  filled
                  size={18}
                  className="text-on-primary"
                />
              </div>
              {collapsed ? null : (
                <div className="flex flex-col">
                  <span className="font-title text-title-md leading-none text-text-primary">
                    PetaStore
                  </span>
                  <span className="mt-xs font-mono text-mono-sm text-text-muted">
                    v2.4 · ZK-Vault
                  </span>
                </div>
              )}
            </Link>
            <button
              type="button"
              aria-label={collapsed ? "Expand navigation rail" : "Collapse navigation rail"}
              onClick={() => updateCollapsed(!collapsed)}
              className="inline-flex h-8 w-8 items-center justify-center rounded-button text-text-muted transition-colors duration-120 ease-out hover:bg-surface-hover hover:text-text-primary"
            >
              <MaterialIcon name={collapsed ? "dock_to_right" : "dock_to_left"} size={18} />
            </button>
          </div>

          <NavLinks active={active} collapsed={collapsed} viewer={viewer} />
        </div>

        <div className={`border-t border-border-subtle ${collapsed ? "px-sm py-lg" : "p-lg"}`}>
          {collapsed ? (
            <div className="flex justify-center">
              <span
                className={`h-2 w-2 rounded-full ${connected ? "bg-emerald" : "bg-text-muted"}`}
                aria-label={connected ? "Synced" : "Locked"}
              />
            </div>
          ) : (
            <div className="flex flex-col gap-sm rounded-card border border-border-subtle bg-canvas p-md">
              <div className="flex items-center justify-between gap-sm">
                <span className="font-label text-label-md text-text-muted">Storage</span>
                <span className="inline-flex items-center gap-xs text-emerald">
                  <span
                    className={`h-2 w-2 rounded-full ${connected ? "bg-emerald" : "bg-text-muted"}`}
                    aria-hidden="true"
                  />
                  <span className="font-mono text-mono-sm text-on-emerald-container">
                    {connected ? "Synced" : "Locked"}
                  </span>
                </span>
              </div>
              <p className="font-mono text-mono-sm leading-4 text-text-primary">
                Unlimited (Telegram MTProto)
              </p>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-surface-hover">
                <div
                  className={`h-full rounded-full ${connected ? "w-full bg-emerald" : "w-1/4 bg-text-muted"}`}
                />
              </div>
              <span className="truncate font-mono text-mono-sm text-text-muted tabular-nums">
                {connected ? `${phone ?? "Vault"} · ${fingerprint}` : "Connect Telegram to sync"}
              </span>
            </div>
          )}
        </div>
      </aside>

      {mobileOpen ? (
        <div className="fixed inset-0 z-40 md:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-canvas/70"
            aria-label="Close navigation"
            onClick={() => onMobileOpenChange(false)}
          />
          <aside className="relative flex h-full w-rail-width flex-col justify-between border-r border-border-subtle bg-surface-elevated p-lg">
            <div className="flex flex-col gap-xl">
              <div className="flex items-center justify-between">
                <span className="font-title text-title-md">PetaStore</span>
                <button
                  type="button"
                  aria-label="Close navigation"
                  onClick={() => onMobileOpenChange(false)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-button text-text-muted"
                >
                  <MaterialIcon name="close" size={18} />
                </button>
              </div>
              <NavLinks
                active={active}
                collapsed={false}
                viewer={viewer}
                onNavigate={() => onMobileOpenChange(false)}
              />
            </div>
            <p className="font-mono text-mono-sm text-text-muted">
              {connected ? "Vault synced" : "Vault locked"}
            </p>
          </aside>
        </div>
      ) : null}
    </>
  );
}

export function MobileNavButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      className="inline-flex h-8 w-8 items-center justify-center rounded-button text-text-muted hover:bg-surface-hover hover:text-text-primary md:hidden"
      aria-label="Open navigation"
      onClick={onClick}
    >
      <MaterialIcon name="menu" size={20} />
    </button>
  );
}
