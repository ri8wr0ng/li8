import type { ConvexReactClient } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { strToU8, zipSync } from "fflate";
import { api } from "@inkmark/backend/convex/_generated/api";
import type { Doc } from "@inkmark/backend/convex/_generated/dataModel";

const PAGE_SIZE = 200;

/**
 * Lowercase slug for a note title: runs of anything but letters and digits (any script) become "-", trimmed, max 60
 * chars, "untitled" when empty. Pass a `used` set to dedupe: collisions get "-2",
 * "-3", … appended while staying within 60 chars.
 */
export function slugify(title: string, used?: Set<string>): string {
  const base =
    title
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60)
      .replace(/-+$/g, "") || "untitled";
  if (!used) return base;
  let candidate = base;
  for (let n = 2; used.has(candidate); n++) {
    const suffix = `-${n}`;
    candidate = `${base.slice(0, 60 - suffix.length).replace(/-+$/g, "")}${suffix}`;
  }
  used.add(candidate);
  return candidate;
}

export interface ExportNote {
  title: string;
  body: string;
  tags: string[];
  pinned: boolean;
  updatedAt: number;
}

/** A note as a Markdown file: YAML front matter, then the body as-is. */
export function noteToMarkdown(note: ExportNote): string {
  const tags = note.tags.map((t) => JSON.stringify(t)).join(", ");
  return [
    "---",
    `title: ${JSON.stringify(note.title)}`,
    `tags: [${tags}]`,
    `pinned: ${note.pinned}`,
    `updated: ${new Date(note.updatedAt).toISOString()}`,
    "---",
    "",
    note.body,
    "",
  ].join("\n");
}

function csvField(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? "" : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Rows of cells to CSV text (header included), CRLF-free, trailing newline. */
export function toCsv(rows: readonly (readonly (string | number | null | undefined)[])[]): string {
  return `${rows.map((row) => row.map(csvField).join(",")).join("\n")}\n`;
}

type SeriesDoc = Doc<"series">;
type LabelDoc = Doc<"labels">;

function labelNamesById(labels: LabelDoc[]) {
  return new Map(labels.map((l) => [l._id as string, l.name]));
}

function seriesLabels(series: SeriesDoc, names: Map<string, string>): string[] {
  return (series.labelIds ?? [])
    .map((id) => names.get(id as string))
    .filter((name): name is string => name !== undefined);
}

const CSV_HEADER = [
  "title",
  "kind",
  "status",
  "season",
  "chapter",
  "totalChapters",
  "labels",
  "lastReadAt",
] as const;

function seriesToCsvRow(series: SeriesDoc, names: Map<string, string>) {
  return [
    series.title,
    series.kind,
    series.status,
    series.season ?? "",
    series.chapter,
    series.totalChapters ?? "",
    seriesLabels(series, names).join("; "),
    new Date(series.lastReadAt).toISOString(),
  ];
}

function seriesToJson(series: SeriesDoc, names: Map<string, string>) {
  const {
    _id,
    _creationTime,
    userId: _userId,
    searchText: _searchText,
    labelIds: _labelIds,
    ...rest
  } = series;
  return { ...rest, labels: seriesLabels(series, names) };
}

async function listAllNotes(convex: ConvexReactClient) {
  const notes: { note: Doc<"notes">; archived: boolean }[] = [];
  for (const archived of [false, true] as const) {
    let cursor: string | null = null;
    for (;;) {
      const result: FunctionReturnType<typeof api.notes.listPage> = await convex.query(
        api.notes.listPage,
        {
          paginationOpts: { numItems: PAGE_SIZE, cursor },
          ...(archived ? { archived: true } : {}),
        },
      );
      for (const note of result.page) notes.push({ note, archived });
      if (result.isDone) break;
      cursor = result.continueCursor;
    }
  }
  return notes;
}

function download(filename: string, data: Uint8Array) {
  const url = URL.createObjectURL(new Blob([new Uint8Array(data)]));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  // Revoking straight away can cancel the download in Firefox and Safari.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Download a zip of every note (Markdown) and the library (JSON + CSV). */
export async function exportAll(convex: ConvexReactClient): Promise<void> {
  const [notes, series, labels] = await Promise.all([
    listAllNotes(convex),
    convex.query(api.series.list, {}),
    convex.query(api.labels.list, {}),
  ]);

  const files: Record<string, Uint8Array> = {};
  for (const archived of [false, true] as const) {
    const used = new Set<string>();
    const dir = archived ? "notes/archive" : "notes";
    for (const { note, archived: isArchived } of notes) {
      if (isArchived !== archived) continue;
      files[`${dir}/${slugify(note.title, used)}.md`] = strToU8(noteToMarkdown(note));
    }
  }

  const names = labelNamesById(labels);
  const library = {
    exportedAt: new Date().toISOString(),
    series: series.map((s) => seriesToJson(s, names)),
    labels: labels.map((l) => l.name),
  };
  files["library.json"] = strToU8(JSON.stringify(library, null, 2));
  files["library.csv"] = strToU8(
    toCsv([CSV_HEADER, ...series.map((s) => seriesToCsvRow(s, names))]),
  );

  const date = new Date().toISOString().slice(0, 10);
  download(`li8-export-${date}.zip`, zipSync(files));
}
