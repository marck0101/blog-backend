# Changelog

Formato livre, mais recente primeiro. Mudança de regra de negócio também vai em `docs/SISTEMA.md`.

## 29/11/2026 · P-26 F · Conversões offline nos posts de 21/12 e 28/12

- `funil-do-clique-a-venda-com-utm`: nova seção 7, "Conversões offline", com 3 subseções: o que fica invisível sem UTM (Figura 4, do Cowork, com valores ilustrativos de 30% × 85%), como devolver a venda ao Google Ads e à Meta, e o que mostram os casos públicos. A conclusão passa a ser a seção 8.
- `como-saber-se-o-cliente-veio-do-anuncio-whatsapp`: nova seção 8 com a mesma figura e as mesmas fontes. As seções seguintes vão para 9 a 11, e a referência do Google passa a 2026a.
- **Fontes conferidas em 29 nov. 2026:**
  - Ajuda do Google Ads sobre a importação de conversões offline: a recomendação das conversões otimizadas para leads, a mediana de 10% (a página não informa amostra nem período) e a passagem para a API Data Manager a partir de 15 jun. 2026;
  - API de Conversões da Meta;
  - caso Sansiri no Think with Google (dez. 2023): +43% em leads qualificados e −48% no custo por aquisição, como resultado relatado pelo Google.
- `tests/content/abnt.test.mjs`: o teste passa a aceitar coautores na referência (ex.: "HASKO, M.; CHNG, M.").

## 29/11/2026 · P-24 · Lote 1: os 8 agendados de 07/12 a 25/01 no padrão ABNT, com fontes revisadas e figuras

- `login-antes-do-dado` (18/01): 6 seções e 2 figuras. Verizon: "credenciais comprometidas" e "violações". O prazo de 3 dias úteis da ANPD foi conferido na página oficial (Resolução CD/ANPD nº 15/2024), que agora tem link e data de acesso. O artigo 18 da LGPD passa a ser citado. `plannedAt` passa a 18/01.
- `como-aparecer-no-chatgpt-negocio-local` (25/01): 10 seções e 3 figuras, numeradas na ordem em que aparecem. As 24 horas da OpenAI valem só para a busca (OAI-SearchBot). No Search Console, os recursos de IA entram "misturados ao resto". A resposta direta deixa de dizer que menções "reforçam". As fontes sem data passam a [2026?].

- `como-saber-se-o-cliente-veio-do-anuncio-whatsapp` (28/12): 10 seções e 3 figuras.
  - A janela de 7 dias da Meta passa a ser descrita como está na Central de Ajuda.
  - Os prazos ("quatro semanas", "menos de uma hora", "dez minutos") viraram opinião ou foram suavizados, também nos FAQs 2 e 3.
  - As perguntas frequentes que já estavam no corpo ficaram como seção sem número.
- `pilar-engenharia-no-marketing` (04/01): 6 seções e 3 figuras.
  - A codificação automática passa a levar "campanha e custo", sem palavra-chave.
  - Stack Overflow: "respondentes" e "desenvolvedores profissionais".
  - METR: a métrica é o tempo das tarefas concluídas com 50% de acerto; dobra a cada ~7 meses entre 2019 e 2025 e a cada ~4 meses desde 2023.
  - O e-mail de alerta e o horário das 9h foram conferidos no código (`app/services/alerts.service.js`, `app/config/schedule.js`).
  - `plannedAt` passa a 04/01, que é a data do painel.
- `painel-de-vendas-para-dono-de-negocio` (11/01): 9 seções e 3 figuras.
  - Os exemplos em R$ viraram "X".
  - A faixa do amarelo ficou em 10% em todo o texto.
  - "eventos-chave" virou "eventos principais", com a referência em português.
  - As fontes sem data passam a [2026?], conforme a NBR 6023:2018.
- O teste `tests/content/abnt.test.mjs` passa a cobrir os 6 posts. Ele aceita PERGUNTAS FREQUENTES e PARA CONTINUAR LENDO como seções sem número, livro impresso sem data de acesso e citação com [2026?].

