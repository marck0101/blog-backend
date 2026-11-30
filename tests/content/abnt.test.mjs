import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// P-20261129-24 (A): padrão ABNT do blog (docs/padrao-abnt-blog.md). Cada post convertido entra na lista.
const CONVERTIDOS = ["pilar-site-rapido-seguro-encontravel", "funil-do-clique-a-venda-com-utm", "como-aparecer-no-google-maps", "como-saber-se-o-cliente-veio-do-anuncio-whatsapp", "painel-de-vendas-para-dono-de-negocio", "pilar-engenharia-no-marketing", "login-antes-do-dado", "como-aparecer-no-chatgpt-negocio-local"];
const ROOT = path.join(import.meta.dirname, "..", "..", "content");
const ler = (pasta) => fs.readFileSync(path.join(ROOT, pasta, "content.html"), "utf8");
const h2s = (html) => [...html.matchAll(/<h2>([^<]*)<\/h2>/g)].map((m) => m[1]);

describe.each(CONVERTIDOS)("ABNT: %s", (pasta) => {
  const html = ler(pasta);

  it("seções numeradas em sequência, em CAIXA ALTA, de 1 INTRODUÇÃO à CONCLUSÃO, com REFERÊNCIAS no fim", () => {
    const titulos = h2s(html);
    const numeradas = titulos.filter((t) => /^\d+ /.test(t));
    expect(numeradas[0]).toMatch(/^1 INTRODUÇÃO/);
    numeradas.forEach((t, i) => expect(t.startsWith(`${i + 1} `), t).toBe(true));
    for (const t of titulos) expect(t, t).toBe(t.toUpperCase());
    expect(numeradas.at(-1)).toMatch(/^\d+ CONCLUSÃO/);
    expect(titulos.at(-1)).toBe("REFERÊNCIAS");
    // Sem número só os elementos pós-textuais: PARA CONTINUAR LENDO, PERGUNTAS FREQUENTES e REFERÊNCIAS.
    for (const t of titulos.filter((x) => !/^\d+ /.test(x))) expect(["PARA CONTINUAR LENDO", "PERGUNTAS FREQUENTES", "REFERÊNCIAS"]).toContain(t);
    const textual = html.split(/<h2>(?:PARA CONTINUAR LENDO|PERGUNTAS FREQUENTES|REFERÊNCIAS)<\/h2>/)[0];
    for (const m of textual.matchAll(/<h3>([^<]*)<\/h3>/g)) expect(m[1]).toMatch(/^\d+\.\d+ /);
  });

  it("figuras numeradas em sequência, título acima, fonte abaixo, alt de até 125 caracteres", () => {
    const figs = [...html.matchAll(/<p><strong>Figura (\d+) – [^<]+<\/strong><\/p><img ([^>]*)\/?><p><em>Fonte: [^<]+<\/em><\/p>/g)];
    expect(figs.length).toBe((html.match(/<img /g) || []).length);
    figs.forEach((f, i) => {
      expect(Number(f[1])).toBe(i + 1);
      const alt = f[2].match(/alt="([^"]*)"/)[1];
      expect(alt.length, alt).toBeLessThanOrEqual(125);
      expect(f[2]).toMatch(/width="\d+"/);
      expect(f[2]).toMatch(/height="\d+"/);
      expect(f[2]).toMatch(/src="https:\/\/storage\.googleapis\.com\/[^"]+\.webp"/);
    });
  });

  it("toda citação (AUTOR, ano) tem referência e vice-versa; sem A COMPLETAR", () => {
    const [corpo, refs] = html.split("<h2>REFERÊNCIAS</h2>");
    const citados = new Set();
    // (AUTOR, 2026), (AUTOR; AUTOR, 2020), (AUTOR, [2026?]; AUTOR/UF, [2026?]), (...; AUTOR, 2026e)
    for (const m of corpo.matchAll(/\(([^()]*?(?:\d{4}[a-z]?|\[\d{4}\?\]))\)/g))
      for (const parte of m[1].split(";")) {
        const a = parte.trim().match(/^([A-ZÁÉÍÓÚÇ][A-ZÁÉÍÓÚÇ/]+)(?:[ ,]|$)/);
        if (a && /^[A-ZÁÉÍÓÚÇ/ ]+(,|$)/.test(parte.trim())) citados.add(a[1]);
      }
    const entradas = [...refs.matchAll(/<p>([A-ZÁÉÍÓÚÇ][A-ZÁÉÍÓÚÇ/]+)[ ,.;]/g)].map((m) => m[1]);
    // coautores: "HASKO, M.; CHNG, M." também valem como entrada
    for (const m of refs.matchAll(/;\s*([A-ZÁÉÍÓÚÇ]{2,}), [A-Z]\./g)) entradas.push(m[1]);
    for (const a of citados) expect(entradas, a).toContain(a);
    for (const e of new Set(entradas)) expect([...citados], e).toContain(e);
    // Fonte on-line termina com "Acesso em"; livro impresso não tem data de acesso.
    for (const p of refs.matchAll(/<p>.*?<\/p>/g))
      if (p[0].includes("Disponível em:")) expect(p[0]).toMatch(/Acesso em: \d{1,2} [a-z]{3,4}\.? \d{4}\.<\/p>$/);
    expect(html).not.toMatch(/A COMPLETAR/i);
  });
});
