import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const escapeHtml = require("../../app/utils/escapeHtml");
const campaignEmail = require("../../app/templates/campaign.email");
const alertsEmail = require("../../app/templates/alerts.email");
const resetPasswordEmail = require("../../app/templates/resetPassword.email");

const XSS = `<script>alert("x")</script>`;

describe("escapeHtml", () => {
  it("escapa os cinco caracteres perigosos, & primeiro (sem escape duplo)", () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe("&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;");
  });
  it("sem argumento vira texto vazio; número e null viram texto", () => {
    expect(escapeHtml()).toBe("");
    expect(escapeHtml(42)).toBe("42");
    expect(escapeHtml(null)).toBe("null");
  });
});

describe("campaign.email", () => {
  const base = { subject: "Assunto", content: "<p>Corpo <b>HTML</b></p>", unsubscribeUrl: "https://x.dev/sair?t=1" };

  it("conteúdo do editor entra sem escape; assunto, nome, preheader e links são escapados", () => {
    const html = campaignEmail({ ...base, subject: XSS, subscriberName: XSS, preheader: XSS, postUrl: `https://x.dev/?a=1&b="2"` });
    expect(html).toContain("<p>Corpo <b>HTML</b></p>");
    expect(html).not.toContain(XSS);
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("a=1&amp;b=&quot;2&quot;");
  });
  it("sem nome usa 'leitor'; sem postUrl e sem pixel não há botão nem imagem de rastreio", () => {
    const html = campaignEmail(base);
    expect(html).toContain("Olá, leitor!");
    expect(html).not.toContain("Continuar lendo");
    expect(html).not.toContain('width="1"');
    expect(html).toContain("se inscreveu no blog");
  });
  it("conteúdo de membro mostra selo e texto próprio; pixel e botão aparecem quando informados", () => {
    const html = campaignEmail({ ...base, isMemberContent: true, postUrl: "https://x.dev/p", openPixelUrl: "https://x.dev/px.gif" });
    expect(html).toContain("Exclusivo para membros");
    expect(html).toContain("é membro do blog");
    expect(html).toContain('href="https://x.dev/p"');
    expect(html).toContain('src="https://x.dev/px.gif"');
  });
  it("link de cancelamento aparece no rodapé", () => {
    expect(campaignEmail(base)).toContain('href="https://x.dev/sair?t=1"');
  });
  // Bug (baixo risco): unsubscribeUrl entra sem escapeHtml, ao contrário de postUrl/openPixelUrl.
  // Hoje a URL é montada pelo servidor, então não é explorável, mas é inconsistente.
  it.todo("escapa unsubscribeUrl como os demais links (hoje entra cru no href)");
});

describe("alerts.email", () => {
  const alerts = [
    { level: "erro", title: XSS, detail: "falha & <b>grave</b>", url: "https://x.dev/a?x=1&y=2" },
    { level: "atenção", title: "Post sem capa", detail: "ok" },
    { level: "info", title: "Outro", detail: "d" },
  ];
  const html = alertsEmail({ alerts, panelUrl: "https://x.dev/painel?a=1&b=2" });

  it("escapa título, detalhe, url e link do painel", () => {
    expect(html).not.toContain(XSS);
    expect(html).toContain("falha &amp; &lt;b&gt;grave&lt;/b&gt;");
    expect(html).toContain("x=1&amp;y=2");
    expect(html).toContain("a=1&amp;b=2");
  });
  it("cor por nível (erro vermelho, atenção âmbar, desconhecido cinza) e nível em maiúsculas", () => {
    expect(html).toContain("background-color:#dc2626;\">ERRO");
    expect(html).toContain("background-color:#d97706;\">ATENÇÃO");
    expect(html).toContain("background-color:#6b7280;\">INFO");
  });
  it("só mostra 'Abrir no painel' quando o alerta tem url", () => {
    expect(html.match(/Abrir no painel →/g)).toHaveLength(1);
  });
  it("lista vazia gera o e-mail sem linhas", () => {
    expect(alertsEmail({ alerts: [], panelUrl: "https://x.dev" })).not.toContain("Abrir no painel →");
  });
});

describe("resetPassword.email", () => {
  it("usa o link e o nome; sem nome cumprimenta 'admin'", () => {
    const html = resetPasswordEmail({ userName: "Ana", resetUrl: "https://x.dev/reset/abc" });
    expect(html).toContain("Olá, Ana!");
    expect(html).toContain('href="https://x.dev/reset/abc"');
    expect(html).toContain("expira em 1 hora");
    expect(resetPasswordEmail({ resetUrl: "u" })).toContain("Olá, admin!");
  });
  // Bug (baixo risco): userName e resetUrl entram sem escapeHtml, ao contrário dos outros templates.
  // O nome vem do cadastro do admin; ainda assim deveria ser escapado.
  it.todo("escapa userName (hoje `<script>` no nome vai cru para o HTML do e-mail)");
});
