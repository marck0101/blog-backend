# Backlog técnico — Blog marck0101

> Criado em 02/11/2026 a partir da análise do código (ver [SISTEMA.md](SISTEMA.md)).
> Ordem de prioridade: **1. Segurança → 2. Duplicatas → 3. Testes e validadores → 4. Regras
> de negócio**. Dentro de cada fase, de cima para baixo.

## Como usar

- Cada tarefa tem um código (`SEC-01`, `DUP-03`…), o repositório afetado, o tamanho
  (**P** até meio dia · **M** 1–2 dias · **G** 3+ dias) e um **critério de pronto**.
- Uma tarefa = uma branch = um PR (`fix/sec-01-sanitizar-html`, `refactor/dup-02-avisos`…).
- Regras citadas (`R-POST-09`…) estão descritas no SISTEMA.md. Se a tarefa muda uma regra,
  o SISTEMA.md é atualizado no mesmo PR.
- Ao concluir: marcar `[x]`, anotar o PR e a data.

## Por que existe uma fase 0

A prioridade é segurança, mas corrigir segurança sem teste deixa a correção sem garantia
(alguém desfaz sem perceber numa refatoração). Por isso a **fase 0 só monta a estrutura de
testes** (pequena, sem escrever a suíte inteira). A partir dela, **toda tarefa das fases 1 e
2 entrega o próprio teste**. A fase 3 cobre o que sobrar.

---

## Fase 0 — Fundação de testes (pré-requisito)

- [x] **TEST-00 · Estrutura de testes no backend** · `blog-backend` · P — concluída em 02/11/2026 (branch `test/test-00-estrutura`)
  - Vitest + Supertest + `mongodb-memory-server` (banco em memória, nunca toca DEV/PROD).
  - `app/app.js` já exporta o Express sem `listen`: dá para testar as rotas direto.
  - Helpers: criar admin com sessão válida (cookie + 2FA), criar post/assinante, e mocks de
    `transporter.sendMail` e `fetch` (LinkedIn) — **nenhum teste envia email ou posta de verdade**.
  - Script `npm test` real (substitui o placeholder).
  - **Pronto quando:** `npm test` roda um teste de fumaça (`GET /api/health` = 200) e um de
    rota protegida (`GET /api/posts` sem sessão = 401).

- [x] **TEST-01 · Estrutura de testes no front** · `blog-front` · P — concluída em 02/11/2026 (branch `test/test-01-estrutura` no blog-front; Testing Library entra com a TEST-07, quando houver teste de componente)
  - Vitest + Testing Library (jsdom). Já usa Vite: configuração mínima.
  - **Pronto quando:** `npm test` roda um teste de `utils/postStatus.js`.

- [x] **CI-01 · Testes em todo push/PR** · os dois · P — concluída em 02/11/2026 (branches `ci/ci-01-testes`; `.github/workflows/ci.yml`. Backend: testes + audit de produção nível alto. Front: testes + build + audit nível crítico; lint roda sem bloquear até zerar os 19 erros antigos). **Só passa a rodar depois do push para o GitHub.**
  - GitHub Actions: `npm ci`, `npm run lint` (front), `npm test`, `npm audit --audit-level=high`.
  - ✅ Lint do front **zerado em 03/11/2026** (branch `chore/lint-zero` no blog-front: 19 → 0
    erros e avisos, 7 componentes mortos e 3 dependências removidos). A CI roda
    `npm run lint -- --max-warnings 0` e barra o PR.
  - **Pronto quando:** PR com teste falhando aparece vermelho no GitHub.

---

## Fase 1 — Segurança

- [x] **SEC-01 · Sanitizar o HTML dos posts e envios** · os dois · M — concluída em 02/11/2026 (branches `fix/sec-01-sanitizar-html` nos dois repositórios; banco DEV: 133 posts, 0 com risco, 17 com diferença só de formatação e nenhuma tag perdida. **Falta rodar em produção:** `node scripts/sanitize-content.js --prod` e, se listar risco, `--prod --apply`)
  - Hoje o conteúdo é exibido com `dangerouslySetInnerHTML` sem filtro (`pages/Blog/Post.jsx`,
    prévias, histórico, lixeira, `CampaignEditor`). Só o admin escreve, mas uma conta
    comprometida ou um HTML importado com `<script>` vira ataque a todos os leitores.
  - Backend: sanitizar `content` ao salvar post e envio (`sanitize-html` com lista de tags
    e atributos permitidos do TipTap: títulos, listas, links, imagens, alinhamento).
    Aplicar também em `scripts/import-*.js`.
  - Front: DOMPurify na renderização (defesa em profundidade).
  - Script único para sanitizar os posts já existentes (com `--apply`, como os imports).
  - **Pronto quando:** teste prova que `<script>`, `onerror=`, `javascript:` e `<iframe>`
    são removidos e que a formatação normal (negrito, link, imagem, tabela) continua.

- [x] **SEC-02 · CSP com `script-src` no site** · `blog-front` · M · depende de SEC-01 — 🟡 **no ar** (conferido em 02/12/2026: o cabeçalho `Content-Security-Policy` valendo em `/blog`, merge `13921e0`): `Content-Security-Policy-Report-Only` virou `Content-Security-Policy` (uma política só, com `report-uri`) e o `connect-src` ganhou `*.google.com`, `*.google.com.br` e `*.g.doubleclick.net`. Achado da observação: o GA4 manda parte das batidas para `www.google.com/g/collect` (sinais do Google), que a política bloquearia em todas as páginas; GA4, Clarity e Pixel no resto passaram limpos. Conferido com navegador automatizado no site no ar (13 posts, season, home, `/blog`, `/favoritos`, `/privacidade`, login; 390 e 1366 px) e com a CSP **valendo** num build local logado (17 telas do painel, editor incluído): só a violação do `google.com`, e nenhuma depois da correção. Teste novo: `api/csp.test.js`. **Relatórios de produção lidos em 17/11/2026** (09–17/11, 13 no total): 2× `connect-src www.google.com` (o achado acima) e 11× `script-src-elem` inline num único minuto (10/11 23:04), em 4 páginas seguidas, o rastro de uma visita só. O HTML de hoje dessas páginas não tem script inline (só `theme-init.js`, o bundle e blocos JSON) e a varredura não reproduz: tratado como extensão do navegador do visitante. **Passo que falta:** ~~(1) deploy do front~~ feito; ~~(2) ler `GET /api/csp-report` de novo~~ feito em 03/12/2026: **concluída**. 22 relatórios; nenhum novo de `script-src` depois de 10/11 e nenhum `google.com/g/collect` depois de 13/11 (a correção funcionou). Os 9 novos, todos de 30/11, são de ferramenta no navegador de quem visitava, não do blog: (a) num post e no `/pre-diagnostico`, `connect-src`/`frame-src` para cada link da página em poucos segundos (compartilhar no X, WhatsApp, LinkedIn, Telegram, `mailto`, sites de serviços), padrão de extensão que pré-carrega ou confere links; (b) no editor do painel, fonte Inter pedida a Google Fonts, jsDelivr e unpkg em sequência. O front não tem `fetch` de links, prefetch, iframe nem fonte de CDN (conferido no código). Política sem mudança
  - Hoje a CSP só tem `frame-ancestors`, `object-src` e `base-uri`. Liberar só os domínios
    usados: próprio site, GA4, Clarity, Meta Pixel, Firebase.
  - Começar com `Content-Security-Policy-Report-Only` por 1 semana, ler o console, depois
    aplicar.
  - **Pronto quando:** site, painel, login Google e análises funcionam com a CSP ativa.

