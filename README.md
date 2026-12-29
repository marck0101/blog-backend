# blog-backend

API do blog [marck0101](https://blog.marck0101.com.br): posts, calendário editorial,
seasons, emails para assinantes, LinkedIn, comentários, métricas e o painel administrativo.
O site e o painel estão no repositório **blog-front**.

| | |
|---|---|
| Stack | Node 22 · Express 4 · MongoDB (Mongoose 7) |
| Produção | Vercel (função serverless) · `https://api.blog.marck0101.com.br` |
| Imagens | Firebase Storage (convertidas para WebP com `sharp`) |
| Email | Gmail (Nodemailer) |

## Documentação

- **[docs/SISTEMA.md](docs/SISTEMA.md)**: o que o sistema faz e as regras de negócio
  (códigos `R-…`), como ler os dashboards, como achar erros, segurança e
  **convenções do código (seção 18)**. Comece por aqui.
- **[docs/OPERACAO.md](docs/OPERACAO.md)**: regras de deploy, dependências, SEO/IA, segurança e
  ambiente local. Leia antes de subir código.
- **[docs/BACKLOG.md](docs/BACKLOG.md)**: tarefas de melhoria, com prioridade e critério de pronto.
- **[content/_modelo/GUIA.md](content/_modelo/GUIA.md)**: como escrever e importar um artigo.

## Rodar localmente

Pré-requisitos: Node 22+ e um MongoDB local (ou um banco de teste no Atlas).

```powershell
npm install
copy .env.example .env      # preencha os valores (ver "Variáveis de ambiente")
npm run dev                 # API em http://localhost:3333
```

No primeiro boot em desenvolvimento, o admin do `.env` (`ADMIN_EMAIL`/`ADMIN_PASSWORD`) é
criado. Para dados de exemplo: `node scripts/seed-dev.js`.

## Testes

```powershell
npm test              # roda tudo uma vez (o mesmo que a CI)
npm run test:watch    # roda de novo a cada alteração
```

Os testes usam um **MongoDB em memória** e se recusam a rodar contra qualquer outro banco.
Nenhum email é enviado e nenhuma chamada externa é feita. Rodam no fuso UTC, como a Vercel.
Detalhes e convenções: [docs/SISTEMA.md, seção 18](docs/SISTEMA.md#18-convenções-do-código-manutenção-e-suporte).

## Variáveis de ambiente

Todas estão em [.env.example](.env.example), com explicação. Resumo:

| Variável | Para quê | Sem ela |
|---|---|---|
| `MONGO_URI_DEV` / `MONGO_URI_PROD` | Banco (dev / produção) | A API não sobe |
| `JWT_SECRET` | Assina sessões e links | A API não funciona |
| `MFA_SECRET_KEY` | Criptografa o app autenticador (2FA) | Usa chave derivada do `JWT_SECRET` |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` | Login com Google (painel e comentários) | Só login por senha; sem comentários |
| `GMAIL_USER`, `GMAIL_APP_PASSWORD` | Envio de emails | Avisos ficam como rascunho; envios recusados |
| `ADMIN_EMAIL` | Recebe alertas diários e avisos de comentário | Usa `GMAIL_USER` |
| `CRON_SECRET` | Protege a rotina diária (`/api/cron/daily`) | Rotina diária desligada (503) |
| `LINKEDIN_CLIENT_ID`, `LINKEDIN_CLIENT_SECRET`, `LINKEDIN_REDIRECT_URI` | Post automático no LinkedIn | LinkedIn indisponível |
| `FIREBASE_STORAGE_BUCKET` + credencial | Upload de imagens | Upload indisponível (503) |
| `GOOGLE_SERVICE_ACCOUNT_JSON` (ou `GOOGLE_SERVICE_ACCOUNT_FILE` no local) | Conta de serviço do Google (só leitura): desempenho e inspeção de URL | Coleta de desempenho e conferência automática desligadas |
| `GSC_SITE_URL` | Propriedade do Search Console (`sc-domain:marck0101.com.br`) | Inspeção usa `sc-domain:marck0101.com.br` |
| `GSC_INSPECTION_ATIVO` | Liga a conferência automática (só o valor `1`) | Desligada |
| `GSC_INSPECTION_LIMIT` | Teto de URLs inspecionadas por execução (1 a 1000) | 200 (a API aceita 2.000/dia e 600/min por site) |
| `GSC_INSPECTION_BUDGET_MS` | Orçamento de tempo do lote (1000 a 55000) | 45000 (a função da Vercel Hobby tem 60 s) |
| `GSC_INSPECTION_PAUSE_MS` | Pausa entre chamadas (0 a 5000) | 250 |
| `GSC_RECHECK_DAYS` | A cada quantos dias reconferir post já indexado (14 a 30) | 21 |
| `TRACKING_SECRET` | Assina links rastreados dos emails | Usa `JWT_SECRET` |
| `REDIRECT_SECRET` | Confere os links `/r/<token>` do prospect0101 (32+ caracteres) | Todo `/r` volta para o blog, sem registrar |
| `REDIRECT_PULL_TOKEN` | Bearer do `GET /api/r/clicks` (prospect0101 puxa os cliques) | Rota fechada (503) |
| `STATS_PULL_TOKEN` | Bearer do `GET /api/stats/summary` (Dashboard-GH puxa os totais do blog; 24+ caracteres) | Rota fechada (503) |

## Conferência automática no Search Console

A rotina diária (`/api/cron/daily`) e o botão "Conferir agora (próximo lote)" de `/admin/search-console`
consultam a API de Inspeção de URL (`POST https://searchconsole.googleapis.com/v1/urlInspection/index:inspect`,
escopo `webmasters.readonly`, propriedade `sc-domain:marck0101.com.br`). Só leitura: não pede indexação e não edita posts.

- Post indexado vira "conferido" sozinho (origem `auto`). Se deixar de estar indexado, a conferência automática é reaberta; a manual fica.
- Estados: indexado, detectado (não indexado), rastreado (não indexado), erro (nunca confere nem apaga o último estado válido) e outro (texto bruto).
- Prioridade do lote: nunca checados, depois não indexados, depois indexados mais antigos (a cada `GSC_RECHECK_DAYS`). Cada rodada guarda um cursor em `SiteSettings.searchConsoleCursor`; 429 ou falta de tempo param limpo e o dia seguinte continua de onde parou.
- Tela: "Não indexados há mais de 7 dias" com 3 a 5 sugestões de link interno (só sugestão).

Passos do Marcos (uma vez; nada disso é feito pelo código):

1. Ativar a "Google Search Console API" no projeto do Google Cloud da conta de serviço.
2. No Search Console, propriedade `marck0101.com.br`: Configurações, Usuários e permissões, adicionar o e-mail (`client_email`) da conta de serviço como usuário (permissão "Restrito" basta).
3. Na Vercel (backend): `GOOGLE_SERVICE_ACCOUNT_JSON` e `GSC_SITE_URL` (já descritas em `docs/OPERACAO.md`); as `GSC_INSPECTION_*` e `GSC_RECHECK_DAYS` são opcionais.
4. Por último, ligar a função: `GSC_INSPECTION_ATIVO=1` na Vercel (backend). **Vem desligada**: sem essa variável o cron e o "Conferir agora" devolvem `desligado` e não chamam a API, mesmo com a credencial do GA4 já presente.

A primeira execução real é do Marcos (os testes usam só mocks).

## Scripts (`scripts/`)

Todos simulam por padrão e só gravam com `--apply`; `--prod` usa o banco de produção
quando o script aceita. Leia o cabeçalho do arquivo antes de rodar.

| Script | Quando usar |
|---|---|
| `import-draft.js` / `import-season.js` | Importar artigo ou season de `content/` como rascunho |
| `sanitize-content.js` | Relatório (e limpeza) de HTML perigoso já gravado |
| `check-termos.mjs` | `npm run check:termos`: procura termos proibidos nos posts e páginas (só lê). Lista em `config/termos-proibidos.json` |
| `reset-2fa.js` | Emergência: perdeu o celular **e** os códigos de recuperação |
| `seed-dev.js` | Popular o banco local com dados de teste |
| `backfill-*.js`, `fix-*.js`, `migrate-*.js` | Correções pontuais já aplicadas; mantidos como registro |

### Exceções do `check:termos`

Termo permitido de propósito (ex.: citação literal) entra em `allowlist` de `config/termos-proibidos.json`:
`{ "arquivo": "content/<post>/content.html", "trecho": "texto em volta", "motivo": "por quê" }`.
O `motivo` é obrigatório (sem ele o verificador falha) e a exceção vale só para aquele arquivo e trecho.
Rascunho e agendado só avisam; publicado falha (código 1). Bloqueio de CI: `npm run check:termos:gate`, ligado (`gate.ativo: true` na config e `CHECK_TERMOS_ATIVO=1` no CI); também roda no `prebuild`.

## Estrutura

```
app/
  app.js            Express: segurança básica, rotas e tratador global de erros
  config/           categorias, origens permitidas, URLs, banco, email, Firebase
  controllers/      regras de cada recurso (posts, envios, assinantes, seasons)
  routes/           rotas HTTP (algumas com a lógica junto, quando é pequena)
  services/         email, LinkedIn, rotina diária, alertas, estatísticas, histórico
  utils/            datas (fuso), validadores, HTML seguro, sessão, formato de erro
  models/           schemas do MongoDB
  templates/        HTML dos emails
api/index.js        entrada na Vercel
server.js           entrada local (npm run dev)
tests/              testes (Vitest + Supertest + MongoDB em memória)
docs/               documentação
content/            artigos preparados fora do painel
```

## Deploy

Push na `main` → a Vercel publica. A CI (GitHub Actions) roda testes e auditoria de
dependências em todo push e PR. Quando uma mudança depende de outra no front, a ordem de
deploy vem anotada na tarefa em [docs/BACKLOG.md](docs/BACKLOG.md).
