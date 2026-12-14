// FONTE ÚNICA do FAQ do blog (OPS-01): home (BLOG_FAQ) e /seasons (SEASONS_FAQ).
// Sai por GET /api/site/faq (front: página, schema FAQPage e prerender) e alimenta o
// /llms-full.txt. O front guarda uma cópia só como reserva (se a API cair) e um teste
// de contrato nos dois repositórios trava o hash do conteúdo: mudou o texto aqui,
// atualize a reserva em src/seo/site.js do front e o hash nos dois testes.
module.exports = {
  BLOG_FAQ: [
    {
      "question": "Sobre o que é o blog do Marcos Henrique Corrêa?",
      "answer": "Sobre a interseção entre tecnologia e performance: artigos práticos de marketing digital, tráfego pago, growth e desenvolvimento, com decisões reais e o porquê de cada uma."
    },
    {
      "question": "Quem escreve os artigos?",
      "answer": "Marcos Henrique Corrêa, gestor de tráfego com base em desenvolvimento, de Santa Rosa/RS. Ele entrou no marketing como dev e hoje combina as duas áreas: estratégia de mídia paga e implementação técnica de rastreamento, dashboards e sistemas."
    },
    {
      "question": "O que são as seasons do blog?",
      "answer": "São séries de artigos que se complementam, como episódios. Lidas em ordem, levam um assunto do básico ao avançado. Todas ficam reunidas em /seasons."
    },
    {
      "question": "Como recebo os novos artigos?",
      "answer": "Assinando a newsletter no fim da página. Você escolhe as categorias que quer receber e pode sair a qualquer momento pelo link de descadastro de cada email."
    },
    {
      "question": "Como entro em contato com o autor?",
      "answer": "Pelo link Contato no rodapé de qualquer página do blog, que abre um email direto para o Marcos."
    }
  ],
  SEASONS_FAQ: [
    {
      "question": "O que é uma season?",
      "answer": "É uma série de artigos sobre o mesmo assunto, publicada em episódios. Cada episódio prepara o próximo, do básico ao avançado."
    },
    {
      "question": "Preciso ler os episódios em ordem?",
      "answer": "É o recomendado, porque cada episódio parte do anterior. Mas cada artigo também se sustenta sozinho, se você quiser ir direto a um tema."
    },
    {
      "question": "Como o blog sabe em qual episódio eu parei?",
      "answer": "O progresso fica salvo no seu próprio navegador, sem cadastro: um episódio conta como lido quando você passa de 75% do texto. A página da season mostra de onde continuar."
    }
  ],
};