- [x] **SEC-03 · Cancelamento de inscrição seguro** · os dois · M — concluída em 02/11/2026 (branches `fix/sec-03-cancelamento-inscricao` nos dois repositórios; de quebra, o leitor deixa de ver o JSON cru da API ao cancelar). ⚠️ **Deploy: front antes do backend** — o backend novo redireciona para `/cancelar-inscricao`, que só existe no front novo
  - Hoje um GET cancela direto: antivírus de email que abrem links descadastram pessoas.
  - GET → página no blog "Confirmar cancelamento" (botão). Cancelamento só por POST.
  - Cabeçalhos `List-Unsubscribe` + `List-Unsubscribe-Post: List-Unsubscribe=One-Click`
    (RFC 8058, exigido por Gmail/Yahoo para remetentes em volume) apontando para o POST.
  - Links de emails antigos (GET) continuam funcionando, levando à página de confirmação.
  - Mantém R-SUB-06 (idempotente) e R-EMAIL-12 (atribuição ao envio).
  - **Pronto quando:** teste prova que GET não altera o assinante e POST altera.

- [x] **SEC-04 · Exclusão definitiva só da lixeira, sem órfãos** · `blog-backend` · P — concluída em 02/11/2026 (branch `fix/sec-04-exclusao-definitiva`; testes em `tests/posts/trash.test.mjs`)
  - `DELETE /api/posts/:id/hard` não confere se o post está na lixeira (só o painel garante).
  - Exigir `deletedAt != null`; apagar junto comentários e `PostDailyStat` do post.
    Envios ligados ao post ficam (são histórico), com `post: null`.
  - **Pronto quando:** teste prova 409 para post fora da lixeira e ausência de órfãos.

- [x] **SEC-05 · Tipos de entrada nas rotas do painel** · `blog-backend` · P — concluída em 02/11/2026 (branch `fix/sec-05-tipos-entrada`; 11 problemas reproduzidos e corrigidos, testes em `tests/security/input-types.test.mjs`; o mais grave: objeto no lugar da URL ao remover imagem apagava a galeria inteira)
  - Exemplos que hoje dão erro 500 ou aceitam lixo: `categories` que não é lista em
    `PATCH /subscribers/:id` e `POST /subscribers/manual`; `email` que não é texto no
    cadastro manual; `imageUrl` livre em `DELETE /posts/:id/images`.
  - Corrigir pontualmente aqui; a padronização completa é a VAL-01.
  - **Pronto quando:** teste com objeto/array/número no lugar de texto devolve 422, nunca 500.

- [x] **SEC-06 · Dependências vigiadas** · os dois · P — concluída em 02/11/2026 (branches `fix/sec-06-dependencias`). Front em produção: 39 → 4 alertas (2 críticas e 7 altas resolvidas; TipTap estava com versões misturadas). Vitest 3 → 5 nos dois (crítica em desenvolvimento). Riscos aceitos, com motivo: gRPC do Firestore no front (não entra no build) e uuid do firebase-admin 13 no backend (moderado; a v14 vem pelo Dependabot e pede teste manual do upload de capa)
  - Dependabot (semanal, agrupando atualizações menores) + `npm audit` no CI (CI-01).
  - **Pronto quando:** PRs do Dependabot chegando e CI barrando vulnerabilidade alta.

- [x] **SEC-07 · Alerta quando algo falha** · `blog-backend` · M — concluída em 02/11/2026 (branch `feat/sec-07-alertas`; 14 testes em `tests/cron/daily.test.mjs`, incluindo a publicação de agendados, que não tinha teste). Em produção, conferir `ADMIN_EMAIL` na Vercel: é para onde o alerta vai
  - Hoje só se descobre falha abrindo o painel ou os logs da Vercel.
  - Email para o admin (mesmo mecanismo do aviso de comentário) quando: o cron tem
    `errors`, um agendado não publicou, um envio termina com falhas, o LinkedIn falha, a
    conexão do LinkedIn tem 7 dias ou menos.
  - Rodar o resumo na rotina diária (sem serviço novo).
  - **Pronto quando:** teste do scheduler prova que, com erro, o email de alerta é montado.

- [x] **SEC-08 · Revisão do login de reserva e do SKIP_2FA** · `blog-backend` · P — concluída em 02/11/2026 (branch `fix/sec-08-testes-auth`; 20 testes em `tests/security/auth.test.mjs`, nenhuma brecha encontrada; de quebra, o tratador de erros passou a mostrar o motivo dos 4xx em produção e a não logar stack de recusa esperada)
  - Teste garantindo que `SKIP_2FA` **nunca** vale com `NODE_ENV=production` ou `VERCEL=1`.
  - Teste garantindo que sessão sem `mfa: true`, de usuário inativo, não-admin ou de versão
    antiga é recusada (o que o `auth.middleware` faz hoje).
  - **Pronto quando:** os testes existem e passam (proteção contra regressão).

- [x] **SEC-09 · Registro de ações do admin (auditoria)** · `blog-backend` · M · opcional — ✅ **concluída em 28/11/2026:** PR #40 (`/admin/auditoria`, SISTEMA.md §26; conferida em produção pelo Cowork, sem e-mail de assinante)
  - Quem/quando publicou, excluiu, enviou email, mudou plano de assinante, apagou de vez.
  - Coleção própria com expiração (ex.: 1 ano). Útil se um dia houver outro autor
    ou se a conta for invadida.

- [x] **SEC-10 · zod 3 → 4 (vulnerabilidade alta)** · `blog-backend` · P — concluída em 09/11/2026 (branch `fix/sec-10-zod4`). O zod 3 podia esgotar a memória validando listas grandes (GHSA-mrhx-c7xc-m3w5, alta) e deixava a CI vermelha no `npm audit`. Mensagens de erro iguais às de antes: 56 casos comparados entre as duas versões, sem diferença. Na mesma data, o `sanitize-html` ficou preso na 2.17.5: a 2.18 derrubou a API na Vercel (ERR_REQUIRE_ESM; ver `tests/boot/vercel-require.test.mjs`)

---

## Fase 2 — Duplicatas

- [x] **DUP-01 · Formato único de erro da API** · os dois · M — concluída em 02/11/2026 (branches `refactor/dup-01-formato-erro`; helper `errorBody` no backend, `errorText` no front, 25 leituras repetidas viraram uma; `auth.controller.js`, que não era usado, removido). **Limpeza pendente:** depois que o front novo estiver no ar, tirar o `message` de `app/utils/http.js` e o fallback de `src/utils/apiError.js`
  - A API responde erro de dois jeitos: `{ error }` (103 lugares) e `{ message }` (34, na
    autenticação e no rate limit). O front precisa testar os dois.
  - Padronizar em `{ error }` (com `message` mantido por um tempo nas rotas de auth, para
    não quebrar o painel durante o deploy) e um helper `fail(res, status, msg)`.
  - **Pronto quando:** teste percorre as rotas e todas as respostas 4xx têm `error`.

