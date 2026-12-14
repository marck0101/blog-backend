const connectDB = require("../../config/db.config");
const BlogPost = require("../../models/blogpost.model");

/**
 * Conferência no Search Console: lista dos posts publicados que o Marcos ainda
 * não conferiu (inspeção de URL / indexação) e a marcação de "conferido".
 * O campo searchConsoleConferidoEm não passa pelo PUT do post (o esquema o descarta).
 */

const FIELDS = "_id title slug category cluster publishedAt contentUpdatedAt searchConsoleConferidoEm";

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
      { $set: { searchConsoleConferidoEm: conferido ? new Date() : null } },
      { returnDocument: "after", timestamps: false, projection: "_id slug searchConsoleConferidoEm" }
    );
    if (!post) return res.status(404).json({ error: "Post publicado não encontrado" });
    res.json(post);
  } catch (err) {
    next(err);
  }
};
