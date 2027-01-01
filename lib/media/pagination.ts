export type GalleryLayout = "grid" | "list";

export const GRID_PAGE_SIZE = 24;
export const LIST_PAGE_SIZE = 40;
export const GALLERY_LAYOUT_KEY = "petastore-gallery-layout";

export function pageSizeForLayout(layout: GalleryLayout) {
  return layout === "list" ? LIST_PAGE_SIZE : GRID_PAGE_SIZE;
}

export function parseGalleryLayout(
  value: string | null | undefined,
): GalleryLayout | null {
  if (value === "list" || value === "grid") {
    return value;
  }
  return null;
}

export function parsePageNumber(value: string | null | undefined) {
  const parsed = Number.parseInt(value ?? "", 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
}

export function totalPagesFor(itemCount: number, pageSize: number) {
  return Math.max(1, Math.ceil(Math.max(0, itemCount) / Math.max(1, pageSize)));
}

export function clampPage(page: number, totalPages: number) {
  return Math.min(Math.max(1, page), Math.max(1, totalPages));
}

export function slicePage<T>(items: T[], page: number, pageSize: number) {
  const start = (clampPage(page, totalPagesFor(items.length, pageSize)) - 1) * pageSize;
  return items.slice(start, start + pageSize);
}

export function pageForItemIndex(index: number, pageSize: number) {
  if (index < 0) {
    return 1;
  }
  return Math.floor(index / Math.max(1, pageSize)) + 1;
}

export function pageWindow(page: number, totalPages: number, radius = 1) {
  const pages = new Set<number>([1, totalPages]);
  for (let next = page - radius; next <= page + radius; next += 1) {
    if (next >= 1 && next <= totalPages) {
      pages.add(next);
    }
  }
  return [...pages].sort((a, b) => a - b);
}

export function formatMediaDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return "Unknown date";
  }
  return date.toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
