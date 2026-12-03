import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { contentDateFromRevisions } = require("../../scripts/backfill-content-updated-at");

const post = { publishedAt: new Date("2026-03-01T12:00:00Z") };
const rev = (version, createdAt, snapshot) => ({ version, createdAt: new Date(createdAt), snapshot });
const base = { title: "T", excerpt: "R", content: '<p>Texto <a href="https://x.dev/a">link</a></p>', faq: [] };

describe("backfill de contentUpdatedAt: data a partir das revisões", () => {
  it("sem revisões: publishedAt", () => {
    expect(contentDateFromRevisions(post, [])).toEqual({ date: post.publishedAt, version: null });
  });

  it("usa a última revisão que mudou o texto", () => {
    const revs = [
      rev(1, "2026-03-01T12:00:00Z", base),
      rev(2, "2026-04-10T12:00:00Z", { ...base, title: "T novo" }),
      rev(3, "2026-05-10T12:00:00Z", { ...base, title: "T novo", faq: [{ question: "P?", answer: "R" }] }),
    ];
    const { date, version } = contentDateFromRevisions(post, revs);
    expect(version).toBe(3);
    expect(date.toISOString()).toBe("2026-05-10T12:00:00.000Z");
  });

  it("edição técnica em lote (só links/UTM) não conta", () => {
    const revs = [
      rev(1, "2026-03-01T12:00:00Z", base),
      rev(2, "2026-04-10T12:00:00Z", { ...base, excerpt: "R melhor" }),
      rev(3, "2026-11-26T12:00:00Z", { ...base, excerpt: "R melhor", content: '<p>Texto <a href="https://x.dev/a?utm_source=blog">link</a></p>' }),
    ];
    const { date, version } = contentDateFromRevisions(post, revs);
    expect(version).toBe(2);
    expect(date.toISOString()).toBe("2026-04-10T12:00:00.000Z");
  });

  it("só links mudaram desde a v1: publishedAt", () => {
    const revs = [rev(1, "2026-03-01T12:00:00Z", base), rev(2, "2026-11-26T12:00:00Z", { ...base, content: '<p>Texto <a href="https://y.dev">link</a></p>' })];
    expect(contentDateFromRevisions(post, revs)).toEqual({ date: post.publishedAt, version: null });
  });

  it("nunca fica antes de publishedAt", () => {
    const revs = [rev(1, "2026-01-01T12:00:00Z", base), rev(2, "2026-02-01T12:00:00Z", { ...base, title: "Outro" })];
    expect(contentDateFromRevisions(post, revs)).toEqual({ date: post.publishedAt, version: null });
  });
});
