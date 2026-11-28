const slugify = require("slugify");
const { SITE_URL } = require("../config/urls");

// Slug gerado a partir do título (minúsculas, sem acento nem símbolo).
// O front tem a mesma conta para a prévia no editor (src/utils/slug.js);
// tests/contracts/slug-cases.json garante que as duas continuam iguais (DUP-05).
function slugFromTitle(title) {
  return slugify(title || "", { lower: true, strict: true });
}

// Link do artigo que o LinkedIn comenta, com UTM. O canonical do artigo é sem
// UTM, então não cria URL duplicada no Google.
function linkedinArticleUrl(slug) {
  const u = new URL(`${SITE_URL}/blog/${slug}`);
  u.searchParams.set("utm_source", "linkedin");
  u.searchParams.set("utm_medium", "social");
  u.searchParams.set("utm_campaign", `post-${slug}`.slice(0, 80));
  u.searchParams.set("utm_content", "comentario");
  return u.toString();
}

module.exports = { slugFromTitle, linkedinArticleUrl };
