# Operação — API (node-express-mongodb)

Regras que não aparecem no código e que, se esquecidas, quebram algo em
produção. Vale para quem mexe no projeto (pessoa ou agente de IA). As regras
do front ficam em `Front Admin/blog-panel/docs/OPERACAO.md`.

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
- Só entra conteúdo público: post publicado e fora da lixeira, season com ao
  menos um episódio publicado. Qualquer campo novo nesses arquivos precisa
  respeitar o mesmo filtro.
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
