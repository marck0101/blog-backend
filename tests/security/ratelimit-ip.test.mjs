import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { api, connectDB, models } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const RateLimit = require("../../app/models/ratelimit.model");
const limiter = require("../../app/services/ratelimit.service");
const { hashIp } = require("../../app/utils/ipHash");
const { sweep, isRawIpKey } = require("../../scripts/clean-ratelimit-ip");

// P-27 S2 (LGPD): o limite de tentativas nunca grava o IP cru.
const reqFrom = (ip) => ({ headers: { "x-real-ip": ip } });
const everything = async () => JSON.stringify(await RateLimit.find().lean());

describe("ratelimit.service: IP só como HMAC curto", () => {
  it("a chave é ação + 16 hex, sem o IP, e vale para IPv4 e IPv6", async () => {
    await connectDB();
    for (const ip of ["203.0.113.7", "2001:db8::1", "::ffff:203.0.113.7"]) await limiter.hit("login", reqFrom(ip), 15);
    const docs = await RateLimit.find().lean();
    expect(docs).toHaveLength(3);
    for (const d of docs) expect(d.key).toMatch(/^login:[a-f0-9]{16}$/);
    const raw = await everything();
    expect(raw).not.toMatch(/203\.0\.113\.7|2001:db8/);
  });

  it("o limite continua igual: bloqueia no máximo, reseta e separa IPs e ações", async () => {
    await connectDB();
    const a = reqFrom("198.51.100.1");
    for (let i = 0; i < 3; i++) {
      expect(await limiter.blockedFor("x", a, 3)).toBe(0);
      await limiter.hit("x", a, 10);
    }
    const wait = await limiter.blockedFor("x", a, 3);
    expect(wait).toBeGreaterThan(0);
    expect(wait).toBeLessThanOrEqual(600);
    expect(await limiter.blockedFor("x", reqFrom("198.51.100.2"), 3)).toBe(0);
    expect(await limiter.blockedFor("y", a, 3)).toBe(0);
    await limiter.reset("x", a);
    expect(await limiter.blockedFor("x", a, 3)).toBe(0);
  });

  it("a janela vale a partir da primeira tentativa e não é esticada", async () => {
    await connectDB();
    const a = reqFrom("198.51.100.9");
    await limiter.hit("x", a, 10);
    const first = (await RateLimit.findOne().lean()).expiresAt.getTime();
    await limiter.hit("x", a, 10);
    const doc = await RateLimit.findOne().lean();
    expect(doc.count).toBe(2);
    expect(doc.expiresAt.getTime()).toBe(first);
    expect(first - Date.now()).toBeLessThanOrEqual(10 * 60 * 1000);
  });

  it("existe índice TTL em expiresAt (o Mongo apaga ao fim da janela)", async () => {
    await connectDB();
    await RateLimit.init();
    const indexes = await RateLimit.collection.indexes();
    const ttl = indexes.find((i) => i.key.expiresAt === 1);
    expect(ttl).toBeDefined();
    expect(ttl.expireAfterSeconds).toBe(0);
  });
});

describe("rotas públicas não gravam IP cru", () => {
  it("sugestão e login com senha errada deixam só hash no RateLimit e no resto do banco", async () => {
    const ip = "192.0.2.55";
    const sug = await api().post("/api/suggestions").set("X-Real-IP", ip).send({ kind: "topic", category: "tecnologia", message: "Fala sobre Core Web Vitals", name: "Ana", email: "ana@x.dev" });
    expect(sug.status).toBe(201);
    await api().post("/api/auth/login").set("X-Real-IP", ip).set("Origin", "https://evil.example").send({ email: "a@b.dev", password: "x" });

    const keys = await RateLimit.find().lean();
    expect(keys.length).toBeGreaterThan(0);
    for (const k of keys) expect(k.key).toMatch(/^[a-z-]+:[a-f0-9]{16}$/);
    expect(keys.map((k) => k.key)).toContain(`suggestion:${hashIp(ip)}`);

    const dumps = [await everything(), JSON.stringify(await models.Suggestion.find().lean())];
    for (const d of dumps) expect(d).not.toContain(ip);
  });
});

describe("scripts/clean-ratelimit-ip", () => {
  const seed = async () => {
    await connectDB();
    const expiresAt = new Date(Date.now() + 60000);
    await RateLimit.create([
      { key: "login:203.0.113.7", count: 2, expiresAt },
      { key: "mfa:2001:db8::1", count: 1, expiresAt },
      { key: "comment:unknown", count: 1, expiresAt },
      { key: `poll:${hashIp("1.1.1.1")}`, count: 1, expiresAt },
    ]);
  };

  it("reconhece chave nova e antiga", () => {
    expect(isRawIpKey("login:203.0.113.7")).toBe(true);
    expect(isRawIpKey(`login:${hashIp("1.1.1.1")}`)).toBe(false);
  });

  it("simulação não grava e não imprime IP; --apply apaga só as antigas", async () => {
    await seed();
    const lines = [];
    const dry = await sweep({ apply: false, log: (l) => lines.push(l) });
    expect(dry).toMatchObject({ encontrados: 3, apagados: 0 });
    expect(lines.join("\n")).not.toMatch(/203\.0\.113|2001:db8/);
    expect(await RateLimit.countDocuments()).toBe(4);

    const done = await sweep({ apply: true, log: () => {} });
    expect(done).toMatchObject({ encontrados: 3, apagados: 3 });
    const left = await RateLimit.find().lean();
    expect(left).toHaveLength(1);
    expect(left[0].key).toMatch(/^poll:[a-f0-9]{16}$/);
  });
});