- [x] **DUP-02 · Categorias em um só lugar** · `blog-backend` · P — concluída em 02/11/2026 (branch `refactor/dup-02-categorias`; teste em `tests/config/categories.test.mjs`)
  - Hoje em 3 lugares: `config/categories.js`, enum do `blogpost.model.js` e
    `ALLOWED_CATEGORIES` no controller (R-POST-02). Model e controller passam a ler do config.
  - **Pronto quando:** adicionar uma categoria exige mudar só `config/categories.js`
    (teste confere).

- [x] **DUP-03 · Validadores compartilhados** · `blog-backend` · P — concluída em 02/11/2026 (branch `refactor/dup-03-validadores`; `app/utils/validators.js`; email, categorias e ids em um lugar só. **Achado:** a SEC-05 tinha quebrado o envio de rascunhos com público "assinantes específicos" ou "públicos" — o público salvo tem ids como ObjectId, não texto. Nunca foi para produção; corrigido e coberto por `tests/campaigns/send.test.mjs`)
  - `EMAIL_RE`, checagem de categorias e de ObjectId repetidos em
    `subscriber.controller`, `campaign.controller`, `audience.routes`.
  - Mover para `app/utils/validators.js`. Base para a VAL-01.

- [x] **DUP-04 · Aviso (toast) único no painel** · `blog-front` · M — concluída em 02/11/2026 (branch `refactor/dup-04-avisos`; 10 telas migradas, ~150 linhas a menos; corrigido o bug do timer que fechava o aviso seguinte; `ConfirmDialog` acessível; Assinantes passou a confirmar sucesso; 13 testes de componente)
  - Cada tela tem o próprio estado de aviso, com tempo e estilo diferentes (PostEditor,
    Calendar, PostsList, Seasons, Showcase, Trash, Comments, Audiences, ImageManager).
  - Um `ToastProvider` + `useToast()` com sucesso/erro/ação ("Desfazer"), `role="status"`.
  - Trocar os 8 `alert()` (Assinantes, seção LinkedIn) e os 3 `window.confirm()`
    (LinkedIn ×2, comentário do leitor) por toast/`ConfirmDialog`.
  - **Pronto quando:** `grep "alert(\|confirm("` não acha nada em `src/` e todas as telas
    usam o mesmo aviso.

- [x] **DUP-05 · Regras repetidas entre front e back** · os dois · M — ✅ **concluída em 28/11/2026 (merge e deploy):** blog-backend PR #44, blog-front PR #39. Slug com símbolos em português (só para slugs novos): blog-backend PR #46, blog-front PR #40
  - Duplicadas hoje: geração de slug, URL do artigo com UTM do LinkedIn, situação do envio
    (`statusKey` × `campaignStatusKey`), tempo de leitura, rótulos de público.
  - Regra: **o backend calcula e devolve**; o front só exibe (ex.: API devolve
    `statusKey`, `readingMinutes`, `linkedinArticleUrl`). Onde o front precisa calcular antes
    de salvar (prévia do slug), um teste de contrato compara as duas implementações.

- [x] **DUP-06 · Datas e fuso em um só helper** · `blog-backend` · M — concluída em 02/11/2026 (branch `refactor/dup-06-fuso`; `app/utils/dates.js`; 7 pontos corrigidos; testes passaram a rodar em UTC como a Vercel — o bug não aparecia localmente porque a máquina de desenvolvimento está no fuso do Brasil; o código antigo falha em 8 dos 10 testes novos)
  - `postStats.service` usa `America/Sao_Paulo`; Dashboard ("este mês"), heatmap,
    `todayPlanned` e filtros de data usam o fuso do servidor (UTC). Entre 21h e meia-noite
    os números caem no dia/mês errado.
  - `app/utils/dates.js` com `dayKey`, `startOfDayBR`, `monthRangeBR`; todos passam a usar.
  - **Pronto quando:** teste com relógio às 22h de Brasília no último dia do mês dá o mês certo.

- [x] **DUP-07 · Dividir `blogpost.controller.js`** · `blog-backend` · M · depende de TEST-02 — concluída em 03/11/2026 (branch `refactor/dup-07-controller-posts`; 987 linhas → `app/controllers/posts/` com 5 arquivos de 100–390 linhas; código movido sem mudar regra; os 19 testes da TEST-02 passam antes e depois; teste novo chama as 26 rotas e exige zero erro 500)
  - ~950 linhas misturando público, admin, vitrine e histórico. Separar em
    `post.public`, `post.admin`, `post.showcase`, `post.revisions`, com as regras de status
    (`validatePost`, `syncPublished`, `normalizePlannedAt`) num `post.rules.js`.
  - Só mover código: **nenhuma regra muda**. Os testes da TEST-02 têm que passar antes e depois.

- [x] **DUP-08 · Limpeza de arquivos mortos** · `blog-front` · P — concluída em 02/11/2026 (branch `refactor/dup-08-arquivos-mortos` no blog-front; 6 arquivos, incluindo uma foto de 7,8 MB)
  - Sem nenhuma referência no código: `services/api.bkp.js`, `services/post.user.bk.js`,
    `services/posts.mock.js`, `components/Header/index2.jsx`, `assets/react.svg`,
    `assets/IMG_20250122_130343.jpg`.
  - **Pronto quando:** removidos e `npm run build` passa.

- [x] **DUP-09 · READMEs reais** · os dois · P — concluída em 03/11/2026 (branches `docs/dup-09-readmes`; READMEs em UTF-8 com como rodar, testar, variáveis, scripts e estrutura; o `.env.example` do backend ganhou as 10 variáveis que faltavam)
  - Trocar os READMEs do template (bezkoder / Vite) por: o que é, como rodar, variáveis de
    ambiente, scripts, link para `docs/SISTEMA.md` e este backlog.

---

## Fase 3 — Testes e validadores consistentes

Cada item cobre as regras do SISTEMA.md que ainda não ganharam teste nas fases 1 e 2.

- [x] **VAL-01 · Validação por esquema em todas as rotas** · `blog-backend` · G — concluída em 04/11/2026 (branch `feat/val-01-esquemas`; Zod em `app/validation/`, 8 áreas: posts, envios, assinantes, públicos, seasons, comentários, login, LinkedIn; as listas manuais de campos permitidos saíram; R-API-02; 39 testes de esquema. Fora de propósito: `/audience-count` (responde 0 para público incompleto) e rotas sem corpo. Achado no caminho: `MAX_PINNED` e `IMPORT_MAX_ROWS` estavam duplicados)
  - Hoje cada rota valida do seu jeito (`str()`, `typeof`, `validatePost`, `pickSeason`…).
  - Adotar `zod`: um esquema por rota (body, params, query), middleware `validate(schema)`
    que responde **422 `{ error }`** padronizado. Campos não previstos são descartados
    (substitui as listas manuais `pickEditable`, `LINKEDIN_EDITABLE`, `SOURCE_FIELDS`).
  - Incluir aqui: slug editado à mão normalizado no update (hoje aceita espaço/maiúscula).
  - Migrar por área: posts → envios → assinantes → públicos → seasons → comentários → auth.
  - **Pronto quando:** toda rota que recebe dados passa por um esquema.

