import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { PANEL_ORIGIN, api, createAdmin, transporter } from "../helpers.mjs";

const require = createRequire(import.meta.url);
const resetPasswordEmail = require("../../app/templates/resetPassword.email");

// SEG-BB (auditoria 06/12/2026): o template de redefinição de senha era o único
// que interpolava o nome sem escapeHtml. Um nome com HTML virava marcação no email.

const NAME = `Ana <a href="https://evil.example">clique</a><img src="https://evil.example/p.gif">`;

describe("email de redefinição de senha", () => {
  it("nome com HTML sai como texto", () => {
    const html = resetPasswordEmail({ userName: NAME, resetUrl: "https://blog.example/admin/reset-password?token=abc" });
    expect(html).not.toContain("evil.example\">");
    expect(html).not.toContain("<img");
    expect(html).toContain("Ana &lt;a href=&quot;https://evil.example&quot;&gt;");
  });

  it("o link continua funcionando (só & e aspas viram entidade)", () => {
    const html = resetPasswordEmail({ userName: "Ana", resetUrl: "https://blog.example/admin/reset-password?token=abc&x=1" });
    expect(html).toContain('href="https://blog.example/admin/reset-password?token=abc&amp;x=1"');
    expect(html).toContain("Olá, Ana!");
  });

  it("rota esqueci a senha manda o nome escapado", async () => {
    await createAdmin({ name: NAME });
    const res = await api().post("/api/auth/forgot-password").set("Origin", PANEL_ORIGIN).send({ email: "admin@teste.dev" });
    expect(res.status).toBe(200);
    const mail = transporter.sendMail.mock.calls[0][0];
    expect(mail.html).not.toContain("<img");
    expect(mail.html).toMatch(/href="[^"]*\/admin\/reset-password\?token=[a-f0-9]{64}"/);
  });
});
