import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { api } from "../helpers.mjs";

// Redirecionador de cliques do prospect0101 (/r/<token>) e o pull autenticado (/api/r/clicks).
const require = createRequire(import.meta.url);
const redirect = require("../../app/services/redirect.service");
const LinkClick = require("../../app/models/linkClick.model");

const SECRET = "segredo-de-teste-do-redirecionador-0123456789";
const PULL = "pull-token-de-teste-0123456789";
const DESTINO =
  "https://marck0101.com.br/?utm_source=proposta&utm_medium=whatsapp&utm_campaign=parceria-wd-sites&utm_content=mensagem";
const CHROME = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36";

const payload = (over = {}) => ({
  i: "abc123",
  d: DESTINO,
  e: "6b0dc7ff83348f6b37a6d74a",
  c: "6b0dc7ff83348f6b37a6d74b",
  k: "whatsapp",
  m: "parceria-wd-sites",
  t: 1796000000,
  ...over,
});

beforeEach(() => {
  process.env.REDIRECT_SECRET = SECRET;
  process.env.REDIRECT_PULL_TOKEN = PULL;
});
afterEach(() => {
  delete process.env.REDIRECT_SECRET;
  delete process.env.REDIRECT_PULL_TOKEN;
});

describe("contrato do token", () => {
  // O MESMO vetor está no prospect0101 (packages/integrations/src/redirect/redirect.test.ts)
  it("vetor compartilhado com o prospect0101", () => {
    const key = "vetor-compartilhado-prospect0101-blog-backend";
    const token =
      "eyJ2IjoxLCJpIjoiYWJjMTIzIiwiZCI6Imh0dHBzOi8vbWFyY2swMTAxLmNvbS5ici8_dXRtX3NvdXJjZT1wcm9wb3N0YSZ1dG1fbWVkaXVtPXdoYXRzYXBwJnV0bV9jYW1wYWlnbj1wYXJjZXJpYS13ZC1zaXRlcyZ1dG1fY29udGVudD1tZW5zYWdlbSIsImUiOiI2YjBkYzdmZjgzMzQ4ZjZiMzdhNmQ3NGEiLCJjIjoiNmIwZGM3ZmY4MzM0OGY2YjM3YTZkNzRiIiwiayI6IndoYXRzYXBwIiwibSI6InBhcmNlcmlhLXdkLXNpdGVzIiwidCI6MTc5NjAwMDAwMH0._qJsVcAWj97cTYo7U_O0Xh";
    expect(redirect.signToken(payload(), key)).toBe(token);
    expect(redirect.verifyToken(token, key)).toEqual({ v: 1, ...payload() });
  });

  it("recusa token adulterado, segredo errado, sem segredo e formato inválido", () => {
    const token = redirect.signToken(payload());
    const [p, s] = token.split(".");
    const outro = Buffer.from(JSON.stringify({ v: 1, i: "x", d: "https://evil.com/", k: "e", m: "x", t: 1 })).toString(
      "base64url"
    );
    expect(redirect.verifyToken(`${outro}.${s}`)).toBeNull();
    expect(redirect.verifyToken(token, `${SECRET}x`)).toBeNull();
    expect(redirect.verifyToken(token, "")).toBeNull();
    for (const t of ["", "abc", `${p}.`, `${p}.${s}.x`, "a".repeat(5000)]) expect(redirect.verifyToken(t)).toBeNull();
  });

  it("lista de destinos: só os sites do Marcos, WhatsApp e agenda", () => {
    expect(redirect.isAllowedDestination(DESTINO)).toBe(true);
    expect(redirect.isAllowedDestination("https://wa.me/5555996337049")).toBe(true);
    expect(redirect.isAllowedDestination("https://calendar.app.google/abc")).toBe(true);
    for (const u of [
      "https://evil.com/",
      "https://marck0101.com.br.evil.com/",
      "https://evilmarck0101.com.br/",
      "javascript:alert(1)",
      "https://user:pw@marck0101.com.br/",
    ])
      expect(redirect.isAllowedDestination(u)).toBe(false);
  });

  it("user agent grosso: só navegador e aparelho; pré-visualização do WhatsApp é robô", () => {
    expect(redirect.coarseUserAgent(CHROME)).toEqual({ browser: "chrome", device: "celular" });
    expect(redirect.isAutomatedClick("WhatsApp/2.23.20.0 A")).toBe(true);
    expect(redirect.isAutomatedClick("")).toBe(true);
    expect(redirect.isAutomatedClick(CHROME)).toBe(false);
  });
});

