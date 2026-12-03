const mongoose = require("mongoose");

// Enquete anônima de 1 clique (R-POLL-*, docs/SISTEMA.md). O servidor guarda SÓ a
// contagem por opção: nenhum IP, cookie de identificação, user-agent nem hora de
// cada voto. Não crie campo de voto individual aqui (tests/polls/polls.test.mjs
// confere as chaves do documento).
const KEY_RE = /^[a-z0-9-]{3,60}$/;
const OPTION_IDS = ["a", "b", "c", "d"]; // o id da opção é a posição; só o texto muda

const OptionSchema = new mongoose.Schema(
  {
    id: { type: String, enum: OPTION_IDS, required: true },
    label: { type: String, required: true, trim: true, maxlength: 80 },
    count: { type: Number, default: 0, min: 0 },
  },
  { _id: false }
);

const PollSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true, match: KEY_RE },
    question: { type: String, required: true, trim: true, maxlength: 200 },
    options: {
      type: [OptionSchema],
      validate: [(list) => list.length >= 2 && list.length <= 4, "A enquete precisa de 2 a 4 opções"],
    },
    active: { type: Boolean, default: true },
  },
  { timestamps: true }
);

const Poll = mongoose.models.Poll || mongoose.model("Poll", PollSchema);
Poll.KEY_RE = KEY_RE;
Poll.OPTION_IDS = OPTION_IDS;
module.exports = Poll;
