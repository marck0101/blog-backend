const { z } = require("zod");
const { text } = require("./fields");
const { isEmail } = require("../utils/validators");
const { source } = require("./subscribers.schemas");

/**
 * Formato dos pedidos (VAL-01). Regras (não duplicar, inscrever só com a caixa
 * marcada, pedido repetido) ficam em app/routes/lead.routes.js.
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

/**
 * Telefone do Brasil, com ou sem +55, DDD e espaços/traços/parênteses:
 * "(55) 99999-1234", "+55 55 3333-1234", "55999991234". Devolve só os dígitos
 * com 55 na frente ("5555999991234") ou null se não parece telefone do Brasil.
 * Fixo: 8 dígitos começando de 2 a 5. Celular: 9 dígitos começando com 9.
 */
function brPhone(value) {
  const raw = String(value ?? "").trim();
  if (!/^[\d\s()+.-]+$/.test(raw)) return null;
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("0")) digits = digits.slice(1); // 0 de discagem antes do DDD
  if ((digits.length === 12 || digits.length === 13) && digits.startsWith("55")) digits = digits.slice(2);
  if (digits.length !== 10 && digits.length !== 11) return null;
  const ddd = digits.slice(0, 2);
  const number = digits.slice(2);
  if (!/^[1-9][1-9]$/.test(ddd)) return null;
  const ok = number.length === 9 ? /^9\d{8}$/.test(number) : /^[2-5]\d{7}$/.test(number);
  return ok ? `55${digits}` : null;
}

/**
 * Um contato só, como a pessoa escreveu: email ou WhatsApp/telefone. Vira
 * { email } ou { phone } (telefone normalizado por brPhone).
 */
const contact = z
  .string({ error: "Informe seu e-mail ou WhatsApp" })
  .trim()
  .min(1, "Informe seu e-mail ou WhatsApp")
  .max(254, "Contato longo demais")
  .transform((value, ctx) => {
    if (value.includes("@")) {
      if (isEmail(value)) return { email: value.toLowerCase() };
    } else {
      const phone = brPhone(value);
      if (phone) return { phone };
    }
    ctx.addIssue({ code: "custom", message: "Informe um e-mail ou um WhatsApp com DDD" });
    return z.NEVER;
  });

const required = (max, message) => z.string({ error: message }).trim().min(2, message).transform((v) => v.slice(0, max));

// Pré-diagnóstico (R-LEAD-08): origem no formato do SubscribeForm + ?ref= e ?de=
const preDiagSource = source.extend({
  ref: cut(60).optional(),
  from: cut(200).optional(),
});

const MESSAGE_MAX = 1000;

const preDiagBody = z.object({
  negocio: required(200, "Informe o site ou o nome do negócio"),
  cidade: required(100, "Informe a cidade"),
  contato: contact,
  mensagem: z.string().trim().max(MESSAGE_MAX, `A mensagem passa de ${MESSAGE_MAX} caracteres`).optional(),
  source: preDiagSource.optional(),
  website: z.string().max(500).optional(),
});

const adminListQuery = z.object({
  leadSource: text(60).optional(),
  page: text(10).optional(),
});

module.exports = { kitBody, preDiagBody, adminListQuery, brPhone, MESSAGE_MAX };