describe("GET /r/:token", () => {
  it("token válido: 302 para o destino com as UTMs, noindex e clique registrado sem IP", async () => {
    const res = await api().get(`/r/${redirect.signToken(payload())}`).set("User-Agent", CHROME);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe(DESTINO);
    expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow");
    expect(res.headers["cache-control"]).toBe("no-store, private");
    const clicks = await LinkClick.find().lean();
    expect(clicks).toHaveLength(1);
    expect(clicks[0]).toMatchObject({
      tokenId: "abc123",
      empresaId: "6b0dc7ff83348f6b37a6d74a",
      cardId: "6b0dc7ff83348f6b37a6d74b",
      canal: "whatsapp",
      campanha: "parceria-wd-sites",
      browser: "chrome",
      device: "celular",
      automated: false,
    });
    expect(JSON.stringify(clicks[0])).not.toMatch(/ip|Android 14|127\.0\.0\.1/i);
  });

  it("token adulterado: volta para o blog e não registra", async () => {
    const [p] = redirect.signToken(payload()).split(".");
    const res = await api().get(`/r/${p}.AAAAAAAAAAAAAAAAAAAAAA`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("https://blog.marck0101.com.br");
    expect(res.headers["x-robots-tag"]).toBe("noindex, nofollow");
    expect(await LinkClick.countDocuments()).toBe(0);
  });

  it("destino fora da lista, mesmo assinado: não vira redirecionador aberto", async () => {
    const res = await api().get(`/r/${redirect.signToken(payload({ d: "https://evil.com/phish" }))}`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toBe("https://blog.marck0101.com.br");
    expect(await LinkClick.countDocuments()).toBe(0);
  });

  it("sem REDIRECT_SECRET: nada é aceito", async () => {
    const token = redirect.signToken(payload());
    delete process.env.REDIRECT_SECRET;
    const res = await api().get(`/r/${token}`);
    expect(res.headers.location).toBe("https://blog.marck0101.com.br");
  });

  it("rajada no mesmo link: redireciona sempre, registra até 20", async () => {
    const token = redirect.signToken(payload());
    for (let i = 0; i < 22; i++) {
      const res = await api().get(`/r/${token}`).set("User-Agent", CHROME);
      expect(res.headers.location).toBe(DESTINO);
    }
    expect(await LinkClick.countDocuments()).toBe(20);
  });
});

describe("GET /api/r/clicks", () => {
  it("exige o Bearer certo; sem a variável fica fechado", async () => {
    expect((await api().get("/api/r/clicks")).status).toBe(401);
    expect((await api().get("/api/r/clicks").set("Authorization", "Bearer errado")).status).toBe(401);
    delete process.env.REDIRECT_PULL_TOKEN;
    expect((await api().get("/api/r/clicks").set("Authorization", `Bearer ${PULL}`)).status).toBe(503);
  });

  it("lista em ordem, pagina pelo cursor e marca robô", async () => {
    await api().get(`/r/${redirect.signToken(payload())}`).set("User-Agent", CHROME);
    await api().get(`/r/${redirect.signToken(payload({ i: "def456", k: "email" }))}`).set("User-Agent", "WhatsApp/2.23");
    await api().get(`/r/${redirect.signToken(payload({ i: "ghi789", k: "pdf" }))}`).set("User-Agent", CHROME);
    const auth = (u) => api().get(u).set("Authorization", `Bearer ${PULL}`);

    const p1 = await auth("/api/r/clicks?limit=2");
    expect(p1.status).toBe(200);
    expect(p1.headers["x-robots-tag"]).toBe("noindex, nofollow");
    expect(p1.body.clicks.map((c) => c.tokenId)).toEqual(["abc123", "def456"]);
    expect(p1.body.clicks[1]).toMatchObject({ canal: "email", automated: true, destino: DESTINO });
    expect(p1.body.next).toBe(p1.body.clicks[1].id);

    const p2 = await auth(`/api/r/clicks?limit=2&after=${p1.body.next}`);
    expect(p2.body.clicks.map((c) => c.tokenId)).toEqual(["ghi789"]);
    expect(p2.body.next).toBeNull();
    expect((await auth("/api/r/clicks?after=nao-e-id")).status).toBe(400);
  });
});
