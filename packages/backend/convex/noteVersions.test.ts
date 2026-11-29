/// <reference types="vite/client" />
import { registerCore, sessionIdentity } from "@convex-dev/auth/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, expect, setSystemTime, test } from "vitest";
import { api, components } from "./_generated/api";
import { MAX_VERSIONS, VERSION_GAP_MS } from "./noteSnapshots";
import schema from "./schema";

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

const START = new Date("2026-11-14T12:00:00Z").getTime();
/** Late enough that the note made at START is past its first editing session. */
const EDIT = START + VERSION_GAP_MS;

async function setup() {
  const t = convexTest(schema, modules);
  registerCore(t);
  const owner = await signIn(t, "Owner", "owner@example.com");
  const friend = await signIn(t, "Friend", "friend@example.com");
  const stranger = await signIn(t, "Stranger", "stranger@example.com");
  const id = await owner.as.mutation(api.notes.create, { title: "Plan", body: "v1" });
  return { t, owner, friend, stranger, id };
}

beforeEach(() => {
  // Only the clock is faked, so convex-test's timers still run.
  setSystemTime(START);
});

afterEach(() => setSystemTime());

test("edits within 10 minutes of the last version save nothing; a later edit saves the previous text once", async () => {
  const { owner, id } = await setup();

  // The note is older than VERSION_GAP_MS, so the first edit saves "v1".
  setSystemTime(EDIT + 60_000);
  await owner.as.mutation(api.notes.update, { id, body: "v2" });
  let versions = await owner.as.query(api.noteVersions.list, { noteId: id });
  expect(versions.map((v) => v.preview)).toEqual(["v1"]);

  // Within 10 minutes of that version: nothing new.
  setSystemTime(EDIT + 5 * 60_000);
  await owner.as.mutation(api.notes.update, { id, body: "v3" });
  versions = await owner.as.query(api.noteVersions.list, { noteId: id });
  expect(versions).toHaveLength(1);

  // After a pause, the first edit saves "v3" and the next keystroke saves nothing more.
  setSystemTime(EDIT + 60_000 + VERSION_GAP_MS + 1000);
  await owner.as.mutation(api.notes.update, { id, body: "v4" });
  setSystemTime(EDIT + 60_000 + VERSION_GAP_MS + 2000);
  await owner.as.mutation(api.notes.update, { id, body: "v5" });
  versions = await owner.as.query(api.noteVersions.list, { noteId: id });
  expect(versions.map((v) => v.preview)).toEqual(["v3", "v1"]);
});

test("typing a brand-new note saves no versions in its first session", async () => {
  const { owner, id } = await setup();
  setSystemTime(START + 1000);
  await owner.as.mutation(api.notes.update, { id, body: "v" });
  setSystemTime(START + 2000);
  await owner.as.mutation(api.notes.update, { id, body: "v2" });
  expect(await owner.as.query(api.noteVersions.list, { noteId: id })).toEqual([]);
});

test("restore brings back the old body and saves the pre-restore text as a version", async () => {
  const { owner, id } = await setup();

  setSystemTime(EDIT + 60_000);
  await owner.as.mutation(api.notes.update, { id, body: "edited body" });

  const [v1] = await owner.as.query(api.noteVersions.list, { noteId: id });
  expect(v1.preview).toBe("v1");

  await owner.as.mutation(api.noteVersions.restore, { id: v1._id });

  const note = await owner.as.query(api.notes.get, { id });
  expect(note?.body).toBe("v1");

  const versions = await owner.as.query(api.noteVersions.list, { noteId: id });
  expect(versions).toHaveLength(2);
  expect(versions[0].preview).toBe("edited body");
  const full = await owner.as.query(api.noteVersions.get, { id: versions[0]._id });
  expect(full?.body).toBe("edited body");
});

test("view-only share can list and get but cannot restore; stranger gets [] / null and cannot restore", async () => {
  const { owner, friend, stranger, id } = await setup();
  await owner.as.mutation(api.notes.share, { id, email: "friend@example.com", role: "view" });

  setSystemTime(EDIT + 60_000);
  await owner.as.mutation(api.notes.update, { id, body: "v2" });

  const friendVersions = await friend.as.query(api.noteVersions.list, { noteId: id });
  expect(friendVersions).toHaveLength(1);
  const versionId = friendVersions[0]._id;
  expect((await friend.as.query(api.noteVersions.get, { id: versionId }))?.body).toBe("v1");
  await expect(friend.as.mutation(api.noteVersions.restore, { id: versionId })).rejects.toThrow(
    /only view/,
  );

  expect(await stranger.as.query(api.noteVersions.list, { noteId: id })).toEqual([]);
  expect(await stranger.as.query(api.noteVersions.get, { id: versionId })).toBeNull();
  await expect(stranger.as.mutation(api.noteVersions.restore, { id: versionId })).rejects.toThrow();
});

test("more than 50 versions get trimmed to 50", async () => {
  const { owner, id } = await setup();

  const totalEdits = MAX_VERSIONS + 5;
  for (let i = 1; i <= totalEdits; i++) {
    setSystemTime(START + i * (VERSION_GAP_MS + 1000));
    await owner.as.mutation(api.notes.update, { id, body: `body ${i}` });
  }

  const versions = await owner.as.query(api.noteVersions.list, { noteId: id });
  expect(versions).toHaveLength(MAX_VERSIONS);
  expect(versions[0].preview).toBe(`body ${totalEdits - 1}`);
  expect(versions[MAX_VERSIONS - 1].preview).toBe(`body ${totalEdits - MAX_VERSIONS}`);
});
