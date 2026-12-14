const express = require("express");
const connectDB = require("../config/db.config");
const auth = require("../middlewares/auth.middleware");
const { validate } = require("../validation/validate");
const { newsletterSettingsBody } = require("../validation/newsletter.schemas");
const NewsletterSettings = require("../models/newsletterSettings.model");
const { readNewsletterSettings } = NewsletterSettings;

const router = express.Router();

// ADMIN: como a newsletter sai hoje (modo, assunto do resumo, dia, links)
router.get("/settings", auth, async (req, res, next) => {
  try {
    await connectDB();
    res.set("Cache-Control", "no-store");
    res.json(await readNewsletterSettings());
  } catch (err) {
    next(err);
  }
});

// ADMIN: muda um ou mais campos ({ mode: "semanal", digestSubject: "..." })
router.patch("/settings", auth, validate({ body: newsletterSettingsBody }), async (req, res, next) => {
  try {
    await connectDB();
    const $set = { updatedBy: req.userId };
    for (const [field, value] of Object.entries(req.body)) {
      if (value !== undefined) $set[field] = value;
    }
    await NewsletterSettings.findOneAndUpdate({ key: "newsletter" }, { $set }, { upsert: true, setDefaultsOnInsert: true, runValidators: true });
    console.log("[newsletter] configuração:", JSON.stringify(req.body));
    res.set("Cache-Control", "no-store");
    res.json(await readNewsletterSettings());
  } catch (err) {
    next(err);
  }
});

module.exports = router;