- `como-aparecer-no-google-maps` (14/12): 12 seções e 3 figuras. Das 33 afirmações, 24 ficaram como estavam, 1 teve a fonte corrigida (o desempenho do perfil passa a citar 2026h) e 8 viraram opinião assumida ou foram suavizadas (por exemplo, "três lugares" virou "alguns lugares"). As referências passam a seguir a NBR 6023, com acesso em 29 nov. 2026.
- `funil-do-clique-a-venda-com-utm` (21/12): 7 seções e 3 figuras. "Evento de conversão" virou "evento principal" (GOOGLE, 2026f, referência nova); o funil passa a usar o detalhamento por uma dimensão, e o WhatsApp é registrado como evento, por exemplo, pelo GTM. A data de referência no `post.json` passou para 21/12, que é a do painel.

- `content/pilar-site-rapido-seguro-encontravel` (agendado para 07/12): seções numeradas de 1 INTRODUÇÃO a 7 CONCLUSÃO, citações (AUTOR, ano), 3 figuras com título e fonte, e REFERÊNCIAS com acesso em 29 nov. 2026. A revisão de fontes está em `C:devsaidasseodadosevisao-fontes`: 17 afirmações conferidas e 3 reescritas como opinião (arquitetura e llms.txt, também no FAQ 4); a medição passa a dizer "página do blog", com a data de cada medida; o link da OWASP foi corrigido.
- Figuras sobem pelo painel (Firebase, 1200 px, WebP de 22 a 27 KB).
- Novo teste `tests/content/abnt.test.mjs`, que confere numeração, figuras, citação e referência nos posts convertidos.

## 28/11/2026 · P-15 · Rascunhos de Meta Ads e LinkedIn Ads expandidos

- Conteúdo: os 11 rascunhos da season `midia-paga-na-pratica` (08 a 18) passam de 128-326 para 1.010-1.611 palavras, com FAQ (4), tags, resposta direta e link para o pilar de tráfego.
- `scripts/import-season.js --update` deixa de apagar a data do calendário (`plannedAt`) do rascunho que já existe; rascunho novo continua entrando sem data. Teste: `tests/scripts/import-season.test.mjs` (também confere que a season carrega, com FAQ e `directAnswer` de até 400 caracteres).

## 28/11/2026 · Slug em português (R-POST-07)

- Só para slugs novos: `&` vira "e", `R$` vira "reais" e `%` vira "por cento" (antes o `slugify` usava "and", "dollar" e "percent"). Os já gravados só têm `a-z`, `0-9` e hífen, então não mudam, nem quando o editor reenvia o slug. Contrato `slug-cases.json` atualizado (mesmo hash no blog-front). Decisão do Marcos em 28/11/2026.

## 28/11/2026 · DUP-05 · Regras repetidas: a API calcula, o front exibe

- Novo nas respostas (campos antigos continuam): `statusKey` e `audienceLabel` no envio (lista, detalhe, criar, editar, enviar; `statusKey` também no calendário), `linkedinArticleUrl` no post do painel (GET, POST e PUT). `readingMinutes` já vinha nas rotas públicas.
- Interno: `app/utils/slug.js` (`slugFromTitle`, `linkedinArticleUrl`) e `app/utils/campaignRules.js` (`campaignStatusKey`, `audienceLabel`) viram a única conta; post, season, envio e LinkedIn usam as mesmas funções (antes o slug era refeito em 4 arquivos).
- Teste de contrato: `tests/contracts/slug-cases.json` e `regras-cases.json` (iguais aos do front, mesmo hash) mais testes da API. Ver `docs/OPERACAO.md`. **Backend antes do front.**

## 28/11/2026 · SEC-09 · Registro de ações do admin

- Novo: coleção `adminauditlogs` (expira em 365 dias) e serviço `audit.record` que nunca lança. Registra publicar/tirar do ar, lixeira, restaurar, excluir de vez, envio e reenvio de falhas, plano/status e exclusão de assinante (só o id), exclusão de season, LinkedIn manual e login (sucesso/falha).
- Novo: `GET /api/admin/audit` (login, paginado, filtros `action`, `from`, `to`). Sem tela ainda.
- Decisões: IP em HMAC curto, nunca email de assinante nem do login que falhou, nenhum token/código. Regras R-AUD-01..07 em `docs/SISTEMA.md` §26.
- Testes: uma entrada por ação, falha do registro não derruba a ação, email de assinante não é gravado, índice TTL, endpoint (login, paginação, filtros).

