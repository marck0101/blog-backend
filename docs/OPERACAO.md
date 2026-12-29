# Operação — API (node-express-mongodb)

Regras que não aparecem no código e que, se esquecidas, quebram algo em
produção. Vale para quem mexe no projeto (pessoa ou agente de IA). As regras
do front ficam em `Front Admin/blog-panel/docs/OPERACAO.md`.

## Merges e deploys pendentes (07/12/2026)

Passo a passo do que ficou pronto entre 05 e 06/12 e espera o Marcos. Índice de todos os
repositórios: `C:\dev\saidas\MERGES-PENDENTES-2026-12-07.md`.

**Ordem dos PRs:** #90 → #89 → #91 → #88 → #92 → #93 → este runbook. Todos têm o CI verde
sozinhos, mas cada um mexe no topo do `CHANGELOG.md`, então a partir do segundo o GitHub acusa
conflito.

**Caminho curto (recomendado):** o branch `trem/merges-2026-12-07` já tem os 6 PRs mesclados
nessa ordem, com o CHANGELOG resolvido (as duas seções ficam) e o #89 vindo do
`pre-rebase/89-sobre-90`. Testes do trem: 975 testes ok (vitest), em 06/12.

1. `git fetch origin` e confira que a `main` não andou desde 06/12 (`git log origin/main -1`).
   Se andou, mescle a `main` no trem antes.
2. Abra um PR de `trem/merges-2026-12-07` para a `main` e mescle com **"Create a merge commit"**
   (não "Squash" nem "Rebase"): assim o GitHub marca os PRs #88 a #93 como mesclados.
3. Push na `main` publica a API na Vercel. **Não publique entre 08:45 e 10:05:** o cron diário
   (`/api/cron/daily`, `0 12 * * *` UTC) publica os agendados e dispara e-mail e LinkedIn. A Vercel roda o cron
   em qualquer minuto dentro da hora (em 07/12, às 09:53 de Brasília). Confira `curl https://api.blog.marck0101.com.br/api/health`.
