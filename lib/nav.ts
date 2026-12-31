export type VaultViewId =
  | "all-media"
  | "albums"
  | "large-videos"
  | "shared-links";

export type AppNavId = VaultViewId | "access-control";

export type AppNavItem = {
  id: AppNavId;
  label: string;
  icon: string;
  href: string;
  group: "library" | "sharing" | "access";
};

export const APP_NAV_ITEMS: AppNavItem[] = [
  {
    id: "all-media",
    label: "All Media",
    icon: "photo_library",
    href: "/",
    group: "library",
  },
  {
    id: "albums",
    label: "Albums",
    icon: "folder_special",
    href: "/?view=albums",
    group: "library",
  },
  {
    id: "large-videos",
    label: "Large Videos (>2GB)",
    icon: "movie",
    href: "/?view=large-videos",
    group: "library",
  },
  {
    id: "shared-links",
    label: "Shared Links",
    icon: "link",
    href: "/?view=shared-links",
    group: "sharing",
  },
  {
    id: "access-control",
    label: "Access Control",
    icon: "key",
    href: "/settings/access",
    group: "access",
  },
];

export const APP_NAV_GROUPS: Array<{
  id: AppNavItem["group"];
  label: string;
}> = [
  { id: "library", label: "Library" },
  { id: "sharing", label: "Sharing" },
  { id: "access", label: "Access" },
];

export function parseVaultView(value: string | null | undefined): VaultViewId {
  if (
    value === "albums" ||
    value === "large-videos" ||
    value === "shared-links"
  ) {
    return value;
  }
  return "all-media";
}

export const RAIL_COLLAPSED_KEY = "petastore-rail-collapsed";
