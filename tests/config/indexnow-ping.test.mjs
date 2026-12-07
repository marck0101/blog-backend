import { createRequire } from "node:module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { indexNowKey, pingIndexNow, pingPost } = require("../../app/services/indexnow.service");
const { SITE_URL } = require("../../app/config/urls");

const KEY = "chave-indexnow-1234";
const saved = { NODE_ENV: process.env.NODE_ENV, INDEXNOW_KEY: process.env.INDEXNOW_KEY };

function restoreEnv() {
  for (const [k, v] of Object.entries(saved)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

beforeEach(() => vi.spyOn(console, "error").mockImplementation(() => {}));
afterEach(restoreEnv);

describe("indexNowKey", () => {
  it("devolve a chave aparada quando tem formato válido", () => {
    process.env.INDEXNOW_KEY = `  ${KEY}  `;
    expect(indexNowKey()).toBe(KEY);
  });

  it("chave curta, com caractere inválido ou ausente: vazio", () => {
    process.env.INDEXNOW_KEY = "curta";
    expect(indexNowKey()).toBe("");
    process.env.INDEXNOW_KEY = "chave com espaço!!";
    expect(indexNowKey()).toBe("");
    delete process.env.INDEXNOW_KEY;
    expect(indexNowKey()).toBe("");
  });
});

describe("pingIndexNow", () => {
  it("fora de produção não chama a rede", async () => {
    process.env.NODE_ENV = "test";
    process.env.INDEXNOW_KEY = KEY;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await pingIndexNow([`${SITE_URL}/blog/a`])).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("em produção sem chave válida, ou sem URLs, não chama a rede", async () => {
    process.env.NODE_ENV = "production";
    delete process.env.INDEXNOW_KEY;
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    expect(await pingIndexNow([`${SITE_URL}/blog/a`])).toBe(false);
    process.env.INDEXNOW_KEY = KEY;
    expect(await pingIndexNow([])).toBe(false);
    expect(await pingIndexNow(undefined)).toBe(false);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("em produção envia host, chave, local da chave e URLs sem repetição", async () => {
    process.env.NODE_ENV = "production";
    process.env.INDEXNOW_KEY = KEY;
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);

    const a = `${SITE_URL}/blog/a`;
    expect(await pingIndexNow([a, a, `${SITE_URL}/blog`])).toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.indexnow.org/indexnow");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body)).toEqual({
      host: new URL(SITE_URL).host,
      key: KEY,
      keyLocation: `${SITE_URL}/indexnow-key.txt`,
      urlList: [a, `${SITE_URL}/blog`],
    });
    expect(init.signal).toBeInstanceOf(AbortSignal);
  });

  it("resposta de erro: devolve false e registra o status", async () => {
    process.env.NODE_ENV = "production";
    process.env.INDEXNOW_KEY = KEY;
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, status: 403, text: () => Promise.resolve("chave errada") }));
    expect(await pingIndexNow([`${SITE_URL}/blog/a`])).toBe(false);
    expect(console.error).toHaveBeenCalledWith("[INDEXNOW]", 403, "chave errada");
  });

  it("falha de rede nunca lança: devolve false", async () => {
    process.env.NODE_ENV = "production";
    process.env.INDEXNOW_KEY = KEY;
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("ECONNRESET")));
    await expect(pingIndexNow([`${SITE_URL}/blog/a`])).resolves.toBe(false);
    expect(console.error).toHaveBeenCalledWith("[INDEXNOW]", "ECONNRESET");
  });

  it("pingPost avisa as URLs do post", async () => {
    process.env.NODE_ENV = "production";
    process.env.INDEXNOW_KEY = KEY;
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 202 });
    vi.stubGlobal("fetch", fetchMock);
    expect(await pingPost({ slug: "meu-post", season: "t1" })).toBe(true);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body).urlList).toEqual([
      `${SITE_URL}/blog/meu-post`,
      `${SITE_URL}/blog`,
      `${SITE_URL}/seasons/t1`,
    ]);
  });
});
