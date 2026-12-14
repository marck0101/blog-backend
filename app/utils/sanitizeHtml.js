const sanitize = require("sanitize-html");

// HTML de post e de envio: só o que o editor (TipTap) e os imports de
// content/ produzem. Script, eventos (onerror=…), iframe, formulário e
// javascript: somem. Se o editor ganhar um recurso novo (vídeo…), a
// tag entra aqui, com teste em tests/security/sanitize-html.test.mjs.
// Leitura em caminhos: id e data-path-* só com [a-z0-9-]{1,40}; o resto some
const PATH_VALUE = /^[a-z0-9-]{1,40}$/;
const keepPathAttrs = (names) => (tagName, attribs) => {
  for (const name of names) {
    if (name in attribs && !PATH_VALUE.test(attribs[name])) delete attribs[name];
  }
  return { tagName, attribs };
};
// Tabela (P-20261203-06): sem style (o TipTap grava min-width/largura de
// coluna; o estilo do post publicado vem do CSS do front). Célula guarda só
// mesclagem (colspan/rowspan de 1 a 99) e o scope do cabeçalho.
const SPAN_VALUE = /^[1-9]\d?$/;
const SCOPE_VALUE = /^(col|row|colgroup|rowgroup)$/;
const TABLE_TAGS = ["table", "thead", "tbody", "tr", "th", "td"];
const tableTag = (tagName, attribs) => {
  const kept = {};
  if (tagName === "th" || tagName === "td") {
    for (const name of ["colspan", "rowspan"]) {
      if (typeof attribs[name] === "string" && SPAN_VALUE.test(attribs[name])) kept[name] = attribs[name];
    }
    if (tagName === "th" && typeof attribs.scope === "string" && SCOPE_VALUE.test(attribs.scope)) kept.scope = attribs.scope;
  }
  return { tagName, attribs: kept };
};
// Enquete (R-POLL-04): marcador <div data-poll="chave"></div> (ver o div em transformTags)
const POLL_KEY = /^[a-z0-9-]{3,60}$/;

const OPTIONS = {
  allowedTags: [
    "p", "br", "h1", "h2", "h3", "h4", "h5", "h6",
    "strong", "b", "em", "i", "u", "s", "strike", "code", "pre", "blockquote",
    "ul", "ol", "li", "hr", "a", "img", "span",
    "table", "thead", "tbody", "tr", "th", "td", "figure", "figcaption",
    "section",
    "div", // só enquete (data-poll) ou leitura em caminhos (data-path-*); outro div perde a tag e o texto fica
  ],
  allowedAttributes: {
    a: ["href", "target", "rel", "title"],
    img: ["src", "alt", "title", "width", "height", "style", "loading"],
    ol: ["start"],
    code: ["class"],
    pre: ["class"],
    // Leitura em caminhos (P-28): os valores são validados em transformTags
    section: ["id", "data-path", "data-path-branch", "data-path-end"],
    div: ["data-poll", "data-path-choice", "data-path-step"],
    h2: ["id"],
    h3: ["id"],
    th: ["colspan", "rowspan", "scope"],
    td: ["colspan", "rowspan"],
    "*": ["style"],
  },
  // style só com o que o editor usa: alinhamento e tamanho de imagem
  allowedStyles: {
    "*": { "text-align": [/^(left|right|center|justify)$/] },
    img: {
      width: [/^\d+(\.\d+)?(px|%)$/],
      height: [/^auto$|^\d+(px|%)$/],
      display: [/^block$/],
    },
  },
  allowedClasses: { code: [/^language-[\w-]+$/], pre: [/^language-[\w-]+$/] },
  allowedSchemes: ["http", "https", "mailto", "tel"],
  allowedSchemesByTag: { img: ["http", "https"] },
  allowProtocolRelative: false,
  // Link que abre em outra aba não dá acesso à página do blog (window.opener)
  transformTags: {
    ...Object.fromEntries(TABLE_TAGS.map((tag) => [tag, tableTag])),
    section: keepPathAttrs(["id", "data-path", "data-path-branch", "data-path-end"]),
    // div só sobrevive como marcador de enquete (data-poll) ou como escolha/passo
    // da leitura em caminhos; qualquer outro div perde a tag e o texto fica
    div: (tagName, attribs) => {
      const key = attribs["data-poll"];
      if (typeof key === "string" && POLL_KEY.test(key)) return { tagName, attribs: { "data-poll": key } };
      const path = {};
      for (const name of ["data-path-choice", "data-path-step"]) {
        if (typeof attribs[name] === "string" && PATH_VALUE.test(attribs[name])) path[name] = attribs[name];
      }
      if (Object.keys(path).length) return { tagName, attribs: path };
      return { tagName: "", attribs: {} };
    },
    h2: keepPathAttrs(["id"]),
    h3: keepPathAttrs(["id"]),
    a: (tagName, attribs) => {
      if (attribs.target === "_blank") {
        const rel = new Set((attribs.rel || "").split(/\s+/).filter(Boolean));
        rel.add("noopener");
        rel.add("noreferrer");
        attribs.rel = [...rel].join(" ");
      }
      return { tagName, attribs };
    },
  },
};

/** HTML seguro para guardar e exibir. Texto que não é string vira "". */
function sanitizeHtml(html) {
  return typeof html === "string" ? sanitize(html, OPTIONS) : "";
}

// Sinais de conteúdo perigoso (para o script de varredura listar o que tinha risco)
const DANGER = /<\s*(script|iframe|object|embed|form|style|link|meta)\b|\son\w+\s*=|javascript:|data:text\/html/i;
const looksDangerous = (html) => typeof html === "string" && DANGER.test(html);

module.exports = { sanitizeHtml, looksDangerous };
