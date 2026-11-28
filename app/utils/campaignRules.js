// Regras de envio que o front só exibe (DUP-05): a API calcula e devolve
// `statusKey` e `audienceLabel`. O front guarda uma cópia só como reserva
// (deploy: o back vai antes); tests/contracts/regras-cases.json confere as duas.

const AUDIENCE_LABELS = {
  "post-category": "Categoria do post",
  members: "Membros",
  all: "Todos os assinantes",
  categories: "Por categorias",
  selected: "Assinantes específicos",
  lists: "Públicos",
};

// Tipos em que "exceto membros" faz sentido no rótulo
const EXCLUDE_LABEL_TYPES = ["all", "categories", "lists"];

/** Rótulo do público, incluindo o "exceto membros" */
function audienceLabel(audience = {}) {
  const label = AUDIENCE_LABELS[audience?.type] ?? "";
  const excludes = audience?.excludeMembers && EXCLUDE_LABEL_TYPES.includes(audience.type);
  return excludes ? `${label} (exceto membros)` : label;
}

/**
 * Situação do envio como aparece na tela: "sent" só quando todos receberam.
 * failed = ninguém recebeu | partial = parte falhou
 */
function campaignStatusKey(status, stats = {}) {
  if (status !== "sent") return status;
  const { sent = 0, failed = 0 } = stats || {};
  if (failed > 0 && sent === 0) return "failed";
  if (failed > 0) return "partial";
  return "sent";
}

module.exports = { AUDIENCE_LABELS, audienceLabel, campaignStatusKey };
