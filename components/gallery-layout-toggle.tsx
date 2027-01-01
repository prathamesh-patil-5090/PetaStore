"use client";

import { MaterialIcon } from "@/components/material-icon";
import type { GalleryLayout } from "@/lib/media/pagination";

type GalleryLayoutToggleProps = {
  layout: GalleryLayout;
  onChange: (layout: GalleryLayout) => void;
};

export function GalleryLayoutToggle({
  layout,
  onChange,
}: GalleryLayoutToggleProps) {
  return (
    <div
      role="group"
      aria-label="Gallery layout"
      className="flex items-center gap-xs rounded-full border border-border-subtle bg-surface-elevated p-0.5"
    >
      {(
        [
          ["grid", "grid_view", "Grid view"],
          ["list", "view_list", "List view"],
        ] as const
      ).map(([value, icon, label]) => {
        const active = layout === value;
        return (
          <button
            key={value}
            type="button"
            aria-pressed={active}
            aria-label={label}
            onClick={() => onChange(value)}
            className={`inline-flex h-8 w-8 items-center justify-center rounded-full transition-colors duration-120 ease-out ${
              active
                ? "bg-primary text-on-primary"
                : "text-text-muted hover:bg-surface-hover hover:text-text-primary"
            }`}
          >
            <MaterialIcon name={icon} size={18} />
          </button>
        );
      })}
    </div>
  );
}
