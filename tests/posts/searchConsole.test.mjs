import { describe, expect, it } from "vitest";
import { api, asAdmin, createPost, models } from "../helpers.mjs";

const { BlogPost } = models;

const published = (overrides = {}) =>
  createPost({ status: "published", published: true, publishedAt: new Date(), ...overrides });

describe("conferência no Search Console", () => {
  it("lista só publicados, fora da lixeira e ainda não conferidos, mais recentes primeiro", async () => {
    const admin = await asAdmin();
    await published({ title: "Antigo", publishedAt: new Date("2026-11-01T12:00:00Z") });
    await published({ title: "Novo", publishedAt: new Date("2026-12-01T12:00:00Z") });
    await published({ title: "Conferido", searchConsoleConferidoEm: new Date() });
    await published({ title: "Na lixeira", deletedAt: new Date() });
    await createPost({ title: "Rascunho" });

    const res = await admin.get("/api/posts/search-console/pendentes");
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(2);
    expect(res.body.posts.map((p) => p.title)).toEqual(["Novo", "Antigo"]);
    expect(res.body.posts[0]).toHaveProperty("slug");
  });

  it("marcar como conferido tira o post da lista e grava a data; desmarcar volta", async () => {
    const admin = await asAdmin();
    const post = await published({ title: "Para conferir" });

    const marked = await admin.patch(`/api/posts/${post._id}/search-console`).send({});
    expect(marked.status).toBe(200);
    expect(marked.body.searchConsoleConferidoEm).toBeTruthy();
    expect((await BlogPost.findById(post._id).lean()).searchConsoleConferidoEm).toBeInstanceOf(Date);
    expect((await admin.get("/api/posts/search-console/pendentes")).body.total).toBe(0);

    const undone = await admin.patch(`/api/posts/${post._id}/search-console`).send({ conferido: false });
    expect(undone.status).toBe(200);
    expect(undone.body.searchConsoleConferidoEm).toBeNull();
    expect((await admin.get("/api/posts/search-console/pendentes")).body.total).toBe(1);
  });

  it("não mexe em updatedAt nem em contentUpdatedAt", async () => {
    const admin = await asAdmin();
    const post = await published({ contentUpdatedAt: new Date("2026-11-01T12:00:00Z") });
    const before = await BlogPost.findById(post._id).lean();

    await admin.patch(`/api/posts/${post._id}/search-console`).send({});
    const after = await BlogPost.findById(post._id).lean();
    expect(after.updatedAt).toEqual(before.updatedAt);
    expect(after.contentUpdatedAt).toEqual(before.contentUpdatedAt);
  });

  it("rascunho, lixeira e inexistente: 404; id inválido: 422", async () => {
    const admin = await asAdmin();
    const draft = await createPost({ title: "Rascunho" });
    const trashed = await published({ deletedAt: new Date() });
    expect((await admin.patch(`/api/posts/${draft._id}/search-console`).send({})).status).toBe(404);
    expect((await admin.patch(`/api/posts/${trashed._id}/search-console`).send({})).status).toBe(404);
    expect((await admin.patch("/api/posts/64b000000000000000000000/search-console").send({})).status).toBe(404);
    expect((await admin.patch("/api/posts/abc/search-console").send({})).status).toBe(422);
  });

  it("o PUT do post não consegue gravar o campo", async () => {
    const admin = await asAdmin();
    const post = await published({ title: "Post" });
    await admin.put(`/api/posts/${post._id}`).send({ title: "Post editado", searchConsoleConferidoEm: new Date().toISOString() });
    expect((await BlogPost.findById(post._id).lean()).searchConsoleConferidoEm).toBeNull();
  });

  it("sem sessão: 401 nas duas rotas", async () => {
    expect((await api().get("/api/posts/search-console/pendentes")).status).toBe(401);
    const post = await published();
    const res = await api().patch(`/api/posts/${post._id}/search-console`).send({});
    expect([401, 403]).toContain(res.status);
  });
});