4. **Depois** que a API responder, siga para o blog-front (a tabela do editor, front #74, depende
   do sanitizador do #90 aqui).

**Caminho PR a PR:** mescle na ordem acima; em cada conflito do `CHANGELOG.md`, mantenha as duas
seções, a mais nova em cima. No #89, use o branch `pre-rebase/89-sobre-90`, que já resolve isso.

**Variáveis que faltam (nenhuma bloqueia o deploy; sem elas, a parte fica desligada):**

- `PAGESPEED_API_KEY`: saúde técnica (PERF-05).
- `GOOGLE_SERVICE_ACCOUNT_JSON` e as do Search Console/GA4: desempenho (PERF-01/02).
- `COCKPIT_INGEST_SECRET_BENCHMARK` e `COCKPIT_INGEST_SECRET_REPORTS`: só quando ligar o cockpit
  no benchmark0101 (#8) e no Sistema-de-Reports (#2); o mesmo valor vai nos dois lados.

**Depois do deploy, nada a rodar:** o #92 (`scripts/links-pendentes.mjs`) é manual e só lê.
Os conteúdos #88 e #91 são cópias versionadas; o post de verdade é o do painel.

**Como desfazer:** `git revert -m 1 <commit do merge do trem>` e push (a Vercel republica). Mais
rápido: "Instant Rollback" do deploy anterior no painel da Vercel e depois o revert, para o git
bater com o que está no ar. Nenhum PR muda o banco nem roda migração.

## Deploy

- Push na `main` publica sozinho (Vercel, projeto `node-express-mongodb`,
  domínio `api.blog.marck0101.com.br`). Faça `git fetch` antes: o projeto
  também recebe commits de outro computador.
- **Quando o front passa a depender de uma rota nova da API, sobe a API
  primeiro** e espera a rota responder em produção antes do push do front.
  Exemplos: `/api/auth/session` (sem ela o painel manda todo mundo para o
  login) e `/llms-full.txt` (sem ela o domínio do blog dá 404).
- Conferência rápida depois do deploy: `curl https://api.blog.marck0101.com.br/api/health`.

## Dependências (`package-lock.json`)

- **Use o npm 12** para instalar ou atualizar pacotes:
  `npx npm@12.2.2 install <pacote>`. O npm 11 apaga os campos `libc` das
  variantes do `sharp` no lockfile, e a Vercel pode instalar a variante
  errada (glibc/musl) e quebrar o processamento de imagens.
- Antes do commit, `git diff package-lock.json` deve mostrar só o que foi
  adicionado. Linhas `libc` removidas = refazer com o npm 12.

## Conteúdo para IA e SEO

- `/llms.txt` (10 posts mais recentes) e `/llms-full.txt` (texto integral de
  todos os posts publicados) são gerados do banco a cada acesso, em
  `app/routes/sitemap.routes.js`. Publicar um post já atualiza os dois; a
  CDN guarda por até 5 minutos. **Não existe passo manual.**
- **Sitemap em índice por tipo:** `/sitemap.xml` lista `/sitemap-posts.xml`,
  `/sitemap-temas.xml` (temas e seasons) e `/sitemap-paginas.xml`. O `lastmod` vem de
  `contentUpdatedAt` (senão `publishedAt`), a data da última mudança em título, texto, resumo,
  resposta direta ou FAQ; nunca do `updatedAt`. `/pre-diagnostico` e `/sobre` não têm `lastmod`.
  Correção técnica em lote (links, UTM) pelo painel/API: mande `edicaoMenor: true` no
  `PUT /api/posts/:id` (ou no corpo do restaurar versão) e a data não muda. Correção que não é
  atualização num post que já avançou a data (ex.: tirar o CPA de cliente): `contentUpdatedAt: null`
  no `PUT /api/posts/:id`, junto ou depois da correção; a data volta a ser a de publicação. Só `null`
  muda a data; outro valor é ignorado sem erro (PUT do post inteiro do GET segue valendo). O backfill abaixo preenche esses posts de novo pela última revisão de
  texto: depois de um reset, rode só o dry run e tire o post da lista antes de qualquer `--apply`. Posts publicados antes
  do campo: `npx cross-env NODE_ENV=production node scripts/backfill-content-updated-at.js`
  (dry run; `--apply` grava; também como `npm run backfill:content-updated-at`). Deploy: backend
  antes do front.
  **Script `scripts/update-published.js`** (aplica `content.html` e SEO do `post.json` em posts publicados):
  por padrão **não mexe** em `contentUpdatedAt`, então o sitemap e o `/llms-full.txt` continuam com a
  data anterior. Para avançar a data (mudança que o leitor percebe), rode com
  `--avancar-data-conteudo` junto de `--apply`: grava a data atual só nos posts em que o **texto lido** mudou
  (título, conteúdo sem contar tags HTML, resumo, resposta direta ou FAQ; mesma comparação do backfill).
  Mudança só de tags, tema, SEO ou links mantém a data. A simulação mostra o motivo
  (`texto mudou` ou `só metadados: data mantida`). `--help` lista as opções.
- Só entra conteúdo público: post publicado e fora da lixeira, season com ao
  menos um episódio publicado. Qualquer campo novo nesses arquivos precisa
  respeitar o mesmo filtro.
- **Tamanho do `/llms-full.txt` (OPS-02):** a Vercel corta a resposta em 4,5 MB. Conferir com
  `curl -sI https://api.blog.marck0101.com.br/llms-full.txt` (header `X-Llms-Full-Bytes`).
  Passando de 2 MB (`LLMS_FULL_WARN_BYTES` em `app/services/llms.service.js`), o email
  diário de pendências traz "llms-full.txt grande": é a hora de dividir por ano (ver
  `docs/BACKLOG.md`). A montagem do texto mora nesse service; a rota só serve.
- `app/config/siteFaq.js` é a **fonte única** do FAQ da home e de `/seasons`
  (OPS-01). Sai em `GET /api/site/faq` (público, CDN 1h) e alimenta o
  `/llms-full.txt`. O front lê daí na página, no schema FAQPage e no prerender,
  e guarda uma cópia só como reserva se a API falhar. Para mudar o texto:
  1) edite `siteFaq.js`; 2) copie para `BLOG_FAQ`/`SEASONS_FAQ` em
  `src/seo/site.js` do front; 3) atualize `FAQ_HASH` em
  `tests/site/faq.test.mjs` (aqui) e em `src/seo/site.test.js` (front) com o
  mesmo valor. Esquecer qualquer passo derruba um teste. Deploy: API primeiro.
