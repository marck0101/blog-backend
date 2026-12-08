const { z } = require("zod");

/** Configuração da newsletter (painel): só os campos conhecidos, ao menos um (VAL-01) */
const newsletterSettingsBody = z
  .strictObject({
    mode: z.enum(["post", "semanal"], { error: "Modo inválido (post ou semanal)" }).optional(),
    digestSubject: z
      .string()
      .trim()
      .min(5, { error: "Assunto muito curto" })
      .max(150, { error: "Assunto com até 150 caracteres" })
      .optional(),
    digestWeekday: z.number().int().min(0).max(6, { error: "Dia da semana de 0 (domingo) a 6 (sábado)" }).optional(),
    digestLinks: z.number().int().min(2).max(3, { error: "O resumo leva 2 ou 3 links" }).optional(),
  })
  .refine((body) => Object.values(body).some((v) => v !== undefined), { error: "Nada para salvar" });

module.exports = { newsletterSettingsBody };
