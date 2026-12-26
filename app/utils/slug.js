const slugify = require("slugify");
const { SITE_URL } = require("../config/urls");

// Símbolos em português antes do slugify, que por padrão usa inglês ("and", "dollar",
// "percent"). Decisão do Marcos em 28/11/2026, só para slugs novos: os já gravados só têm
// a-z, 0-9 e hífen, e passar por aqui de novo não muda nada.
const SIMBOLOS_PT = [
  [/R\$/g, " reais "],
  [/&/g, " e "],
  [/%/g, " por cento "],
];

// Slug gerado a partir do título (minúsculas, sem acento nem símbolo).
// O front tem a mesma conta para a prévia no editor (src/utils/slug.js);
// tests/contracts/slug-cases.json garante que as duas continuam iguais (DUP-05).
function slugFromTitle(title) {
  const texto = SIMBOLOS_PT.reduce((t, [re, troca]) => t.replace(re, troca), String(title || ""));
  return slugify(texto, { lower: true, strict: true });
}

// Link do artigo que o LinkedIn comenta, com UTM. O canonical do artigo é sem
// UTM, então não cria URL duplicada no Google. Padrão de UTM 1.2: o link vai no
// comentário fixado do post (`utm_content=comentario-fixado`) e a campaign tem
// até 100 caracteres.
function linkedinArticleUrl(slug) {
  const u = new URL(`${SITE_URL}/blog/${slug}`);
  u.searchParams.set("utm_source", "linkedin");
  u.searchParams.set("utm_medium", "social");
  u.searchParams.set("utm_campaign", `post-${slug}`.slice(0, 100));
  u.searchParams.set("utm_content", "comentario-fixado");
  return u.toString();
}

module.exports = { slugFromTitle, linkedinArticleUrl };