- **Regras repetidas entre front e back (DUP-05):** o backend calcula e devolve
  (`readingMinutes`, `statusKey`, `audienceLabel`, `linkedinArticleUrl`); o front tem uma
  cópia só da prévia do slug/link do LinkedIn e como reserva. Para mudar uma regra:
  1) mude a função no back (`app/utils/`); 2) mude a cópia do front; 3) ajuste o caso em
  `tests/contracts/*.json` e copie o MESMO arquivo para `src/utils/contracts/` do front;
  4) atualize os dois hashes (`SLUG_CASES_HASH` e `REGRAS_CASES_HASH`) em
  `tests/contracts/regras.test.mjs` (aqui) e `src/utils/contracts/contratos.test.js` (front).
  O hash é do JSON normalizado (CRLF/LF do Windows não conta). Deploy: API primeiro.

## Segurança (regras do painel e dos comentários)

- Sessão do painel: cookie `admin_session`, validado por `resolveSession` em
  `app/middlewares/auth.middleware.js` (token, origem para CSRF, 2º fator,
  versão da sessão e usuário admin ativo). Toda rota de admin usa o
  middleware `auth`; rotas novas de admin precisam dele.
- `GET /api/auth/session` responde `{ user: null }` sem login (200, não 401)
  para o console do navegador não mostrar erro; nunca devolve dado sem
  sessão válida. `/api/auth/me` continua 401 sem login.
- Leitor que entra com Google para comentar recebe o cookie `reader_session`
  (só vale em `/api/comments`) e só pode: comentar, responder comentário
  aprovado e apagar o próprio comentário. Se o comentário já tem resposta de
  outra pessoa, ele vira "removido pelo autor" (`removedAt`) em vez de apagar
  as respostas dos outros.
- Ao mexer em autenticação: testar todas as rotas de admin com credencial
  inválida (cookie de leitor, token sem 2º fator, token forjado, sem login)
  e esperar 401 em todas. Em 2026-11-06 foram 67 rotas x 7 credenciais.

## Cockpit (variáveis de ambiente)

Nomes que o dono cria na Vercel (backend); os valores nunca vão para o repositório:

- `COCKPIT_INGEST_SECRET_PROSPECT` — segredo HMAC do prospect0101.
- `COCKPIT_INGEST_SECRET_BENCHMARK` — segredo HMAC do benchmark0101.
- `COCKPIT_INGEST_SECRET_REPORTS` — segredo HMAC do bot de relatórios.
- `COCKPIT_META_MENSAL` (opcional) — meta mensal padrão em R$ (15000 se faltar; o painel
  pode sobrescrever).
- `TELEGRAM_BOT_TOKEN` (opcional) — token do bot do resumo da manhã.
- `TELEGRAM_CHAT_ID` (opcional) — único chat que recebe o resumo. Sem as duas, o cron diário
  não envia nada e registra "não configurado" (campo `telegram` da resposta de `/api/cron/daily`).

Cada sistema assina `"<timestamp>.<corpo>"` com o próprio segredo (segredos diferentes por
fonte, para um vazamento não valer para todos). Sem o segredo, a fonte recebe 503. Detalhes e
regras em SISTEMA.md, seção 21. Rota nova do Cockpit que muda dado de fora usa o HMAC, nunca
sessão; rota de painel usa `auth`.

## Redirecionador /r (cliques do prospect0101)

`GET /r/:token` conta o clique nos links que o prospect0101 manda (proposta, candidatura,
follow-up) sem depender de cookie e responde 302 para o destino com as UTMs. O token é
`base64url(JSON)` + HMAC-SHA256 truncado (`app/services/redirect.service.js`; o mesmo contrato está
no prospect0101, `packages/integrations/src/redirect/token.ts`, e um vetor fixo nos dois testes
garante que batem). Não depende do banco do prospect0101.

- Só redireciona para `*.marck0101.com.br`, `wa.me`, `api.whatsapp.com`, `calendar.google.com` e
  `calendar.app.google`; token inválido ou destino fora da lista volta para o blog sem registrar.
- Grava em `linkclicks` (400 dias, TTL): id do link, ids opacos de empresa/card, canal, campanha,
  destino, família do navegador e tipo de aparelho. **Sem IP e sem user agent completo** (LGPD).
  Pré-visualização de link (WhatsApp, Facebook) e robôs ficam marcados como `automated`.
- Respostas com `X-Robots-Tag: noindex, nofollow`, `Cache-Control: no-store` e
  `Referrer-Policy: no-referrer`. Mais de 20 cliques do mesmo link em 10 min: redireciona, não grava.
