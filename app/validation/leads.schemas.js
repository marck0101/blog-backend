const { z } = require("zod");
const { text } = require("./fields");
const { isEmail } = require("../utils/validators");
const { source } = require("./subscribers.schemas");

/**
 * Formato do pedido de material (VAL-01). Regras (não duplicar, inscrever só
 * com a caixa marcada) ficam em app/routes/lead.routes.js.
 */

// Formulário público: nome comprido é cortado, não recusado
const cut = (max) => z.string().trim().transform((value) => value.slice(0, max));

const kitBody = z.object({
  email: z.string({ error: "Informe seu email" }).trim().refine(isEmail, "Email inválido"),
  name: cut(100).optional(),
  // Caixa separada e desmarcada no formulário: só true inscreve
  newsletter: z.boolean({ error: "newsletter deve ser verdadeiro ou falso" }).default(false),
  // Mesmo formato do SubscribeForm do blog (landingPath, referrer, UTM...)
  source: source.optional(),
  // Armadilha para robôs: campo escondido que gente não preenche
  website: z.string().max(500).optional(),
});

const adminListQuery = z.object({
  leadSource: text(60).optional(),
  page: text(10).optional(),
});

module.exports = { kitBody, adminListQuery };
