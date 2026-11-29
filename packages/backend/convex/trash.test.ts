/// <reference types="vite/client" />
import { registerCore, sessionIdentity } from "@convex-dev/auth/test";
import { convexTest } from "convex-test";
import { expect, test } from "vitest";
import { api, components, internal } from "./_generated/api";
import schema from "./schema";
import { TRASH_DAYS } from "./lib";

const modules = import.meta.glob("./**/*.ts");

async function signIn(t: ReturnType<typeof convexTest>, name: string, email: string) {
  const userId = await t.run((ctx) => ctx.db.insert("users", { name, email }));
  const tokens = await t.mutation(components.auth.public._internal_dangerous_signIn, {
    userId,
    claims: { method: "google", profile: {} },
    componentPath: "authGoogle",
    accessTokenTtlSeconds: 60,
    refreshInactivityTimeoutSeconds: 3600,
    sessionMaxLifetimeSeconds: 3600,
  });
  return { userId, as: t.withIdentity(sessionIdentity(tokens)) };
}

async function setup() {
  const t = convexTest(schema, modules);
  registerCore(t);
  const owner = await signIn(t, "Owner", "owner@example.com");
  const friend = await signIn(t, "Friend", "friend@example.com");
  const stranger = await signIn(t, "Stranger", "stranger@example.com");
  return { t, owner, friend, stranger };
}

test("deleting a note moves it to trash, and restoring brings back content and shares", async () => {
  const { owner, friend } = await setup();
  const noteId = await owner.as.mutation(api.notes.create, {
    title: "Plan",
    body: "secret body",
  });
  await owner.as.mutation(api.notes.update, {
    id: noteId,
    tags: ["work", "ideas"],
  });
  await owner.as.mutation(api.notes.share, {
    id: noteId,
    email: "friend@example.com",
    role: "view",
  });

  const trashId = await owner.as.mutation(api.notes.remove, { id: noteId });
  expect(await owner.as.query(api.notes.get, { id: noteId })).toBeNull();
  expect(await friend.as.query(api.notes.get, { id: noteId })).toBeNull();

  const items = await owner.as.query(api.trash.list, {});
  expect(items).toHaveLength(1);
  expect(items[0]).toMatchObject({
    _id: trashId,
    title: "Plan",
    kind: "note",
  });

  const restored = await owner.as.mutation(api.trash.restore, { id: trashId });
  expect(restored.kind).toBe("note");
  if (restored.kind !== "note") throw new Error("Expected note");

  expect(await owner.as.query(api.trash.list, {})).toEqual([]);

  const restoredNote = await owner.as.query(api.notes.get, { id: restored.id });
  expect(restoredNote).toMatchObject({
    title: "Plan",
    body: "secret body",
    tags: ["work", "ideas"],
  });

  const friendView = await friend.as.query(api.notes.get, { id: restored.id });
  expect(friendView?.body).toBe("secret body");
});

test("strangers cannot list, restore, or remove another user's trash item", async () => {
  const { owner, stranger } = await setup();
  const noteId = await owner.as.mutation(api.notes.create, {
    title: "Private",
    body: "hidden",
  });
  const trashId = await owner.as.mutation(api.notes.remove, { id: noteId });

  expect(await stranger.as.query(api.trash.list, {})).toEqual([]);
  await expect(stranger.as.mutation(api.trash.restore, { id: trashId })).rejects.toThrow(
    /Not in Trash/,
  );
  await expect(stranger.as.mutation(api.trash.remove, { id: trashId })).rejects.toThrow(
    /Not in Trash/,
  );

  // Owner still has the item in trash.
  expect(await owner.as.query(api.trash.list, {})).toHaveLength(1);
});

test("deleting and restoring a series preserves chapter history", async () => {
  const { owner } = await setup();
  const seriesId = await owner.as.mutation(api.series.create, {
    title: "Solo Leveling",
    kind: "manhwa",
    chapter: 10,
  });
  await owner.as.mutation(api.series.nextSeason, { id: seriesId });
  await owner.as.mutation(api.series.setChapter, { id: seriesId, chapter: 25 });

  const trashId = await owner.as.mutation(api.series.remove, { id: seriesId });
  expect(await owner.as.query(api.series.get, { id: seriesId })).toBeNull();

  const items = await owner.as.query(api.trash.list, {});
  expect(items).toHaveLength(1);
  expect(items[0]?.kind).toBe("series");

  const restored = await owner.as.mutation(api.trash.restore, { id: trashId });
  expect(restored.kind).toBe("series");
  if (restored.kind !== "series") throw new Error("Expected series");

  const restoredSeries = await owner.as.query(api.series.get, { id: restored.id });
  expect(restoredSeries).toMatchObject({
    title: "Solo Leveling",
    chapter: 25,
    season: 2,
  });

  const history = await owner.as.query(api.series.history, { seriesId: restored.id });
  expect(history.length).toBeGreaterThanOrEqual(2);
  expect(history.some((h) => h.chapter === 25 && h.season === 2)).toBe(true);
  expect(history.some((h) => h.chapter === 10)).toBe(true);
});

test("purgeExpired removes rows older than 30 days and keeps newer ones", async () => {
  const { t, owner } = await setup();
  const now = Date.now();
  const dayMs = 24 * 60 * 60 * 1000;

  const oldId = await t.run((ctx) =>
    ctx.db.insert("trash", {
      userId: owner.userId,
      title: "Expired Note",
      deletedAt: now - (TRASH_DAYS + 1) * dayMs,
      item: {
        kind: "note",
        note: {
          title: "Expired Note",
          body: "old",
          tags: [],
          pinned: false,
          updatedAt: now - (TRASH_DAYS + 1) * dayMs,
        },
        shares: [],
      },
    }),
  );

  const freshId = await t.run((ctx) =>
    ctx.db.insert("trash", {
      userId: owner.userId,
      title: "Fresh Note",
      deletedAt: now - (TRASH_DAYS - 5) * dayMs,
      item: {
        kind: "note",
        note: {
          title: "Fresh Note",
          body: "new",
          tags: [],
          pinned: false,
          updatedAt: now - (TRASH_DAYS - 5) * dayMs,
        },
        shares: [],
      },
    }),
  );

  await t.mutation(internal.trash.purgeExpired, {});

  const remaining = await owner.as.query(api.trash.list, {});
  expect(remaining.map((r) => r._id)).toEqual([freshId]);
  expect(await t.run((ctx) => ctx.db.get("trash", oldId))).toBeNull();
});