- `GET /api/r/clicks?after=<id>&limit=<1..1000>` com `Authorization: Bearer <REDIRECT_PULL_TOKEN>`:
  o worker do prospect0101 puxa a cada 15 min.

Variáveis (Vercel do backend; mesmos valores no `.env` do prospect0101): `REDIRECT_SECRET` (32+
caracteres) e `REDIRECT_PULL_TOKEN` (24+). O domínio `marck0101.com.br/r/*` chega aqui pelo rewrite
`/r/:token` do `vercel.json` do front (branch `feat/redirecionador` do blog-front).

## Totais para o Dashboard-GH

`GET /api/stats/summary` com `Authorization: Bearer <STATS_PULL_TOKEN>` devolve só contagens e datas,
para o card do blog no Dashboard-GH (tela Sistemas). Sem a variável a rota fica fechada (503); token
errado, 401. Respostas com `X-Robots-Tag: noindex, nofollow` e `Cache-Control: no-store`.

```json
{
  "gerado_em": "<ISO>",
  "posts": { "publicados": 0, "agendados": 0, "rascunhos": 0,
             "ultimo_publicado_em": "<ISO>|null", "proximo_agendado_em": "<ISO>|null" },
  "inscritos": { "ativos": 0, "novos_7d": 0, "novos_30d": 0, "cancelados_30d": 0,
                 "por_origem_30d": { "<source.location>": 0 } }
}
```

- `novos_*`: inscrições criadas na janela, em qualquer status (mesma regra de `/api/metrics/overview`).
- `cancelados_30d`: `unsubscribedAt` na janela; cancelados antes do campo existir usam `updatedAt`.
- `por_origem_30d`: `source.location` das inscrições novas; vazio vira `sem_registro`.
- Nunca sai e-mail, nome, IP, id de inscrito, título nem slug de post. Só `countDocuments`,
  `findOne` de um campo de data e um `aggregate` de contagem.

Variável: `STATS_PULL_TOKEN` (24+ caracteres) na Vercel do backend, com o mesmo valor no `.env` do
Dashboard-GH.

## Desempenho (Google) — PERF-01/02

A rotina diária (`/api/cron/daily`) busca no GA4 e no Search Console os últimos 7 dias e grava em
`PerformanceDaily` (um documento por dia × fonte × página; rodar de novo só atualiza). O painel lê
do banco por `GET /api/dashboard/performance?days=30|90|365`. Sem as variáveis, a coleta fica
desligada (aviso único no log, campo `google: "desligado"` na resposta do cron) e nada quebra.
Se o Google falhar, o erro entra no email de pendências (SEC-07) e o resto da rotina segue.

Variáveis na Vercel (backend), valores nunca no repositório:

- `GOOGLE_SERVICE_ACCOUNT_JSON` — conteúdo inteiro do JSON da chave da conta de serviço.
  (Local, `GOOGLE_SERVICE_ACCOUNT_FILE` com o caminho do arquivo também vale.)
- `GA4_PROPERTY_ID` — ID numérico da propriedade do blog (GA4, Admin, Detalhes da propriedade).
- `GSC_SITE_URL` — site como aparece no Search Console (ex.: `sc-domain:marck0101.com.br`).

Passo do Marcos (uma vez):

1. No Google Cloud, criar uma conta de serviço (ou reaproveitar a do benchmark0101), ativar as
   APIs "Google Analytics Data API" e "Google Search Console API" no projeto e baixar a chave JSON.
2. No GA4 (propriedade do blog): Admin, Acesso à propriedade, adicionar o email da conta de
   serviço com papel **Leitor**.
3. No Search Console (propriedade do blog): Configurações, Usuários e permissões, adicionar o
   mesmo email com permissão **Restrita** (leitura).
4. Na Vercel, criar as 3 variáveis acima e fazer novo deploy. No dia seguinte, conferir no log
   do cron `google: "ok"`.

Só escopos de leitura são pedidos. Os dados do Search Console chegam com cerca de 3 dias de atraso.

**"Atualizar agora" (PERF-02):** `POST /api/dashboard/performance/refresh` (com login) roda na hora
a mesma coleta do GA4 e do Search Console da rotina (últimos 7 dias + buscas de 28 dias + Web
Vitals). O PageSpeed fica de fora: tem cota e prazo próprios na rotina. Limite de **3 por hora**
(`REFRESH_MAX`/`REFRESH_WINDOW_MIN` em `app/routes/dashboard.routes.js`, mesmo `ratelimit.service`
do login; passou do limite = 429 com `Retry-After`). Sem credencial = 409. Resposta: `status`
(`ok`/`parcial`), contagens por fonte, `errors` e `ultimaColeta`. Entra no registro de ações como
`performance.refresh`.

