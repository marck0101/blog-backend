import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { api, createPost, models } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const {
  buildLlmsFull,
  llmsFullSize,
  byteSize,
  LLMS_FULL_WARN_BYTES,
  VERCEL_RESPONSE_LIMIT_BYTES,
} = require("../../app/services/llms.service");
const { collectAlerts } = require("../../app/services/alerts.service");

// OPS-02: o /llms-full.txt cresce a cada post e a Vercel corta a resposta em 4,5 MB
const pub = (i, content) =>
  createPost({
    title: `Post sintético ${i}`,
    slug: `post-sintetico-${i}`,
    status: "published",
    published: true,
    publishedAt: new Date(Date.UTC(2026, 0, 1 + i)),
    excerpt: "Resumo curto do post sintético.",
    tags: ["trafego-pago", "meta-ads"],
    content,
  });

// Corpo com acento (ç, ã, é ocupam 2 bytes em UTF-8): bytes ≠ caracteres
const paragraph = "<p>Configuração de campanha, mensuração e análise de conversão.</p>";
const LLMS_ALERT = "llms-full.txt grande";

describe("tamanho do /llms-full.txt (OPS-02)", () => {
  it("mede em bytes UTF-8 e expõe no header X-Llms-Full-Bytes", async () => {
    const N = 5;
    for (let i = 0; i < N; i++) await pub(i, paragraph.repeat(20));

    const { txt, posts } = await buildLlmsFull();
    expect(posts).toBe(N);
    const size = llmsFullSize(txt, posts);
    expect(size.bytes).toBe(Buffer.byteLength(txt, "utf8"));
    expect(size.bytes).toBeGreaterThan(txt.length); // tem acento: mais bytes que caracteres
    expect(size.bytesPerPost).toBe(Math.round(size.bytes / N));
    expect(size.warn).toBe(false);
    expect(size.limitBytes).toBe(VERCEL_RESPONSE_LIMIT_BYTES);

    const res = await api().get("/llms-full.txt");
    expect(res.status).toBe(200);
    expect(Number(res.headers["x-llms-full-bytes"])).toBe(byteSize(res.text));
    expect(res.text).toContain("Todos os 5 artigos publicados");
  });

  it("aviso a partir do limite (constante de 2 MB, abaixo dos 4,5 MB da Vercel)", () => {
    expect(LLMS_FULL_WARN_BYTES).toBe(2 * 1024 * 1024);
    expect(LLMS_FULL_WARN_BYTES).toBeLessThan(VERCEL_RESPONSE_LIMIT_BYTES);
    expect(llmsFullSize("x".repeat(999), 1, 1000).warn).toBe(false);
    expect(llmsFullSize("x".repeat(1000), 1, 1000).warn).toBe(true);
    // "ç" = 2 bytes: 500 caracteres já chegam no limite de 1000 bytes
    expect(llmsFullSize("ç".repeat(500), 1, 1000).warn).toBe(true);
  });

  it("passou de 2 MB: entra no email de pendências; abaixo, não", async () => {
    await pub(0, paragraph);
    expect((await collectAlerts()).map((a) => a.title)).not.toContain(LLMS_ALERT);

    // 3 posts de ~800 KB ≈ 2,4 MB no arquivo
    const big = paragraph.repeat(Math.ceil((800 * 1024) / byteSize(paragraph)));
    for (let i = 1; i <= 3; i++) await pub(i, big);

    const alert = (await collectAlerts()).find((a) => a.title === LLMS_ALERT);
    expect(alert).toBeDefined();
    expect(alert.level).toBe("atenção");
    expect(alert.detail).toMatch(/4 posts/);
    expect(alert.detail).toContain("OPS-02");
  }, 60_000);

  it("guarda: o que cada post acrescenta além do próprio texto continua pequeno", async () => {
    // Metadados, separadores e resumo por post. Se este número pular, alguém pôs
    // um bloco grande por post no arquivo: rever a estimativa de ~10 KB/post do OPS-02.
    const MAX_OVERHEAD_PER_POST = 1024;
    const N = 20;
    for (let i = 0; i < N; i++) await pub(i, paragraph);
    const { txt: withPosts, posts } = await buildLlmsFull();

    await models.BlogPost.deleteMany({});
    const { txt: empty } = await buildLlmsFull();

    const bodyMarkdown = byteSize("Configuração de campanha, mensuração e análise de conversão.");
    const perPost = (byteSize(withPosts) - byteSize(empty)) / posts - bodyMarkdown;
    expect(perPost).toBeGreaterThan(0);
    expect(perPost).toBeLessThan(MAX_OVERHEAD_PER_POST);
  });
});
