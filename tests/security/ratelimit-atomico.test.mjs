import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { PANEL_ORIGIN, api, connectDB, createAdmin, sign } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const bcrypt = require("bcryptjs");
const RateLimit = require("../../app/models/ratelimit.model");
const limiter = require("../../app/services/ratelimit.service");
const { generateSecret, codeAt, currentStep } = require("../../app/utils/totp");
const { seal } = require("../../app/utils/secretBox");

// SEG-BB (auditoria 06/12/2026): o limite de tentativas conferia ("blockedFor")
// e só depois somava ("hit"). Pedidos simultâneos liam o contador antes de
// qualquer soma e passavam todos. E o 2FA só contava por IP: trocando de IP, o
// código de 6 dígitos podia ser chutado sem limite.

const reqFrom = (ip) => ({ headers: { "x-real-ip": ip } });

describe("limiter.consume: conta e decide numa operação só", () => {
  it("20 pedidos simultâneos com limite 5: só 5 passam", async () => {
    await connectDB();
    const req = reqFrom("198.51.100.20");
    const waits = await Promise.all(Array.from({ length: 20 }, () => limiter.consume("x", req, 5, 10)));
    expect(waits.filter((w) => w === 0)).toHaveLength(5);
    for (const w of waits.filter((w) => w !== 0)) {
      expect(w).toBeGreaterThan(0);
      expect(w).toBeLessThanOrEqual(600);
    }
  });

  it("a janela não é esticada pelas tentativas bloqueadas", async () => {
    await connectDB();
    const req = reqFrom("198.51.100.21");
    await limiter.consume("x", req, 1, 10);
    const first = (await RateLimit.findOne().lean()).expiresAt.getTime();
    for (let i = 0; i < 3; i++) await limiter.consume("x", req, 1, 10);
    expect((await RateLimit.findOne().lean()).expiresAt.getTime()).toBe(first);
  });

  it("chave por conta tem o formato de HMAC (sem id cru) e vale para qualquer IP", async () => {
    await connectDB();
    const id = "64b000000000000000000001";
    for (let i = 0; i < 3; i++) await limiter.consumeAccount("mfa-conta", id, 2, 15);
    const docs = await RateLimit.find().lean();
    expect(docs).toHaveLength(1);
    expect(docs[0].key).toMatch(/^mfa-conta:[a-f0-9]{16}$/);
    expect(docs[0].key).not.toContain(id);
    expect(await limiter.consumeAccount("mfa-conta", id, 2, 15)).toBeGreaterThan(0);
    await limiter.resetAccount("mfa-conta", id);
    expect(await limiter.consumeAccount("mfa-conta", id, 2, 15)).toBe(0);
  });
});

describe("login por senha: rajada simultânea não passa do limite", () => {
  it("30 senhas erradas ao mesmo tempo: no máximo 10 são conferidas, o resto é 429", async () => {
    await createAdmin({ password: await bcrypt.hash("senha-certa-123", 4) });
    const responses = await Promise.all(
      Array.from({ length: 30 }, () =>
        api().post("/api/auth/login").set("Origin", PANEL_ORIGIN).set("X-Real-IP", "203.0.113.30").send({ email: "admin@teste.dev", password: "errada" })
      )
    );
    const statuses = responses.map((r) => r.status);
    expect(statuses.filter((s) => s === 401).length).toBeLessThanOrEqual(10);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(20);
  });
});

describe("2º fator: limite por conta, além do limite por IP", () => {
  async function enrolledAdmin() {
    const secret = generateSecret();
    const user = await createAdmin({ mfa: { enabledAt: new Date(), secret: seal(secret), recoveryCodes: [] } });
    const pending = sign({ id: user._id, stage: "mfa", method: "password", v: 0 }, "10m");
    return { user, secret, cookie: `admin_pending=${pending}` };
  }
  const verify = (cookie, ip, code) =>
    api().post("/api/auth/2fa/verify").set("Origin", PANEL_ORIGIN).set("Cookie", cookie).set("X-Real-IP", ip).send({ code });
  const wrong = (secret) => (codeAt(secret, currentStep()) === "000000" ? "111111" : "000000");

  it("trocar de IP a cada 2 chutes não zera: depois de 10 erros na conta, nem o código certo passa", async () => {
    const { secret, cookie } = await enrolledAdmin();
    for (let i = 0; i < 10; i++) {
      const res = await verify(cookie, `203.0.113.${100 + Math.floor(i / 2)}`, wrong(secret));
      expect(res.status).toBe(401);
    }
    const res = await verify(cookie, "203.0.113.200", codeAt(secret, currentStep()));
    expect(res.status).toBe(429);
  });

  it("código certo dentro do limite entra e zera o contador da conta", async () => {
    const { user, secret, cookie } = await enrolledAdmin();
    for (let i = 0; i < 3; i++) await verify(cookie, `203.0.113.${50 + i}`, wrong(secret));
    const res = await verify(cookie, "203.0.113.60", codeAt(secret, currentStep()));
    expect(res.status).toBe(200);
    expect(await RateLimit.findOne({ key: limiter.keyForAccount("mfa-conta", user._id) })).toBeNull();
  });

  it("rajada simultânea de códigos do mesmo IP: no máximo 5 são conferidos", async () => {
    const { secret, cookie } = await enrolledAdmin();
    const responses = await Promise.all(Array.from({ length: 20 }, () => verify(cookie, "203.0.113.77", wrong(secret))));
    const statuses = responses.map((r) => r.status);
    expect(statuses.filter((s) => s === 401).length).toBeLessThanOrEqual(5);
    expect(statuses.filter((s) => s === 429).length).toBeGreaterThanOrEqual(15);
  });
});
