"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import type { RefObject } from "react";

import { MaterialIcon } from "@/components/material-icon";
import { ThemeToggle } from "@/components/theme-toggle";
import { parseVaultView, type AppNavId } from "@/lib/nav";

export type VisibilityFilter = "all" | "aes-256" | "tg-public";

type MobileVaultHeaderProps = {
  query: string;
  filter: VisibilityFilter;
  searchRef: RefObject<HTMLInputElement | null>;
  onQueryChange: (query: string) => void;
  onFilterChange: (filter: VisibilityFilter) => void;
  onLockVault: () => void;
  onConnect?: () => void;
  connected: boolean;
  readOnly?: boolean;
};

type MobileBottomNavProps = {
  active?: AppNavId;
  viewer?: boolean;
};

const FILTERS: Array<[VisibilityFilter, string]> = [
  ["all", "All"],
  ["aes-256", "AES-256"],
  ["tg-public", "TG Public"],
];

export function MobileVaultHeader({
  query,
  filter,
  searchRef,
  onQueryChange,
  onFilterChange,
  onLockVault,
  onConnect,
  connected,
  readOnly = false,
}: MobileVaultHeaderProps) {
  return (
    <header className="sticky top-0 z-30 border-b border-border-subtle bg-canvas/95 px-lg pt-[max(12px,env(safe-area-inset-top))] pb-md backdrop-blur-md md:hidden">
      <div className="flex items-center justify-between gap-md">
        <div className="flex min-w-0 items-center gap-md">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-button bg-primary">
            <MaterialIcon
              name="enhanced_encryption"
              filled
              size={18}
              className="text-on-primary"
            />
          </div>
          <div className="min-w-0">
            <p className="font-title text-title-md leading-none text-text-primary">
              PetaStore
            </p>
            <span className="mt-xs inline-flex items-center gap-xs rounded-full bg-emerald-container px-sm py-0.5 font-mono text-[11px] leading-none whitespace-nowrap text-on-emerald-container">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-emerald" aria-hidden="true" />
              MTProto · Unlimited
            </span>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-sm">
          <ThemeToggle compact />
          {!connected && !readOnly && onConnect ? (
            <button
              type="button"
              onClick={onConnect}
              aria-label="Connect Telegram"
              className="inline-flex h-9 w-9 items-center justify-center rounded-button bg-primary text-on-primary"
            >
              <MaterialIcon name="login" size={16} />
            </button>
          ) : null}
          <button
            type="button"
            onClick={onLockVault}
            aria-label="Lock Vault"
            className="inline-flex h-9 items-center gap-xs rounded-button bg-error px-sm font-label text-label-md text-on-error min-[390px]:px-md"
          >
            <MaterialIcon name="lock" size={16} />
            Lock
          </button>
        </div>
      </div>

      <form
        role="search"
        className="relative mt-md"
        onSubmit={(event) => event.preventDefault()}
      >
        <MaterialIcon
          name="search"
          size={18}
          className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-text-muted"
        />
        <input
          ref={searchRef}
          id="vault-search-mobile"
          type="search"
          value={query}
          onChange={(event) => onQueryChange(event.target.value)}
          aria-label="Search encrypted media, tags, or shard hashes"
          placeholder="Search files, #tags, or 0x hash..."
          className="w-full rounded-input border border-border-subtle bg-surface-elevated py-sm pr-md pl-10 text-body-md text-text-primary placeholder:text-text-muted focus:border-electric-indigo focus:ring-1 focus:ring-electric-indigo focus:outline-none"
        />
      </form>

      <div
        role="group"
        aria-label="Visibility filter"
        className="mt-sm flex items-center gap-sm overflow-x-auto pb-xs"
      >
        {FILTERS.map(([value, label]) => {
          const active = filter === value;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={active}
              onClick={() => onFilterChange(value)}
              className={`shrink-0 rounded-full px-md py-1.5 font-label text-label-md ${
                active
                  ? "bg-primary text-on-primary"
                  : "border border-border-subtle bg-surface-elevated text-text-muted"
              }`}
            >
              {label}
            </button>
          );
        })}
      </div>
    </header>
  );
}

export function MobileBottomNav({
  active,
  viewer = false,
}: MobileBottomNavProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const view = parseVaultView(searchParams.get("view"));
  const resolvedActive =
    active ??
    (pathname.startsWith("/settings/access") ? "access-control" : view);

  const items: Array<{
    id: AppNavId;
    href: string;
    icon: string;
    label: string;
  }> = [
    { id: "all-media", href: "/", icon: "photo_library", label: "Media" },
    { id: "albums", href: "/?view=albums", icon: "folder_special", label: "Albums" },
    { id: "large-videos", href: "/?view=large-videos", icon: "movie", label: "Videos" },
    ...(viewer
      ? []
      : [
          {
            id: "access-control" as const,
            href: "/settings/access",
            icon: "key",
            label: "Access",
          },
        ]),
  ];

  return (
    <nav
      aria-label="Mobile vault sections"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-border-subtle bg-surface-elevated/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
    >
      <div
        className={`grid h-16 ${viewer ? "grid-cols-3" : "grid-cols-4"}`}
      >
        {items.map((item) => {
          const isActive = resolvedActive === item.id;
          return (
            <Link
              key={item.id}
              href={item.href}
              aria-current={isActive ? "page" : undefined}
              className={`flex flex-col items-center justify-center gap-0.5 ${
                isActive ? "text-electric-indigo" : "text-text-muted"
              }`}
            >
              <MaterialIcon name={item.icon} filled={isActive} size={22} />
              <span className="max-w-full truncate px-0.5 font-label text-[11px] leading-none">
                {item.label}
              </span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

export function MobileUploadFab({
  onClick,
  lifted = false,
}: {
  onClick: () => void;
  lifted?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`fixed right-lg z-40 inline-flex h-12 items-center gap-sm rounded-full bg-primary px-lg text-on-primary shadow-lg md:hidden ${
        lifted
          ? "bottom-[calc(9.75rem+env(safe-area-inset-bottom))]"
          : "bottom-[calc(5.25rem+env(safe-area-inset-bottom))]"
      }`}
    >
      <MaterialIcon name="add" size={20} />
      <span className="font-label text-label-lg">Upload</span>
    </button>
  );
}
