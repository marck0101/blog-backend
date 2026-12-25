import { describe, expect, it } from "vitest";
import { api, asAdmin, createPost, models } from "../helpers.mjs";

const { Campaign } = models;

// DUP-05: a API calcula e devolve; o painel só exibe.
describe("API devolve o que o front exibe (DUP-05)", () => {
  it("post público: readingMinutes vem calculado do conteúdo", async () => {
    const post = await createPost({ status: "published", published: true, publishedAt: new Date(), content: `<p>${"palavra ".repeat(450)}</p>` });
    const res = await api().get(`/api/posts/slug/${post.slug}`);
    expect(res.status).toBe(200);
    expect(res.body.readingMinutes).toBe(2);
  });

  it("post no painel: GET e PUT devolvem linkedinArticleUrl com UTM do slug atual", async () => {
    const admin = await asAdmin();
    const post = await createPost({ title: "Meu artigo", slug: "meu-artigo" });
    const base = "https://blog.marck0101.com.br/blog/meu-artigo";

    const got = await admin.get(`/api/posts/${post._id}`);
    expect(got.status).toBe(200);
    expect(got.body.linkedinArticleUrl).toBe(
      `${base}?utm_source=linkedin&utm_medium=social&utm_campaign=post-meu-artigo&utm_content=comentario-fixado`
    );

    const put = await admin.put(`/api/posts/${post._id}`).send({ slug: "Outro Slug" });
    expect(put.status).toBe(200);
    expect(put.body.slug).toBe("outro-slug");
    expect(put.body.linkedinArticleUrl).toContain("/blog/outro-slug?");
    expect(put.body.linkedinArticleUrl).toContain("utm_campaign=post-outro-slug");
  });

  it("envio: statusKey e audienceLabel vêm na lista, no detalhe e no calendário", async () => {
    const admin = await asAdmin();
    const sentAt = new Date();
    const c = await Campaign.create({
      subject: "Parcial",
      content: "<p>Oi</p>",
      status: "sent",
      sentAt,
      audience: { type: "all", excludeMembers: true },
      recipients: [
        { email: "a@x.dev", status: "sent" },
        { email: "b@x.dev", status: "failed", error: "x" },
      ],
    });

    const list = await admin.get("/api/campaigns");
    const item = list.body.find((x) => x._id === String(c._id));
    expect(item.statusKey).toBe("partial");
    expect(item.audienceLabel).toBe("Todos os assinantes (exceto membros)");

    const paged = await admin.get("/api/campaigns?page=1&limit=10&status=partial");
    expect(paged.body.campaigns.map((x) => x._id)).toContain(String(c._id));
    expect(paged.body.campaigns[0].statusKey).toBe("partial");

    const one = await admin.get(`/api/campaigns/${c._id}`);
    expect(one.body.statusKey).toBe("partial");
    expect(one.body.audienceLabel).toBe("Todos os assinantes (exceto membros)");


    const day = sentAt.toISOString().slice(0, 10);
    const cal = await admin.get(`/api/campaigns/calendar?from=${day}&to=${day}`);
    expect(cal.status).toBe(200);
    const calItem = cal.body.find((x) => x._id === String(c._id));
    expect(calItem?.statusKey).toBe("partial");
  });
});
