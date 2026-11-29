/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import { newCount } from "./releaseCount";
import schema from "./schema";

const modules = import.meta.glob("./**/*.ts");

function setup() {
  return convexTest(schema, modules);
}

async function addSeries(
  t: ReturnType<typeof setup>,
  fields: { anilistId?: number; tvmazeId?: number; kind?: "anime" | "tv" },
) {
  return await t.run((ctx) =>
    (async () => {
      const userId = await ctx.db.insert("users", { name: "Test" });
      return await ctx.db.insert("series", {
        userId,
        title: "Example",
        altNames: [],
        kind: fields.kind ?? "anime",
        status: "reading",
        chapter: 4,
        description: "",
        genres: [],
        lastReadAt: 10,
        updatedAt: 20,
        ...(fields.anilistId !== undefined ? { anilistId: fields.anilistId } : {}),
        ...(fields.tvmazeId !== undefined ? { tvmazeId: fields.tvmazeId } : {}),
      });
    })(),
  );
}

test("newCount counts unreached releases and handles season changes", () => {
  expect(newCount({ chapter: 8, releasedChapter: 11 })).toBe(3);
  expect(newCount({ chapter: 8.7, releasedChapter: 11.2 })).toBe(3);
  expect(newCount({ chapter: 12, releasedChapter: 11 })).toBe(0);
  expect(newCount({ chapter: 3, releasedChapter: 5, season: 1, releasedSeason: 2 })).toBe(5);
  expect(newCount({ chapter: 3, releasedChapter: 5, season: 2, releasedSeason: 1 })).toBe(0);
  expect(newCount({ chapter: 3 })).toBe(0);
});

test("save updates release fields without changing updatedAt", async () => {
  const t = setup();
  const id = await addSeries(t, { anilistId: 1 });
  await t.mutation(internal.releases.save, {
    updates: [{ id, releasedChapter: 9, releasedSeason: 2 }],
  });
  const saved = await t.run((ctx) => ctx.db.get(id));
  expect(saved?.releasedChapter).toBe(9);
  expect(saved?.releasedSeason).toBe(2);
  expect(saved?.updatedAt).toBe(20);
});

test("checkAll records AniList and TVmaze releases and skips a failed show", async () => {
  const t = setup();
  const animeId = await addSeries(t, { anilistId: 123, kind: "anime" });
  const tvId = await addSeries(t, { tvmazeId: 456, kind: "tv" });
  const failedTvId = await addSeries(t, { tvmazeId: 789, kind: "tv" });
  const originalFetch = globalThis.fetch;
  const fetchMock = vi.fn((input: URL | RequestInfo) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    if (url === "https://graphql.anilist.co") {
      return Promise.resolve(
        Response.json({
          data: {
            Page: {
              media: [
                {
                  id: 123,
                  type: "ANIME",
                  episodes: 24,
                  chapters: null,
                  status: "RELEASING",
                  nextAiringEpisode: { episode: 15 },
                },
              ],
            },
          },
        }),
      );
    }
    if (url.includes("/shows/456?")) {
      return Promise.resolve(
        Response.json({ _embedded: { previousepisode: { season: 3, number: 6 } } }),
      );
    }
    return Promise.reject(new Error("TVmaze unavailable"));
  });
  Object.defineProperty(globalThis, "fetch", {
    configurable: true,
    writable: true,
    value: fetchMock,
  });
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  try {
    const action = t.action(internal.releases.checkAll, {});
    await action;
    const [anime, tv, failedTv] = await t.run((ctx) =>
      Promise.all([ctx.db.get(animeId), ctx.db.get(tvId), ctx.db.get(failedTvId)]),
    );
    expect(anime?.releasedChapter).toBe(14);
    expect(tv?.releasedChapter).toBe(6);
    expect(tv?.releasedSeason).toBe(3);
    expect(failedTv?.releasedChapter).toBeUndefined();
    expect(warn).toHaveBeenCalled();
  } finally {
    Object.defineProperty(globalThis, "fetch", {
      configurable: true,
      writable: true,
      value: originalFetch,
    });
    warn.mockRestore();
  }
});
