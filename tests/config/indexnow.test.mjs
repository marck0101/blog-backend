import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { postUrls } = require("../../app/services/indexnow.service");
const { SITE_URL } = require("../../app/config/urls");

describe("IndexNow: URLs de um post", () => {
  it("post com tema válido avisa também a página do tema", () => {
    expect(postUrls({ slug: "a", cluster: "seguranca-na-diretoria", season: "s" })).toEqual([
      `${SITE_URL}/blog/a`,
      `${SITE_URL}/blog`,
      `${SITE_URL}/seasons/s`,
      `${SITE_URL}/temas/seguranca-na-diretoria`,
    ]);
  });

  it("sem tema ou com tema desconhecido: não inclui /temas", () => {
    expect(postUrls({ slug: "a" })).toEqual([`${SITE_URL}/blog/a`, `${SITE_URL}/blog`]);
    expect(postUrls({ slug: "a", cluster: "inventado" }).some((u) => u.includes("/temas/"))).toBe(false);
  });
});
