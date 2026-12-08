import { createRequire } from "node:module";
import { beforeEach, describe, expect, it } from "vitest";
import { api, asAdmin } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const { forgetPublic, NEWSLETTER_BOX_DEFAULT } = require("../../app/routes/settings.routes");

beforeEach(() => forgetPublic());

// Caixa de inscrição no meio do post (P-20261207-08, item 1): recurso + texto editável em Recursos
describe("caixa de inscrição do meio do post", () => {
  it("nasce desligada e com a promessa padrão na leitura pública", async () => {
    const res = await api().get("/api/settings/features");
    expect(res.body.features.newsletterMidPost).toBe(false);
    expect(res.body.newsletterBox).toEqual(NEWSLETTER_BOX_DEFAULT);
  });

  it("admin liga, edita promessa e isca, e o público vê", async () => {
    const admin = await asAdmin();
    expect((await admin.patch("/api/settings/features").send({ newsletterMidPost: true })).status).toBe(200);
    const salvo = await admin.patch("/api/settings/newsletter-box").send({
      promessa: "Toda sexta, 3 ajustes de anúncio que funcionaram em negócios locais.",
      isca: "Checklist do Perfil no Google (PDF, 1 página)",
      iscaUrl: "https://marck0101.com.br/checklist-perfil.pdf",
    });
    expect(salvo.status).toBe(200);
    const pub = await api().get("/api/settings/features");
    expect(pub.body.features.newsletterMidPost).toBe(true);
    expect(pub.body.newsletterBox).toEqual({
      promessa: "Toda sexta, 3 ajustes de anúncio que funcionaram em negócios locais.",
      isca: "Checklist do Perfil no Google (PDF, 1 página)",
      iscaUrl: "https://marck0101.com.br/checklist-perfil.pdf",
    });
    // Tirar a isca: link some junto
    await admin.patch("/api/settings/newsletter-box").send({ isca: "" });
    forgetPublic();
    expect((await api().get("/api/settings/features")).body.newsletterBox).toMatchObject({ isca: "", iscaUrl: "" });
    expect((await admin.get("/api/settings/features/admin")).body.newsletterBox.promessa).toMatch(/^Toda sexta/);
  });

  it("valida: promessa curta, link sem https, isca sem link, corpo vazio; sem login recusa", async () => {
    const admin = await asAdmin();
    expect((await admin.patch("/api/settings/newsletter-box").send({ promessa: "curta" })).status).toBe(422);
    expect((await admin.patch("/api/settings/newsletter-box").send({ iscaUrl: "http://x.com/a.pdf" })).status).toBe(422);
    expect((await admin.patch("/api/settings/newsletter-box").send({ isca: "Checklist", iscaUrl: "" })).status).toBe(422);
    expect((await admin.patch("/api/settings/newsletter-box").send({})).status).toBe(422);
    expect([401, 403]).toContain((await api().patch("/api/settings/newsletter-box").send({ promessa: "Uma promessa válida aqui" })).status);
  });
});
