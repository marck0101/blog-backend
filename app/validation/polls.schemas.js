const { z } = require("zod");
const { id } = require("./fields");

/** Formato das enquetes (VAL-01). Regras (limite de votos, 404) ficam em app/routes/poll.routes.js. */

const key = z
  .string({ error: "Informe a chave da enquete" })
  .trim()
  .regex(/^[a-z0-9-]{3,60}$/, "Chave: 3 a 60 caracteres, só letras minúsculas, números e hífen")
  .refine((value) => value !== "admin", "Essa chave é reservada");

const question = z.string({ error: "Escreva a pergunta" }).trim().min(5, "A pergunta precisa de pelo menos 5 caracteres").max(200);
const label = z.string().trim().min(1, "Opção vazia").max(80);

const createBody = z.object({
  key,
  question,
  options: z.array(label).min(2, "Use de 2 a 4 opções").max(4, "Use de 2 a 4 opções"),
  active: z.boolean().optional(),
});

// A chave e a quantidade de opções não mudam depois de criada (os votos seguem a posição)
const updateBody = z
  .object({
    question: question.optional(),
    options: z.array(label).min(2).max(4).optional(),
    active: z.boolean().optional(),
  })
  .refine((body) => Object.values(body).some((v) => v !== undefined), { error: "Nada para alterar" });

const voteBody = z.object({ optionId: z.string({ error: "Escolha uma opção" }).max(10) });

const idParams = z.object({ id });

module.exports = { createBody, updateBody, voteBody, idParams };
