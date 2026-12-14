/**
 * Data de conteúdo do post (contentUpdatedAt): muda só quando muda o que o
 * leitor lê. É a data que vai para o lastmod do sitemap, o dateModified dos
 * dados estruturados e o "Atualizado em" do llms-full.txt. O updatedAt do
 * Mongo não serve: qualquer gravação técnica (links, UTM, fixar na vitrine)
 * mexe nele.
 */

// O que o leitor lê: título, texto, resumo, resposta direta e FAQ
const CONTENT_FIELDS = ["title", "content", "excerpt", "directAnswer", "faq"];

const text = (v) => (v == null ? "" : String(v));
const faqOf = (faq) => JSON.stringify((faq || []).map((f) => [text(f?.question).trim(), text(f?.answer).trim()]));

/** Valor comparável de um campo de conteúdo (null/undefined viram vazio) */
function comparable(field, value) {
  return field === "faq" ? faqOf(value) : text(value);
}

/**
 * Algum campo de conteúdo que veio em `data` tem valor diferente do atual?
 * Campo ausente em `data` não conta; campo presente e igual também não.
 */
function contentChanged(existing, data) {
  return CONTENT_FIELDS.some(
    (f) => data[f] !== undefined && comparable(f, data[f]) !== comparable(f, existing?.[f])
  );
}

/** Data pública de modificação do post: a de conteúdo, senão a de publicação */
const contentDate = (post) => post.contentUpdatedAt || post.publishedAt || null;

/**
 * Preenche data.contentUpdatedAt quando for o caso (e só nesse caso):
 * - primeira publicação: a própria data de publicação;
 * - post no ar com título/texto/resumo/resposta direta/FAQ diferentes: agora;
 * - edicaoMenor (correção técnica: links, UTM): nunca muda a data;
 * - contentUpdatedAt: null enviado de propósito: fica null (a data pública
 *   volta a ser a de publicação), mesmo que o texto tenha mudado junto;
 * - qualquer outro valor enviado é descartado.
 * `data` já passou por syncPublished (status e publishedAt definidos).
 */
function applyContentUpdatedAt(data, existing, { edicaoMenor = false, now = new Date() } = {}) {
  if (data.contentUpdatedAt === null) return;
  // Data vinda no corpo (ex.: post inteiro do GET) não vale: quem decide é a regra abaixo
  delete data.contentUpdatedAt;
  const status = data.status || existing?.status;
  const firstPublication = status === "published" && !existing?.publishedAt;
  if (firstPublication) {
    data.contentUpdatedAt = data.publishedAt || now;
    return;
  }
  if (edicaoMenor || status !== "published" || !existing) return;
  if (contentChanged(existing, data)) data.contentUpdatedAt = now;
}

module.exports = { CONTENT_FIELDS, contentChanged, contentDate, applyContentUpdatedAt };
