const { z } = require("zod");
const { FEATURE_NAMES } = require("../config/features");

/** Liga/desliga recursos do blog: só os nomes conhecidos, só true/false (VAL-01) */
const featuresBody = z
  .object(Object.fromEntries(FEATURE_NAMES.map((name) => [name, z.boolean().optional()])))
  .refine((body) => Object.values(body).some((v) => v !== undefined), { error: "Nenhum recurso informado" });

/**
 * Texto da caixa de inscrição do meio do post. promessa: o que a pessoa recebe
 * (concreto: frequência e assunto). isca: material entregue na inscrição
 * (opcional); iscaUrl: onde ele está (https).
 */
const newsletterBoxBody = z
  .object({
    promessa: z.string().trim().min(10, { error: "Escreva a promessa (pelo menos 10 caracteres)" }).max(160).optional(),
    isca: z.string().trim().max(120).optional(),
    iscaUrl: z
      .union([z.literal(""), z.url({ protocol: /^https$/, error: "Use um link https://" }).max(500)])
      .optional(),
  })
  .refine((b) => Object.values(b).some((v) => v !== undefined), { error: "Nada para salvar" })
  .refine((b) => !b.isca || b.iscaUrl !== "", { error: "Isca sem link: informe o link https:// do material" });

module.exports = { featuresBody, newsletterBoxBody };
