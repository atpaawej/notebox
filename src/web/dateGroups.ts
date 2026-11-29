import type { NoteSummary } from "../shared/schemas.js";

export type DateGroup = {
  label: "Today" | "Previous 7 Days" | "Previous 30 Days" | "Earlier";
  notes: NoteSummary[];
};

export type GroupedNotes = {
  pinned: NoteSummary[];
  groups: DateGroup[];
};

const DAY_MS = 24 * 60 * 60 * 1000;

export function groupNotesByDate(
  notes: NoteSummary[],
  options?: { includePinned?: boolean; now?: Date },
): GroupedNotes {
  const includePinned = options?.includePinned ?? true;
  const now = options?.now ?? new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const sevenDaysAgo = startOfToday - 7 * DAY_MS;
  const thirtyDaysAgo = startOfToday - 30 * DAY_MS;

  const pinned: NoteSummary[] = [];
  const today: NoteSummary[] = [];
  const prev7: NoteSummary[] = [];
  const prev30: NoteSummary[] = [];
  const earlier: NoteSummary[] = [];

  for (const note of notes) {
    if (includePinned && note.pinned) {
      pinned.push(note);
      continue;
    }

    const updatedMs = new Date(note.updatedAt).getTime();
    if (Number.isNaN(updatedMs) || updatedMs < thirtyDaysAgo) {
      earlier.push(note);
    } else if (updatedMs >= startOfToday) {
      today.push(note);
    } else if (updatedMs >= sevenDaysAgo) {
      prev7.push(note);
    } else {
      prev30.push(note);
    }
  }

  const groups: DateGroup[] = [];
  if (today.length > 0) {
    groups.push({ label: "Today", notes: today });
  }
  if (prev7.length > 0) {
    groups.push({ label: "Previous 7 Days", notes: prev7 });
  }
  if (prev30.length > 0) {
    groups.push({ label: "Previous 30 Days", notes: prev30 });
  }
  if (earlier.length > 0) {
    groups.push({ label: "Earlier", notes: earlier });
  }

  return { pinned, groups };
}