**PERF-04 (mesma coleta, sem variável nova):**

- "Quase lá no Google": a rotina também grava em `SearchQueryPage` as buscas × página dos últimos
  28 dias (um retrato: cada coleta regrava e apaga o que não voltou). `GET
  /api/dashboard/performance/quase-la` lista as buscas de posts no ar com posição média entre 4 e
  20 e pelo menos 50 impressões, por impressões. Os limiares ficam em `QUASE_LA`
  (`app/services/performance.service.js`).
- Funil da newsletter: o GA4 passa a trazer, por dia e página, `newsletter_cta_click`,
  `newsletter_form_start` e `generate_lead` (campos `ctaClicks`, `formStarts`, `leads`). `GET
  /api/dashboard/performance/funil-newsletter?days=30|90|365` soma as etapas e compara com os
  assinantes novos do banco (sem os cadastrados à mão ou importados). `diferenca` > 0 = o banco viu
  assinaturas que o GA4 não viu (bloqueador, consentimento recusado, teste).
- As duas rotas devolvem `configurado: false` quando falta a credencial; os dias antigos só ganham
  `ctaClicks`/`formStarts` quando a coleta reprocessa (últimos 7 dias), então o funil fica completo
  a partir da primeira coleta com esta versão.

## Saúde técnica (PageSpeed) — PERF-05

A rotina diária mede no PageSpeed Insights (celular, só a categoria desempenho) a home e os 5
posts no ar com mais visualizações no GA4 nos últimos 28 dias (sem dados do GA4, completa com o
contador interno de leituras). Cada URL tem **no máximo uma medição a cada 7 dias** (contados
pelo dia em Brasília) e as medições ficam em `PageSpeedRun` (uma por tentativa).

Por que em rodízio: no plano Hobby da Vercel só há cron diário e a função tem até 60 s; cada
chamada do PageSpeed leva ~20 s. A etapa só começa uma chamada se o tempo-limite inteiro dela
(30 s) cabe antes de 45 s contados do início da rotina, e faz no máximo 2 por dia. Na prática,
1 URL por dia: as 6 URLs passam em ~6 dias. Falha do Google vira erro da rotina (email de
pendências), grava a tentativa e manda a URL para o fim da fila, sem contar como medição.

`GET /api/dashboard/performance/saude-tecnica` (com login, só lê o banco) devolve:

```
{ configurado, campoConfigurado, estrategia: "mobile", intervaloDias: 7,
  paginas: [{ url, pagePath, tipo: "home" | "post", post: { _id, title, slug } | null,
    laboratorio: { nota, lcpMs, cls, tbtMs, fcpMs, inpMs: null, medidoEm } | null,
    ultimaTentativa: { em, ok, erro } | null, proximaMedicao: "YYYY-MM-DD" | null,
    campo: { fonte: "ga4", tipo: "media", periodo: { inicio, fim },
             lcpMs: { media, amostras } | null, inpMs: {...} | null, cls: {...} | null } | null,
    campoMotivo: string | null }] }
```

- `laboratorio` é a última medição que deu certo; INP não existe em laboratório (precisa de
  interação real), por isso vem `null` e o TBT faz as vezes dele.
- `campo` vem dos eventos `LCP`, `INP` e `CLS` que o front já manda ao GA4 (biblioteca
  web-vitals), coletados na mesma rotina do PERF-01 (`WebVitalsField`, retrato de 28 dias, sem
  variável nova). **É a média dos visitantes, não o p75** que o Google usa para "bom/ruim": a
  GA4 Data API só soma o valor do evento e conta os eventos, não calcula percentil. Para o p75
  seria preciso registrar `metric_value` como métrica personalizada no GA4 ou usar o BigQuery.
  Sem eventos na página ou sem GA4, `campo: null` e `campoMotivo` explica.

Variável na Vercel (backend): `PAGESPEED_API_KEY`. Sem ela, a etapa fica desligada (aviso único
no log, `pagespeed: "desligado"` no resumo do cron) e nada quebra.

Passo do Marcos (uma vez):