- [x] **TEST-02 · Regras de post** · `blog-backend` · M — concluída em 03/11/2026 (branch `test/test-02-regras-post`; 19 testes em `tests/posts/rules.test.mjs`, mais os já existentes de lixeira, tipos de entrada, HTML e fuso; todas as regras passaram sem mudança no código)
  - R-POST-01 a R-POST-14: validações, status, `publishedAt` preservado, slug único,
    data ao meio-dia UTC, campos públicos, 1ª publicação dispara email + LinkedIn e
    republicação não.

- [x] **TEST-03 · Regras de email** · `blog-backend` · M — ✅ **concluída em 28/11/2026 (merge na main, deploy ok):** PR #32 (52 testes, R-EMAIL-01 a 13, nenhum bug)
  - R-EMAIL-01 a 13: um aviso por post, público congelado, lotes e retomada, envio iniciado
    não editável, UTMs, rastreio ignorando robôs, teste nunca rastreado.

- [x] **TEST-04 · LinkedIn** · `blog-backend` · P — ✅ **concluída em 28/11/2026 (merge na main, deploy ok):** PR #34 (40 testes, R-LI-01 a 07, nenhum bug; campos de sistema do painel são ignorados em silêncio, não dão 422)
  - R-LI-01 a 07 com `fetch` simulado: idempotência, só comentário na nova tentativa,
    "posting" travado exige confirmação, falha não desfaz publicação.

- [x] **TEST-05 · Rotina diária, seasons, lixeira, histórico** · `blog-backend` · M — ✅ **concluída em 28/11/2026 (merge na main, deploy ok):** PR #33 (56 testes, nenhum bug)
  - R-SEASON, R-TRASH, R-REV e cron (publica vencidos, restaurar agendado vencido vira
    rascunho, retoma envios).

- [x] **TEST-06 · Assinantes, públicos, comentários, vitrine** · `blog-backend` · M — ✅ **concluída em 28/11/2026 (merge na main, deploy ok):** PR #36 (87 testes; bug: nome de público diferencia acento, contra a R-LIST-01; teste marcado `it.fails` até decidir entre migrar o índice ou mudar a regra; **03/12/2026: decidido migrar o índice**, PR `fix/r-list-01-acentos` com `scripts/migrate-audience-name-index.js`)
  - R-SUB, R-LIST, R-COM, R-VIT, R-ENG, incluindo os limites de taxa.

- [x] **TEST-07 · Front: utilitários e editor** · `blog-front` · M — ✅ **concluída em 28/11/2026 (merge na main, deploy ok):** blog-front PR #35 (77 testes, nenhum bug)
  - `postStatus`, `campaignAudience`, `parseContacts`, `seasonProgress`, `share`.
  - Editor: não salva sem título/categoria/data do agendado; confirma antes de publicar com
    email; aviso de alterações não salvas.

