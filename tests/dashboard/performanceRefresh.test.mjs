import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, asAdmin } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const googleCollect = require("../../app/services/google/collect");
const AdminAuditLog = require("../../app/models/adminAuditLog.model");

const URL = "/api/dashboard/performance/refresh";
const KEYS = ["GOOGLE_SERVICE_ACCOUNT_JSON", "GA4_PROPERTY_ID", "GSC_SITE_URL"];
let saved;

beforeEach(() => {
  saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  process.env.GOOGLE_SERVICE_ACCOUNT_JSON = "{}";
  process.env.GA4_PROPERTY_ID = "123";
  process.env.GSC_SITE_URL = "sc-domain:exemplo.test";
});

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  vi.restoreAllMocks();
});

const okResult = { status: "ok", ga4: 10, gsc: 4, gscQueries: 7, errors: [] };

describe("POST /api/dashboard/performance/refresh (PERF-02)", () => {
  it("sem sessão: 401 e não coleta", async () => {
    const spy = vi.spyOn(googleCollect, "collectPerformance");
    expect((await api().post(URL)).status).toBe(401);
    expect(spy).not.toHaveBeenCalled();
  });

  it("sem credencial do Google: 409 e não coleta", async () => {
    delete process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
    const spy = vi.spyOn(googleCollect, "collectPerformance");
    const admin = await asAdmin();
    const res = await admin.post(URL);
    expect(res.status).toBe(409);
    expect(res.body.error).toMatch(/não configurado/);
    expect(spy).not.toHaveBeenCalled();
  });

  it("roda a coleta, devolve o resumo e registra a ação", async () => {
    const spy = vi.spyOn(googleCollect, "collectPerformance").mockResolvedValue(okResult);
    const admin = await asAdmin();
    const res = await admin.post(URL);
    expect(res.status).toBe(200);
    expect(spy).toHaveBeenCalledTimes(1);
    expect(res.body).toMatchObject({ status: "ok", ga4: 10, gsc: 4, gscQueries: 7, errors: [] });
    expect(new Date(res.body.ultimaColeta).getTime()).toBeGreaterThan(Date.now() - 60_000);
    const log = await AdminAuditLog.findOne({ action: "performance.refresh" }).lean();
    expect(log).toMatchObject({ target: { type: "performance", label: "ok" }, meta: { errors: 0 } });
  });

  it("falha parcial do Google volta como 200 com os erros", async () => {
    vi.spyOn(googleCollect, "collectPerformance").mockResolvedValue({ ...okResult, status: "parcial", ga4: 0, errors: ["GA4: 403"] });
    const admin = await asAdmin();
    const res = await admin.post(URL);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: "parcial", errors: ["GA4: 403"] });
  });

  it("4ª chamada na mesma hora: 429 com Retry-After, sem nova coleta", async () => {
    const spy = vi.spyOn(googleCollect, "collectPerformance").mockResolvedValue(okResult);
    const admin = await asAdmin();
    for (let i = 0; i < 3; i++) expect((await admin.post(URL)).status).toBe(200);
    const blocked = await admin.post(URL);
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers["retry-after"])).toBeGreaterThan(0);
    expect(spy).toHaveBeenCalledTimes(3);
  });
});