1. No Google Cloud (pode ser o mesmo projeto da conta de serviço do PERF-01), APIs e serviços,
   Biblioteca: ativar a **PageSpeed Insights API**.
2. APIs e serviços, Credenciais, Criar credenciais, **Chave de API**.
3. Editar a chave: em "Restrições de API", restringir a **PageSpeed Insights API** (só ela). Não
   precisa de restrição de aplicativo (a chamada sai do servidor).
4. Na Vercel (projeto do backend), criar `PAGESPEED_API_KEY` com a chave e fazer novo deploy.
   No dia seguinte, conferir no log do cron `pagespeed: "ok"`. A cota gratuita (25 mil
   chamadas/dia) sobra: são ~1 a 2 por dia.

## IP no banco (P-27 S2, LGPD)

**Regra:** nenhuma coleção guarda IP cru. O limite de tentativas (`RateLimit`) e o registro de ações usam só o HMAC curto do IP (16 hexadecimais), com chave `JWT_SECRET`, que já existe na Vercel. Nenhuma variável nova. Se `JWT_SECRET` mudar, os hashes mudam: o limite recomeça do zero e o `ipHash` antigo deixa de bater com um IP conhecido (efeito aceitável). Regra completa: SISTEMA.md, R-AUD-08.

**Dados antigos:** até o deploy deste ajuste, a coleção `ratelimits` guardava chaves `acao:IP`. Elas têm TTL, então **somem sozinhas em até 60 minutos depois do deploy** (a maior janela é a de "esqueci a senha", 1 h; o Mongo roda a limpeza a cada 60 s). Não é preciso migrar nada. Para conferir ou apagar na hora, o Marcos roda no PowerShell, a partir da pasta do blog-backend:

```powershell
node scripts/clean-ratelimit-ip.js --prod            # simulação: só conta por ação, não grava nem imprime IP
node scripts/clean-ratelimit-ip.js --prod --apply    # apaga as chaves com IP cru
```

Apagar uma chave libera aquele IP da janela atual (efeito mínimo). Sem `--prod`, o script age no banco DEV.

**Fora do nosso código:** o log de requisições da Vercel e o IP que o Atlas vê nas conexões são da plataforma, não do blog; o aplicativo não escreve IP em `console.*`.

## Nome de público sem diferenciar acento (R-LIST-01)

O índice único do nome dos públicos (`audiencelists`) passou de `name_1` (collation strength 2, só ignorava maiúsculas) para `name_unico_sem_acento` (strength 1, ignora maiúsculas e acentos). Assim "Evento Sao Paulo" e "Evento São Paulo" contam como o mesmo nome.

**Passo do Marcos (uma vez, depois do deploy):** no PowerShell, a partir da pasta do blog-backend:

```powershell
npx cross-env NODE_ENV=production node scripts/migrate-audience-name-index.js            # simulação: índices e nomes que colidem
npx cross-env NODE_ENV=production node scripts/migrate-audience-name-index.js --apply    # troca o índice
```

- O `--apply` cria o índice novo **antes** de apagar o antigo, então o nome nunca fica sem trava de unicidade.
- Se dois públicos tiverem nomes que só diferem em acento ou maiúscula (inclusive os da lixeira), o script recusa e lista os grupos. Renomeie um de cada grupo no painel e rode de novo.
- Rodar de novo depois de pronto não muda nada.
- **Entre o deploy e o script:**
  - Sem colisão, o próprio app já cria o índice novo ao subir. Os dois índices convivem, e o script só apaga o antigo.
  - Com colisão, o app registra no log que não conseguiu criar o índice e segue com o antigo. Nada quebra.
  - Enquanto o antigo valer sozinho, a regra continua como antes: só maiúsculas são ignoradas.

## Links internos pendentes (relatório, só leitura)

`scripts/links-pendentes.mjs` lista (a) posts **agendados** que já citam pelo título um post publicado sem linkar para ele e (b) posts de um tema que não linkam o **pilar** do tema (`app/config/clusters.js`). Não grava nada no banco nem nos posts; só escreve o Markdown.

```powershell
node scripts/links-pendentes.mjs                 # API pública: só publicados (seção b)
node scripts/links-pendentes.mjs --db            # banco DEV: publicados + agendados (seções a e b)
node scripts/links-pendentes.mjs --db --prod     # banco de produção (só find)
```

