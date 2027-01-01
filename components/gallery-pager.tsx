"use client";

import { useState, type ReactNode } from "react";

import { MaterialIcon } from "@/components/material-icon";
import { clampPage, pageWindow } from "@/lib/media/pagination";

type GalleryPagerProps = {
  page: number;
  totalPages: number;
  totalItems: number;
  pageSize: number;
  onPageChange: (page: number) => void;
};

export function GalleryPager({
  page,
  totalPages,
  totalItems,
  pageSize,
  onPageChange,
}: GalleryPagerProps) {
  const start = totalItems === 0 ? 0 : (page - 1) * pageSize + 1;
  const end = Math.min(totalItems, page * pageSize);
  const pages = pageWindow(page, totalPages);

  return (
    <nav
      aria-label="Gallery pagination"
      className="mb-16 flex flex-col gap-sm rounded-card border border-border-subtle bg-surface-elevated px-md py-sm md:mb-0 md:flex-row md:items-center md:justify-between"
    >
      <p className="font-mono text-mono-sm text-text-muted tabular-nums">
        Showing {start}–{end} of {totalItems}
      </p>
      <div className="flex flex-wrap items-center gap-xs">
        <PagerButton
          label="First page"
          disabled={page <= 1}
          onClick={() => onPageChange(1)}
        >
          First
        </PagerButton>
        <PagerButton
          label="Previous page"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
        >
          <MaterialIcon name="chevron_left" size={16} />
        </PagerButton>
        {pages.map((pageNumber, index) => {
          const previous = pages[index - 1];
          return (
            <span key={pageNumber} className="flex items-center gap-xs">
              {previous && pageNumber - previous > 1 ? (
                <span className="px-1 font-mono text-mono-sm text-text-muted">
                  …
                </span>
              ) : null}
              <PagerButton
                label={`Page ${pageNumber}`}
                active={pageNumber === page}
                onClick={() => onPageChange(pageNumber)}
              >
                {pageNumber}
              </PagerButton>
            </span>
          );
        })}
        <PagerButton
          label="Next page"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
        >
          <MaterialIcon name="chevron_right" size={16} />
        </PagerButton>
        <PagerButton
          label="Last page"
          disabled={page >= totalPages}
          onClick={() => onPageChange(totalPages)}
        >
          End
        </PagerButton>
        <JumpToPage
          key={`${page}-${totalPages}`}
          page={page}
          totalPages={totalPages}
          onPageChange={onPageChange}
        />
      </div>
    </nav>
  );
}

function JumpToPage({
  page,
  totalPages,
  onPageChange,
}: {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}) {
  const [jumpValue, setJumpValue] = useState(String(page));

  function jumpToPage() {
    const parsed = Number.parseInt(jumpValue, 10);
    if (!Number.isFinite(parsed)) {
      setJumpValue(String(page));
      return;
    }
    const nextPage = clampPage(parsed, totalPages);
    onPageChange(nextPage);
    setJumpValue(String(nextPage));
  }

  return (
    <form
      noValidate
      className="ml-xs flex items-center gap-xs"
      onSubmit={(event) => {
        event.preventDefault();
        jumpToPage();
      }}
    >
      <label className="sr-only" htmlFor="gallery-jump-page">
        Jump to page
      </label>
      <input
        id="gallery-jump-page"
        type="number"
        min={1}
        inputMode="numeric"
        value={jumpValue}
        onChange={(event) => setJumpValue(event.target.value)}
        className="h-8 w-16 rounded-input border border-border-subtle bg-canvas px-sm font-mono text-mono-sm text-text-primary tabular-nums focus:border-electric-indigo focus:outline-none"
      />
      <button
        type="submit"
        className="h-8 rounded-button border border-border-subtle px-sm font-label text-label-sm text-text-muted hover:border-electric-indigo hover:text-text-primary"
      >
        Jump
      </button>
    </form>
  );
}

function PagerButton({
  label,
  active = false,
  disabled = false,
  onClick,
  children,
}: {
  label: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-current={active ? "page" : undefined}
      disabled={disabled}
      onClick={onClick}
      className={`inline-flex h-8 min-w-8 items-center justify-center rounded-button px-sm font-label text-label-sm transition-colors duration-120 ease-out disabled:opacity-40 ${
        active
          ? "bg-primary text-on-primary"
          : "border border-border-subtle text-text-muted hover:border-electric-indigo hover:text-text-primary"
      }`}
    >
      {children}
    </button>
  );
}
