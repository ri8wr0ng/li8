import { getAuthUserId } from "@convex-dev/auth/server";
import { markdownToPlainText } from "@inkmark/editor/plain-text";
import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { scheduleNoteEmbedding } from "./embeddings";
import { requireUserId } from "./lib";
import { MAX_VERSIONS, snapshotBeforeEdit } from "./noteSnapshots";
import { makeSearchText, noteRole } from "./notes";

export const list = query({
  args: { noteId: v.id("notes") },
  returns: v.array(
    v.object({
      _id: v.id("noteVersions"),
      at: v.number(),
      title: v.string(),
      preview: v.string(),
    }),
  ),
  handler: async (ctx, { noteId }) => {
    const userId = await getAuthUserId(ctx);
    const note = await ctx.db.get("notes", noteId);
    if (!note) return [];
    const role = await noteRole(ctx, note, userId);
    if (!role) return [];
    const versions = await ctx.db
      .query("noteVersions")
      .withIndex("by_note_at", (q) => q.eq("noteId", noteId))
      .order("desc")
      .take(MAX_VERSIONS);
    return versions.map((ver) => ({
      _id: ver._id,
      at: ver.at,
      title: ver.title,
      preview: markdownToPlainText(ver.body).slice(0, 160),
    }));
  },
});

export const get = query({
  args: { id: v.id("noteVersions") },
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("noteVersions"),
      at: v.number(),
      title: v.string(),
      body: v.string(),
      tags: v.array(v.string()),
    }),
  ),
  handler: async (ctx, { id }) => {
    const userId = await getAuthUserId(ctx);
    const version = await ctx.db.get("noteVersions", id);
    if (!version) return null;
    const note = await ctx.db.get("notes", version.noteId);
    if (!note) return null;
    const role = await noteRole(ctx, note, userId);
    if (!role) return null;
    return {
      _id: version._id,
      at: version.at,
      title: version.title,
      body: version.body,
      tags: version.tags,
    };
  },
});

export const restore = mutation({
  args: { id: v.id("noteVersions") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const userId = await requireUserId(ctx);
    const version = await ctx.db.get("noteVersions", id);
    if (!version) throw new Error("Version not found");
    const note = await ctx.db.get("notes", version.noteId);
    const role = note && (await noteRole(ctx, note, userId));
    if (!note || !role) throw new Error("Note not found");
    if (role === "view") throw new Error("You can only view this note");

    await snapshotBeforeEdit(ctx, note, { title: version.title, body: version.body }, true);
    const now = Date.now();
    await ctx.db.patch("notes", note._id, {
      title: version.title,
      body: version.body,
      tags: version.tags,
      updatedAt: now,
      searchText: makeSearchText(version.title, version.body, version.tags),
    });
    await scheduleNoteEmbedding(ctx, note._id, now);
    return null;
  },
});