## 28/11/2026 · OPS-01 · FAQ em fonte única

- Novo: `GET /api/site/faq` (público, cache 5 min no navegador e 1h na CDN) com `{ blog, seasons }`, vindo de `app/config/siteFaq.js` (o mesmo arquivo do `/llms-full.txt`).
- Teste de contrato: hash do conteúdo pinado, igual ao do front. Ver `docs/OPERACAO.md`.

## 28/11/2026 · MAP-02 · Sugestão de link interno

- Novo: `POST /api/content-map/suggestions` (admin, Zod) devolve até 5 posts publicados com tag em comum que o texto do editor ainda não linka. Regra R-MAP-06 em `docs/SISTEMA.md`.
- Testes: 401 sem login, validação, ordem (tags em comum, depois recência), limite de 5, exclusões, post novo sem id.

## 28/11/2026 · Correção · validação da query no Express 5

- Corrigido: `validate({ query })` não trocava `req.query` (no Express 5 é só leitura), então padrão, conversão e descarte de campo extra nunca chegavam ao controller; agora chegam. R-API-02 passa a valer para a query.
- Esquemas de lista de assinantes e de envios ganham `sort` (senão a ordenação seria descartada).
- Testes: padrão/número/campo extra na query, params e body, ordenação das listas.

## 27/11/2026 · Sprint R4 · Placar do conteúdo

- Novo: Placar com `aberturas_email` e `cliques_email` (pessoas distintas por envio na semana, sem robôs), meta semanal editável como os demais. Agora são 12 números.
- Decisão: pedido de pré-diagnóstico não é guardado no backend (WhatsApp/e-mail); a origem vai só como `[ref: blog-<slug>]` na mensagem e `origin_path` no GA4. Ver `docs/SISTEMA.md` §24.
- Testes: contagem sem robôs/duplicados/fora da semana, metas, 401 sem login.

## 27/11/2026 · Sprint R5 · Experimentos no site

- Novo: `GET /api/experiments/ativos` (público, cache de 60s) com os experimentos rodando que têm alvo e variantes (`chave`, `alvo`, `variantes`), sem nenhum campo interno.
- Experimento ganha `chave`, `alvo` (`pre-diagnostico-cta`) e `variantes` (2 a 4 textos); os três juntos, chave única, um rodando por alvo.
- Testes: validação, só rodando listados, sem vazamento de campos, lista vazia.
## 27/11/2026 · Sprints C5 e C3 · Automações e Placar semanal

- Novo: `GET /api/cockpit/automacoes` (estado e 10 últimas execuções por rotina, com `nunca_rodou`).
- Novo: `GET /api/cockpit/placar` e `PUT /api/cockpit/placar/metas` (10 números, 13 semanas segunda a domingo em Brasília, metas semanais em `SiteSettings`).
- Novo: resumo da manhã no Telegram dentro de `/api/cron/daily` (variáveis `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`; sem elas, "não configurado"). Só números agregados.
- Testes: bordas do prazo das rotinas, semanas (virada de ano e fuso), metas, texto sem dado pessoal, envio sem configuração.

## 27/11/2026 · Sprint R6 · Capa automática

- Novo: `GET /api/posts/slug/:slug/cover.png?tema=claro|escuro` gera a capa 1200x630 no padrão Relatório (temas claro e escuro) para posts sem capa própria. Post com `coverImage` é redirecionado para a capa dele, nunca sobrescrito.
- Novo: serviço `coverCard.service.js` (texto em caminhos vetoriais com opentype.js, PNG pelo sharp) e fontes da marca em `app/assets/fonts`.
- Novo: `scripts/gen-cover-samples.js` para gerar amostras.
- `vercel.json`: `includeFiles` para empacotar as fontes.
- Decisões e uso: `docs/CAPAS.md`.
