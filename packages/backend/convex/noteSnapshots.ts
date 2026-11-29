import type { Doc, Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";

// Saving and deleting note versions, kept apart from noteVersions.ts so notes.ts can use them
// without an import cycle.

export const VERSION_GAP_MS = 10 * 60 * 1000;
export const MAX_VERSIONS = 50;

/** Delete every saved version of a note (it's being deleted or moved to Trash). */
export async function deleteVersions(ctx: MutationCtx, noteId: Id<"notes">) {
  for await (const version of ctx.db
    .query("noteVersions")
    .withIndex("by_note_at", (q) => q.eq("noteId", noteId))) {
    await ctx.db.delete("noteVersions", version._id);
  }
}

/**
 * Save a restore point before an edit, unless nothing in title/body changed, the note is empty,
 * or the newest version (or the note itself) is less than VERSION_GAP_MS old (unless forced).
 */
export async function snapshotBeforeEdit(
  ctx: MutationCtx,
  note: Doc<"notes">,
  next: { title?: string; body?: string },
  force?: boolean,
) {
  const nextTitle = next.title ?? note.title;
  const nextBody = next.body ?? note.body;
  if (nextTitle === note.title && nextBody === note.body) return;
  if (!note.title.trim() && !note.body.trim()) return;

  if (!force) {
    const latest = await ctx.db
      .query("noteVersions")
      .withIndex("by_note_at", (q) => q.eq("noteId", note._id))
      .order("desc")
      .first();
    // Measured from when the newest version was saved, or from the note's creation if it has
    // none, so a new note's first session saves nothing and a session that starts after a long
    // pause saves exactly one version.
    const since = latest?._creationTime ?? note._creationTime;
    if (Date.now() - since < VERSION_GAP_MS) return;
  }

  await ctx.db.insert("noteVersions", {
    noteId: note._id,
    title: note.title,
    body: note.body,
    tags: note.tags,
    at: note.updatedAt,
  });

  const versions = await ctx.db
    .query("noteVersions")
    .withIndex("by_note_at", (q) => q.eq("noteId", note._id))
    .order("asc")
    .take(MAX_VERSIONS + 50);
  if (versions.length > MAX_VERSIONS) {
    for (const old of versions.slice(0, versions.length - MAX_VERSIONS)) {
      await ctx.db.delete("noteVersions", old._id);
    }
  }
}
