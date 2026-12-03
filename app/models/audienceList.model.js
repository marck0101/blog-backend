const mongoose = require("mongoose");

// Público nomeado (ex.: "Clientes 2025", "Evento SEBRAE"): grupo de assinantes
// montado no painel ou por importação de lista. Um assinante pode estar em
// vários; a ligação fica em Subscriber.lists.
const AudienceListSchema = new mongoose.Schema(
  {
    name: { type: String, required: [true, "O nome do público é obrigatório"], trim: true, maxlength: 80 },
    description: { type: String, trim: true, default: "", maxlength: 300 },
    // Na lixeira: some do painel e dos envios, mas as pessoas continuam ligadas
    // a ele (Subscriber.lists), então restaurar devolve o público completo
    deletedAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// Nome único sem diferenciar maiúsculas nem acentos (R-LIST-01): "Evento Sao Paulo" e
// "evento são paulo" são o mesmo público. strength 1 = só a letra base conta.
// O índice antigo (name_1, strength 2: ignorava só maiúsculas) é trocado por
// scripts/migrate-audience-name-index.js. Nome próprio para os dois poderem coexistir
// durante a troca: se houver nomes que colidem, este não é criado e o antigo segue valendo.
const NAME_COLLATION = { locale: "pt", strength: 1 };
const NAME_INDEX = "name_unico_sem_acento";

AudienceListSchema.index({ name: 1 }, { unique: true, name: NAME_INDEX, collation: NAME_COLLATION });

const AudienceList = mongoose.models.AudienceList || mongoose.model("AudienceList", AudienceListSchema);

module.exports = AudienceList;
module.exports.NAME_COLLATION = NAME_COLLATION;
module.exports.NAME_INDEX = NAME_INDEX;
