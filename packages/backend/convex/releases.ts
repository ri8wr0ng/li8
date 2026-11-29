import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { vSeriesKind, type SeriesKind } from "./validators";

export { newCount } from "./releaseCount";

const linkedSeriesValidator = v.object({
  _id: v.id("series"),
  anilistId: v.optional(v.number()),
  tvmazeId: v.optional(v.number()),
  kind: vSeriesKind,
  season: v.optional(v.number()),
});

export const linkedPage = internalQuery({
  args: { cursor: v.union(v.string(), v.null()) },
  returns: v.object({
    page: v.array(linkedSeriesValidator),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const result = await ctx.db.query("series").paginate({ numItems: 100, cursor: args.cursor });
    const page = result.page.flatMap((row) =>
      row.anilistId !== undefined || row.tvmazeId !== undefined
        ? [
            {
              _id: row._id,
              ...(row.anilistId !== undefined ? { anilistId: row.anilistId } : {}),
              ...(row.tvmazeId !== undefined ? { tvmazeId: row.tvmazeId } : {}),
              kind: row.kind,
              ...(row.season !== undefined ? { season: row.season } : {}),
            },
          ]
        : [],
    );
    return { page, isDone: result.isDone, continueCursor: result.continueCursor };
  },
});

const updateValidator = v.object({
  id: v.id("series"),
  releasedChapter: v.optional(v.number()),
  releasedSeason: v.optional(v.number()),
});

export const save = internalMutation({
  args: { updates: v.array(updateValidator) },
  returns: v.null(),
  handler: async (ctx, args) => {
    for (const update of args.updates) {
      const row = await ctx.db.get("series", update.id);
      if (!row) continue;
      const patch: { releasedChapter?: number; releasedSeason?: number } = {};
      if (update.releasedChapter !== undefined && update.releasedChapter !== row.releasedChapter) {
        patch.releasedChapter = update.releasedChapter;
      }
      if (update.releasedSeason !== undefined && update.releasedSeason !== row.releasedSeason) {
        patch.releasedSeason = update.releasedSeason;
      }
      if (Object.keys(patch).length > 0) await ctx.db.patch("series", update.id, patch);
    }
    return null;
  },
});

type LinkedSeries = {
  _id: Id<"series">;
  anilistId?: number;
  tvmazeId?: number;
  kind: SeriesKind;
  season?: number;
};

type PageResult = { page: LinkedSeries[]; isDone: boolean; continueCursor: string };
type Update = { id: Id<"series">; releasedChapter?: number; releasedSeason?: number };

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

const ANILIST_QUERY =
  "query($ids:[Int]){ Page(perPage:50){ media(id_in:$ids){ id type episodes chapters status nextAiringEpisode{ episode } } } }";

async function checkAniList(rows: LinkedSeries[], updates: Map<Id<"series">, Update>) {
  const ids = [...new Set(rows.flatMap((row) => row.anilistId ?? []))];
  for (let i = 0; i < ids.length; i += 50) {
    const chunk = ids.slice(i, i + 50);
    try {
      const response = await fetch("https://graphql.anilist.co", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ query: ANILIST_QUERY, variables: { ids: chunk } }),
      });
      if (!response.ok) throw new Error(`AniList returned HTTP ${response.status}`);
      const json: unknown = await response.json();
      if (!isObject(json) || !isObject(json.data) || !isObject(json.data.Page)) {
        throw new Error("AniList response has an invalid shape");
      }
      const media = json.data.Page.media;
      if (!Array.isArray(media)) throw new Error("AniList response has no media list");
      const byId = new Map<number, Record<string, unknown>>();
      for (const item of media) {
        if (!isObject(item)) continue;
        const itemId = finiteNumber(item.id);
        if (itemId !== undefined) byId.set(itemId, item);
      }
      for (const row of rows) {
        if (row.anilistId === undefined || !chunk.includes(row.anilistId)) continue;
        const id = row.anilistId;
        const mediaRow = byId.get(id);
        if (!mediaRow) continue;
        let releasedChapter: number | undefined;
        if (mediaRow.type === "ANIME") {
          const airing = isObject(mediaRow.nextAiringEpisode)
            ? finiteNumber(mediaRow.nextAiringEpisode.episode)
            : undefined;
          releasedChapter = airing !== undefined ? airing - 1 : finiteNumber(mediaRow.episodes);
        } else if (mediaRow.type === "MANGA") {
          releasedChapter = finiteNumber(mediaRow.chapters);
        }
        if (releasedChapter !== undefined) {
          const update = updates.get(row._id) ?? { id: row._id };
          update.releasedChapter = releasedChapter;
          updates.set(row._id, update);
        }
      }
    } catch (error) {
      console.warn("Skipping AniList release chunk", chunk, error);
    }
  }
}

const delay = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function checkTvmaze(rows: LinkedSeries[], updates: Map<Id<"series">, Update>) {
  let requested = 0;
  for (const row of rows) {
    if (row.tvmazeId === undefined) continue;
    if (requested > 0) await delay(600);
    requested++;
    try {
      const response = await fetch(
        `https://api.tvmaze.com/shows/${row.tvmazeId}?embed=previousepisode`,
        { headers: { Accept: "application/json" } },
      );
      if (!response.ok) throw new Error(`TVmaze returned HTTP ${response.status}`);
      const json: unknown = await response.json();
      if (
        !isObject(json) ||
        !isObject(json._embedded) ||
        !isObject(json._embedded.previousepisode)
      ) {
        throw new Error("TVmaze response has no previous episode");
      }
      const episode = json._embedded.previousepisode;
      const season = finiteNumber(episode.season);
      const number = finiteNumber(episode.number);
      if (season === undefined || number === undefined)
        throw new Error("TVmaze episode is invalid");
      updates.set(row._id, { id: row._id, releasedSeason: season, releasedChapter: number });
    } catch (error) {
      console.warn(`Skipping TVmaze show ${row.tvmazeId}`, error);
    }
  }
}

export const checkAll = internalAction({
  args: { cursor: v.optional(v.union(v.string(), v.null())) },
  returns: v.null(),
  handler: async (ctx, args) => {
    const result: PageResult = await ctx.runQuery(internal.releases.linkedPage, {
      cursor: args.cursor ?? null,
    });
    const updates = new Map<Id<"series">, Update>();
    await checkAniList(result.page, updates);
    await checkTvmaze(result.page, updates);
    await ctx.runMutation(internal.releases.save, { updates: [...updates.values()] });
    if (!result.isDone) {
      await ctx.scheduler.runAfter(0, internal.releases.checkAll, {
        cursor: result.continueCursor,
      });
    }
    return null;
  },
});
