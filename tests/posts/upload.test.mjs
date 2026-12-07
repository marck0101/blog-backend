import { createRequire } from "node:module";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const sharp = require("sharp");

// Bucket do Firebase falso: troca o módulo de config antes de a app carregar
// (a rota guarda getBucket no require). Nada sai para a rede.
let bucket = null;
const firebasePath = require.resolve("../../app/config/firebase.admin");
require.cache[firebasePath] = {
  id: firebasePath,
  filename: firebasePath,
  loaded: true,
  exports: { getBucket: () => bucket },
};

const { api, asAdmin } = await import("../helpers.mjs");
const { CACHE_CONTROL, VARIANT_WIDTHS, variantName, isVariant, saveCover, saveVariants } = require(
  "../../app/services/coverImage.service"
);

function fakeBucket(name = "bucket-teste") {
  const files = new Map();
  return {
    name,
    files,
    file(filename) {
      return {
        save: vi.fn(async (buffer, opts) => files.set(filename, { buffer, opts, public: false })),
        makePublic: vi.fn(async () => {
          files.get(filename).public = true;
        }),
      };
    },
  };
}

const png = (width, height) =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 30, b: 30 } } }).png().toBuffer();

let bigPng;
beforeAll(async () => {
  bigPng = await png(1600, 900);
});
beforeEach(() => {
  bucket = null;
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("coverImage.service", () => {
  it("variantName e isVariant", () => {
    expect(variantName("covers/123.webp", 480)).toBe("covers/123-480w.webp");
    expect(isVariant("covers/123-480w.webp")).toBe(true);
    expect(isVariant("covers/123.webp")).toBe(false);
    expect(isVariant("covers/123-480w.png")).toBe(false);
  });

  it("saveCover grava a principal (até 1200px) e as variantes 480/800, públicas e com cache imutável", async () => {
    const b = fakeBucket();
    const { filename, width, height } = await saveCover(b, bigPng);

    expect(filename).toMatch(/^covers\/\d+\.webp$/);
    expect(width).toBe(1200);
    expect(height).toBe(675);
    expect([...b.files.keys()].sort()).toEqual(
      [filename, ...VARIANT_WIDTHS.map((w) => variantName(filename, w))].sort()
    );
    for (const [name, f] of b.files) {
      expect(f.public).toBe(true);
      expect(f.opts.metadata).toEqual({ contentType: "image/webp", cacheControl: CACHE_CONTROL });
      const meta = await sharp(f.buffer).metadata();
      expect(meta.format).toBe("webp");
      const expectedWidth = name === filename ? 1200 : Number(name.match(/-(\d+)w\.webp$/)[1]);
      expect(meta.width).toBe(expectedWidth);
    }
  });

  it("imagem menor que as larguras não é ampliada", async () => {
    const b = fakeBucket();
    await saveVariants(b, "covers/1.webp", await png(300, 200));
    for (const f of b.files.values()) expect((await sharp(f.buffer).metadata()).width).toBe(300);
  });
});

describe("POST /api/upload/cover", () => {
  const upload = async (attach) => {
    const admin = await asAdmin();
    const req = admin.post("/api/upload/cover");
    return attach ? attach(req) : req;
  };

  it("sem login: 401", async () => {
    expect((await api().post("/api/upload/cover")).status).toBe(401);
  });

  it("sem arquivo: 400", async () => {
    const res = await upload();
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Nenhuma imagem enviada");
  });

  it("sem Firebase configurado: 503", async () => {
    const res = await upload((r) => r.attach("cover", bigPng, { filename: "a.png", contentType: "image/png" }));
    expect(res.status).toBe(503);
  });

  it("formato fora da lista: 422 com a mensagem", async () => {
    bucket = fakeBucket();
    const res = await upload((r) => r.attach("cover", Buffer.from("GIF89a"), { filename: "a.gif", contentType: "image/gif" }));
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/Formato inválido/);
    expect(bucket.files.size).toBe(0);
  });

  it("acima de 5MB: 422", async () => {
    bucket = fakeBucket();
    const big = Buffer.alloc(5 * 1024 * 1024 + 1, 1);
    const res = await upload((r) => r.attach("cover", big, { filename: "a.jpg", contentType: "image/jpeg" }));
    expect(res.status).toBe(422);
    expect(res.body.error).toMatch(/5MB/);
  });

  it("imagem válida: 201 com URL pública e dimensões", async () => {
    bucket = fakeBucket("meu-bucket");
    const res = await upload((r) => r.attach("cover", bigPng, { filename: "a.png", contentType: "image/png" }));
    expect(res.status).toBe(201);
    expect(res.body.url).toMatch(/^https:\/\/storage\.googleapis\.com\/meu-bucket\/covers\/\d+\.webp$/);
    expect(res.body).toMatchObject({ width: 1200, height: 675 });
    expect(bucket.files.size).toBe(3);
  });

  it("arquivo que diz ser PNG mas não é imagem: erro do servidor, nada gravado", async () => {
    bucket = fakeBucket();
    const res = await upload((r) => r.attach("cover", Buffer.from("não sou imagem"), { filename: "a.png", contentType: "image/png" }));
    expect(res.status).toBe(500);
    expect(bucket.files.size).toBe(0);
  });
});
