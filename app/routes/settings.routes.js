const express = require("express");
const connectDB = require("../config/db.config");
const auth = require("../middlewares/auth.middleware");
const { validate } = require("../validation/validate");
const { featuresBody, newsletterBoxBody } = require("../validation/settings.schemas");
const SiteSettings = require("../models/siteSettings.model");
const { FEATURES, FEATURE_NAMES } = require("../config/features");

const router = express.Router();

// Só os recursos conhecidos, com o padrão (ligado) no que faltar
function featuresOf(doc) {
  const saved = doc?.features || {};
  return Object.fromEntries(FEATURE_NAMES.map((name) => [name, typeof saved[name] === "boolean" ? saved[name] : FEATURES[name]]));
}

// Texto padrão da caixa do meio do post: vale enquanto nada foi salvo no painel
const NEWSLETTER_BOX_DEFAULT = {
  promessa: "1 e-mail por semana com o que funcionou em anúncios e medição para negócios locais. Sem spam.",
  isca: "",
  iscaUrl: "",
};

function newsletterBoxOf(doc) {
  const saved = doc?.newsletterBox || {};
  return {
    promessa: saved.promessa || NEWSLETTER_BOX_DEFAULT.promessa,
    isca: saved.isca || "",
    iscaUrl: saved.isca ? saved.iscaUrl || "" : "",
  };
}

// Leitura pública guardada 30 s na instância: ?qualquer=coisa no endereço fura
// o cache da CDN, e sem isto cada pedido desses iria ao banco.
const MEMORY_MS = 30_000;
let memory = null; // { features, newsletterBox, at }

// O PATCH limpa na hora (na instância que salvou; as outras renovam em 30 s)
function forgetPublic() {
  memory = null;
}

/**
 * Recursos ligados agora, para as rotas que dependem de um (ex.: a caixinha de
 * sugestões recusa envio com ela desligada). Usa a mesma memória de 30 s.
 * Banco fora do ar: lança o erro (quem chama decide).
 */
async function readFeatures() {
  if (memory && Date.now() - memory.at < MEMORY_MS) return memory.features;
  await connectDB();
  const doc = await SiteSettings.findOne({ key: "site" }).lean();
  const features = featuresOf(doc);
  memory = { features, newsletterBox: newsletterBoxOf(doc), at: Date.now() };
  return features;
}

// PÚBLICO: o blog pergunta ao abrir. Cache curto na CDN: desligar no painel
// chega aos leitores em até ~1 minuto. Falha no banco = tudo no padrão (ligado).
router.get("/features", async (req, res) => {
  if (memory && Date.now() - memory.at < MEMORY_MS) {
    res.set("Cache-Control", "public, max-age=30, s-maxage=30, stale-while-revalidate=30");
    return res.json({ features: memory.features, newsletterBox: memory.newsletterBox });
  }
  let features = { ...FEATURES };
  let newsletterBox = { ...NEWSLETTER_BOX_DEFAULT };
  try {
    await connectDB();
    const doc = await SiteSettings.findOne({ key: "site" }).lean();
    features = featuresOf(doc);
    newsletterBox = newsletterBoxOf(doc);
    memory = { features, newsletterBox, at: Date.now() };
    res.set("Cache-Control", "public, max-age=30, s-maxage=30, stale-while-revalidate=30");
  } catch (err) {
    console.error("[settings] recursos:", err.message);
    res.set("Cache-Control", "no-store");
  }
  res.json({ features, newsletterBox });
});

// ADMIN: estado atual, sem cache (o painel mostra o que acabou de salvar)
router.get("/features/admin", auth, async (req, res, next) => {
  try {
    await connectDB();
    const doc = await SiteSettings.findOne({ key: "site" }).lean();
    res.set("Cache-Control", "no-store");
    res.json({ features: featuresOf(doc), newsletterBox: newsletterBoxOf(doc), updatedAt: doc?.updatedAt || null });
  } catch (err) {
    next(err);
  }
});

// ADMIN: liga/desliga um ou mais recursos ({ toc: false })
router.patch("/features", auth, validate({ body: featuresBody }), async (req, res, next) => {
  try {
    await connectDB();
    const $set = { updatedBy: req.userId };
    for (const [name, on] of Object.entries(req.body)) {
      if (typeof on === "boolean") $set[`features.${name}`] = on;
    }
    const doc = await SiteSettings.findOneAndUpdate({ key: "site" }, { $set }, { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }).lean();
    forgetPublic();
    console.log("[settings] recursos:", JSON.stringify(req.body));
    res.set("Cache-Control", "no-store");
    res.json({ features: featuresOf(doc), updatedAt: doc.updatedAt });
  } catch (err) {
    next(err);
  }
});

// ADMIN: texto da caixa de inscrição do meio do post ({ promessa, isca, iscaUrl })
router.patch("/newsletter-box", auth, validate({ body: newsletterBoxBody }), async (req, res, next) => {
  try {
    await connectDB();
    const $set = { updatedBy: req.userId };
    for (const k of ["promessa", "isca", "iscaUrl"]) {
      if (typeof req.body[k] === "string") $set[`newsletterBox.${k}`] = req.body[k];
    }
    const doc = await SiteSettings.findOneAndUpdate({ key: "site" }, { $set }, { upsert: true, returnDocument: "after", setDefaultsOnInsert: true }).lean();
    forgetPublic();
    res.set("Cache-Control", "no-store");
    res.json({ newsletterBox: newsletterBoxOf(doc), updatedAt: doc.updatedAt });
  } catch (err) {
    next(err);
  }
});

module.exports = router;
module.exports.NEWSLETTER_BOX_DEFAULT = NEWSLETTER_BOX_DEFAULT;
module.exports.forgetPublic = forgetPublic;
module.exports.readFeatures = readFeatures;
