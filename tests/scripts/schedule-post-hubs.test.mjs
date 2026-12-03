import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { createPost, models } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const { plannedDate, hubProblems, loadHubs } = require("../../scripts/schedule-post");

// P-20261129-31: link para /seasons e /temas que daria 404 no dia da publicação
describe("schedule-post · seasons e temas no banco", () => {
  it("a season que o próprio post estreia não é problema; tema sem post no ar é", async () => {
    await models.Season.create({ slug: "serie-nova", title: "Série nova" });
    await createPost({ slug: "outro-rascunho", season: "serie-nova", status: "draft", published: false });
    const when = plannedDate("2026-12-07");
    const html = '<a href="/seasons/serie-nova">s</a><a href="/temas/dashboards-e-bi">t</a><a href="/seasons/nao-existe">n</a>';

    // Sem o próprio post na season: só rascunho, então 404 nessa data
    const sem = await loadHubs(html, { slug: "ep-0", status: "planned", plannedAt: when, season: null, cluster: null });
    expect(hubProblems(html, sem, when)).toEqual([
      "/seasons/serie-nova (sem post no ar nessa data)",
      "/seasons/nao-existe (não existe)",
      "/temas/dashboards-e-bi (sem post no ar nessa data)",
    ]);

    // O ep. 0 entra na season e no tema no mesmo dia: as duas páginas passam a existir
    const com = await loadHubs(html, { slug: "ep-0", status: "planned", plannedAt: when, season: "serie-nova", cluster: "dashboards-e-bi" });
    expect(hubProblems(html, com, when)).toEqual(["/seasons/nao-existe (não existe)"]);
  });
});