- Saída: `C:\dev\saidas\blog\links-pendentes-AAAA-MM-DD.md` (mude com `--out <arquivo>`; a pasta é criada). Outras opções: `--api <url>`, `--site <url>`.
- Agendados não saem em rota pública, por isso a seção (a) exige `--db`.
- Conta como link: `href` para o post (URL completa do site, relativo, com ou sem barra final, query ou âncora, ou slug antigo de `previousSlugs`), link em Markdown e URL escrita por extenso. Menção é o título inteiro no texto (sem diferenciar acento e maiúscula; títulos com menos de 8 letras são ignorados).

## Backup e restauração (P-27 S1)

**Por que importa:** o banco é o blog inteiro: posts, revisões, assinantes, envios e auditoria. Até 29/11/2026, o repositório não tinha nenhum backup nem teste de restauração.

**1. Conferir o que o Atlas já faz** (o Marcos, no painel do Atlas, em Cluster > Backup):

| Plano do cluster | Backup do Atlas | O que fazer |
|---|---|---|
| M0 (gratuito) / Flex | Não há backup contínuo nem restauração no tempo | **O backup é o script abaixo.** Rodar toda semana. |
| M10 ou maior | Snapshots e, se ligado, restauração contínua no tempo | Deixar ligado e rodar o script uma vez por mês como segunda cópia, fora do Atlas |

Anote aqui o plano e a data em que conferiu: `plano: ______ · conferido em: __/__/____`.

**2. Fazer o backup**, toda segunda depois das 9h. Quem roda em produção é o Marcos, no PowerShell, a partir da pasta do blog-backend:

```powershell
node scripts/backup-db.js --out=C:\backups\blog --prod
```

- O script só lê o banco. Ele grava `C:\backups\blog\blog-prod-<data>\`, com um arquivo `.jsonl.gz` por coleção e um `manifest.json` (contagens, índices e sha256, sem a URI).
- **O backup tem e-mail de assinante, ou seja, dado pessoal (LGPD).**
  - A pasta fica fora do repositório. O script recusa salvar dentro dele.
  - O acesso à pasta é só do Marcos.
  - Se o backup for para a nuvem, só para um lugar privado e com 2FA.
- Guarde as últimas 8 semanas e apague as mais antigas.

**3. Testar a restauração,** uma vez por mês e depois de qualquer mudança grande no banco:

1. Crie no Atlas um banco vazio só para o teste, com "restore" ou "teste" no nome (ex.: `blog_restore_teste`).
2. No PowerShell:

   ```powershell
   $env:MONGO_URI_RESTORE = "<URI do banco de teste>"
   node scripts/restore-db.js C:\backups\blog\blog-prod-<data>            # simulação: confere os arquivos
   node scripts/restore-db.js C:\backups\blog\blog-prod-<data> --apply    # restaura e confere as contagens
   ```

   O script recusa o destino se ele for igual ao DEV ou ao PROD, se o nome do banco não tiver "restore" ou "teste", ou se algum arquivo tiver sido alterado (sha256).
3. Anote a data e o resultado abaixo, e apague o banco de teste.

| Data | Backup usado | Coleções | Documentos | Resultado | Quem |
|---|---|---|---|---|---|
| | | | | | |

**4. Em desastre de verdade:**
1. Restaure o último backup num banco **novo**, com o mesmo `restore-db.js`, e um nome com "restore" (ex.: `blog_restore_20261207`).
2. Confira no preview, apontando a URI para ele.
3. Troque a `MONGO_URI_PROD` na Vercel para o banco novo e faça o redeploy.

A troca é reversível: o banco antigo continua lá.

Os testes ficam em `tests/scripts/backup-restore.test.mjs`. Eles conferem a ida e volta com ObjectId, datas e índices, a recusa de arquivo alterado, a recusa de pasta dentro do repositório e a recusa de destino DEV ou PROD.

## Ambiente local

- `npm run dev` sobe a API na porta 3333 com o banco local e **exige o 2º
  fator** no login.
- Para testes automatizados no navegador, suba uma segunda API só para
  pegar a sessão sem 2º fator:
  `PORT=3334 NODE_ENV=development SKIP_2FA=true node server.js` e faça o login
  nela (o cookie vale para `localhost` em qualquer porta). `SKIP_2FA` não
  funciona com `NODE_ENV=production` nem na Vercel.
- `scripts/seed-test-data.js` (não versionado) cria posts `[TESTE]`;
  `--clean` remove.
