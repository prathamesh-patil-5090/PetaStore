export const TOUCH_HOLD_MS = 400;
export const TOUCH_HOLD_MOVE_PX = 8;

export function isTypingTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

export function toggleSelectedId(selectedIds: Set<string>, id: string) {
  const next = new Set(selectedIds);
  if (next.has(id)) {
    next.delete(id);
  } else {
    next.add(id);
  }
  return next;
}

export function rangeSelectedIds(
  orderedIds: string[],
  fromId: string,
  toId: string,
) {
  const fromIndex = orderedIds.indexOf(fromId);
  const toIndex = orderedIds.indexOf(toId);
  if (fromIndex < 0 || toIndex < 0) {
    return new Set([toId]);
  }
  const start = Math.min(fromIndex, toIndex);
  const end = Math.max(fromIndex, toIndex);
  return new Set(orderedIds.slice(start, end + 1));
}

export function moveSelectedIndex(
  orderedIds: string[],
  currentId: string | null,
  delta: number,
) {
  if (orderedIds.length === 0) {
    return null;
  }
  const currentIndex = currentId ? orderedIds.indexOf(currentId) : -1;
  if (currentIndex < 0) {
    return delta >= 0 ? orderedIds[0] : orderedIds[orderedIds.length - 1];
  }
  const nextIndex = Math.max(
    0,
    Math.min(orderedIds.length - 1, currentIndex + delta),
  );
  return orderedIds[nextIndex] ?? null;
}

export function pruneSelectedIds(
  selectedIds: Set<string>,
  visibleIds: string[],
) {
  const visible = new Set(visibleIds);
  const next = new Set<string>();
  for (const id of selectedIds) {
    if (visible.has(id)) {
      next.add(id);
    }
  }
  return next;
}
