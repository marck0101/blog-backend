# Documentação do sistema — Blog marck0101

> Estado do código em **02/11/2026**. Documento vivo: toda mudança de regra de negócio
> atualiza a seção correspondente **no mesmo commit**.
>
> Cada regra tem um código (`R-POST-03`, `R-EMAIL-02`…). Antes de refatorar ou otimizar
> performance, confira a lista de regras da área: se o comportamento descrito mudar, a
> mudança tem que ser intencional.

## Sumário

1. [Visão geral e arquitetura](#1-visão-geral-e-arquitetura)
2. [Post: ciclo de vida](#2-post-ciclo-de-vida)
3. [Calendário editorial](#3-calendário-editorial)
4. [Seasons (séries)](#4-seasons-séries)
5. [Email: avisos de post e envios](#5-email-avisos-de-post-e-envios)
6. [Assinantes e públicos](#6-assinantes-e-públicos)
7. [LinkedIn](#7-linkedin)
8. [Vitrine, destaques e engajamento do leitor](#8-vitrine-destaques-e-engajamento-do-leitor)
9. [Comentários](#9-comentários)
10. [Histórico de versões e lixeira](#10-histórico-de-versões-e-lixeira)
11. [Rotina diária (cron)](#11-rotina-diária-cron)
12. [Dashboards: como ler](#12-dashboards-como-ler)
13. [Como identificar erros e acertos](#13-como-identificar-erros-e-acertos)
14. [Segurança: o que existe](#14-segurança-o-que-existe)
15. [Feedback ao usuário no painel](#15-feedback-ao-usuário-no-painel)
16. [Brechas e oportunidades de melhoria](#16-brechas-e-oportunidades-de-melhoria)
17. [Checklist para refatorar sem perder regra](#17-checklist-para-refatorar-sem-perder-regra)
18. [Convenções do código (manutenção e suporte)](#18-convenções-do-código-manutenção-e-suporte)
19. [Caixinha de sugestões](#19-caixinha-de-sugestões)
20. [Mapa de conteúdo](#20-mapa-de-conteúdo)
21. [Cockpit](#21-cockpit)

---

## 1. Visão geral e arquitetura

O blog é um sistema editorial completo de uma pessoa só: escrever, agendar, publicar,
avisar assinantes por email, divulgar no LinkedIn e medir o resultado.

| Parte | Tecnologia | Onde roda |
|---|---|---|
| `blog-backend` | Node 22, Express, Mongoose (MongoDB) | Vercel (função serverless, limite ~10 s por requisição) |
| `blog-front` | React 19, Vite, Tailwind, TipTap (editor) | Vercel (estático + função `api/prerender.js`) |
| Imagens | Firebase Storage (convertidas para WebP com `sharp`) | Google Cloud |
| Email | Gmail via Nodemailer (`GMAIL_USER` / `GMAIL_APP_PASSWORD`) | — |
| Análise | GA4, Microsoft Clarity, Meta Pixel (só no domínio de produção, fora do `/admin`) | — |

**Áreas do painel** (`/admin/...`): Dashboard, Posts, Calendário, Seasons, Vitrine, Envios
(campaigns), Assinantes, Públicos (audiences), Comentários, Métricas, Lixeira, Segurança.

**Consequência importante da Vercel serverless:** nada roda "em segundo plano". Tudo que é
demorado (envio de email em massa, publicação agendada) ou cabe dentro de uma requisição,
ou é feito em lotes que o painel/cron chamam de novo.

**Quem acessa o painel:** um único perfil, `admin`. O modelo `User` tem os papéis
`editor` e `user`, mas o middleware de autenticação recusa qualquer papel que não seja
`admin` (`app/middlewares/auth.middleware.js`). Hoje não existe multiusuário de verdade.

---

## 2. Post: ciclo de vida

Arquivos: `app/models/blogpost.model.js`, `app/controllers/posts/` (regras em
`post.rules.js`; rotas do leitor em `post.public.controller.js`, do painel em
`post.admin.controller.js`, histórico em `post.revisions.controller.js`, vitrine em
`post.showcase.controller.js`), `blog-front/src/components/PostEditor`,
`blog-front/src/utils/postStatus.js`.

### 2.1 Status

| Status | Significado | No ar? | Data usada |
|---|---|---|---|
| `draft` (Rascunho) | Ideia ou texto em andamento. Nunca vai ao ar sozinho. | Não | `plannedAt` opcional = data no calendário |
| `planned` (Agendado) | Pronto. A rotina diária publica na data. | Não (até a data) | `plannedAt` obrigatório = data de publicação |
| `published` (Publicado) | No ar. | Sim | `publishedAt` |
| *Na lixeira* | `deletedAt` preenchido, **independente do status** | Não | `deletedAt` |

Existe também o booleano legado `published`, mantido em sincronia com `status`. As rotas
públicas filtram por `published: true` e `deletedAt: null`.

### 2.2 Regras

- **R-POST-01** Título obrigatório, mínimo 3 caracteres.
- **R-POST-02** Categoria obrigatória e de uma lista fechada: `tecnologia, design, carreira,
  negocios, marketing, trafego, growth`. Um post tem **uma** categoria.
  A lista fica só em `app/config/categories.js`: model, validações e `/api/categories`
  leem dali (o front busca de `/api/categories`). Categoria nova = uma linha nesse arquivo.
- **R-POST-03** Rascunho pode ter conteúdo vazio. Agendar ou publicar exige conteúdo com
  pelo menos 10 caracteres.
- **R-POST-04** Agendado exige `plannedAt` válido.
- **R-POST-16** Ao agendar (ou mudar a data de um agendado), a data precisa ser **amanhã ou
  depois — ou hoje, se ainda não for 9h** (a rotina diária, que publica os agendados, roda às
  9h; depois disso o post ficaria parado até o dia seguinte). O editor só oferece datas
  válidas e explica; a API recusa (422) o resto. Editar um agendado sem mudar a data continua
  livre, mesmo atrasado. Rascunho com data no calendário não segue esta regra. O horário fica
  em `app/config/schedule.js` e um teste confere que bate com o `vercel.json`.
- **R-POST-05** Data vinda do formulário (`YYYY-MM-DD`) é gravada às **12:00 UTC** (9h em
  Brasília): cai no mesmo dia em todos os fusos do Brasil e fica antes da rotina diária.
- **R-POST-06** Ao publicar, `publishedAt` = agora — **exceto** se o post já tinha
  `publishedAt` (republicação mantém a data original). Quem decide é o servidor: o
  `publishedAt` enviado pelo painel é ignorado.
- **R-POST-15** O editor só grava campos editáveis. Métricas (`views`, `favorites`,
  `shares`, `commentsCount`), lixeira (`deletedAt`), vitrine (`pinnedOrder`, `highlight`),
  datas do sistema, operadores do MongoDB (`$inc`…) e caminhos com ponto
  (`linkedin.status`) vindos do navegador são descartados. Campos de texto com outro tipo
  respondem 422. Quem garante é o esquema da rota (`app/validation/posts.schemas.js`, VAL-01).
- **R-POST-07** Slug (endereço) é gerado do título no primeiro salvamento (`slugify`,
  minúsculas, sem acento). Se já existir, ganha sufixo `-1`, `-2`… Símbolos viram palavras em
  português: `&` → "e", `R# Documentação do sistema — Blog marck0101

> Estado do código em **02/11/2026**. Documento vivo: toda mudança de regra de negócio
> atualiza a seção correspondente **no mesmo commit**.
>
> Cada regra tem um código (`R-POST-03`, `R-EMAIL-02`…). Antes de refatorar ou otimizar
> performance, confira a lista de regras da área: se o comportamento descrito mudar, a
> mudança tem que ser intencional.

## Sumário

1. [Visão geral e arquitetura](#1-visão-geral-e-arquitetura)
2. [Post: ciclo de vida](#2-post-ciclo-de-vida)
3. [Calendário editorial](#3-calendário-editorial)
4. [Seasons (séries)](#4-seasons-séries)
5. [Email: avisos de post e envios](#5-email-avisos-de-post-e-envios)
6. [Assinantes e públicos](#6-assinantes-e-públicos)
7. [LinkedIn](#7-linkedin)
8. [Vitrine, destaques e engajamento do leitor](#8-vitrine-destaques-e-engajamento-do-leitor)
9. [Comentários](#9-comentários)
10. [Histórico de versões e lixeira](#10-histórico-de-versões-e-lixeira)
11. [Rotina diária (cron)](#11-rotina-diária-cron)
12. [Dashboards: como ler](#12-dashboards-como-ler)
13. [Como identificar erros e acertos](#13-como-identificar-erros-e-acertos)
14. [Segurança: o que existe](#14-segurança-o-que-existe)
15. [Feedback ao usuário no painel](#15-feedback-ao-usuário-no-painel)
16. [Brechas e oportunidades de melhoria](#16-brechas-e-oportunidades-de-melhoria)
17. [Checklist para refatorar sem perder regra](#17-checklist-para-refatorar-sem-perder-regra)
18. [Convenções do código (manutenção e suporte)](#18-convenções-do-código-manutenção-e-suporte)
19. [Caixinha de sugestões](#19-caixinha-de-sugestões)
20. [Mapa de conteúdo](#20-mapa-de-conteúdo)
21. [Cockpit](#21-cockpit)

---

## 1. Visão geral e arquitetura

O blog é um sistema editorial completo de uma pessoa só: escrever, agendar, publicar,
avisar assinantes por email, divulgar no LinkedIn e medir o resultado.

| Parte | Tecnologia | Onde roda |
|---|---|---|
| `blog-backend` | Node 22, Express, Mongoose (MongoDB) | Vercel (função serverless, limite ~10 s por requisição) |
| `blog-front` | React 19, Vite, Tailwind, TipTap (editor) | Vercel (estático + função `api/prerender.js`) |
| Imagens | Firebase Storage (convertidas para WebP com `sharp`) | Google Cloud |
| Email | Gmail via Nodemailer (`GMAIL_USER` / `GMAIL_APP_PASSWORD`) | — |
| Análise | GA4, Microsoft Clarity, Meta Pixel (só no domínio de produção, fora do `/admin`) | — |

**Áreas do painel** (`/admin/...`): Dashboard, Posts, Calendário, Seasons, Vitrine, Envios
(campaigns), Assinantes, Públicos (audiences), Comentários, Métricas, Lixeira, Segurança.

**Consequência importante da Vercel serverless:** nada roda "em segundo plano". Tudo que é
demorado (envio de email em massa, publicação agendada) ou cabe dentro de uma requisição,
ou é feito em lotes que o painel/cron chamam de novo.

**Quem acessa o painel:** um único perfil, `admin`. O modelo `User` tem os papéis
`editor` e `user`, mas o middleware de autenticação recusa qualquer papel que não seja
`admin` (`app/middlewares/auth.middleware.js`). Hoje não existe multiusuário de verdade.

---

## 2. Post: ciclo de vida

Arquivos: `app/models/blogpost.model.js`, `app/controllers/posts/` (regras em
`post.rules.js`; rotas do leitor em `post.public.controller.js`, do painel em
`post.admin.controller.js`, histórico em `post.revisions.controller.js`, vitrine em
`post.showcase.controller.js`), `blog-front/src/components/PostEditor`,
`blog-front/src/utils/postStatus.js`.

### 2.1 Status

| Status | Significado | No ar? | Data usada |
|---|---|---|---|
| `draft` (Rascunho) | Ideia ou texto em andamento. Nunca vai ao ar sozinho. | Não | `plannedAt` opcional = data no calendário |
| `planned` (Agendado) | Pronto. A rotina diária publica na data. | Não (até a data) | `plannedAt` obrigatório = data de publicação |
| `published` (Publicado) | No ar. | Sim | `publishedAt` |
| *Na lixeira* | `deletedAt` preenchido, **independente do status** | Não | `deletedAt` |

Existe também o booleano legado `published`, mantido em sincronia com `status`. As rotas
públicas filtram por `published: true` e `deletedAt: null`.

### 2.2 Regras

- **R-POST-01** Título obrigatório, mínimo 3 caracteres.
- **R-POST-02** Categoria obrigatória e de uma lista fechada: `tecnologia, design, carreira,
  negocios, marketing, trafego, growth`. Um post tem **uma** categoria.
  A lista fica só em `app/config/categories.js`: model, validações e `/api/categories`
  leem dali (o front busca de `/api/categories`). Categoria nova = uma linha nesse arquivo.
- **R-POST-03** Rascunho pode ter conteúdo vazio. Agendar ou publicar exige conteúdo com
  pelo menos 10 caracteres.
- **R-POST-04** Agendado exige `plannedAt` válido.
- **R-POST-16** Ao agendar (ou mudar a data de um agendado), a data precisa ser **amanhã ou
  depois — ou hoje, se ainda não for 9h** (a rotina diária, que publica os agendados, roda às
  9h; depois disso o post ficaria parado até o dia seguinte). O editor só oferece datas
  válidas e explica; a API recusa (422) o resto. Editar um agendado sem mudar a data continua
  livre, mesmo atrasado. Rascunho com data no calendário não segue esta regra. O horário fica
  em `app/config/schedule.js` e um teste confere que bate com o `vercel.json`.
- **R-POST-05** Data vinda do formulário (`YYYY-MM-DD`) é gravada às **12:00 UTC** (9h em
  Brasília): cai no mesmo dia em todos os fusos do Brasil e fica antes da rotina diária.
- **R-POST-06** Ao publicar, `publishedAt` = agora — **exceto** se o post já tinha
  `publishedAt` (republicação mantém a data original). Quem decide é o servidor: o
  `publishedAt` enviado pelo painel é ignorado.
- **R-POST-15** O editor só grava campos editáveis. Métricas (`views`, `favorites`,
  `shares`, `commentsCount`), lixeira (`deletedAt`), vitrine (`pinnedOrder`, `highlight`),
  datas do sistema, operadores do MongoDB (`$inc`…) e caminhos com ponto
  (`linkedin.status`) vindos do navegador são descartados. Campos de texto com outro tipo
  respondem 422. Quem garante é o esquema da rota (`app/validation/posts.schemas.js`, VAL-01).
- **R-POST-07** Slug (endereço) é gerado do título no primeiro salvamento (`slugify`,
 → "reais", `%` → "por cento" ("Ação & Reação" → `acao-e-reacao`;
  desde 28/11/2026, antes saía `acao-and-reacao`). Slugs já gravados não mudam.
- **R-POST-08** Mudar o título **não** muda o slug se o slug foi enviado (o editor sempre
  envia). Slug digitado à mão é normalizado com a mesma regra do gerado ("Meu Post!" →
  `meu-post`).
- **R-POST-17** Mudar o endereço **não quebra links**: o post guarda os endereços anteriores
  (`previousSlugs`, só o sistema grava). Quem abre um endereço antigo é levado ao atual — o
  prerender responde **301** (o Google transfere o posicionamento) mantendo UTMs, e o app
  troca a URL. Endereço atual ou antigo de um post nunca é dado a outro (gerado do título
  desvia com `-1`; digitado à mão responde 409). Voltar ao endereço antigo do próprio post é
  permitido. Endereço antigo de post despublicado ou na lixeira dá 404, como o atual.
- **R-POST-09** **Primeira publicação** dispara, em paralelo, o aviso por email
  (seção 5) e o post no LinkedIn (seção 7). Falha em qualquer um dos dois **não desfaz** a
  publicação.
- **R-POST-10** Despublicar (voltar para rascunho) tira o post do ar, mantém `publishedAt`
  e **não** gera novo email nem novo LinkedIn ao republicar (um aviso por post, ver
  R-EMAIL-01; LinkedIn já fica como `posted`).
- **R-POST-11** Season é opcional (ver seção 4). Se informada, precisa existir.
- **R-CLU-01** Tema (cluster) é opcional e vem de uma lista fechada em
  `app/config/clusters.js` (servida em `/api/clusters`). Tema novo = uma linha nela.
- **R-CLU-02** No máximo um post **pilar** por tema (`isPillar`): marcar um post como pilar
  tira a marca do pilar anterior do mesmo tema. Pilar exige tema; tirar o tema tira o pilar.
- **R-POST-12** Campos que as rotas públicas devolvem estão numa **lista de permitidos**
  (`PUBLIC_FIELDS`). Campo novo de admin (email, LinkedIn, views) nunca vaza por padrão.
- **R-POST-13** Resumo (`excerpt`) até 160 caracteres (limite no editor). SEO title e
  description têm contador com aviso "o Google vai cortar". Texto alternativo de imagem
  até 125 caracteres.
- **R-POST-14** FAQ do post: pares pergunta (≤200) + resposta (≤1500). Pergunta sem
  resposta (ou o contrário) não é salva. Vira `FAQPage` (schema.org).

### 2.3 Fluxo de uma postagem (do zero ao ar)

```
Ideia
 └─ (opcional) content/<pasta>/post.json + content.html  → scripts/import-draft.js
     (sempre entra como RASCUNHO; nunca publica nem envia email)
 └─ ou direto no painel: Posts → Novo post / clique num dia do calendário
        │
        ▼
Rascunho ──(data opcional no calendário)──► Agendado (data obrigatória)
   │                                            │ rotina diária, ~9h do dia
   │ "Publicar agora"                           ▼
   └──────────────────────────────────────► Publicado
                                               ├─ email: aviso de post novo (se ligado)
                                               └─ LinkedIn (se ligado)
```

No editor, tudo do post fica numa tela: conteúdo, capa, galeria, FAQ, SEO, season,
**email** (seção "Email") e **LinkedIn** (seção "LinkedIn").

Proteções do editor (`PostEditor/index.jsx`):
- aviso ao sair com alterações não salvas (navegação interna e fechar a aba);
- rascunho local no navegador a cada 30 s, oferecido para restaurar ao reabrir;
- `Ctrl+S` salva;
- confirmação "enviar para N pessoas?" antes de publicar quando o email está ligado;
- aviso de conflito de data quando o dia já tem outro post, com sugestão da próxima
  terça/sexta livre.

### 2.4 Conteúdo preparado fora do painel

Pasta `content/` + scripts (ver `content/_modelo/GUIA.md`):

- `scripts/import-draft.js content/<pasta>` — post avulso.
- `scripts/import-season.js content/<season>` — season inteira (`season.json` + HTMLs).
- Sem `--apply` só simula; `--prod` aponta para produção; `--update` atualiza rascunho
  existente com o mesmo slug.
- **R-IMPORT-01** Sempre grava como rascunho. Post existente que não é rascunho nunca é
  alterado.
- **R-IMPORT-02** `import-season` recusa conteúdo com trechos proibidos (ex.: prefixo
  interno `GH_`).
- **R-IMPORT-03** O HTML importado passa pela mesma limpeza do painel (R-HTML-01).

### 2.5 HTML do conteúdo

- **R-HTML-01** O HTML de posts e envios é **limpo ao salvar** (`app/utils/sanitizeHtml.js`):
  ficam só as tags e atributos que o editor produz (títulos, parágrafos, listas, citação,
  código, links, imagens com tamanho, alinhamento, tabela). Script, eventos (`onerror=`…),
  iframe, formulário, `<style>` e `javascript:` somem. Vale para criar, editar, restaurar
  versão e importar.
- **R-HTML-02** Link com `target="_blank"` ganha `rel="noopener noreferrer"`.
- **R-HTML-03** O front limpa de novo ao exibir (`src/utils/safeHtml.js`, DOMPurify), sem
  campos de formulário. É a segunda camada, para conteúdo antigo e versões do histórico.
- **R-HTML-04** Recurso novo no editor (vídeo, embed…) exige incluir a tag na lista de
  permitidos, com teste em `tests/security/sanitize-html.test.mjs` — senão ela some ao salvar.
- **R-HTML-05** Leitura em caminhos (P-28): `<section>` e `<div>` passam, só com `id`, `data-path`,
  `data-path-branch`, `data-path-end` (section) e `data-path-choice`, `data-path-step` (div);
  `id` também em `h2` e `h3`. O valor precisa casar com `[a-z0-9-]{1,40}`, senão o atributo some.
  Âncoras `href="#..."` já passavam. Qualquer outro atributo continua saindo.
- Conteúdo já gravado: `scripts/sanitize-content.js` (relatório; `--apply` limpa o que tem risco).

---

## 3. Calendário editorial

Arquivos: `blog-front/src/pages/Admin/Calendar.jsx`, `PostStatusField`,
`app/utils/calendarRange.js`, rotas `GET /api/posts/calendar` e `GET /api/campaigns/calendar`.

### O que é

Uma visão no tempo de **tudo que sai do blog**: posts (por status) e envios de email. Serve
para planejar a cadência, ver buracos e conflitos, e mover ideias de data.

### O que faz

- **Visões**: mês, semana ou período personalizado (até 366 dias). Visão, data e filtros
  ficam na URL (`?visao=&data=&de=&ate=`) e sobrevivem ao recarregar.
- **Mostra posts** em cada dia:
  - publicado → no dia de `publishedAt`;
  - agendado ou rascunho com data → no dia de `plannedAt`;
  - rascunho **sem** data → no dia em que foi criado, com borda tracejada.
- **Cores**: verde publicado, azul agendado, cinza rascunho, tracejado rascunho sem data,
  **laranja = agendado atrasado** (data passou e não foi ao ar).
- **Mostra envios de email** (contorno colorido, ícone ✉️): enviado, com falha, enviando,
  rascunho. Aviso automático de post aparece com o título do post.
- **Filtros** multi-seleção: Publicados, Agendados, Rascunhos, Envios (com contagem).
- **Arrastar rascunho** para outro dia muda o `plannedAt`. Pede confirmação, com opção
  "não perguntar de novo hoje" (vale até meia-noite, neste navegador) e oferece
  **Desfazer** no aviso.
- **Clicar num dia vazio** abre "Novo post" com aquela data preenchida.
- **Publicar agora** a partir do calendário.

### O que NÃO faz

- **Não move agendados nem publicados** arrastando — só rascunhos. Agendado tem data real
  de publicação; para mudar, edite o post.
- **Não agenda envios de email.** Envio avulso sai na hora em que você clica "Enviar". O
  calendário só mostra quando aconteceu (ou a última edição, se rascunho).
- **Não agenda LinkedIn** separado do artigo. O LinkedIn sai junto com a publicação.
- **Não publica em horário escolhido.** Agendamento é por **dia**; a publicação acontece
  quando a rotina diária roda (~9h de Brasília).
- **Não bloqueia dois posts no mesmo dia.** Só avisa e sugere outra data.
- Não mostra métricas do post (isso é Dashboard/Métricas/Vitrine).

### Regras

- **R-CAL-01** Só rascunho muda de dia por arraste.
- **R-CAL-02** Cadência sugerida: terça e sexta (`PREFERRED_WEEKDAYS` em `PostStatusField`).
- **R-CAL-03** O backend devolve 1 dia a mais em cada ponta do intervalo (servidor em UTC,
  painel agrupa no fuso do navegador); o front descarta o que cai fora da grade.

---

## 4. Seasons (séries)

Arquivos: `app/models/season.model.js`, `app/controllers/season.controller.js`,
`blog-front/src/pages/Admin/Seasons.jsx`, `SeasonNav`, `SeasonPage`.

### O que é

Uma **season** é uma série de posts que se complementam e têm ordem de leitura (ex.:
"Mídia paga na prática", do primeiro clique ao checklist final). Cada post da série é um
**episódio**.

### Todo post tem season?

**Não.** Season é opcional. A maioria dos posts pode (e deve) ser **avulsa**. Use season
quando o leitor ganha lendo na sequência; use post avulso quando o texto se sustenta
sozinho.

| | Post avulso | Episódio de season |
|---|---|---|
| Campo `season` | `null` | slug da season |
| `seasonOrder` | vazio | número do episódio (ordem de leitura) |
| Página `/seasons/<slug>` | — | lista o episódio |
| Navegação anterior/próximo | — | sim (`SeasonNav`) |
| Progresso "continuar de onde parei" | — | sim (no navegador do leitor) |

### Regras

- **R-SEASON-01** Season tem título (3–100), slug (minúsculas, números, hífen), descrição
  (≤600), ordem na página `/seasons` e FAQ próprio.
- **R-SEASON-02** O slug `admin` é reservado.
- **R-SEASON-03** **Season sem episódio publicado não existe para o leitor** — nem o nome
  aparece (404 na página dela, fora da lista `/seasons`).
- **R-SEASON-04** Episódios são ordenados por `seasonOrder` e, empatando, por data de
  publicação. Só episódios publicados aparecem.
- **R-SEASON-05** Trocar o slug de uma season atualiza todos os posts que usam ela.
- **R-SEASON-06** Excluir season só é permitido se **nenhum** post usa ela — inclusive posts
  na lixeira.
- **R-SEASON-07** A season inicial (`config/seasons.js`) é cadastrada sozinha no banco na
  primeira vez; depois disso, tudo é pelo painel.
- **R-SEASON-08** Tempo de leitura da season = soma dos episódios publicados (~200
  palavras/minuto, mínimo 1 min por episódio).

---

## 5. Email: avisos de post e envios

Arquivos: `app/services/campaign.service.js`, `app/controllers/campaign.controller.js`,
`app/services/tracking.service.js`, `app/templates/campaign.email.js`,
`blog-front/src/components/PostEmailSection`, `pages/Admin/CampaignEditor.jsx`.

Existem **dois tipos de envio** (`Campaign.kind`), e os dois aparecem em **Envios**:

| | Aviso de post novo (`post-notification`) | Envio avulso (`custom`) |
|---|---|---|
| Criado por | Sistema, na 1ª publicação do post | Você, em Envios → Novo |
| Conteúdo | Capa + título + chamada curta + botão "Ler no blog" | HTML livre, pode ligar a um post |
| Configurado em | Seção "Email" do editor do post | Editor de envio |
| Quando sai | Na publicação (manual ou agendada) | Quando você clica Enviar |

### 5.1 Aviso de post novo — como preparar

Na seção "Email" do editor:
- **Avisar assinantes** (`emailNotify`, ligado por padrão).
- **Assunto** — vazio usa `Novo artigo: <título> | marck0101`.
- **Pré-cabeçalho** (texto ao lado do assunto na caixa de entrada) — vazio usa o resumo.
- **Chamada** (`emailTeaser`) — vazio usa o resumo. O email **não** copia o artigo: desperta
  interesse e leva ao blog.
- **Público** — padrão "categoria do post" (ver 6.2).
- **Enviar teste** — manda para o seu email, com `[TESTE]` no assunto, mesmo antes de salvar.

### 5.2 Regras de email

- **R-EMAIL-01** **Um aviso por post, para sempre.** Se já existe um `post-notification`
  para aquele post, nada é criado nem enviado de novo — nem ao despublicar e republicar.
- **R-EMAIL-02** O público "categoria do post" é resolvido **na hora da publicação** com a
  categoria atual do post.
- **R-EMAIL-03** Se o público tem 0 pessoas ativas, ou o Gmail não está configurado, o aviso
  é criado como **rascunho** em Envios e **não sai sozinho depois**: precisa ser enviado
  pelo painel. Para não ser esquecido, aparece em vermelho no topo do **Dashboard** (com
  link para o envio) e no email diário de alertas, até ser enviado
  (`campaign.service.unsentPostNotices`).
- **R-EMAIL-04** A lista de destinatários é **congelada** no primeiro envio (snapshot em
  `recipients`). Quem assinar depois não entra; quem cancelar no meio é marcado como falha
  ("inscrição cancelada") e não recebe.
- **R-EMAIL-05** Envio em lotes de 5 em paralelo, com orçamento de 7 s por chamada. Se não
  couber, o envio fica **"enviando"**; o painel chama de novo, e a rotina diária retoma os
  que ficaram parados.
- **R-EMAIL-06** Envio iniciado não pode ser editado nem excluído (só rascunho).
- **R-EMAIL-07** "Tentar de novo" volta só as falhas para pendente.
- **R-EMAIL-08** Duplicar: "cópia" (mesmo público) ou "novos membros" (só membros ativos que
  ainda não receberam o original).
- **R-EMAIL-09** Botão "Ler no blog" só aparece se o post ligado estiver publicado.
- **R-EMAIL-10** Links para o próprio blog ganham UTM automaticamente:
  `utm_source=newsletter`, `utm_medium=email`, `utm_campaign=aviso-post-<slug do post>`
  (até 100 caracteres), `utm_content=link-texto | botao-rodape` (Padrão de UTM 1.2, desde
  25/12/2026; o único botão fica depois do texto). Sem post publicado ligado, e em envio
  avulso, a campaign segue a regra antiga: `aviso-post-` ou `envio-` + slug do assunto.
  Antes de 25/12 os valores eram `aviso-post-<assunto>`, `link_texto` e `botao_ler_no_blog`.
  Links externos ficam como estão. Link que já tem UTM não é alterado.
- **R-EMAIL-11** Rastreio (pixel de abertura + clique) só em envios reais; email de teste
  nunca é rastreado.
- **R-EMAIL-12** Todo email tem link de cancelamento e os cabeçalhos `List-Unsubscribe` +
  `List-Unsubscribe-Post: List-Unsubscribe=One-Click` (botão "cancelar inscrição" do
  Gmail/Yahoo, RFC 8058). Cancelar pelo link de um envio atribui a saída àquele envio.
- **R-EMAIL-13** Conteúdo para membros (`audience.type = members`) ganha selo de conteúdo
  exclusivo no template.
- **R-EMAIL-14** No máximo **1 e-mail automático por dia** por assinante (aviso de post e
  resumo semanal; dia de Brasília). Trava atômica em `Subscriber.lastAutoEmailDay`: quem já
  recebeu hoje fica como `skipped` no envio. Envio que falha devolve a vaga. Envio manual
  (`custom`) não usa nem respeita a trava.
- **R-EMAIL-15** Modo da newsletter (`NewsletterSettings`, painel em `/api/newsletter/settings`):
  `post` (padrão, um aviso por post) ou `semanal` (nenhum aviso por post; um resumo no dia da
  semana escolhido, dentro da rotina diária). O resumo leva 2 ou 3 posts publicados desde o
  último resumo (só 1 novo: completa com o anterior; nenhum novo: não envia), assunto editável
  (`{titulo}` = título do primeiro post) e UTM `newsletter / email / newsletter-semana-AAAA-MM-DD /
  link-N`. Um resumo por dia: `digestKey` único no banco.

### 5.3 Rastreio: o que conta

- **Abertura** = pixel carregado **ou** clique (quem bloqueia imagem mas clicou, abriu).
- **Clique** = link rastreado (URL assinada com HMAC; sem assinatura válida redireciona para
  a home — não vira redirecionador aberto).
- **Automático (descartado das taxas)**: user-agent de robô/antivírus (Proofpoint, Mimecast,
  SafeLinks…) ou clique em menos de 10 s após a entrega. Fica registrado, fora das taxas.
- Envios anteriores ao rastreio aparecem **sem taxas** (não há como saber).

---

## 6. Assinantes e públicos

Arquivos: `app/models/subscriber.model.js`, `app/controllers/subscriber.controller.js`,
`app/routes/audience.routes.js`, `blog-front/src/components/SubscribeForm`.

### 6.1 Assinante

- **R-SUB-01** Inscrição pública: email válido + categorias de interesse (opcional) + origem
  (página, post, UTM, referrer, primeira página da visita).
- **R-SUB-02** A resposta é **a mesma** para email novo e já inscrito (não revela quem é
  assinante). Assinante ativo que se inscreve de novo **não é alterado**.
- **R-SUB-03** Quem tinha cancelado e se inscreve de novo volta a ativo, com as categorias
  novas.
- **R-SUB-04** Limite: 5 inscrições por IP a cada 30 min.
- **R-SUB-05** Plano: `free` (recebe avisos de posts) ou `member` (recebe também envios
  exclusivos). Mudar o plano reinicia o "membro desde".
- **R-SUB-06** Cancelar pelo link do email é idempotente: clicar de novo não muda a data.
- **R-SUB-09** **Abrir o link não cancela.** O GET só leva à página `/cancelar-inscricao`
  do blog, que pede confirmação; quem cancela é o POST (botão da página ou o cancelamento em
  um clique do provedor de email). Motivo: antivírus de email abrem todos os links ao receber.
  O token chega à página depois do `#` (não vai a servidor), sai da barra de endereço ao
  abrir, e a página fica fora do GA4/Clarity/Pixel.
- **R-SUB-07** Excluir assinante no painel é **definitivo** (não vai para lixeira) e atende o
  pedido de exclusão da LGPD: apaga o cadastro (email, nome, categorias, anotações, origem) e
  troca o email por "(removido)" no histórico de todos os envios que a pessoa recebeu. Os
  números dos envios (entregues, aberturas, cliques) não mudam. Para só parar de enviar,
  existe "Cancelar inscrição", que mantém o cadastro.
- **R-SUB-08** Exportação CSV com os mesmos filtros da lista (separador `;`, BOM UTF-8, e
  células que começam com `= + - @` viram texto — não executam fórmula no Excel).
- **R-SUB-10** Todo cancelamento grava **quando** (`unsubscribedAt`) e **por onde**
  (`unsubscribeReason`): `email` (link ou botão do provedor), `painel` (admin, a pedido) ou
  `limpeza` (admin tirou e-mail inválido ou inativo; `PATCH /api/subscribers/:id` com
  `unsubscribeReason: "limpeza"`). Reativar (painel ou formulário) limpa os dois. Cancelado
  antes do campo aparece como `sem-registro` nas Métricas. Origem da inscrição guarda também
  `utmContent` e `utmTerm`. Saldo líquido mensal: `GET /api/metrics/subscribers/monthly?months=12`
  (entradas, saídas por motivo, saldo).

### 6.2 Públicos de um envio

| Tipo | Quem recebe (sempre só ativos) |
|---|---|
| `post-category` | Quem segue a categoria do post (só no aviso de post) |
| `members` | Membros |
| `all` | Todos |
| `categories` | Quem segue ao menos uma das categorias escolhidas |
| `selected` | Pessoas escolhidas uma a uma |
| `lists` | Quem está em um ou mais **públicos nomeados** |

"Exceto membros" vale para `post-category`, `all`, `categories` e `lists`.

### 6.3 Públicos nomeados (listas)

- **R-LIST-01** Nome único (sem diferenciar maiúsculas/acentos), inclusive contra os públicos da lixeira. Garantido pelo índice `name_unico_sem_acento` (collation `pt`, strength 1); a troca do índice antigo em produção é feita por `scripts/migrate-audience-name-index.js` (OPERACAO.md).
- **R-LIST-02** Importação de lista exige marcar que as pessoas autorizaram receber emails;
  até 1000 linhas por chamada (o painel divide).
- **R-LIST-03** Lixeira: o público some do painel e dos envios, mas as pessoas continuam
  ligadas a ele; restaurar devolve tudo.
- **R-LIST-04** Não dá para apagar público usado por envio em rascunho ou por email de post
  ainda não publicado.
- **R-LIST-05** Excluir de vez (só da lixeira) desfaz o vínculo; as pessoas continuam
  assinantes.

---

## 7. LinkedIn

Arquivos: `app/services/linkedin.service.js`, `app/routes/linkedin.routes.js`,
`blog-front/src/components/PostLinkedInSection`, `src/utils/linkedin.js`.

### Como funciona

Na seção "LinkedIn" do editor você prepara um post para o **perfil pessoal**:
- **Texto** próprio (não é o artigo; o feed mostra só o começo, o resto fica no "…mais");
- **Imagem** própria (vazia usa a capa do artigo);
- **Comentário** com o link do artigo. `{link}` vira a URL do artigo com UTM
  (`utm_source=linkedin`, `utm_medium=social`, `utm_campaign=post-<slug>` até 100
  caracteres, `utm_content=comentario-fixado`; antes de 25/12/2026 era `comentario` e corte em 80).

Quando o artigo é publicado (manual ou agendado):
1. sobe a imagem para o LinkedIn;
2. cria o post com o texto;
3. comenta o link do artigo.

Fixar o comentário **só dá pelo app do LinkedIn** (a API não permite) — faça manualmente.

### Regras

- **R-LI-01** Link no comentário, não no post (o LinkedIn entrega menos posts com link).
- **R-LI-02** Idempotente: só um processo "pega" o post (`idle/failed → posting`). Se o post
  já foi criado e só faltou o comentário, a nova tentativa faz só o comentário (não duplica).
- **R-LI-03** "Posting" parado há mais de 5 min = tentativa interrompida. Nova tentativa só
  com confirmação ("o post NÃO apareceu no seu perfil?"), para não publicar duas vezes.
- **R-LI-04** Falha no LinkedIn não desfaz a publicação nem o email. O erro fica gravado no
  post e aparece no editor, com botão para tentar de novo.
- **R-LI-05** A conexão vale **60 dias** e não renova sozinha: é preciso reconectar pelo
  painel antes de expirar. O editor mostra quantos dias faltam.
- **R-LI-06** Uma conta conectada por vez; conectar de novo substitui a anterior.
- **R-LI-07** O painel só edita texto, imagem, comentário e liga/desliga. Status, URNs e
  erros são do sistema.
- **R-LI-08** Comentário logo depois do post: se a `/v2` responder 404 (o post ainda não está
  disponível para comentário), espera e repete (2 s e 5 s; `LINKEDIN_COMMENT_RETRY_MS`). Se
  mesmo assim falhar com o post já criado, a rotina diária tenta de novo **só o comentário**
  por até 3 dias (nunca recria o post).

---

## 8. Vitrine, destaques e engajamento do leitor

Arquivos: `app/services/postStats.service.js`, `pages/Admin/Showcase.jsx`.

- **R-VIT-01 Fixados**: até 3 posts no topo da home, na ordem do painel. Fixados não
  repetem na lista da home. Ir para a lixeira desafixa.
- **R-VIT-02 Destaques da semana** (até 4): primeiro os **forçados** no painel (mais recentes
  primeiro), depois os **mais lidos dos últimos 7 dias**. Fixados e posts marcados
  "esconder" nunca entram.
- **R-VIT-03** "Últimos 7 dias" inclui hoje e usa o fuso de Brasília.
- **R-VIT-04 Continue lendo** (fim do post): 3 posts da mesma categoria, mais lidos
  primeiro; se faltar, completa com os mais lidos das outras. Nunca o próprio post.
- **R-VIT-04b Lugar do post novo** no Continue lendo: se o post mais novo do mesmo tema
  (cluster; sem cluster, a categoria), publicado nos últimos 30 dias, não entrou, ele fica com o
  último lugar automático. Os escolhidos à mão nunca saem. Motivo: post novo tem 0 leituras e
  ficava sem link interno de dentro do texto dos outros posts.
- **R-ENG-01** Favoritar, desfavoritar, compartilhar (por canal) e "visita por link
  compartilhado" são **anônimos**: só somam contadores do post. Limite de 60 eventos por IP
  a cada 10 min.
- **R-ENG-02** Favoritos do leitor ficam no navegador dele (não há conta de leitor para isso).
- **R-ENG-03** Leitura de post = evento `view` enviado pelo navegador ao abrir o post
  (`src/utils/postViews.js`), uma vez por post por sessão, nunca do navegador do autor. A API
  ignora user-agent de robô (`app/utils/userAgent.js`). Abrir o post pela API (`GET /slug`)
  **não** conta nem grava nada: é só leitura (também deixa a página mais leve para o banco).

---

## 9. Comentários

Arquivo: `app/routes/comment.routes.js`, `pages/Admin/Comments.jsx`, `components/Comments`.

- **R-COM-01** Leitor entra com Google para comentar (sessão própria de 30 dias, que não
  serve para o painel).
- **R-COM-02** Comentário entra **pendente** e só aparece depois de aprovado. O próprio autor
  vê os seus pendentes ("aguardando aprovação").
- **R-COM-03** Texto puro, até 2000 caracteres. 5 comentários por IP a cada 10 min; no
  máximo 5 pendentes por pessoa.
- **R-COM-04** Um nível de resposta: resposta sempre presa a um comentário principal
  aprovado do mesmo post.
- **R-COM-05** Resposta do autor do blog (pelo painel) aparece na hora e **aprova** o
  comentário respondido.
- **R-COM-06** O autor do blog recebe email a cada comentário novo.
- **R-COM-07** O leitor pode apagar o próprio comentário (e as respostas que ele recebeu).
- **R-COM-08** Email e id Google do leitor nunca aparecem para o público.

---

## 10. Histórico de versões e lixeira

### Histórico (`app/services/postRevision.service.js`)

- **R-REV-01** Cada gravação que muda **o que o leitor vê** (título, slug, resumo, conteúdo,
  categoria, season, ordem, capa, galeria, FAQ, SEO) cria uma versão nova (v1, v2…).
  Gravação sem mudança não cria versão.
- **R-REV-02** Status, datas, email, LinkedIn, vitrine e métricas **não** entram no
  histórico. Por isso restaurar uma versão não despublica, não reagenda e não reenvia nada.
- **R-REV-03** Restaurar cria uma versão **nova** com o conteúdo antigo (nada é apagado). O
  slug atual é mantido (não quebra links). Se a season da versão foi apagada, o post fica
  na season atual.
- **R-REV-04** Versões só são apagadas na exclusão definitiva do post.

### Lixeira

- **R-TRASH-01** Excluir manda para a lixeira (`deletedAt`) e desafixa da vitrine.
- **R-TRASH-02** Restaurar um agendado cuja data já passou o transforma em **rascunho** (senão
  ele iria ao ar sozinho no próximo cron).
- **R-TRASH-03** Exclusão definitiva pede para digitar uma confirmação
  (`TypedConfirmDialog`) e só vale para post que **já está na lixeira** (a API responde 409
  para os demais). Apaga o post, o histórico, os comentários e as estatísticas diárias dele.
  Envios ligados ao post **ficam** (histórico de quem recebeu o quê), sem o vínculo.

---

## 11. Rotina diária (cron)

`vercel.json` → `GET /api/cron/daily` na hora das **12h UTC (9h de Brasília)**, protegida por
`CRON_SECRET`. A Vercel não garante o minuto: no plano Hobby, o cron roda em qualquer momento
dentro da hora (em 07/12/2026, às 12:53 UTC). Código: `app/services/scheduler.service.js`.

1. Publica os **agendados** com `plannedAt <= agora` (mais antigos primeiro), disparando
   email e LinkedIn de cada um.
2. Retoma os envios de email que ficaram em **"enviando"**.
3. **Alertas** (`app/services/alerts.service.js`): se algo precisa de ação, manda **um**
   email de resumo para `ADMIN_EMAIL` (ou `GMAIL_USER`). Sem pendência, nenhum email.
   - **R-ALERT-01** Entram: erros da própria rotina; agendado com data passada que continua
     fora do ar; envio terminado nas últimas 24 h com falha; envio ainda "enviando"; aviso de
     post **publicado** que ficou em rascunho (R-EMAIL-03); LinkedIn de artigo publicado que
     falhou; conexão do LinkedIn a 7 dias ou menos de expirar; LinkedIn desconectado/expirado
     **com** post esperando para sair nele.
   - **R-ALERT-02** Pendência não resolvida volta no email do dia seguinte (é um lembrete,
     não um aviso único). Envio com falha só entra nas 24 h seguintes ao fim.
   - **R-ALERT-03** Falha ao montar ou enviar o alerta nunca derruba a rotina. Títulos e
     mensagens de erro vão escapados no email.

O resumo sai no log da Vercel como `[CRON] {"published":[…],"linkedin":[…],"resumed":[…],"errors":[…]}`.

---

## 12. Dashboards: como ler

### 12.1 Dashboard (`/admin`)

| Bloco | O que mostra | Como ler |
|---|---|---|
| Posts | Total, publicados, rascunhos, agendados, lixeira | Agendados = fila de publicação. Se zero, a cadência vai parar. |
| Comparação mensal | Publicados e assinantes novos neste mês vs. mês passado | Mês do calendário, não "últimos 30 dias". No início do mês sempre parece queda. |
| Rascunhos parados | Rascunhos sem edição há mais de 30 dias | Decida: agendar, juntar com outro ou apagar. |
| Último post | Título e data | Mais de 1 semana sem post = cadência quebrada. |
| Desempenho de conteúdo | 10 posts mais lidos (total histórico) | Ver ressalva sobre "leituras" em 12.4. |
| Termos buscados | O que leitores procuraram na busca do blog (30 dias) | **Busca sem resultado = pauta.** Termo que se repete e você não cobre é sugestão de post. |
| Heatmap | Publicações por dia no ano | Mostra consistência. Buracos longos = períodos sem publicar. |

### 12.2 Métricas (`/admin/metrics`, período 7–365 dias)

**Audiência**
- *Assinantes ativos / membros* — tamanho da base hoje.
- *Novos no período* e *Cancelamentos* — crescimento líquido = novos − cancelamentos.
- *Taxa de crescimento* e *churn* — sobre a base no início do período (aproximada).
- *De onde vêm os novos* — canal da visita em que a pessoa se inscreveu: Email, Pago,
  Social, Campanha (UTM), Busca orgânica, Outros sites, Direto, Cadastro manual.
- *Posts que mais geram assinantes* — inscrições feitas dentro do post. A "conversão" divide
  pelas **leituras totais** do post (não do período): use para comparar posts entre si, não
  como taxa absoluta.
- *Onde a pessoa se inscreveu* — home, post, etc.

**Email** (só envios com rastreio)
- *Abertura* = aberturas únicas ÷ entregues. Leia como **tendência**: Apple Mail e alguns
  clientes carregam o pixel sozinhos (abertura inflada); quem bloqueia imagem e não clica
  não conta.
- *Clique* = cliques únicos ÷ entregues. **É a métrica mais confiável do email.**
- *CTOR* = cliques ÷ aberturas: qualidade do conteúdo para quem abriu.
- *Cancelamento por email* = saídas pelo link ÷ entregues. Acima de ~0,5% por envio merece
  atenção (assunto, frequência ou público errado).
- *Desempenho por envio* e *Links mais clicados* (pessoas únicas).

**Engajamento nos posts**
- Favoritos, compartilhamentos (botão usado), visitas que chegaram por link compartilhado
  (`utm_medium=share`) e comentários.
- Compartilhamento sem visitas = as pessoas divulgam mas ninguém clica (título/imagem fraca
  na rede). Visitas altas com poucos compartilhamentos = poucos compartilhamentos muito bons.

### 12.3 Vitrine (`/admin/showcase`)

Ranking dos mais lidos em 7 dias, com favoritos, compartilhamentos e comentários totais, e o
que está nos destaques agora (e por quê: forçado ou automático).

### 12.4 O que conta como "leitura" (views)

Desde a **BIZ-02** (deploy em produção em 09/11/2026), uma leitura é: **o navegador de
uma pessoa abriu o post**, contado **uma vez por post por sessão** (recarregar não soma).
Não contam robôs (pelo user-agent), o prerender e o seu navegador de autor (o mesmo critério
do GA4: `?notrack=1` ou ter entrado no painel).

As nossas auditorias também não contam: desde 29/12/2026 qualquer user-agent com `audit`
(ex.: `auditoria-indexacao/1.0`) é tratado como robô. Antes disso, a auditoria de indexação
de 21/12/2026 entrou como leitura (54 no dia) e o Lighthouse de 24/12/2026, que usa um
user-agent de celular comum sem `Lighthouse` (versão 13.6), também. Por isso os scripts
com navegador bloqueiam o POST de leitura (`/api/posts/public/:id/engage`); ver
`C:\dev\saidas\blog\_tools\LEIA-ME-medicao.md`. O dado antigo no banco não foi corrigido.

**Antes da BIZ-02** o número somava robôs e o prerender, contava o autor e perdia as visitas
servidas pelo cache da CDN. **Não compare números de antes e depois da data do deploy**: o
total histórico de cada post (`views`) mistura os dois critérios; os "últimos 7 dias" ficam
limpos uma semana depois do deploy.

Para audiência absoluta, o **GA4** continua a referência (evento `post_view`); ele também
perde quem recusa cookies analíticos, então os dois números não vão bater exatamente.

---

## 13. Como identificar erros e acertos

### 13.1 Onde os erros aparecem

**Primeiro lugar: o email "[Blog] N pendência(s)"** da rotina diária (~9h). Ele lista o que
está abaixo, com link direto para o painel. Sem email = sem pendência conhecida.

| Sinal | Onde ver | O que fazer |
|---|---|---|
| Post **laranja** no calendário | Calendário | Agendado não foi ao ar. Ver log do cron na Vercel. |
| Envio "com falha" / "parcial" | Envios, calendário (contorno vermelho) | Abrir o envio, ver o erro por destinatário, "Tentar de novo". |
| Envio parado em "enviando" | Envios | Abrir e continuar; o cron também retoma no dia seguinte. |
| Aviso de post em **rascunho** | Envios, seção Email do post | Público vazio ou Gmail sem credencial (R-EMAIL-03). Enviar manualmente. |
| LinkedIn "falhou" | Seção LinkedIn do editor | Ler o erro, conferir no perfil, tentar de novo. |
| LinkedIn perto de expirar | Seção LinkedIn do editor (dias restantes) | Reconectar. |
| Fila de posts curta | Calendário | Menos de 2 agendados nos próximos 14 dias (meta: 1 post por semana). Revisar um rascunho com `content/_modelo/CHECKLIST.md` e agendar. |
| Comentários pendentes | Menu Comentários (contador) | Aprovar/recusar. |
| Rascunhos parados | Dashboard | Decidir o destino. |
| "Erro interno do servidor" | Painel | Falha do servidor (5xx): em produção o detalhe não aparece na tela, ver **Logs da Vercel** do backend (stack completa). Recusas (4xx) mostram o motivo na tela e aparecem no log numa linha `[HTTP 4xx]`, sem stack. |

**Prefixos nos logs da Vercel** (backend): `[CRON]`, `[EMAIL]`, `[CAMPAIGN]`, `[LINKEDIN]`,
`[HISTÓRICO]`, `[TRACK]`, `[STATS]`, `[COMMENTS]`.

**Códigos HTTP que a API usa:** 401 sessão inválida · 403 origem não permitida · 404 não
encontrado · 409 conflito (duplicado, envio já iniciado, LinkedIn já publicado) · 422 dado
inválido (a mensagem é mostrada ao usuário) · 429 muitas tentativas · 502 erro do LinkedIn ·
503 serviço não configurado (Gmail, Firebase, LinkedIn, cron).

**Formato do erro (R-API-01):** todo erro vem como `{ "error": "texto para a pessoa" }`. O
front lê sempre com `errorText(err)` (`src/utils/apiError.js`). Rotas de login, sessão e
limite de tentativas repetem o texto em `message` só durante a transição (DUP-01).

### 13.2 Como saber se um post acertou

Olhe nesta ordem, 7 e 30 dias depois da publicação:
1. **Leituras em 7 dias** (Vitrine) comparadas com os outros posts.
2. **Assinantes gerados** pelo post (Métricas → Posts que mais geram assinantes).
3. **Clique no email** do aviso (Envios → o envio do post).
4. **Compartilhamentos e visitas por compartilhamento** (Métricas → Engajamento).
5. **Comentários**.
6. **GA4** para tempo de leitura e origem; **Clarity** para ver até onde as pessoas rolam.

---

## 14. Segurança: o que existe

**Sim, há validadores de segurança em várias camadas.** Inventário:

### Acesso ao painel
- Login em **duas etapas obrigatórias**: Google (principal) ou email+senha (reserva) →
  **código do app autenticador (TOTP)** ou código de recuperação. Nenhum caminho pula a
  etapa 2 em produção.
- Conta Google vinculada no primeiro login; depois, só aquela conta entra.
- Segredo do autenticador criptografado no banco (AES-256-GCM); código TOTP não vale duas
  vezes; 10 códigos de recuperação de uso único (guardados como hash).
- Sessão em **cookie httpOnly** (JavaScript da página não lê o token), 7 dias, `SameSite=Lax`,
  `Secure` em produção.
- Sair, trocar senha ou refazer o 2FA **derruba todas as sessões** (versão de sessão no JWT).
- Toda rota do painel confere: sessão válida, 2FA concluído, usuário ativo e `admin`.
- **CSRF**: ação que altera dados só é aceita vinda de origem do painel (lista em
  `config/origins.js`).
- **Rate limit** no banco (funciona entre instâncias serverless; o IP nunca é gravado, só HMAC curto, R-AUD-08): login 10/15 min, 2FA
  5/15 min, esqueci a senha 5/h, inscrição 5/30 min, comentário 5/10 min, engajamento
  60/10 min.
- "Esqueci a senha" responde igual para email existente ou não; token vale 1 h.
- **Registro de ações do admin** (SEC-09, seção 25): publicar, lixeira, exclusão definitiva, envios, plano/exclusão de assinante, season, LinkedIn manual e login (sucesso e falha), por 365 dias, sem dado pessoal de assinante e com IP em hash. Consulta: `GET /api/admin/audit`.

### Entrada de dados
- HTML de posts e envios limpo ao salvar e de novo ao exibir (seção 2.5).
- Editor de post só grava campos editáveis; tipos errados respondem 422 (R-POST-15).
- Query string em modo "simple" e parâmetros convertidos para texto (`str()`): bloqueia
  injeção de operadores do MongoDB (`?search[$ne]=x`).
- Busca escapada (`escapeRegex`): texto do leitor nunca vira expressão regular (ReDoS).
- Validação de modelo (Mongoose) e validações de negócio com mensagem clara (422).
- Upload: só JPEG/PNG/WEBP, até 5 MB, convertido para WebP no servidor.
- Comentários: texto puro, caracteres de controle removidos, redirecionamento só para
  páginas do próprio blog.
- CSV exportado protegido contra injeção de fórmula.
- Links rastreados de email assinados com HMAC (não viram redirecionador aberto).

### Dados expostos
- Rotas públicas devolvem só campos de uma **lista de permitidos**.
- Inscrição não revela se o email já é assinante.
- Token de assinante e de LinkedIn nunca saem nas listagens.

### Cabeçalhos
- API: `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy`, sem
  `X-Powered-By`, CORS restrito.
- Front: os mesmos + `Permissions-Policy` e a CSP completa. `/admin` com `noindex`.
- **CSP valendo** (`Content-Security-Policy` no `vercel.json` do front, SEC-02; esteve em
  `Report-Only` de 09/11 a 17/11/2026): scripts só do próprio site, GA4, Clarity e Meta
  Pixel; **nenhum script inline**; `frame-src 'self'` (post com vídeo do YouTube exige
  liberar o domínio). O que for bloqueado aparece nos logs do backend como
  `[CSP] <diretiva> bloquearia <endereço> em <página>` e fica agrupado na coleção
  `cspreports` por 30 dias (`GET /api/csp-report`, com login). O teste
  `api/csp.test.js` do front trava a política.
  - **R-CSP-01** Dados do prerender vão em blocos `<script type="application/json">`
    (não executáveis), nunca em `<script>window.x = …</script>`.
  - **R-CSP-02** Ferramenta nova de terceiro (chat, vídeo, outro pixel) exige incluir o
    domínio na política no mesmo PR, senão ela é bloqueada em produção.
  - **R-CSP-03** O GA4 com sinais do Google manda parte das batidas para
    `www.google.com` (ou o domínio regional, como `google.com.br`) e `*.g.doubleclick.net`;
    por isso eles estão no `connect-src`.

---

## 15. Feedback ao usuário no painel

**Sim, existe feedback para salvar, cancelar, excluir etc.** Inventário:

| Ação | Feedback |
|---|---|
| Salvar post | Botão muda de texto ("Salvando…", "Publicar", "Agendar publicação", "Salvar rascunho", "Salvar alterações"); aviso verde/vermelho com o resultado; validação antes de enviar (título, categoria, data do agendado) |
| Sair do editor sem salvar | Diálogo de confirmação (navegação interna) e aviso do navegador (fechar aba) |
| Rascunho local | Faixa "Há alterações não salvas de <data>" com Restaurar / Descartar |
| Publicar com email | Confirmação "enviar para N pessoas?" |
| Restaurar versão | Confirmação; avisa que alterações não salvas serão descartadas |
| Mover rascunho no calendário | Confirmação + "Desfazer" no aviso |
| Excluir (posts, envios, seasons, públicos, comentários, assinantes) | `ConfirmDialog` |
| Excluir definitivamente da lixeira | Confirmação digitada (`TypedConfirmDialog`) |
| Erros da API | Mensagem do servidor (422/409) mostrada no aviso vermelho |
| Ações em Assinantes (cadastrar, editar, remover, cancelar, reativar, mudar plano, tirar do público, exportar) | Aviso de sucesso citando o email; erro com o motivo da API |
| LinkedIn (conectar, desconectar, publicar de novo) | `ConfirmDialog` para desconectar e para repetir tentativa interrompida; aviso de sucesso/erro |
| Carregamento | Skeletons nas listas e no editor |

**Padrões (DUP-04):**
- **R-UX-01 Aviso de resultado:** sempre pelo `useToast()` (`src/hooks/useToast.js`), nunca
  estado próprio da tela nem `alert()`. Um aviso por vez; o novo substitui e reinicia o
  tempo. Sucesso 3,5 s, erro 6 s, com ação ("Desfazer") 7 s; pausa com mouse/foco em cima;
  botão de fechar. Leitor de tela: sucesso é `status`, erro é `alert`.
- **R-UX-02 Confirmação:** sempre pelo `ConfirmDialog`, nunca `window.confirm()`. Esc e
  clique fora cancelam, o foco começa em "Cancelar" e volta ao botão de origem ao fechar.
- **R-UX-03** Toda ação que grava dá retorno: sucesso visível ou erro com o motivo.

---

## 16. Brechas e oportunidades de melhoria

Ordenadas por impacto. Itens riscados já foram resolvidos (código da tarefa no BACKLOG.md).

### Regras de negócio / comportamento

1. ~~**Agendar para hoje depois das 9h só publica amanhã.**~~ — resolvido na BIZ-01 (R-POST-16).
2. ~~**Contador de leituras impreciso**~~ — resolvido na BIZ-02 (R-ENG-03, seção 12.4).
3. ~~**Cancelamento de inscrição por GET com um clique.**~~ — resolvido na SEC-03 (R-SUB-09,
   R-EMAIL-12). Texto original: Antivírus de email que "visitam" os
   links podem descadastrar pessoas sem elas saberem. Falta também `List-Unsubscribe-Post`
   (cancelamento em um clique exigido por Gmail/Yahoo para remetentes em volume).
   *Sugestão:* página de confirmação + POST.
4. ~~**Aviso de post esquecido em rascunho**~~ — resolvido: alerta diário (SEC-07) e
   destaque no Dashboard (BIZ-03).
5. ~~**Slug sem normalização e sem redirecionamento**~~ — resolvido na BIZ-04 (R-POST-08 e 17).
6. ~~**Datas no fuso do servidor (UTC)**~~ — resolvido na DUP-06 (R-DATE-01). O bug só
   aparecia em produção: a máquina de desenvolvimento está no fuso do Brasil. Texto original:
   "este mês" do Dashboard,
   heatmap, "agendados hoje" e filtros de data das listas usam UTC; estatísticas de leitura
   usam Brasília. Entre 21h e meia-noite os números podem cair no dia/mês errado.
   *Sugestão:* padronizar `America/Sao_Paulo` em todos.
7. ~~**Exclusão definitiva deixa órfãos**~~ — resolvido na SEC-04 (ver R-TRASH-03).
8. **Limite do Gmail**: conta Gmail comum envia ~500 emails/dia (Workspace ~2000). Com a base
   crescendo, envios vão falhar no meio. **Decisão (03/11/2026):** manter o Gmail até a base
   crescer; a troca será para o email do próprio domínio (marck.mhc@marck0101.com.br, no Zoho Mail desde
   17/11/2026), enviado por um provedor de envio. Ver BIZ-05.
9. ~~**Excluir assinante deixava o email no histórico dos envios**~~ — resolvido na BIZ-06 (R-SUB-07).

### Segurança (defesa em profundidade)

10. ~~**HTML do post é renderizado sem sanitização**~~ — resolvido na SEC-01 (seção 2.5);
    falta a CSP com `script-src` (SEC-02). Texto original:
    (`dangerouslySetInnerHTML` em
    `pages/Blog/Post.jsx` e nas prévias). Hoje só o admin escreve, então o risco depende de
    a conta admin ou um arquivo importado estar comprometido. *Sugestão:* sanitizar com
    DOMPurify no salvamento (backend) e/ou na renderização, e endurecer a CSP com
    `script-src`.
11. Papéis `editor`/`user` existem no modelo mas não têm uso. Se um dia houver outro autor,
    a autorização precisa ser desenhada (hoje é tudo ou nada).

### Feedback / UX

12. ~~Aviso (toast) duplicado em cada tela~~ — resolvido na DUP-04 (R-UX-01). Havia um bug:
    o timer de um aviso fechava o aviso seguinte antes da hora.
13. ~~`alert()` e `window.confirm()` nativos~~ — resolvido na DUP-04 (R-UX-02).
14. ~~Aviso sem `role="status"`~~ — resolvido na DUP-04.

### Engenharia

15. **Não há testes automatizados** (`npm test` só imprime erro). É o maior risco para
    "melhorar performance sem perder regra". *Sugestão:* testes de caracterização das
    regras deste documento antes de qualquer refatoração grande (começar por R-POST,
    R-EMAIL, R-LI e cron).
16. ~~**Categorias em 3 lugares**~~ (resolvido na DUP-02) e ~~regras repetidas entre front e
    back~~ (DUP-05: a API calcula e devolve; ver "Regras que o front só exibe" na seção de API).
17. ~~`blogpost.controller.js` com ~950 linhas~~ — dividido na DUP-07 (`app/controllers/posts/`).
18. READMEs dos dois repositórios ainda são os do template original.

---

## 17. Checklist para refatorar sem perder regra

Antes de abrir o PR de refatoração/performance:

- [ ] Listei as regras (`R-…`) das áreas tocadas e confirmei cada uma, manualmente ou com teste.
- [ ] Rotas públicas continuam devolvendo **só** a lista de campos permitidos.
- [ ] Primeira publicação ainda dispara email **e** LinkedIn, e falha neles não desfaz a publicação.
- [ ] Republicar não reenvia email nem LinkedIn.
- [ ] Agendado continua indo ao ar na rotina diária, e restaurar agendado vencido vira rascunho.
- [ ] Envio continua em lotes (serverless: nada roda em segundo plano).
- [ ] Visualização de post continua **sem** alterar `updatedAt` (`timestamps: false`).
- [ ] Datas `YYYY-MM-DD` continuam gravadas ao meio-dia UTC.
- [ ] Histórico: só campos que o leitor vê; restaurar não muda status nem slug.
- [ ] Season sem episódio publicado continua invisível para o leitor.
- [ ] Rate limits e checagem de origem (CSRF) continuam nas mesmas rotas.
- [ ] Atualizei este documento.
- [ ] Rodei `npm test` nos dois repositórios (a CI também roda no PR).

---

## 18. Convenções do código (manutenção e suporte)

Cada regra abaixo existe em **um lugar só**. Ao mexer no assunto, use o que já existe; se
precisar mudar a regra, mude ali (e o teste correspondente).

### Onde fica cada coisa

| Assunto | Backend (`blog-backend`) | Front (`blog-front`) |
|---|---|---|
| Datas, "hoje", "este mês", filtros de período | `app/utils/dates.js` | — (o navegador já está no fuso de quem usa) |
| Categorias | `app/config/categories.js` | busca em `/api/categories` |
| Formato de erro | `app/utils/http.js` (`errorBody`) e tratador global em `app/app.js` | `src/utils/apiError.js` (`errorText`) |
| HTML de post/envio | `app/utils/sanitizeHtml.js` | `src/utils/safeHtml.js` |
| Aviso de resultado (toast) | — | `src/hooks/useToast.js` |
| Confirmação | — | `src/components/ConfirmDialog` |
| Entrada vinda de fora | `app/utils/sanitize.js` (`str`, `escapeRegex`) | — |
| Formato do que cada rota recebe (esquemas) | `app/validation/` (`validate`, `<área>.schemas.js`) | — |
| Email, categorias, ids (regras de validação) | `app/utils/validators.js` (`isEmail`, `categoriesError`, `isIdList`) | — |
| Limite de tentativas (IP só como HMAC, R-AUD-08) | `app/services/ratelimit.service.js`, `app/utils/ipHash.js` | — |
| Alertas para o admin | `app/services/alerts.service.js` | — |
| Regras do post (o que o editor grava, validação, status, publicação) | `app/controllers/posts/post.rules.js` | `src/utils/postStatus.js` |
| Inscrição vinda de formulário público (newsletter, sugestões) | `app/services/subscription.service.js` (`subscribeEmail`) | — |
| Recurso do blog ligado/desligado, lido por uma rota | `app/routes/settings.routes.js` (`readFeatures`) | `src/utils/features.js` (`useFeatures`) |
| Modo tutorial do painel (recurso `adminTutorial`, global, **desligado por padrão**) | `app/config/features.js` | `src/utils/features.js` (`useAdminTutorial`) |
| Cockpit: ritmo da receita, sinal de vida, página Hoje | `app/services/cockpit*.service.js`, `app/routes/cockpit.routes.js` | `src/pages/admin/Cockpit.jsx` |
| Ligações entre posts (links internos, órfãos) | `app/services/contentMap.service.js` | `src/utils/graphLayout.js` (desenho) |

### Regras de escrita

- **R-DATE-01 Datas:** toda conta de dia, mês ou ano usa `app/utils/dates.js` (fuso de
  Brasília). Nunca `getDate()`, `getMonth()`, `setHours()` ou `new Date(ano, mês, dia)` no
  backend: o servidor roda em UTC e o resultado cai no dia errado entre 21h e meia-noite.
  Os testes rodam em UTC (como a Vercel) justamente para pegar isso.
- **Erro para a pessoa:** `res.status(4xx).json({ error: "frase que explica o que fazer" })`.
  Em português, sem detalhe técnico. Erro inesperado: `next(err)` (o tratador global
  responde e registra).
- **R-API-03 Regras que o front só exibe (DUP-05):** o backend calcula e devolve; o front lê
  o campo. Campos novos (os antigos continuam): `readingMinutes` (post), `statusKey` e
  `audienceLabel` (envio: lista, detalhe, criar/editar/enviar, e `statusKey` no calendário) e
  `linkedinArticleUrl` (post no painel: GET e PUT/POST; link com UTM do slug salvo). O front
  mantém uma cópia só onde precisa antes de salvar (prévia do slug e do link do LinkedIn no
  editor) ou como reserva durante o deploy. As duas contas são conferidas por contrato:
  `tests/contracts/slug-cases.json` e `regras-cases.json` (iguais em `src/utils/contracts/`
  do front, mesmo hash). Código: `app/utils/slug.js`, `app/utils/campaignRules.js`,
  `app/utils/readingTime.js`.
- **R-API-02 Entrada:** toda rota que recebe dados declara o formato num esquema Zod
  (`app/validation/<área>.schemas.js`) e passa por `validate({ body, query })` antes do
  controller. Formato inválido = 422 `{ error }` em português (login: 400 "Dados
  inválidos"); campo fora do esquema é descartado (também na query: o `validate` troca `req.query` por
  versão validada, com padrão e número do Zod; chave usada pelo controller precisa estar no
  esquema). O esquema cuida do **formato** (tipo,
  tamanho, valores permitidos); o controller cuida da **regra** (agendado precisa de data,
  categoria existe, endereço livre). Rota nova sem esquema não passa na revisão.
  Peças comuns em `app/validation/fields.js` (`text`, `id`, `idList`, `categoryList`,
  `dateInput`) e o público de email em `audience.schema.js`.
- **Comentários:** explicam o **porquê** (regra de negócio, limite de serviço, ataque que se
  evita), não o que a linha faz. Regra de negócio importante ganha código `R-…` neste
  documento.
- **Nomes:** em inglês no código (`dayKey`, `errorText`), textos para a pessoa em português.

### Testes

- Backend: `npm test` (Vitest + MongoDB em memória; nada toca DEV/PROD, nenhum email sai,
  nenhuma chamada externa). Helpers em `tests/helpers.mjs` (`asAdmin()`, `createPost()`).
- Front: `npm test` (Vitest + jsdom + Testing Library).
- **Correção de bug começa por um teste que reproduz o bug** (ele falha antes e passa depois).
- Pastas: `tests/security` (acesso e entrada), `tests/posts`, `tests/subscribers`,
  `tests/suggestions`, `tests/dashboard`, `tests/cron`, `tests/utils`, `tests/config`.

### Suporte: por onde começar

1. Email "[Blog] N pendência(s)" (seção 11) e logs da Vercel (prefixos na seção 13).
2. A regra envolvida neste documento (busque pelo assunto ou pelo código `R-…`).
3. O teste da regra: mostra o comportamento esperado com exemplo.
4. O arquivo indicado na tabela acima.

---

## 19. Caixinha de sugestões

Arquivos: `app/models/suggestion.model.js`, `app/routes/suggestion.routes.js`,
`app/validation/suggestions.schemas.js`, `blog-front/src/pages/Blog/Suggestions.jsx` (`/sugestoes`),
`blog-front/src/pages/Admin/Suggestions.jsx` (`/admin/sugestoes`).
Testes: `tests/suggestions/suggestions.test.mjs` e `blog-front/src/pages/Blog/Suggestions.test.jsx`.

O leitor sugere um tema (`topic`), pede para participar de um conteúdo (`participate`) ou
manda outra ideia (`other`), sempre com um assunto (uma das categorias), o texto (10–1500
caracteres) e o email. Nome é opcional. O link "Sugira um tema" fica no rodapé do blog e
leva a página de origem em `?de=`; `?assunto=<categoria>` já deixa o assunto escolhido.

Status no painel: `new` (Novas) → `planned` (Vão virar post) → `done` (Atendidas, ligada a
um post) ou `archived` (Arquivadas). Dá para voltar qualquer uma para Novas.

- **R-SUG-01** A caixinha liga e desliga em **Recursos** (`suggestions`). Desligada: a página
  mostra "caixinha fechada", o link some do rodapé e a API recusa o envio (403). As já
  recebidas continuam no painel.
- **R-SUG-02** **Assinar é escolha, nunca condição.** O formulário tem a caixa "Também quero
  receber os próximos artigos", desmarcada. Marcada: inscreve com todos os temas
  (`source.location = "suggestion"`) pelas mesmas regras da newsletter (R-SUB-02/03: quem já
  assina não é alterado). Motivo: consentimento casado não vale pela LGPD, e quem é inscrito
  sem querer marca spam, o que derruba a entrega dos outros envios. A resposta é a mesma
  para todo mundo (não revela quem assina). Sugestão de quem já assina aparece ligada ao
  cadastro ("já é assinante").
- **R-SUG-03** Limite: 3 sugestões por IP por hora. Campo escondido (`website`) pega robô:
  preenchido, a API responde sucesso e não guarda nada.
- **R-SUG-04** Atendida precisa do post que a atendeu (post fora da lixeira).
- **R-SUG-05** **Privada por padrão.** No blog (`/sugestoes`, "Vocês pediram, saiu") só aparece
  sugestão atendida, ligada a post **publicado**, com **texto público** escrito pelo admin (até
  300 caracteres) e com "Mostrar no blog" ligado. O texto original e o email nunca saem da
  API pública; o primeiro nome só aparece se a pessoa marcou a autorização no formulário.
  Voltar de atendida, tirar o post ou apagar o texto público tira do blog sozinho; post
  despublicado ou na lixeira some da vitrine sem mexer na sugestão.
- **R-SUG-06** Excluir sugestão é definitivo (pedido de exclusão da LGPD). A inscrição na
  newsletter, se a pessoa pediu, continua (sai pelo link do email ou em Assinantes). Excluir
  o assinante só desfaz o vínculo com as sugestões dele.
- **R-SUG-07** Ao marcar como atendida, o admin pode avisar a pessoa por email com o link do
  post ("Sua sugestão virou post"). Só com o post publicado e **uma vez só** (`notifiedAt`).
- **R-SUG-08** O autor do blog recebe email a cada sugestão nova; a sidebar mostra quantas
  estão em Novas.
- **R-SUG-09** O resumo diário de pendências (email `[Blog] N pendência(s)`, `alerts.service`)
  ganha um item "Sugestões paradas" quando há sugestão em **Novas há mais de 7 dias**
  (`createdAt` anterior a 7 dias; outros status não contam). O item traz a contagem e o link
  para `/admin/sugestoes`, conta como 1 pendência e sem sugestão parada o email não muda.
  O resumo da manhã no Telegram usa outra fonte (`buildHoje`) e não inclui esse item.

---

## 20. Mapa de conteúdo

Arquivos: `app/services/contentMap.service.js`, rota `GET /api/dashboard/content-map`
(`app/routes/dashboard.routes.js`), `blog-front/src/pages/Admin/ContentMap.jsx` (`/admin/mapa`),
`blog-front/src/utils/graphLayout.js`.
Testes: `tests/dashboard/content-map.test.mjs` e `blog-front/src/utils/graphLayout.test.js`.

Grafo no estilo do Obsidian: cada post é uma bolinha (cor = categoria, tamanho = leituras,
borda tracejada = rascunho/agendado), tags são bolinhas cinza, seasons são losangos. Ligações:

| Tipo | De onde vem | Desenho |
|---|---|---|
| `link` | link no texto do post para outro post do blog (`/blog/<slug>`, relativo ou com o domínio) | linha cheia com seta |
| `related` | leituras sugeridas escolhidas à mão | linha pontilhada com seta |
| `tag` | post → tag | linha fraca |
| `season` | post → season | linha fraca |

Passar o mouse destaca os vizinhos; clicar abre o painel com o que chega e o que sai do post;
arrastar reorganiza; a roda do mouse dá zoom. Nomes dos posts aparecem com zoom ou no post em
foco e nos vizinhos dele. Filtros: tags, seasons, leituras sugeridas, rascunhos/agendados
(desligado por padrão) e **temas**: clicar numa categoria da legenda mostra só ela; dá para
somar várias; "Todos os temas" limpa. A cor de cada categoria não muda com o filtro. Tags e
seasons ficam só as usadas pelos posts visíveis. "Ver como lista" traz o mesmo conteúdo em tabela.

- **R-MAP-01** **Órfão** = post publicado que nenhum **outro post publicado** aponta, nem no
  texto nem nas leituras sugeridas. Link vindo de rascunho não conta (o leitor não vê).
- **R-MAP-02** **Link interno com problema**: para post que não existe (`missing`), está na
  lixeira (`trash`), ainda não foi publicado (`unpublished`) ou por um **endereço antigo**
  (`old-slug`: funciona pelo 301 de R-POST-17, mas é um salto a mais; o painel diz o endereço
  novo). Vale para links em qualquer post fora da lixeira, inclusive rascunho (corrige antes
  de publicar).
- **R-MAP-03** **Tag usada uma vez**: não liga nada a nada; o painel sugere reaproveitar uma
  tag existente.
- **R-MAP-04** A rota lê o texto de todos os posts para achar os links, mas não devolve o
  texto: só títulos, slugs, status, categoria, leituras e as ligações. Só o admin acessa.
- **R-MAP-05** O desenho é calculado no navegador, sem biblioteca (`graphLayout.js`): os
  mesmos dados dão sempre o mesmo desenho inicial. A conta é de todos contra todos, o que
  serve para centenas de posts; passando de ~1500 nós, trocar por d3-force (Barnes-Hut).
- **R-MAP-06** **Sugestão de link interno no editor**: `POST /api/content-map/suggestions`
  (só admin; corpo `{ postId?, tags, content }` validado por Zod) devolve até **5** posts para o
  autor linkar. Entram só posts **publicados**, fora da lixeira, que dividem ao menos uma tag
  com o post em edição, que não são o próprio post e que o texto **ainda não linka** (vale o
  endereço atual e os antigos, como em R-MAP-02). Ordem: mais tags em comum e, empatando, o
  publicado mais recente. A conta usa as **tags e o texto que estão no editor**, salvos ou
  não (funciona em rascunho e em post novo); o servidor não grava nada. Cada item traz título,
  slug, `url` (`https://blog.marck0101.com.br/blog/<slug>`) e as tags em comum. Um clique no
  painel insere o link: o texto selecionado vira a âncora; sem seleção, entra uma frase
  "Leia também: <título>" no fim do texto.

---

## 21. Cockpit

Visão única do negócio no painel (`/admin/cockpit`, página "Hoje"). Fundação da Sprint C0:
retratos de números vindos de outros sistemas, sinal de vida das rotinas e a página Hoje.
Código: `app/routes/cockpit.routes.js`, `app/services/cockpit*.service.js`,
`app/config/cockpit.js` (fontes e chaves permitidas).

**Modelos:** `MetricSnapshot` (fonte, chave, período, valor, meta; único por fonte+chave+período,
reenviar atualiza), `JobRun` (execução de rotina; some sozinha após 90 dias),
`JobDefinition` (de quanto em quanto tempo a rotina deve dar sinal + folga),
`CockpitNonce` (assinaturas já usadas, contra repetição).

**Rotas**

| Rota | Quem | O que faz |
|---|---|---|
| `POST /api/cockpit/ingest` | máquina (HMAC) | grava retratos de números (`{ items: [{ key, period, value, meta? }] }`) |
| `POST /api/cockpit/heartbeat/:job` | máquina (HMAC) | sinal de vida: `{ status: start/ok/fail, durationMs?, items?, error? }` |
| `GET /api/cockpit/hoje` | admin | tudo da página Hoje |
| `GET/POST /api/cockpit/jobs`, `PUT /api/cockpit/jobs/:job` | admin | rotinas esperadas (as 4 padrão nascem na 1ª leitura) |
| `GET/PUT /api/cockpit/meta` | admin | meta mensal de receita |

- **R-COCKPIT-01 Ritmo da receita:** esperado = meta × dia ÷ dias do mês; projeção =
  acumulado ÷ dia × dias do mês. Status pelo acumulado ÷ esperado: ≥100% `no_caminho`,
  85–100% `atencao`, <85% `fora`; sem retrato ou sem meta, `sem_dados`. Meta: valor salvo no
  painel (`SiteSettings.cockpitMetaMensal`) > `COCKPIT_META_MENSAL` > R$ 15.000. Dia e mês em
  Brasília (R-DATE-01).
- **R-COCKPIT-02 Entrada de máquina:** cabeçalhos `x-cockpit-source`, `x-cockpit-timestamp`
  (segundos, ±5 min) e `x-cockpit-signature` = HMAC-SHA256 hex de `"<timestamp>.<corpo cru>"`
  com o segredo da fonte (variável de ambiente). Mesma assinatura não vale duas vezes (401).
  Limite: 60 pedidos/min por IP (429), corpo até 32 KB (413), até 200 itens, só as chaves da
  lista da fonte, só números como valor (422).
- **R-COCKPIT-03 Sem dado de pessoa:** qualquer texto (em qualquer campo, inclusive nomes de
  campo) com e-mail, 10+ dígitos (telefone), CPF ou CNPJ recusa o pedido inteiro com 422;
  nada é gravado. O Cockpit guarda só agregados.
- **R-COCKPIT-04 Estado da rotina:** `falhou` se a falha é mais nova que o último ok;
  `rodando` se há início há menos de 30 min; `atrasada` se agora > último ok + esperado +
  folga (ou nunca deu sinal); senão `ok`. Cada fonte só dá sinal de vida das rotinas dela.
  Rotina que **nunca deu sinal** (`neverRan`) é "não conectada" (item C1): na página Hoje ela
  conta em `automacoes.naoConectada`, fica fora de `atrasada` e não vira item de ação
  (decisão de 29/11/2026, P-27 I).
- **R-COCKPIT-05 Cron do blog:** `/api/cron/daily` registra a própria execução (`blog-cron-daily`)
  por dentro, sem HTTP. Erro na rotina (`summary.errors`) conta como `fail`; falha ao registrar
  nunca derruba o cron.
- Blog no Hoje (leituras 7 dias vs 7 anteriores, assinantes ativos, novos no mês) sai direto do
  banco (`PostDailyStat`, `Subscriber`); cada tile devolve `source`, `updatedAt` e `staleAfterSec`.

### Experimentos e Links (Sprints C4 e C6)

Registro de experimentos de crescimento (hipótese, ICE, variantes, resultado) e atalhos do
painel. Tudo admin (sessão + 2º fator; escrita exige origem do painel). Modelos `Experiment`
(exclusão lógica por `deletedAt`, como os posts) e `CockpitLink`. Regras em
`app/services/cockpitExperiments.service.js`; listas fechadas em `app/config/cockpitExperiments.js`.

| Rota | O que faz |
|---|---|
| `GET /api/cockpit/experiments?status=&area=` | lista (fora os apagados), maior ICE primeiro |
| `POST /api/cockpit/experiments` | cria sempre em `ideia` |
| `PUT /api/cockpit/experiments/:id` | edita campos e resultado; **não** muda status |
| `POST /api/cockpit/experiments/:id/transition` | `{ status, result? }` muda o status com as regras abaixo |
| `DELETE /api/cockpit/experiments/:id` | exclusão lógica |
| `GET/POST /api/cockpit/links`, `PUT/DELETE /api/cockpit/links/:id` | atalhos (grupo, nota, ordem) |

- **R-COCKPIT-06 Experimentos:** hipótese no formato "Se … então … porque …" (422 se faltar uma
  das palavras). ICE = impacto × confiança × facilidade (cada um 1–5, inteiro), calculado no
  servidor (1 a 125). Transições: ideia → planejado/descartado; planejado → ideia/rodando/descartado;
  rodando → planejado/analisando/descartado; analisando → rodando/concluído/descartado;
  concluído → analisando; descartado → ideia. **Rodando** exige métrica principal, data prevista
  de fim e pelo menos 2 variantes. **Concluído** exige resumo, decisão (adotar/descartar/repetir) e
  aprendizado (podem vir na própria transição ou já salvos). `startedAt` grava na 1ª ida a rodando
  (mantido ao voltar de analisando; limpo em ideia/planejado); `finishedAt` grava em
  concluído/descartado e é limpo ao reabrir.
- **R-COCKPIT-07 Experimento vencido:** `rodando` com data prevista no passado vira item
  "precisa de ação" (`experimentos-vencidos`, com `count`) na página Hoje.
- **R-COCKPIT-08 Links só https:** `https://` com host, sem usuário/senha na URL; `http:`,
  `javascript:`, `data:`, endereço sem protocolo e outros esquemas dão 422.

### Automações e Placar semanal (Sprints C5 e C3)

| Rota | Quem | O que faz |
|---|---|---|
| `GET /api/cockpit/automacoes` | admin | cada rotina com estado, última execução e as 10 últimas execuções (status, início, fim, duração, itens, erro) |
| `GET /api/cockpit/placar` | admin | 12 números × 13 semanas, meta semanal e status em texto |
| `PUT /api/cockpit/placar/metas` | admin | `{ metas: { chave: número \| null } }`; `null` apaga a meta; chave fora da lista = 422 |

- **R-COCKPIT-09 Estado nas Automações:** usa a regra R-COCKPIT-04; rotina sem nenhuma execução
  aparece como `nunca_rodou`. O prazo é estrito: exatamente em último ok + esperado + folga ainda é
  `ok`. Falha e atraso entram em "precisa de ação" na Hoje (um item por rotina).
- **R-COCKPIT-10 Semana do placar:** segunda a domingo em Brasília, mesma conta da semana ISO
  (`2026-W48`; 1/1/2027 ainda é `2026-W53`). Últimas 13 semanas, a atual (parcial) por último.
  Código: `app/utils/weeks.js`.
- **R-COCKPIT-11 Números e metas:** os 12 números estão em `app/config/cockpit.js`
  (`PLACAR_METRICS`): receita e fechamentos (retrato do mês da semana), contatos, respostas, reuniões,
  propostas e análises do benchmark (retratos semanais) e, direto do banco, posts publicados, inscritos
  novos e leituras. Meta semanal por número em `SiteSettings.cockpitPlacarMetas`. Status: `abaixo`
  (<90% da meta), `na_meta` (90% a 110%), `acima` (>110%); `sem_meta` e `sem_dados` quando faltar.
- **R-COCKPIT-12 Resumo da manhã (Telegram):** o `/api/cron/daily` monta um texto curto só com números
  agregados e rótulos fixos (nenhum campo de texto livre entra) e envia pela Bot API para
  `TELEGRAM_CHAT_ID`. Última barreira: texto com cara de e-mail/telefone/CPF/CNPJ não sai
  (`bloqueado`). Sem `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID`: não envia (`não configurado`). Falha
  do envio nunca derruba o cron. O bot nunca responde a outro chat: `chatAllowed` recusa chat_id
  diferente do configurado (a usar quando existir webhook; hoje não há).

## 22. Capa automática

**R-CAPA-01.** Post publicado sem `coverImage` tem capa gerada em `GET /api/posts/slug/:slug/cover.png`
(1200x630, tema `claro` ou `escuro`). Post com capa própria nunca é sobrescrito (a rota redireciona para ela).
**R-CAPA-02.** A capa usa só dados do post (título, categoria ou tema, data de publicação). Detalhes e decisões: `docs/CAPAS.md`.
## 23. Experimentos no site (Sprint R5)

**R-EXP-01.** O experimento do Cockpit pode ter `chave` (slug estável, usada no GA4), `alvo` (espaço do site; hoje só `pre-diagnostico-cta`, lista em `app/config/cockpitExperiments.js`) e `variantes` (2 a 4 itens `{ chave, texto }`, texto até 200 caracteres, chaves diferentes). Os três andam juntos (ou nenhum): 422 se faltar algum. `chave` é única (409 se repetir). É independente de `variants` (nome/descrição para o registro interno).
**R-EXP-02.** Só um experimento `rodando` por `alvo`: ir para rodando (ou trocar o alvo de um que já roda) com o espaço ocupado dá 422.
**R-EXP-03.** `GET /api/experiments/ativos` (público, sem login, `Cache-Control: public, max-age=60`) devolve `[{ chave, alvo, variantes: [{ chave, texto }] }]` só dos experimentos rodando, com alvo, chave e 2+ variantes, fora da lixeira. Nunca sai hipótese, métrica, nota, resultado, id ou data. Sem experimento: `[]`. Sem rate limit próprio: é leitura barata e cacheada pela CDN (mesma linha de `/api/categories` e `/api/clusters`).

Fluxo: o site busca a lista uma vez, e **só depois do consentimento de cookies** (`cookiesAccepted === "all"`) sorteia uma variante, guarda no navegador por `chave` e manda ao GA4 `experiment_impression` com `experiment_id` (a `chave`) e `variant_id`; o clique do espaço leva os mesmos dois parâmetros. Sem consentimento (ou se a API falhar) o site mostra o texto padrão, não grava nada e não envia evento. O experimento não tem dados pessoais: o sorteio é local e o evento só carrega as duas chaves. Detalhes do lado do site e da configuração no GA4: README do blog-front.

## 24. Placar do conteúdo (Sprint R4)

**R-PLACAR-01.** O Placar ganhou dois números do blog, com a mesma meta semanal editável da Sprint C3 (`PUT /api/cockpit/placar/metas`): `aberturas_email` e `cliques_email`. Cada um conta **pessoas distintas por envio** (campanha + inscrito) com abertura ou clique registrado na semana (segunda a domingo, Brasília). Eventos `automated` (robôs, antivírus, pré-carregamento) ficam de fora. Só sai contagem; nada de pessoa nem de link.
**R-PLACAR-02.** Leituras (`PostDailyStat.views`) e inscritos novos já existiam no Placar e não mudaram. A fonte de leituras é a contagem própria do blog, não o GA4.
**R-PLACAR-03.** Pedidos de pré-diagnóstico **não** são guardados no backend: o pedido acontece por WhatsApp ou e-mail, fora do sistema. A origem (post) viaja só no texto da mensagem (`[ref: blog-<slug>]`) e no evento GA4 `origin_path`; por isso não há "pedidos por post" no Placar (decisão: não inventar armazenamento de dado pessoal). A leitura por post fica no GA4 (evento `pre_diagnostico_cta`, dimensão `origin_path`).
**R-PLACAR-04.** Números do Search Console (impressões, cliques, posição) aparecem no painel como "Search Console: aguardando acesso", sem valor. Quando houver acesso, entram como retratos semanais pela rota de ingestão do Cockpit (`source` nova + chaves em `app/config/cockpit.js`).

## 25. FAQ do blog em fonte única (OPS-01)

**R-FAQ-01.** O FAQ da home (`BLOG_FAQ`) e o de `/seasons` (`SEASONS_FAQ`) têm um dono só: `app/config/siteFaq.js`. Ele alimenta o `/llms-full.txt` e o endpoint público `GET /api/site/faq` (`{ blog, seasons }`, cache de 1h na CDN).
**R-FAQ-02.** O front lê o endpoint na página, no schema FAQPage e no prerender. Se a API falhar ou responder fora do formato, vale a reserva embutida no front (`src/seo/site.js`), então a página e o schema nunca ficam sem FAQ.
**R-FAQ-03.** Um teste de contrato nos dois repositórios trava o hash do conteúdo (`FAQ_HASH`). Mudar o texto exige atualizar a reserva do front e o hash nos dois testes. Texto do FAQ segue a regra de cópia: "negócios locais", nunca pequeno/grande/PME.

## 26. Registro de ações do admin (SEC-09)

Coleção `adminauditlogs` (`app/models/adminAuditLog.model.js`), gravada por `app/services/audit.service.js`. Serve para saber quem fez o quê e quando (outro autor no futuro, ou conta invadida). Registra **a ação, nunca o conteúdo**.

**R-AUD-01.** Ações registradas: `post.publish`, `post.unpublish`, `post.trash`, `post.restore`, `post.delete_permanent`, `campaign.send` (só o 1º lote, com `audienceSize`), `campaign.retry` (`failed`), `subscriber.update` (só mudança de plano `tier` ou `status`), `subscriber.delete`, `season.delete`, `poll.create`, `poll.update`, `poll.delete`, `linkedin.share` (publicação manual), `performance.refresh` (botão "Atualizar agora" do Desempenho, com `status` no `label` e o número de erros em `meta`), `auth.login_success` e `auth.login_failure` (senha errada, 2º fator errado, conta Google sem acesso). Só ação que deu certo entra (exceto falha de login). Publicar/tirar do ar vale ao criar ou editar com mudança de status pelo painel; a rotina automática (cron) não é ação do admin e não entra.
**R-AUD-02.** Gravar o registro **nunca lança**: se o banco falhar, o erro vai para o log do servidor (`[AUDIT]`) e a ação do admin segue normalmente. Em contrapartida, uma ação pode ficar sem registro nessa falha.
**R-AUD-03.** Cada entrada guarda: `action`, `actor` (`userId` e `email` do admin logado; vazio em falha de login), `target` (`type`, `id` e `label` curto de até 120 caracteres: slug do post, assunto do envio, slug da season), `ipHash`, `userAgent` (até 120 caracteres), `at` e `meta` (até 10 chaves, só número, booleano ou texto de até 80 caracteres).
**R-AUD-04.** Dado pessoal mínimo (LGPD): **assinante só por id**, nunca email nem nome (o id deixa de apontar para alguém quando o cadastro é excluído, R-SUB-07). Nunca entram token, senha, cookie, código do 2º fator, conteúdo de post ou de envio, nem o email digitado em login que falhou. O serviço descarta chaves de `meta` com nome sensível (`token`, `password`, `secret`, `email`, `name`...).
**R-AUD-05.** O IP não é gravado: vira `ipHash`, HMAC-SHA256 (chave `JWT_SECRET`) cortado em 16 hexadecimais. Dá para comparar com um IP conhecido (calcular o mesmo hash), não para ler o IP. Trocar `JWT_SECRET` invalida a comparação com entradas antigas.
**R-AUD-08.** **Limite de tentativas sem IP cru** (LGPD, P-27 S2). `ratelimit.service` (login, 2FA, esqueci a senha, inscrição, comentário, sugestão, engajamento, enquete, relatório de CSP, entrada do Cockpit e "Atualizar agora" do Desempenho) grava a chave como `acao:<HMAC de 16 hexadecimais>`, o mesmo HMAC do `ipHash` (`app/utils/ipHash.js`, chave `JWT_SECRET`). O documento `RateLimit` não tem outro dado, não liga a comentário, sugestão, usuário nem voto, e some sozinho ao fim da janela (TTL em `expiresAt`, no máximo 60 min). Contagens e janelas não mudam. Comentários, sugestões, inscritos e enquetes não guardam IP. Chaves antigas com IP cru: `scripts/clean-ratelimit-ip.js` (ver `docs/OPERACAO.md`, "IP no banco").
**R-AUD-06.** Entradas expiram sozinhas **365 dias** depois (índice TTL em `at`). Não há rota para editar ou apagar entradas.
**R-AUD-07.** `GET /api/admin/audit` (login do painel): `page` (padrão 1), `limit` (1 a 100, padrão 20), `action` (uma das ações acima) e `from`/`to` (`AAAA-MM-DD`, dias inteiros em Brasília). Do mais novo para o mais antigo. Resposta `{ entries, total, page, totalPages }`. Parâmetro inválido: 422. Sem tela no painel ainda (próximo passo: página `/admin/auditoria` no blog-front).

## 27. Enquete anônima de 1 clique (laboratório, P-20261129-28)

Coleção `polls` (`app/models/poll.model.js`), rotas em `app/routes/poll.routes.js`. Uma pergunta com 2 a 4 opções dentro do post, marcada no conteúdo por `<div data-poll="chave"></div>`. Ficha do experimento: `docs/laboratorio/04-enquetes.md` no blog-front.

**R-POLL-01.** **Só agregado.** O servidor guarda por enquete: `key`, `question`, `options` (`id` a/b/c/d pela posição, `label`, `count`), `active` e as datas da própria enquete. **Não guarda IP, cookie de identificação, user-agent nem a hora de cada voto.** O voto é um `$inc` atômico na contagem da opção; nada liga um voto a uma pessoa. O teste confere as chaves do documento depois de votar.
**R-POLL-02.** **Limiar de 20 votos.** A API pública devolve `percentages` (por id da opção, inteiros) só quando o total é **≥ 20**. Abaixo disso, `percentages: null` e a contagem por opção não sai da API pública (só o `total`). O painel vê a contagem sempre.
**R-POLL-03.** **Limite por IP:** 5 votos a cada 10 minutos, somando todas as enquetes (`ratelimit.service`, ação `poll`). Como todas as ações do limite (R-AUD-08), a chave guarda o IP só como HMAC curto (`app/utils/ipHash.js`), com expiração sozinha ao fim da janela. A chave fica no `RateLimit`, nunca junto da enquete. Estourou: 429 com `Retry-After`. Votar de novo no mesmo navegador é barrado só no front (`localStorage`, `poll:<chave>`); o servidor não sabe quem votou.
**R-POLL-04.** **Rotas.** Público: `GET /api/polls/:key` (pergunta, opções, `total`, `percentages`; cache `s-maxage=60`) e `POST /api/polls/:key/vote` com `{ optionId }` (201 com o resultado e `voted`; 404 enquete inexistente, inativa ou recurso desligado; 422 opção inválida). Painel (login): `GET/POST /api/polls/admin`, `PATCH/DELETE /api/polls/admin/:id`. A chave segue `[a-z0-9-]{3,60}` (e `admin` é reservada). Depois de criada, a chave e a **quantidade** de opções não mudam (os votos seguem a posição); dá para editar a pergunta, o texto das opções e ligar/desligar. Criar, editar e excluir entram no registro de ações (`poll.create`, `poll.update`, `poll.delete`). O sanitizador de HTML aceita só `<div data-poll="chave">` com chave nesse formato; qualquer outro `div` e outros `data-*` continuam sendo removidos.
**R-POLL-05.** **Recurso `polls`** em Recursos do blog (padrão ligado). Desligado: a API pública responde 404 e o post não mostra a enquete.
**R-POLL-06.** **Texto LGPD** (mostrado ao lado da enquete): "Voto anônimo: guardamos só quantas pessoas escolheram cada opção." Sem dado pessoal, o voto não depende do aceite de cookies. O resultado nunca é apresentado como pesquisa (votos repetidos de quem insiste são possíveis).

---

## 28. Pedidos por formulário público (Kit clientes inativos e pré-diagnóstico)

Arquivos: `app/models/lead.model.js`, `app/routes/lead.routes.js`, `app/validation/leads.schemas.js`,
`scripts/migrate-lead-index.js`. Testes: `tests/leads/kitInativos.test.mjs` e
`tests/leads/preDiagnostico.test.mjs`. Front: catálogo (`catalog0101`), página
`/produtos/planilha-inativos` em `servicos.marck0101.com.br` (kit); blog-front, página
`/pre-diagnostico` (pré-diagnóstico).

### 28.1 Kit clientes inativos (material)

A pessoa informa o e-mail (nome opcional) para baixar o "Kit clientes inativos" (planilha). O
arquivo fica no próprio catálogo; a API só registra o pedido. Decisão D1 do Marcos ainda em
aberto: a implementação segue a recomendação (exigir e-mail, newsletter opcional).

- **R-LEAD-01** `POST /api/leads/kit-inativos` com `{ email, name?, newsletter?, source? }`.
  `source` tem o mesmo formato da inscrição (`path`, `landingPath`, `referrer`, `utm*`); o
  `location` e o `post` que vierem são ignorados. Grava um `Lead` com `kind: "material"` e
  `leadSource: "planilha-inativos"`. Responde **201** com a mesma mensagem para pedido novo,
  repetido e robô (não revela quem já pediu nem quem assina).
- **R-LEAD-02** Um registro por e-mail e material (índice único `leadSource + email`, parcial: só
  `kind: "material"`, nome `lead_material_email_unico`). Pedido
  repetido soma `requests`, atualiza `lastRequestAt` e `updatedAt` (e o nome, se veio). A origem
  guardada é a do primeiro pedido.
- **R-LEAD-03** **Newsletter é escolha, nunca condição** (como R-SUG-02). Só `newsletter: true`
  inscreve, pelo `subscribeEmail` (R-SUB-02/03: quem já assina não muda), com todos os temas e
  `source.location = "planilha-inativos"`. O lead fica com `newsletter: true` e o `subscriber`.
  Pedido seguinte sem a caixa não desfaz a inscrição.
- **R-LEAD-04** Limite: 5 pedidos por IP a cada 30 min (`ratelimit.service`, ação `lead`, IP só
  como HMAC, R-AUD-08). Campo escondido `website` preenchido: 201 e nada é guardado.
- **R-LEAD-05** O Marcos recebe e-mail no primeiro pedido de cada pessoa (mesmo padrão da
  R-SUG-08; sem `GMAIL_USER`, nada sai). Falha no e-mail não perde o lead.
- **R-LEAD-06** Painel (login): `GET /api/admin/leads?leadSource=&page=` lista (20 por página) e
  devolve `counts[leadSource] = { total, newsletter }`; `DELETE /api/admin/leads/:id` exclui de vez
  (pedido de exclusão da LGPD). A inscrição na newsletter, se houver, continua (sai pelo link do
  e-mail ou em Assinantes).
- **R-LEAD-07** **CORS só nesta rota** (só no caminho `/kit-inativos`, ver R-LEAD-12). O roteador público é montado em `app.js` antes do CORS
  global e aceita apenas `https://servicos.marck0101.com.br` (e pedido sem `Origin`, como o CORS
  global), métodos `POST` + preflight `OPTIONS`, cabeçalho `Content-Type`, **sem**
  `Access-Control-Allow-Credentials`. Outra origem: 403. `app/config/origins.js` **não** muda: ele
  libera o painel no CORS global e na checagem de CSRF (`originAllowed` em `auth.middleware.js`).
  Essa checagem só roda em rota com cookie de sessão (`auth` e etapas do login); esta rota não lê
  cookie nem sessão, então não passa por ela, e o catálogo continua recusado em todas as outras
  rotas. Prévia da Vercel do catálogo não é aceita (não há padrão para isso no projeto).

### 28.2 Pré-diagnóstico (pedido de trabalho)

A pessoa pede o pré-diagnóstico gratuito pelo formulário curto de `/pre-diagnostico`, abaixo do
WhatsApp (que continua sendo a primeira opção). É um pedido de trabalho: o Marcos responde pelo
contato deixado.

- **R-LEAD-08** `POST /api/leads/pre-diagnostico` com `{ negocio, cidade, contato, mensagem?,
  source?, website? }`. `negocio` (site ou nome) e `cidade` obrigatórios, 2+ caracteres (cortados em
  200 e 100). `contato` é **um** contato: com `@`, tem de ser e-mail válido (vira `email`,
  minúsculo); sem `@`, tem de ser telefone do Brasil com DDD, celular (9 + 8 dígitos) ou fixo (2 a 5
  + 7 dígitos), com ou sem `+55`/`0` (vira `phone`, só dígitos com `55` na frente). `mensagem` até
  1000 caracteres (mais que isso: 422). `source` no formato do `SubscribeForm` mais `ref` (`?ref=`
  do link, a LP manda `lp`) e `from` (`?de=`, post do blog de onde a pessoa veio); `location` e
  `post` são ignorados e `path` é sempre `/pre-diagnostico`. Grava um `Lead` com `kind: "pedido"` e
  `leadSource: "pre-diagnostico"`. Responde **201** com a mesma mensagem para pedido novo, repetido e
  robô. Erro de formato: 422 com a mensagem para a pessoa.
- **R-LEAD-09** **Pedido repetido:** o mesmo contato (mesmo e-mail ou mesmo telefone normalizado)
  dentro de 24 h atualiza o pedido mais recente: troca negócio e cidade, troca a mensagem só se veio
  uma, soma `requests` e atualiza `lastRequestAt`; a origem guardada é a do primeiro. Depois de 24 h
  é um pedido novo (outro registro). Não há índice único para o pedido: dois envios no mesmo
  instante podem virar dois registros, e o painel mostra os dois.
- **R-LEAD-10** Limite: 5 pedidos por IP a cada 30 min (`ratelimit.service`, ação `lead-pedido`,
  contador separado do kit). Campo escondido `website` preenchido: 201, nada guardado, ninguém avisado.
- **R-LEAD-11** **Todo pedido avisa o Marcos** por e-mail (mesmo canal da R-SUG-08 e da R-LEAD-05),
  inclusive o repetido, que leva "(repetido, Nº em 24 h)" no assunto. O aviso traz negócio, cidade,
  contato, mensagem e origem (post, `ref`, UTM, referrer, página de entrada), tudo escapado. Sem
  `GMAIL_USER`, nada sai. Falha no e-mail não perde o pedido.
- **R-LEAD-12** **CORS e sessão.** O caminho é montado em `app.js` **depois** do CORS global (roteador
  `blogRouter`): valem as origens do blog de `app/config/origins.js`, como na caixinha de sugestões.
  O CORS do catálogo (R-LEAD-07) passou a valer só no caminho `/kit-inativos`, então o catálogo e
  qualquer outra origem levam 403 no pré-diagnóstico, e o blog leva 403 no kit. A rota não lê
  cookie nem sessão: o pedido chega ao painel sem depender de cookie do visitante, e um cookie de
  sessão inválido é ignorado. A checagem de CSRF (`originAllowed`) só roda em rota com sessão e não
  se aplica aqui; nada nela mudou.
- **R-LEAD-13** Painel: o mesmo `GET /api/admin/leads` (R-LEAD-06) lista os pedidos
  (`?leadSource=pre-diagnostico` filtra) e `counts["pre-diagnostico"]` conta; cada item traz
  `business`, `city`, `email` ou `phone`, `message`, `source`, `requests`. `DELETE` exclui de vez
  (pedido de exclusão da LGPD). Tela no painel ainda não existe.
- **R-LEAD-14** **Índice.** O índice único do kit é parcial (`kind: "material"`), porque o pedido pode
  não ter e-mail e pode se repetir. Se o PR do kit (#117) foi para produção antes, o índice antigo
  `leadSource_1_email_1` (único para todo documento) continua no banco e o segundo pedido por WhatsApp
  daria 500: rode `node scripts/migrate-lead-index.js` (dry run) e depois `--apply`, que cria o novo e
  só então apaga o antigo, sem apagar documento. Se os dois PRs subirem juntos, o script diz "nada a
  fazer".
