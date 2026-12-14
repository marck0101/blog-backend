import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { api } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const jwt = require("jsonwebtoken");
const linkedin = require("../../app/services/linkedin.service");

// SEG-BB (auditoria 06/12/2026): o state do LinkedIn era o único jwt.verify sem
// algoritmo fixo (aceitava HS384/HS512), e o cron comparava o segredo com "!==".

describe("state do OAuth do LinkedIn: algoritmo fixo HS256", () => {
  it("o state emitido pelo servidor continua valendo", () => {
    const url = new URL(linkedin.authorizationUrl("/admin/posts"));
    const state = url.searchParams.get("state");
    expect(jwt.decode(state, { complete: true }).header.alg).toBe("HS256");
    expect(linkedin.verifyState(state)).toBe("/admin/posts");
  });

  it("state assinado com outro algoritmo é recusado", () => {
    const state = jwt.sign({ purpose: "linkedin", returnTo: "/admin/posts" }, process.env.JWT_SECRET, { algorithm: "HS512" });
    expect(() => linkedin.verifyState(state)).toThrow();
  });

  it("callback com state de outro algoritmo volta com erro e não conecta", async () => {
    const state = jwt.sign({ purpose: "linkedin", returnTo: "/admin/posts" }, process.env.JWT_SECRET, { algorithm: "HS384" });
    const res = await api().get(`/api/linkedin/callback?state=${encodeURIComponent(state)}&code=x`);
    expect(res.status).toBe(302);
    expect(res.headers.location).toMatch(/linkedin=error/);
  });
});

describe("cron: segredo conferido por inteiro", () => {
  const call = (auth) => api().get("/api/cron/daily").set("Authorization", auth);

  it("segredo com o mesmo tamanho e um caractere diferente: 401", async () => {
    expect((await call("Bearer cron-de-testx")).status).toBe(401);
  });

  it("prefixo certo, tamanho diferente: 401", async () => {
    expect((await call("Bearer cron-de-test")).status).toBe(401);
    expect((await call("Bearer cron-de-teste-mais")).status).toBe(401);
  });

  it("segredo certo: 200", async () => {
    expect((await call("Bearer cron-de-teste")).status).toBe(200);
  });
});
