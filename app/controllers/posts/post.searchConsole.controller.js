const connectDB = require("../../config/db.config");
const BlogPost = require("../../models/blogpost.model");
const inspection = require("../../services/searchConsoleInspection.service");
const { hasCredential } = require("../../services/google/serviceAccount");

let running = false; // um lote manual por vez (evita duplo clique gastar a cota)

/**
 * Conferência no Search Console: lista dos posts publicados que o Marcos ainda
 * não conferiu (inspeção de URL / indexação) e a marcação de "conferido".
 * O campo searchConsoleConferidoEm não passa pelo PUT do post (o esquema o descarta).
 */

const FIELDS = "_id title slug category cluster publishedAt contentUpdatedAt searchConsoleConferidoEm searchConsole";

/**
 * ADMIN - PENDENTES: publicados, fora da lixeira, ainda sem conferência (mais recentes primeiro)
 */
exports.pendentes = async (req, res, next) => {
  try {
    await connectDB();
    const posts = await BlogPost.find({
      status: "published",
      deletedAt: null,
      searchConsoleConferidoEm: null,
    })
      .select(FIELDS)
      .sort({ publishedAt: -1, _id: -1 })
      .lean();
    res.json({ total: posts.length, posts });
  } catch (err) {
    next(err);
  }
};

/**
 * ADMIN - MARCAR: body { conferido?: boolean } (padrão true). false volta para a lista.
 */
exports.marcar = async (req, res, next) => {
  try {
    const conferido = req.body.conferido !== false;

    await connectDB();
    const post = await BlogPost.findOneAndUpdate(
      { _id: req.params.id, deletedAt: null, status: "published" },
      { $set: { searchConsoleConferidoEm: conferido ? new Date() : null, "searchConsole.conferidoOrigem": conferido ? "manual" : null } },
      { returnDocument: "after", timestamps: false, projection: "_id slug searchConsoleConferidoEm searchConsole.conferidoOrigem" }
    );
    if (!post) return res.status(404).json({ error: "Post publicado não encontrado" });
    res.json(post);
  } catch (err) {
    next(err);
  }
};

/**
 * ADMIN - STATUS: todos os publicados com estado/datas, a lista dos não indexados há mais de
 * 7 dias com sugestões de link interno, e o estado da última rodada (cota, cursor).
 */
exports.status = async (req, res, next) => {
  try {
    await connectDB();
    const now = new Date();
    const posts = await BlogPost.find({ status: "published", deletedAt: null })
      .select(`${FIELDS} tags relatedPosts content status deletedAt`)
      .sort({ publishedAt: -1, _id: -1 })
      .lean();
    const naoIndexados = inspection.naoIndexadosHaMaisDe(posts, now, 7).map((p) => ({
      _id: p._id,
      title: p.title,
      slug: p.slug,
      primeiraVezNaoIndexadoEm: p.searchConsole.primeiraVezNaoIndexadoEm,
      estado: p.searchConsole.estado,
      sugestoes: inspection.suggestLinks(p, posts, 5),
    }));
    const cursor = await inspection.loadCursor();
    const cfg = inspection.config();
    res.json({
      total: posts.length,
      posts: posts.map(({ content, tags, relatedPosts, status, deletedAt, ...p }) => p),
      naoIndexados7Dias: naoIndexados,
      execucao: {
        ativo: inspection.isEnabled(),
        configurado: inspection.isEnabled() && hasCredential(),
        limitePorLote: cfg.limit,
        ultimaExecucaoEm: cursor.ultimaExecucaoEm || null,
        ultimoResumo: cursor.ultimoResumo || null,
        cotaEsgotadaEm: cursor.cotaEsgotadaEm || null,
      },
    });
  } catch (err) {
    next(err);
  }
};

/** ADMIN - CONFERIR AGORA: roda o próximo lote (mesmo orçamento de tempo e teto do cron) */
exports.conferirAgora = async (req, res, next) => {
  if (running) return res.status(409).json({ error: "Já existe um lote em andamento" });
  running = true;
  try {
    await connectDB();
    if (!inspection.isEnabled()) return res.json({ status: "desligado", checked: 0, mensagem: "Conferência automática desligada (GSC_INSPECTION_ATIVO diferente de 1)" });
    if (!hasCredential()) return res.status(503).json({ error: "Conta de serviço do Google não configurada" });
    res.json(await inspection.runBatch());
  } catch (err) {
    next(err);
  } finally {
    running = false;
  }
};
