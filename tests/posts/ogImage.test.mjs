import { afterEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { api, createPost } from "../helpers.mjs";

const pub = { status: "published", published: true, publishedAt: new Date("2026-11-27T15:00:00Z") };
const BUCKET = "https://storage.googleapis.com/blog-post-storage.firebasestorage.app/covers";

const bin = (r, cb) => {
  const chunks = [];
  r.on("data", (c) => chunks.push(c));
  r.on("end", () => cb(null, Buffer.concat(chunks)));
};

afterEach(() => vi.unstubAllGlobals());

describe("GET /api/posts/slug/:slug/og.jpg", () => {
  it("capa WebP do bucket vira JPEG 1200x630 com cache de CDN", async () => {
    const webp = await sharp({ create: { width: 1200, height: 800, channels: 3, background: "#336699" } }).webp().toBuffer();
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", (url, opts) => (String(url).startsWith(BUCKET) ? Promise.resolve(new Response(webp)) : realFetch(url, opts)));
    const post = await createPost({ ...pub, title: "Capa webp", coverImage: `${BUCKET}/1795898819277.webp` });

    const res = await api().get(`/api/posts/slug/${post.slug}/og.jpg`).buffer(true).parse(bin);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("image/jpeg");
    expect(res.headers["cache-control"]).toContain("s-maxage");
    const meta = await sharp(res.body).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(["jpeg", 1200, 630]);
    expect(res.body.length).toBeLessThan(5 * 1024 * 1024);
  });

  it("capa fora do nosso bucket não é buscada: redireciona", async () => {
    const post = await createPost({ ...pub, title: "Capa externa", coverImage: "https://exemplo.com/capa.webp" });
    const res = await api().get(`/api/posts/slug/${post.slug}/og.jpg`).redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("https://exemplo.com/capa.webp");
  });

  it("sem capa própria redireciona para a capa automática; rascunho dá 404", async () => {
    const post = await createPost({ ...pub, title: "Sem capa" });
    const res = await api().get(`/api/posts/slug/${post.slug}/og.jpg`).redirects(0);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(`/api/posts/slug/${post.slug}/cover.png`);
    const draft = await createPost({ title: "Rascunho", status: "draft", published: false });
    expect((await api().get(`/api/posts/slug/${draft.slug}/og.jpg`)).status).toBe(404);
  });
});
