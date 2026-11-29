import { describe, expect, it } from "vitest";
import { noteToMarkdown, slugify, toCsv } from "./export";

describe("slugify", () => {
  it("lowercases and collapses non-alphanumerics into dashes", () => {
    expect(slugify("Hello, World!")).toBe("hello-world");
    expect(slugify("  A  B--C  ")).toBe("a-b-c");
  });

  it("caps at 60 chars and trims trailing dashes", () => {
    const long = slugify(`${"a".repeat(70)}-tail`);
    expect(long.length).toBeLessThanOrEqual(60);
    expect(long.endsWith("-")).toBe(false);
    expect(slugify("!!!")).toBe("untitled");
    expect(slugify("進撃の巨人 2")).toBe("進撃の巨人-2");
    expect(slugify("আমার নোট")).toBe("আমার-নোট");
    expect(slugify("")).toBe("untitled");
  });

  it("dedupes with -2, -3 suffixes", () => {
    const used = new Set<string>();
    expect(slugify("Same", used)).toBe("same");
    expect(slugify("Same", used)).toBe("same-2");
    expect(slugify("Same", used)).toBe("same-3");
    expect(slugify("same-2", used)).toBe("same-2-2");
  });
});

describe("noteToMarkdown", () => {
  it("writes front matter then the body", () => {
    const md = noteToMarkdown({
      title: 'A "quoted" title',
      body: "# Hello\n\nworld",
      tags: ["one", "two"],
      pinned: true,
      updatedAt: Date.UTC(2026, 0, 2, 3, 4, 5),
    });
    expect(md).toBe(
      [
        "---",
        'title: "A \\"quoted\\" title"',
        'tags: ["one", "two"]',
        "pinned: true",
        "updated: 2026-01-02T03:04:05.000Z",
        "---",
        "",
        "# Hello",
        "",
        "world",
        "",
      ].join("\n"),
    );
  });
});

describe("toCsv", () => {
  it("escapes commas, quotes and newlines", () => {
    const csv = toCsv([
      ["title", "kind"],
      ['a,"b"', 'say "hi"\nthere', 12],
    ]);
    expect(csv).toBe('title,kind\n"a,""b""","say ""hi""\nthere",12\n');
  });
});
