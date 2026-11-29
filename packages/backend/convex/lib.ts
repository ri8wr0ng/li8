import { getAuthUserId } from "@convex-dev/auth/server";
import type { QueryCtx } from "./_generated/server";

export async function requireUserId(ctx: QueryCtx) {
  const userId = await getAuthUserId(ctx);
  if (userId === null) throw new Error("Not signed in");
  return userId;
}

/** Deleted notes and series stay in Trash this many days. */
export const TRASH_DAYS = 30;
/** Newest chapter history entries kept with a series in Trash. */
export const TRASH_HISTORY_CAP = 2000;

/** Trim, drop empties and case-insensitive duplicates. */
export function cleanList(values: string[]) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const value = raw.trim();
    const key = value.toLowerCase();
    if (value && !seen.has(key)) {
      seen.add(key);
      out.push(value);
    }
  }
  return out;
}
