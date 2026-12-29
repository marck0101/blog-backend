// Temporada com poucos episódios publicados é página rasa para o Google: fica fora do
// sitemap (aqui) e recebe noindex,follow no prerender do blog-front (mesmo número lá).
// Decisão do Marcos em 29/12/2026: menos de 3 posts publicados não indexa.
const MIN_POSTS_TO_INDEX_SEASON = 3;

module.exports = { MIN_POSTS_TO_INDEX_SEASON };
