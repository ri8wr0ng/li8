import { getAuthUserId } from "@convex-dev/auth/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalMutation, mutation, query } from "./_generated/server";
import { scheduleNoteEmbedding, scheduleSeriesEmbedding } from "./embeddings";
import { requireUserId, TRASH_DAYS } from "./lib";
import { makeSearchText } from "./notes";
import { computeSearchText } from "./series";

const DAY_MS = 24 * 60 * 60 * 1000;
const LIST_LIMIT = 200;
const BATCH_LIMIT = 200;

export const list = query({
  args: {},
  returns: v.array(
    v.object({
      _id: v.id("trash"),
      title: v.string(),
      deletedAt: v.number(),
      kind: v.union(v.literal("note"), v.literal("series")),
      expiresAt: v.number(),
    }),
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (userId === null) return [];
    const rows = await ctx.db
      .query("trash")
      .withIndex("by_user_deletedAt", (q) => q.eq("userId", userId))
      .order("desc")
      .take(LIST_LIMIT);
    return rows.map((row) => ({
      _id: row._id,
      title: row.title,
      deletedAt: row.deletedAt,
      kind: row.item.kind,
      expiresAt: row.deletedAt + TRASH_DAYS * DAY_MS,
    }));
  },
});

export const restore = mutation({
  args: { id: v.id("trash") },
  returns: v.union(
    v.object({ kind: v.literal("note"), id: v.id("notes") }),
    v.object({ kind: v.literal("series"), id: v.id("series") }),
  ),
  handler: async (ctx, { id }) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db.get("trash", id);
    if (!row || row.userId !== userId) throw new Error("Not in Trash");

    if (row.item.kind === "note") {
      const { note, shares } = row.item;
      const newId = await ctx.db.insert("notes", {
        userId,
        title: note.title,
        body: note.body,
        tags: note.tags,
        pinned: note.pinned,
        updatedAt: note.updatedAt,
        ...(note.archived ? { archived: true } : {}),
        searchText: makeSearchText(note.title, note.body, note.tags),
      });
      for (const share of shares) {
        const target = await ctx.db.get("users", share.userId);
        if (!target) continue;
        await ctx.db.insert("noteShares", {
          noteId: newId,
          ownerId: userId,
          userId: share.userId,
          role: share.role,
        });
      }
      await scheduleNoteEmbedding(ctx, newId, Date.now());
      await ctx.db.delete("trash", id);
      return { kind: "note" as const, id: newId };
    }

    const { series, history } = row.item;
    const { labelIds: savedLabelIds, ...seriesFields } = series;
    let validLabelIds: Id<"labels">[] | undefined;
    if (savedLabelIds && savedLabelIds.length > 0) {
      const kept: Id<"labels">[] = [];
      for (const labelId of savedLabelIds) {
        const label = await ctx.db.get("labels", labelId);
        if (label && label.userId === userId) kept.push(labelId);
      }
      if (kept.length > 0) validLabelIds = kept;
    }

    const newId = await ctx.db.insert("series", {
      ...seriesFields,
      userId,
      ...(validLabelIds ? { labelIds: validLabelIds } : {}),
      searchText: computeSearchText(series),
    });

    for (const entry of history) {
      await ctx.db.insert("chapterHistory", {
        userId,
        seriesId: newId,
        chapter: entry.chapter,
        at: entry.at,
        ...(entry.season !== undefined ? { season: entry.season } : {}),
      });
    }

    await scheduleSeriesEmbedding(ctx, newId);
    await ctx.db.delete("trash", id);
    return { kind: "series" as const, id: newId };
  },
});

export const remove = mutation({
  args: { id: v.id("trash") },
  returns: v.null(),
  handler: async (ctx, { id }) => {
    const userId = await requireUserId(ctx);
    const row = await ctx.db.get("trash", id);
    if (!row || row.userId !== userId) throw new Error("Not in Trash");
    await ctx.db.delete("trash", id);
    return null;
  },
});

export const empty = mutation({
  args: {},
  returns: v.number(),
  handler: async (ctx) => {
    const userId = await requireUserId(ctx);
    const rows = await ctx.db
      .query("trash")
      .withIndex("by_user_deletedAt", (q) => q.eq("userId", userId))
      .take(BATCH_LIMIT);
    for (const row of rows) {
      await ctx.db.delete("trash", row._id);
    }
    return rows.length;
  },
});

export const purgeExpired = internalMutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const cutoff = Date.now() - TRASH_DAYS * DAY_MS;
    const expired = await ctx.db
      .query("trash")
      .withIndex("by_deletedAt", (q) => q.lt("deletedAt", cutoff))
      .take(BATCH_LIMIT);
    for (const row of expired) {
      await ctx.db.delete("trash", row._id);
    }
    if (expired.length === BATCH_LIMIT) {
      await ctx.scheduler.runAfter(0, internal.trash.purgeExpired, {});
    }
    return null;
  },
});