- [x] **TEST-08 · Ponta a ponta (opcional)** · `blog-front` · G — concluída em 03/12/2026 (front PR #68; `npm run test:e2e`, local e fora da CI; `e2e/servidor.mjs` sobe este backend com MongoDB em memória e `SKIP_2FA`; a data do agendado "chega" por uma porta de controle só do teste, e a rotina roda pela rota real `/api/cron/daily`)
  - Playwright contra o backend local com banco em memória: criar → agendar → rodar cron →
    post no ar → aviso em Envios.

---

## Fase 4 — Regras de negócio (melhorias)

- [x] **BIZ-01 · Agendar para hoje depois das 9h** · os dois · P — concluída em 03/11/2026 (branches `feat/biz-01-agendar-hoje`; R-POST-16; o editor oferece a data mais cedo possível com botão "Agendar para…", e a API recusa data passada ou hoje depois das 9h; testes com relógio simulado e um que confere o horário com o `vercel.json`)
  - Hoje só publica amanhã (cron 1×/dia). Editor: bloquear "hoje" após 9h com explicação,
    e backend recusar com 422. (Alternativa: cron de hora em hora — avaliar o plano da Vercel.)

- [x] **BIZ-02 · Contador de leituras confiável** · os dois · M — concluída em 03/11/2026 (branches `feat/biz-02-leituras`; R-ENG-03; `GET /slug` virou só leitura; detecção de robô unificada em `app/utils/userAgent.js`). ⚠️ **Deploy: front antes do backend** (com o backend novo e o front antigo, nenhuma leitura seria contada). **Deploy em produção: 09/11/2026**: números de leitura de antes e depois não são comparáveis (SISTEMA.md 12.4)
  - Tirar o `$inc` de `GET /posts/slug/:slug` (prerender e robôs contam, cache não conta).
    Contar por evento do navegador (como o engajamento), ignorando robôs e o navegador do autor.
  - Afeta destaques, "Continue lendo" e conversão por post: anotar no SISTEMA.md a data da
    mudança (números antes e depois não são comparáveis).

- [x] **BIZ-03 · Dashboard: avisos de post não enviados** · os dois · P — concluída em 03/11/2026 (branches `feat/biz-03-avisos-dashboard`; a consulta virou `campaign.service.unsentPostNotices`, usada pelo alerta diário e pelo Dashboard — uma regra, dois lugares de exibição)
  - Listar `post-notification` em rascunho de posts publicados (R-EMAIL-03).

- [x] **BIZ-04 · Redirecionar slug antigo** · os dois · M — concluída em 03/11/2026 (branches `feat/biz-04-slug-redirect`; R-POST-17; 301 no prerender preservando UTMs, troca de URL no app; slug digitado normalizado; endereço antigo nunca é reusado por outro post; sitemap já lista só o atual. Deploy em qualquer ordem. De quebra: removidos 2 imports sem uso deixados pela DUP-07)
  - Guardar slugs anteriores do post; `/blog/<antigo>` responde 301 para o atual (prerender e sitemap).

- [ ] **BIZ-05 · Provedor de email transacional** · `blog-backend` · M — ⏸️ **adiada por decisão (03/11/2026)**
  - **Decisão:** continuar no Gmail enquanto a base de assinantes for pequena; não vale o
    investimento agora. **Gatilho para retomar:** a base se aproximar do limite diário do
    Gmail (~500 emails/dia), ou falhas de entrega aparecerem no alerta diário (SEC-07).
  - **Email do domínio já existe (17/11/2026):** **marck.mhc@marck0101.com.br**, no
    **Zoho Mail** (MX `mx.zoho.com`). DNS conferido em 17/11/2026: SPF
    `v=spf1 include:zohomail.com ~all` ok; **sem DKIM** (nenhum seletor `zmail`
    publicado) e **sem DMARC**. Até a troca, os envios continuam saindo do Gmail
    (`GMAIL_USER`), e isso não é afetado pelo SPF do domínio, porque o remetente é o
    próprio Gmail.
  - **Passos que já dá para fazer sem mexer no código:** ativar o DKIM no painel do Zoho
    (Domínios › Autenticação de email) e publicar o TXT; publicar
    `_dmarc.marck0101.com.br` com `v=DMARC1; p=none; rua=mailto:marck.mhc@marck0101.com.br`
    e subir para `quarantine` depois de algumas semanas de relatórios limpos.
  - **Quando trocar:** remetente `"marck0101" <marck.mhc@marck0101.com.br>` com
    `Reply-To` caindo no Zoho. O envio em si vai por um **provedor de envio**
    (Resend, Brevo ou SES), e não pelo SMTP do Zoho: o Zoho limita o volume diário, exige
    plano pago para SMTP e não aceita envio em massa. O provedor escolhido entra no SPF
    (`include:` dele) e ganha DKIM próprio. No código: trocar `app/config/mailer.js` e
    o `from` em `services/campaign.service.js`, `services/alerts.service.js`,
    `routes/comment.routes.js` e `routes/auth.routes.js` (hoje todos usam `GMAIL_USER`).
  - Ganha também relatório de entrega e bounce.

- [x] **BIZ-06 · Excluir assinante = anonimizar** · `blog-backend` · P — concluída em 03/11/2026 (branches `feat/biz-06-excluir-dados`; achado: excluir apagava o cadastro mas o email continuava no histórico de cada envio; agora sai de tudo e os números dos envios ficam iguais; R-SUB-07)
  - Avaliar (LGPD/histórico): apagar dados pessoais e manter os números dos envios.

---

## Pendências de operação (vindas da `main` em 06/11/2026)

Itens anotados em paralelo, na `main`, durante o trabalho de SEO/IA. Regras de operação
(deploy, npm 12 no lockfile, SEO/IA) estão em [OPERACAO.md](OPERACAO.md).

- [x] **OPS-01 · Uma fonte só para o FAQ do blog** · os dois · M — ✅ **concluída em 28/11/2026 (merge na main, deploy ok):** PR #38 + blog-front PR #37 (`GET /api/site/faq`; o front usa a cópia de reserva se a API falhar; hash igual nos dois testes; deploy do backend primeiro)
  - O FAQ da home (`BLOG_FAQ`) e o de `/seasons` (`SEASONS_FAQ`) existem no front
    (`src/seo/site.js`, página e schema FAQPage) e numa cópia aqui (`app/config/siteFaq.js`,
    que alimenta o `/llms-full.txt`). Mudar um e esquecer o outro faz a IA ler um FAQ
    diferente do que o site mostra.
  - Caminho: a API vira dona do texto (ex.: `GET /api/site/faq` ou campo no painel) e o
    front e o prerender consomem de lá. Dá para começar só servindo `siteFaq.js`.

- [ ] **OPS-02 · Tamanho do `/llms-full.txt`** · `blog-backend` · P · monitor no ar
  - Cresce ~10 a 16 KB por post (114 KB com 10 posts em 06/11/2026; 221 KB com 14 posts em
    01/12/2026). A Vercel limita a resposta de uma função a 4,5 MB (~280 a 400 posts).
  - **Monitor (feito):** a montagem fica em `app/services/llms.service.js`. A resposta traz o
    header `X-Llms-Full-Bytes` (bytes UTF-8) e a rotina diária mede o arquivo: a partir de
    `LLMS_FULL_WARN_BYTES` (2 MB) entra o item "llms-full.txt grande" no email de pendências
    (`alerts.service`) e um aviso no log da função. Testes em `tests/site/llms-full-size.test.mjs`
    (inclui a guarda do acréscimo por post além do texto).
  - **Plano ao receber o aviso:** dividir por ano (`/llms-full-2026.txt`) e listar as partes no
    `/llms.txt`, ou gerar estático na publicação (Storage/Blob).

- [x] **OPS-03 · Aviso moderado em `uuid` (via firebase-admin)** · `blog-backend` · P · 02/12/2026: o `uuid` saiu do `npm audit` com o `firebase-admin` 14.5.1; o aviso que sobrava era do `sanitize-html` (2.18.2 com override do `htmlparser2` 10). `npm audit --omit=dev`: 0.
  - `npm audit --omit=dev` aponta avisos moderados do `uuid@9` que vem do `firebase-admin`.
    Não usamos `uuid` diretamente; risco baixo.
  - Caminho: atualizar o `firebase-admin` quando sair versão corrigida. **Não** rodar
    `npm audit fix --force` (troca versões principais e pode quebrar o upload de imagens).

- [x] **OPS-05 · Aviso crítico do `cross-spawn` (dependência de desenvolvimento)** · `blog-backend` · P · 03/12/2026: `cross-spawn` 7.0.6 → 7.1.2 (via `cross-env`) com `npm audit fix`, só no `package-lock.json`.
  - Sobra 1 aviso moderado do `minimatch` 10.2.6 dentro do `nodemon` (o `nodemon` pede `^10.2.1`; a correção é o 11). Só desenvolvimento local, não vai para a Vercel; o `npm audit fix --force` rebaixaria o `nodemon`. Esperar versão nova do `nodemon`.

- [x] **OPS-04 · Conferir se `scripts/fix-updated-at.js` rodou em produção** · `blog-backend` · P · 03/12/2026: **encerrada como obsoleta; script removido.**
  - Desde o PR #64 (02/12/2026) as datas públicas (lastmod do sitemap, `dateModified` dos dados estruturados no front e "Atualizado em" do `/llms-full.txt`) vêm do `contentUpdatedAt`, não do `updatedAt`. O `updatedAt` estragado pelo bug de 09/10 deixou de aparecer para o Google.
  - O script ficou perigoso: ele volta o `updatedAt` de **todo** post publicado com `updatedAt` > `publishedAt` para a data de publicação. Hoje isso pegaria também as edições legítimas feitas depois de 09/10 e bagunçaria a ordem "Atualizados" do painel e a chave de cache da capa gerada.
  - O que vale conferir no lugar: `npx cross-env NODE_ENV=production node scripts/backfill-content-updated-at.js` (só simula). Se listar posts, eles estão sem `contentUpdatedAt` e usam a data de publicação; rodar com `--apply` grava a data da última revisão de texto.

---

## Fase 5 — Desempenho do blog no painel (GA4, Search Console, PageSpeed)

> Planejada em 10/11/2026. Hoje esses números só aparecem no "Radar de pautas" do
> benchmark0101, que classifica as páginas em pilares pelo título. No painel do blog dá para
> ligar cada página ao post e à categoria reais e juntar com os números internos
> (`PostDailyStat`, assinantes). **Próxima fase a desenvolver.**

**Decisões já tomadas:**
- **O cron grava e o painel só lê.** O painel nunca chama o Google ao abrir: a rotina diária
  (`/api/cron/daily`) busca e grava no Mongo, e o painel lê do banco. Assim abre rápido, não
  gasta cota e guarda histórico além dos 16 meses do Search Console. Para forçar a coleta, há
  um botão "Atualizar agora", com login.
- **Clientes do Google copiados do benchmark0101** (`src/server/google/serviceAccount.ts`,
  `analytics.ts`, `searchConsole.ts`), convertidos para CommonJS. Usam só `fetch` e
  `node:crypto`, sem SDK, e **só escopos de leitura**.
- **Credencial:** a mesma conta de serviço do benchmark, que já tem leitura no GA4 e no
  Search Console. Na Vercel não existe arquivo, então a credencial vai em
  `GOOGLE_SERVICE_ACCOUNT_JSON` (conteúdo do JSON). Localmente, `GOOGLE_SERVICE_ACCOUNT_FILE`
  continua aceito. Outras variáveis: `GA4_PROPERTY_ID`, `GSC_SITE_URL`, `PSI_API_KEY`.
- **Pilar = categoria do post** (`app/config/categories.js`), sem classificar pelo título.
- **O YouTube fica fora.** Ele mede o mercado, não o blog, e continua só no benchmark.
- A fonte da verdade de assinantes continua sendo o banco. O `generate_lead` do GA4 (evento
  principal desde 10/11/2026, sem dados antes disso) serve para atribuir a assinatura à
  página e conferir o funil.

- [ ] **PERF-01 · Clientes do Google + coleta diária** · `blog-backend` · M — 🟡 **no ar desde 02/12/2026** (PR #67). Sem credencial a etapa fica desligada (`google: "desligado"` no cron). **Falta o passo do Marcos** em OPERACAO.md, "Desempenho (Google)": `GOOGLE_SERVICE_ACCOUNT_JSON`, `GA4_PROPERTY_ID` e `GSC_SITE_URL` na Vercel, e conferir `google: "ok"` no dia seguinte
  - `app/services/google/`: autenticação da conta de serviço (arquivo ou variável), GA4
    `runReport` e Search Console `searchAnalytics.query`.
  - Modelo novo com um documento por dia, fonte e `pagePath`, e o `post` associado quando o
    caminho é `/post/:slug` (slug antigo resolvido pelo redirecionamento da BIZ-04).
    - GA4: visualizações, sessões, usuários, tempo de engajamento, eventos-chave,
      `generate_lead` por página e média de LCP/INP/CLS reais por página (`eventValue` dos
      eventos de Web Vitals).
    - Search Console: cliques, impressões, CTR e posição por página e por busca (os dados têm
      cerca de 3 dias de atraso).
  - Etapa nova no cron diário que **não derruba as outras**: se o Google falhar, o alerta da
    SEC-07 avisa e o resto da rotina segue. A coleta reprocessa os últimos dias, porque o
    GA4 e o Search Console revisam números recentes.
  - Testes com `fetch` simulado. Nenhum teste chama o Google.
  - **Pronto quando:** o cron grava os dados de ontem; rodar duas vezes não duplica; sem
    credencial, a etapa é pulada com aviso e não dá erro 500.

- [ ] **PERF-02 · API de desempenho** · `blog-backend` · P · depende de PERF-01 — 🟡 `GET /api/dashboard/performance` **no ar** (PR #67); `POST /api/dashboard/performance/refresh` (botão "Atualizar agora", login, 3 por hora) **no ar** (PR #80 + blog-front PR #67, 03/12/2026). Marcar `[x]` quando a coleta rodar com a credencial
  - `GET /api/dashboard/performance?days=30|90|365`, com login: resumo comparado ao período
    anterior, totais por categoria e por post (somando leituras e favoritos do
    `PostDailyStat`) e data da última coleta.
  - `POST /api/dashboard/performance/refresh`, com login e limite de frequência.
  - **Pronto quando:** testes cobrem a agregação por categoria, um post sem dados do Google e
    a rota sem sessão (401).

- [ ] **PERF-03 · Página "Desempenho" no painel** · `blog-front` · M · depende de PERF-02 — 🟡 **no ar** (blog-front PR #59, 02/12/2026). Pronto quando abrir com dados reais (depende da credencial da PERF-01)
  - Página nova, com link a partir de Métricas e o mesmo seletor 30/90/365.
  - Resumo (visitantes, visualizações, tempo médio, assinaturas, cliques do Google), tabela
    por categoria e tabela por post (com link para editar), ordenáveis como as de Métricas.
  - Estados de vazio claros: "Google ainda não configurado" ou "primeira coleta pendente".
  - **Pronto quando:** a página abre com dados reais em produção e funciona no tema escuro e
    no celular.

- [ ] **PERF-04 · "Quase lá no Google" + funil da newsletter** · os dois · P · depende de PERF-03 — 🟡 **no ar** (PR #68 + blog-front PR #60, 02/12/2026); `GET .../performance/quase-la` e `.../funil-newsletter`. Marcar `[x]` quando as seções mostrarem dados reais
  - Buscas na posição 4–20 com impressões relevantes, com o post e um botão "Editar post".
  - Funil: `newsletter_cta_click` → `newsletter_form_start` → `generate_lead` (GA4),
    comparado com os assinantes novos do banco no período. A diferença indica testes ou
    bloqueadores.
  - **Pronto quando:** as duas seções aparecem na página, com regra e limiares cobertos por
    teste.

- [ ] **PERF-05 · PageSpeed semanal + saúde técnica** · os dois · P · depende de PERF-01 — 🟡 **no ar** (PR #69 + blog-front PR #61, 02/12/2026): rodízio de 1–2 URLs por dia (home + 5 posts mais vistos, no máximo 1 medição por URL a cada 7 dias), cabe nos 60 s do Hobby. Campo = **média** dos eventos web-vitals no GA4 (não o p75). **Falta a `PAGESPEED_API_KEY`** (passo do Marcos em OPERACAO.md)
  - PageSpeed (celular) só da home e dos ~5 posts mais vistos, **uma vez por semana** (cada
    chamada leva cerca de 20 s). Verificar o plano da Vercel: no Hobby, só crons diários e
    funções de até 60 s, então pode ser preciso rodar um URL por dia em rodízio ou como passo
    do cron diário só às segundas.
  - Seção "Saúde técnica": Core Web Vitals reais (GA4) ao lado da nota de laboratório (PSI).
  - **Pronto quando:** cada URL tem no máximo uma medição por semana e a seção mostra a data
    da medição.

**Depois (fora desta fase):** o "Seu blog" do benchmark0101 passa a ler esta API em vez de
consultar o Google, e os dados ficam num lugar só.

---

## Fase 6 — Leitores e organização do conteúdo

- [x] **SUG-01 · Caixinha de sugestões dos leitores** · `blog-backend` + `blog-front` · M — feito em 24/11/2026 (branch `feat/sugestoes-e-mapa`; merge em 25/11: PR #18 + blog-front PR #20)
  - `/sugestoes` (tema, participar, outra ideia; assunto = categoria), painel `/admin/sugestoes`
    com Novas / Vão virar post / Atendidas / Arquivadas, vitrine "Vocês pediram, saiu" e aviso
    por email quando vira post. Regras R-SUG-01 a R-SUG-08 (SISTEMA.md, seção 19).
  - ⚠️ **Deploy: backend antes do front** (o front chama `/api/suggestions`).
- [x] **MAP-01 · Mapa de conteúdo no painel** · `blog-backend` + `blog-front` · M — feito em 24/11/2026 (mesma branch e PRs: #18 + blog-front #20)
  - `/admin/mapa`: grafo de posts, tags e seasons + órfãos, links internos com problema e tags
    usadas uma vez. Regras R-MAP-01 a R-MAP-05 (SISTEMA.md, seção 20).
- [x] **SUG-02 · Contador de sugestões no resumo diário** · `blog-backend` · P — ✅ **concluída em 28/11/2026 (merge na main, deploy ok):** PR #37 (R-SUG-09)
  - O email "[Blog] N pendência(s)" (`alerts.service`) passa a citar sugestões em Novas há mais
    de 7 dias. **Pronto quando:** sugestão parada aparece no resumo com o link do painel.
- [x] **MAP-02 · Sugestão de link interno no editor** · `blog-front` · M — ✅ **concluída em 28/11/2026 (merge na main, deploy ok):** PR #35 + blog-front PR #36 (`POST /api/content-map/suggestions`, R-MAP-06; deploy do backend primeiro)
  - No editor do post, listar posts com tags em comum que ainda não recebem link dele (usa
    `contentMap.service`). **Pronto quando:** o editor mostra até 5 sugestões e um clique
    insere o link no texto.

---

## Fase 7 — Cockpit

- [x] **C0 · Cockpit: fundação** · `blog-backend` + `blog-front` · G — feito em 27/11/2026 (branch `feat/cockpit-c0`; merge em 27/11: PR #20 + blog-front PR #24)
  - Retratos de métricas (`MetricSnapshot`), ingestão assinada (HMAC, sem dado de pessoa),
    sinal de vida das rotinas (`JobRun`/`JobDefinition`, cron do blog incluído) e página
    `/admin/cockpit` ("Hoje"). Regras R-COCKPIT-01 a R-COCKPIT-05 (SISTEMA.md, seção 21).
  - ⚠️ **Deploy: backend antes do front.** Variáveis a criar: ver OPERACAO.md ("Cockpit").
- [ ] **C1 · Fontes reais** · `prospect0101`, `benchmark0101`, `reports` · M
  - Cada sistema passa a enviar retratos e sinal de vida. **Pronto quando:** os tiles de
    prospecção e as rotinas deixam de aparecer como "sem dados"/"atrasada".
  - Atualização de 01/12/2026: o `prospect0101` já tem o worker que envia números agregados e
    heartbeat (commit `b482aaf` dele, desligado por padrão em `COCKPIT_ENABLED`). `benchmark0101`
    e `reports`: sem registro neste levantamento. O item segue aberto.
- [x] **C4 · Experimentos** · `blog-backend` + `blog-front` · M — feito em 27/11/2026 (branch `feat/cockpit-c4-c6`, empilhada no C0; merge em 27/11: PR #22 + blog-front PR #25)
  - Registro com hipótese, ICE, variantes e resultado; kanban por status; regras R-COCKPIT-06 e 07.
- [x] **C6 · Links** · `blog-backend` + `blog-front` · P — feito em 27/11/2026 (mesma branch)
  - Atalhos agrupados, só https (R-COCKPIT-08). Sub-navegação do Cockpit: Hoje | Experimentos | Links.
- [x] **C5 · Automações** · `blog-backend` + `blog-front` · P — feito em 27/11/2026 (branch `feat/cockpit-c5-c3`; merge em 27/11: PR #26 + blog-front PR #29)
  - Página `/admin/cockpit/automacoes` (estado, última execução, 10 últimas execuções com duração);
    falha e atraso já viram alerta na Hoje (R-COCKPIT-09).
- [x] **C3 · Placar semanal** · `blog-backend` + `blog-front` · M — feito em 27/11/2026 (mesma branch)
  - 10 números, metas semanais editáveis, 13 semanas, resumo da manhã no Telegram (R-COCKPIT-10 a 12).
  - ⚠️ **Deploy: backend antes do front.** Variáveis opcionais: `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`.
  - Pendências: criar o bot e as variáveis na Vercel; sem webhook por enquanto (o guarda `chatAllowed` já existe para quando houver).

---

## Fase 8 — Entregas e frentes desde 24/11/2026 (levantamento de 01/12/2026)

Registro do que o git e o `gh` mostram, sem código de tarefa próprio na época. Os PRs do front
vêm com o prefixo `blog-front`. Quando houver os dois lados, o deploy é backend antes do front.

**Na main (mergeados):**

- [x] **Sprint R5 · Variantes de experimento** · os dois — PR #27 + blog-front PR #32 (27/11/2026; endpoint público `/api/experiments/ativos`)
- [x] **Sprint R4 · Placar do conteúdo** · os dois — PR #28 + blog-front PR #33 (27/11/2026; aberturas e cliques de e-mail no Placar)
- [x] **Sprint R6 · Capa automática dos posts** · os dois — PR #23 + blog-front PR #26 e #27 (27/11/2026)
- [x] **SEO/GEO · Clusters (temas), campos de SEO e revisão do conteúdo** · os dois — PR #19 + blog-front PR #21 (27/11/2026); scripts de agenda incluídos
- [x] **Pré-diagnóstico no sitemap** · `blog-backend` — PR #21 (27/11/2026; a página é o blog-front PR #23)
- [x] **Texto "negócios locais"** · os dois — PR #24 e #25 + blog-front PR #28 (27/11/2026)
- [x] **R8.3 · Posts com intenção de compra** · `blog-backend` — PR #29 e #30 (27/11/2026); rascunho "Como deixar o site mais rápido no celular" — PR #31 (28/11/2026)
- [x] **Conteúdo sem valores em R$** — PR #42 (28/11/2026); **expansão dos rascunhos de Meta Ads e LinkedIn Ads (P-15)** — PR #47 (28/11/2026)
- [x] **Slug com símbolos em português** · os dois — PR #46 + blog-front PR #40 (28/11/2026)
- [x] **`validate()` troca `req.query` no Express 5** · `blog-backend` — PR #41 (28/11/2026)
- [x] **R-LI-05 estável (59 ou 60 dias)** · `blog-backend` — PR #45 (28/11/2026)
- [x] **Backlog atualizado** — PR #39 e #43 (28/11/2026), #66 (02/12/2026) e este de 02/12
- [x] **P-27 · Painel admin, fase 2** · `blog-backend` — PR #52 (M1, métricas sem carregar destinatários e com cache), #53 (I, rotina que nunca deu sinal não conta como atrasada) e #54 (S1, scripts de backup e de teste de restauração do banco), todos em 30/11/2026
- [x] **Sitemap em índice por tipo com `lastmod` real** · `blog-backend` — PR #64 (02/12/2026; par: blog-front PR #55). Depois do deploy o Marcos roda o backfill de `contentUpdatedAt` (dry run, depois `--apply`; não confirmado neste levantamento). P-20261201-09, item 4.
- [x] **IndexNow também avisa a página do tema** · `blog-backend` — PR #65 (02/12/2026). Conferir se `INDEXNOW_KEY` está na Vercel do backend (P-20261201-10, com o Cowork). P-20261201-09, item 5.
- [x] **Laboratório de experiências (P-28): enquete anônima de 1 clique** · `blog-backend` — PR #56 (02/12/2026; par: blog-front PR #48)
- [x] **`update-published` só avança a data de conteúdo com `--avancar-data-conteudo`** · `blog-backend` — PR #73 (02/12/2026)
- [x] **P-27 S2 · Limite de tentativas sem IP cru (LGPD)** · `blog-backend` — PR #74 (02/12/2026; R-AUD-08)
- [x] **OPS-02 · monitor do tamanho do `/llms-full.txt`** · `blog-backend` — PR #71 (02/12/2026; o item OPS-02 segue aberto pelo plano de dividir por ano)
- [x] **Dependências** — PR #17 (grupo "menores"), #62 e #70 (`opentype.js` 2.0.0, com correção do `NaN` na capa automática), #63 (`mongodb-memory-server` 11.4.0) e #72 (`websocket-driver` 0.8.3, `npm audit` crítico), os quatro últimos em 02/12/2026

**Mergeados em 02/12/2026 (noite), com a main trazida para cada branch e a CI verde:**

- [x] **Desempenho no painel (PERF-01 a PERF-05)** · os dois — backend #67, #68 e #69 + blog-front #59, #60 e #61 (os itens PERF seguem `[ ]` até a credencial do Google e a chave do PageSpeed; o `refresh` da PERF-02 entrou depois, PR #80 + blog-front #67).
- [x] **Laboratório de experiências (P-28): leitura em caminhos** · os dois — PR #55 + blog-front PR #47. O sanitizador junta as duas regras de `div`: só passa o marcador da enquete (`data-poll`) ou a escolha/passo do caminho (`data-path-*`); outro `div` perde a tag e o texto fica. Fichas da fase 1: blog-front PR #43.
- [x] **Modo tutorial do painel como recurso opcional (P-30)** · os dois — PR #57 + blog-front PR #49. Nasce **desligado** (`adminTutorial: false`); liga em Recursos do blog.
- [x] **Diagnóstico do painel admin (P-27, fase 1)** · docs — PR #51 (02/12/2026, antes deste levantamento).
- [x] **Padrão ABNT do blog adaptado à web (P-24)** — PR #48; **lote 1 do P-24** (8 posts de 07/12 a 25/01) — PR #49.
- [x] **Série de mídia paga (P-26):** ep. 0 reescrito e 4 posts novos — PR #50.
- [x] **Post-piloto "pensar fora da caixa" (P-28)** — PR #58 (rascunho; a enquete `testou-ideia-nova-com-registro` precisa ser criada no painel); **ep. 0 com width, height e lazy nas imagens** — PR #61.
- [x] **`schedule-post` recusa link de season e tema que daria 404** — PR #59; **script de exportação de posts para revisão (só leitura)** — PR #60 (ambos em 02/12/2026).

**Mergeados em 03/12/2026:**

- [x] **Agenda real de produção no RASCUNHOS** — PR #79 (25 agendados; numeração da season Segurança mantida).
- [x] **PERF-02 · "Atualizar agora" no Desempenho** · os dois — PR #80 + blog-front PR #67 (3 por hora; 409 sem credencial).
- [x] **OPS-05, OPS-04, SEC-02 e TEST-08** — PR #81, #82 e #83 + blog-front PR #68 (itens acima).
- [x] **Blog satélite** · os dois — PR #84 (`llms.txt`) + blog-front PR #69 (navegação no HTML pré-renderizado e `sameAs`).
- [x] **Redirecionador /r de cliques do prospect0101** · os dois — PR #85 + blog-front PR #70. No ar, mas desligado até as variáveis (ver abaixo).

**Em PR, aguardando merge:** nenhum (03/12/2026).

**Decisões e passos do Marcos (03/12/2026):**

- [ ] **Redirecionador:**
  - criar `REDIRECT_SECRET` (32+) e `REDIRECT_PULL_TOKEN` (24+) na Vercel do backend, com os mesmos valores no `.env` do prospect0101;
  - os links devem usar `blog.marck0101.com.br/r/...`: o domínio raiz `marck0101.com.br` é outro projeto e responde 200 em `/r/...`, sem redirecionar.
- [ ] **Backfill de `contentUpdatedAt`:** o dry run de 03/12 preencheria 14 posts. 12 deles ficariam com 26/11 (11:17 a 11:26), data de uma revisão em lote (provável padrão ABNT, P-24). Se essa data serve como "conteúdo atualizado", rodar com `--apply`; se não, o script precisa ignorar essa revisão antes.
- [ ] **R-LIST-01 (nome de público e acentos):** o índice único usa collation strength 2 (ignora maiúsculas, não acentos), contra o SISTEMA.md. Há duas saídas:
  - migrar o índice em produção para strength 1;
  - mudar a regra para "sem diferenciar maiúsculas".

  O teste `it.fails` em `tests/audiences/rules.test.mjs` marca o ponto.
- [ ] **Desempenho:** credenciais do Google e `PAGESPEED_API_KEY` na Vercel (PERF-01 a 05).
- [ ] **Enquete `testou-ideia-nova-com-registro`:** criar no painel.
- [ ] **Rascunho `conferencia-de-tag-manager-antes-de-confiar-nos-numeros`:** está só no backup `C:\dev\blog\_backup-checkout-2026-12-03`; decidir se entra no repositório.

**Sem PR nem commit encontrado neste levantamento:** OPS-04 (acima, segue aberto; a OPS-03 foi resolvida pelo PR #77); a decisão do Marcos sobre o `provider` dos serviços e o link do Perfil da Empresa (P-20261201-09) não dependem do backend.

---

## Resumo

| Fase | Tarefas | Tamanho estimado |
|---|---|---|
| 0 · Fundação de testes | TEST-00, TEST-01, CI-01 | ~1,5 dia |
| 1 · Segurança | SEC-01 a SEC-09 | ~8–10 dias |
| 2 · Duplicatas | DUP-01 a DUP-09 | ~8–10 dias |
| 3 · Testes e validadores | VAL-01, TEST-02 a TEST-08 | ~12–15 dias |
| 4 · Regras de negócio | BIZ-01 a BIZ-06 | ~6–8 dias |
| Operação | OPS-01 a OPS-04 | ~2 dias |
| 5 · Desempenho no painel | PERF-01 a PERF-05 | ~5–7 dias |
| 6 · Leitores e organização | SUG-01, MAP-01 (feitas), SUG-02, MAP-02 | ~2 dias restantes |
| 7 · Cockpit | C0, C3 a C6 (feitas), C1 | C1 aberta |
| 8 · Entregas desde 24/11 | ver a fase 8 | levantamento de 01/12/2026 |

Estimativas para uma pessoa, com teste incluído em cada tarefa.
