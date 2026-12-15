const sharp = require("sharp");
const connectDB = require("../../config/db.config");
const BlogPost = require("../../models/blogpost.model");
const { str } = require("../../utils/sanitize");

/**
 * GET /api/posts/slug/:slug/og.jpg
 * Capa do post em JPEG 1200x630 para og:image. O LinkedIn (e outros leitores de
 * link) não leem WebP de forma confiável, e as capas do painel são salvas em WebP.
 * Só busca imagem do nosso próprio bucket; capa de fora do bucket redireciona.
 */

const OG_WIDTH = 1200;
const OG_HEIGHT = 630;
const MAX_SOURCE_BYTES = 10 * 1024 * 1024;
const OWN_HOSTS = new Set(["storage.googleapis.com", "firebasestorage.googleapis.com"]);

// JPEG pronto por URL de capa. O nome do arquivo é único por upload, então a chave
// nunca fica velha. Limite pequeno: serverless reinicia o processo com frequência.
const MAX_CACHED = 30;
const cache = new Map();
function remember(key, jpg) {
  if (cache.size >= MAX_CACHED) cache.delete(cache.keys().next().value);
  cache.set(key, jpg);
}

function isOwnImage(url) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && OWN_HOSTS.has(u.hostname);
  } catch {
    return false;
  }
}

async function toJpeg(url) {
  const resp = await fetch(url, { signal: AbortSignal.timeout(8000) });
  if (!resp.ok) throw new Error(`capa respondeu ${resp.status}`);
  const source = Buffer.from(await resp.arrayBuffer());
  if (source.length > MAX_SOURCE_BYTES) throw new Error("capa grande demais");
  return sharp(source)
    .rotate()
    .resize({ width: OG_WIDTH, height: OG_HEIGHT, fit: "cover" })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 85, mozjpeg: true })
    .toBuffer();
}

exports.ogImage = async (req, res, next) => {
  try {
    await connectDB();
    const slug = str(req.params.slug);
    const post = await BlogPost.findOne({ published: true, deletedAt: null, slug }).select("coverImage").lean();
    if (!post) return res.status(404).json({ error: "Post não encontrado" });

    // Sem capa própria: a capa automática (PNG) já serve
    if (!post.coverImage) return res.redirect(302, `/api/posts/slug/${encodeURIComponent(slug)}/cover.png`);
    if (!isOwnImage(post.coverImage)) return res.redirect(302, post.coverImage);

    let jpg = cache.get(post.coverImage);
    if (!jpg) {
      try {
        jpg = await toJpeg(post.coverImage);
      } catch (err) {
        console.error("[og.jpg] falhou, usando a capa original:", err.message);
        return res.redirect(302, post.coverImage);
      }
      remember(post.coverImage, jpg);
    }

    res.set({
      "Content-Type": "image/jpeg",
      "Cache-Control": "public, max-age=86400, s-maxage=604800, stale-while-revalidate=604800",
    });
    res.send(jpg);
  } catch (err) {
    next(err);
  }
};
