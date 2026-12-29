# Changelog

Formato livre, mais recente primeiro. Mudança de regra de negócio também vai em `docs/SISTEMA.md`.

## 29/12/2026 · Auditorias fora da contagem de leituras

- **Problema (P-20261229-14):** a auditoria de indexação de 21/12 (user-agent `auditoria-indexacao/1.0`) e o Lighthouse de 24/12 somaram 81 das 125 leituras de 30 dias. O `BOT_UA` não tinha nenhum padrão para esses user-agents.
- **Regra nova:** `audit` entra no `BOT_UA` de `app/utils/userAgent.js`. Vale para leituras de post, aberturas e cliques de e-mail e cliques do redirecionador (todos usam `isBot`).
- **Lighthouse:** a versão em uso (13.6) manda um user-agent de celular comum (moto g power), sem `Lighthouse`, então não dá para filtrar por aqui; os scripts locais bloqueiam o POST de leitura.
- **Banco:** nada muda; o dado antigo não foi corrigido.
- **Testes:** `tests/posts/views.test.mjs` (2 casos novos).

## 29/12/2026 · Continue lendo com lugar para o post novo (R-VIT-04b)

- **Problema (P-20261229-01 e -08):** o desempate do "Continue lendo" é por leituras, e post recém-publicado tem 0. Os posts novos quase nunca apareciam no fim dos outros posts, que é o link interno dentro do `<article>` pré-renderizado que os buscadores seguem. Em 29/12, `como-saber-se-o-cliente-veio-do-anuncio-whatsapp` e `dashboard-para-negocio-local-o-que-medir` tinham 0 links de dentro do texto de outro post.
- **Regra nova:** se o post mais novo do mesmo tema (cluster; sem cluster, a mesma categoria), publicado nos últimos 30 dias, não entrou na lista, ele fica com o último lugar automático. Os escolhidos à mão no editor nunca saem; o próprio post nunca se sugere; sem lugar automático, nada muda.
- **Custo:** uma consulta `findOne` a mais por chamada de `/api/posts/public/:id/related`, com projeção de card.
- **Banco:** nada muda. Nenhum post é editado; o efeito aparece no próximo prerender de cada post.

## 29/12/2026 · S5 · Totais do blog para o Dashboard-GH

- **Rota nova:** `GET /api/stats/summary` (Bearer `STATS_PULL_TOKEN`; sem a variável, 503). Devolve posts por status (publicados, agendados, rascunhos), a data do último publicado e do próximo agendado, e inscritos (ativos, novos em 7 e 30 dias, cancelados em 30 dias, origem dos novos em 30 dias). Contrato em `docs/OPERACAO.md`, "Totais para o Dashboard-GH".
- **Privacidade:** só contagens e datas; nunca e-mail, nome, IP, id de inscrito, título nem slug.
- **Deploy:** criar `STATS_PULL_TOKEN` na Vercel do backend e o mesmo valor no `.env` do Dashboard-GH. Até lá a rota responde 503 e nada muda no blog.
- **Testes:** `tests/stats/summary.test.mjs`.

## 28/12/2026 · Cópia do post do Google Ads igual à de produção

- **Arquivo:** `content/midia-paga-na-pratica/01-google-ads-do-zero.html` ainda era o rascunho antigo, com "[A COMPLETAR" e sem a versão revisada. Agora é o `content.html` exportado de produção por `scripts/export-posts.js --prod` (só leitura), já com a frase do B1 (P-20261221-14) no fim do primeiro parágrafo da seção 2: link interno, sem UTM, para o guia `trafego-pago-negocios-locais-medir-antes-de-escalar`.
- **`season.json`:** resumo, tags, resposta direta e FAQ deste post iguais aos de produção. Os outros posts da season não mudaram.
- **Banco:** nada muda com este PR. A frase foi gravada em produção em 28/12, só no campo `content`, com a versão anterior no histórico de revisões; status e datas mantidos.

## 25/12/2026 · T4 · Pedido do pré-diagnóstico pelo formulário do blog

- **Rota nova:** `POST /api/leads/pre-diagnostico` com `negocio` e `cidade` obrigatórios, `contato` (um e-mail ou um WhatsApp/telefone do Brasil com DDD, normalizado para `55` + dígitos), `mensagem` opcional (até 1000) e `source` no formato do `SubscribeForm` mais `ref` (`?ref=lp` da LP) e `from` (`?de=` do post). Grava um `Lead` com `kind: "pedido"` e `leadSource: "pre-diagnostico"`. Responde 201 igual para novo, repetido e robô.
- **Repetido:** o mesmo contato em até 24 h atualiza o pedido e soma `requests`; depois de 24 h é outro pedido.
- **Proteções:** `ratelimit.service` (ação `lead-pedido`, 5 por IP em 30 min, separada do kit), honeypot `website`, validação zod.
- **Aviso:** todo pedido manda e-mail ao Marcos (mesmo canal da caixinha), inclusive o repetido, com negócio, cidade, contato, mensagem e origem. Em teste é mock.
- **CORS:** a rota fica no `blogRouter`, montado depois do CORS global (origens do blog). O CORS do catálogo agora vale só em `/kit-inativos`. Nada mudou em `config/origins.js` nem no CSRF do painel. A rota não lê cookie.
- **Painel:** `GET /api/admin/leads?leadSource=pre-diagnostico` lista e `counts` conta os pedidos.
- **Model:** `Lead` ganha `kind: "pedido"`, `phone`, `business`, `city`, `message`, `source.ref` e `source.from`; e-mail obrigatório só no material. O índice único do kit virou parcial (`lead_material_email_unico`, só `kind: "material"`).
- **Migração (só se o #117 subir antes deste):** `node scripts/migrate-lead-index.js` e depois `--apply` troca o índice antigo `leadSource_1_email_1` pelo parcial, sem apagar documento.
- **Regras:** `docs/SISTEMA.md`, seção 28.2 (R-LEAD-08 a 14). **Deploy:** esta API antes do blog-front `feat/form-pre-diagnostico`.
- **Testes:** `tests/leads/preDiagnostico.test.mjs`.

## 25/12/2026 · T2 · Pedido do Kit clientes inativos (rota pública para o catálogo)

- **Rota nova:** `POST /api/leads/kit-inativos` (e-mail obrigatório, nome opcional, `newsletter` padrão `false`, `source` no formato do `SubscribeForm`). Grava um `Lead` (`kind: "material"`, `leadSource: "planilha-inativos"`); e-mail repetido não duplica (soma `requests`, atualiza `updatedAt`) e responde 201 igual. `newsletter: true` inscreve pelo `subscribeEmail` com `source.location = "planilha-inativos"`; já inscrito não é erro.
- **Proteções:** mesmo `ratelimit.service` (ação `lead`, 5 por IP em 30 min), honeypot `website`, validação zod. Aviso por e-mail ao Marcos no primeiro pedido (mesmo padrão da caixinha de sugestões).
- **CORS só nesta rota:** roteador montado antes do CORS global, aceita só `https://servicos.marck0101.com.br`, sem `Access-Control-Allow-Credentials`, com preflight. `app/config/origins.js` não mudou (ele também vale para o CSRF do painel, que só roda em rota com cookie de sessão). As outras rotas continuam recusando o catálogo.
- **Painel:** `GET /api/admin/leads` (lista + contagem por origem) e `DELETE /api/admin/leads/:id` (exclusão LGPD), com login. Tela no painel ainda não existe.
- **Regras:** `docs/SISTEMA.md`, seção 28 (R-LEAD-01 a 07). Sem migração; a coleção `leads` e o índice único são criados pelo Mongoose.
- **Deploy:** esta API antes do PR do catálogo (`feat/kit-clientes-inativos`), que depende da rota.
- **Testes:** `tests/leads/kitInativos.test.mjs`.

## 25/12/2026 · UTMs da newsletter e do LinkedIn no Padrão de UTM 1.2 (T5)

- Item T5 da fila de conversão. Fonte: `cerebro/10-padroes/Padrão de UTM.md` (newsletter: `aviso-post-<slug>`, `botao-topo · botao-rodape`; LinkedIn: `comentario-fixado`; campaign até 100 caracteres).
- **Newsletter (`campaign.service.js`):** o aviso de post passa a usar `utm_campaign=aviso-post-<slug do post>` (antes, slug do assunto do e-mail) e corta em 100 (antes 80), sem hífen no fim. O slug sai do link do post publicado. Sem post publicado ligado, e em envio avulso, fica a regra de antes: `aviso-post-` ou `envio-` + slug do assunto, agora até 100. O resumo semanal (`digest.service.js`) não muda: `newsletter-semana-AAAA-MM-DD` / `link-N`.
- **utm_content:** botão `botao_ler_no_blog` → `botao-rodape` (o e-mail tem um botão só, depois do texto); links do texto `link_texto` → `link-texto`.
- **LinkedIn (`utils/slug.js`, `linkedinArticleUrl`):** `utm_content=comentario` → `comentario-fixado`; `utm_campaign=post-<slug>` corta em 100 (antes 80). Mesma mudança no blog-front (`src/utils/linkedin.js`), PR par com o mesmo nome de branch; `tests/contracts/slug-cases.json` igual nos dois, com um caso novo de slug longo (corte em 100) e hash novo.
- **Histórico:** nenhum painel filtra pelos nomes antigos. As métricas de inscrição agrupam `utmCampaign` pelo texto exato (lista "Campanhas") e não usam `utm_content`; o canal vem de `utm_source`/`utm_medium`, que não mudam. E-mails já enviados guardam os links antigos e seguem contando com o nome antigo. Nenhum dado do banco muda.
- Só vale para envios e posts do LinkedIn feitos depois do deploy.
- **Testes:** `tests/email/rules.test.mjs` (R-EMAIL-10: slug no nome, corte em 100, `botao-rodape`, `link-texto`, regra antiga sem post), `tests/linkedin/rules.test.mjs`, `tests/contracts/regras.test.mjs` e `tests/contracts/api.test.mjs` (`comentario-fixado`, corte em 100).

## 23/12/2026 · `npm audit` da CI com lista de avisos aceitos (domutils)

- **O que quebrou:** em 23/12, 6 avisos novos do `domutils` (2 altos, 4 moderados) derrubaram o passo `npm audit --omit=dev --audit-level=high` da CI na `main` e no #115. Nenhum código mudou: o pacote chega pelo `sanitize-html` -> `htmlparser2` 10, o override CommonJS do OPS-03.
- **Por que não dá para só atualizar:** a correção é o `domutils` 4.1.x, que é só ESM. O `htmlparser2` 10 não aceita essa versão, e o 12 também é só ESM: derruba a API na Vercel (ERR_REQUIRE_ESM, 85526b5).
- **Por que o risco é baixo:** o `sanitize-html` usa só o `htmlparser2.Parser`, que não importa o `domutils`. As funções dos avisos (find, findAll, removeSubsets, textContent, getFeed...) não rodam. E o `sanitize-html` só recebe conteúdo do painel (posts, revisões e campanhas), depois do login.
- **O que muda:** a CI roda `scripts/audit-producao.mjs` (`npm run audit:producao`) no lugar do `npm audit` puro. Aviso alto ou crítico fora de `config/audit-aceitos.json` continua derrubando a CI. Cada aceite tem motivo, data para rever (31/01/2027) e o caminho para sair. Vencida a data, a CI volta a falhar.
- **Testes:** `tests/scripts/audit-producao.test.mjs`.

## 17/12/2026 · De dev a gestor sem o caso de turismo

- **Conteúdo:** sai o item "ROAS de cerca de 35x para um cliente de turismo" da lista de resultados e da resposta da FAQ, até confirmar de qual conta o número veio e se ele pode ser divulgado (pedido do Marcos, P-20261217-35). Ficam o Hotel Ads e os dashboards. Só o repositório muda: o post no ar continua igual até o conteúdo ser publicado, com o OK do Marcos.

## 15/12/2026 · Gate do `check:termos` ligado

- **Varredura antes de ligar:** `npm run check:termos` no conteúdo atual (108 arquivos) e nas fontes do blog-front: 0 achado. Nada de conteúdo precisou mudar.
- **Ligado:** `gate.ativo: true` em `config/termos-proibidos.json`, `prebuild` no `package.json` (`npm run check:termos:gate`) e o passo do CI com `CHECK_TERMOS_ATIVO: "1"`. Termo proibido em post publicado ou página pública agora derruba o CI. Exceção pontual: `allowlist` com motivo.
- **Observação:** este repositório não tem script `build` (a Vercel só sobe a API), então o `prebuild` fica como proteção para quem criar um `build`; o bloqueio efetivo é o CI.
- **Caso de turismo:** o `content/de-dev-a-gestor...` já está sem CPA em R$ e sem período (commit 237138d); só restam ROAS de cerca de 35x e o nicho. Nenhuma mudança de conteúdo neste commit.
- **Search Console desligado por padrão:** `runBatch` (cron e "Conferir agora") só roda com `GSC_INSPECTION_ATIVO=1`; sem ela devolve `{ status: "desligado" }` antes de olhar a credencial (a conta de serviço do GA4 não liga a inspeção sozinha). "Conferir agora" responde 200 `desligado` em vez de erro; `/status` ganha `execucao.ativo`. Passo novo do Marcos: `GSC_INSPECTION_ATIVO=1` na Vercel (README). Testes em `tests/searchConsole/inspecao.test.mjs`.
- **Testes:** `tests/scripts/check-termos.test.mjs` confere que o gate está ligado na config real e que o conteúdo publicado passa.

## 14/12/2026 · Capa do post em JPEG para o LinkedIn (og:image)

- **Rota nova:** `GET /api/posts/slug/:slug/og.jpg` devolve a capa do post em JPEG 1200x630 (cache de CDN). O LinkedIn não gera prévia de link com og:image em WebP, e o painel salva as capas em WebP. Só baixa imagem do bucket do próprio blog; capa de fora ou falha ao converter redireciona para a capa original, e post sem capa vai para `cover.png`. Rascunho e slug inexistente dão 404.
- **Par:** blog-front, mesmo nome de branch (`og:image` passa a apontar para esta rota quando a capa é `.webp`).
- **Testes:** `tests/posts/ogImage.test.mjs`.

## 14/12/2026 · Conferência automática de indexação (API de Inspeção de URL)

- **Cliente:** `app/services/google/urlInspection.js` (mesma conta de serviço do GA4/Search Console, escopo só leitura). `googlePost` passou a devolver o `status` HTTP no erro e a aceitar `timeoutMs`.
- **Serviço:** `app/services/searchConsoleInspection.service.js`: mapeamento de estado (indexado, detectado, rastreado, erro, outro), seletor de lote por prioridade com cursor, regra dos 7 dias e sugestões de link interno.
- **Post:** novo subdocumento `searchConsole` (estado, coverageState, lastCrawlTime, ultimaChecagemEm, ultimaTentativaEm, primeiraVezNaoIndexadoEm, conferidoOrigem `auto|manual`, erro). Mesmo `searchConsoleConferidoEm` de antes; o PUT do post continua descartando.
- **Cron diário:** nova etapa 3c roda um lote (`GSC_INSPECTION_LIMIT`, padrão 200; orçamento ~45 s; 429 para limpo). Resumo ganha `searchConsole` e `searchConsoleChecked`. Sem credencial, a etapa é pulada.
- **Rotas (admin):** `GET /api/posts/search-console/status` e `POST /api/posts/search-console/conferir-agora`. O `PATCH` manual agora grava `conferidoOrigem: "manual"`.
- Sem migração. Variáveis novas (todas opcionais): `GSC_INSPECTION_LIMIT`, `GSC_INSPECTION_BUDGET_MS`, `GSC_INSPECTION_PAUSE_MS`, `GSC_RECHECK_DAYS`. Pré-requisitos do Marcos no README.
- **Testes:** `tests/searchConsole/inspecao.test.mjs` (só mocks, zero rede).

## 14/12/2026 · P-20261214-39 · links internos, "quem escreve" e FAQ

- Links internos no corpo de 8 posts (só `content.html`, sem mudar o sentido): Embedding em Dashboards com IA, Fred Brooks e De dev a gestor; Calendário/lixeira/newsletter em SSR/SSG/SPA, Perguntas sobre blogs e QA; Do zero ao ar em QA, Monólito e Blog rápido e seguro. Os arquivos aqui NÃO chegam ao banco sozinhos: aplicar com `scripts/update-published.js` (dry run primeiro).
- FAQ "Quem escreve os artigos?" (`app/config/siteFaq.js`): "gestor de tráfego com base em desenvolvimento, de Santa Rosa/RS". `FAQ_HASH` atualizado em `tests/site/faq.test.mjs` (e no front). Linha de abertura do `/llms-full.txt` (`llms.service.js`): "gestor de tráfego e desenvolvedor".
- Fixar na vitrine Embedding e Do zero ao ar é ação do painel (dado `pinnedOrder` no banco; não há config em código). Ver instruções no relatório da sprint.

## 14/12/2026 · Posts publicados ainda não conferidos no Search Console

- **Campo `searchConsoleConferidoEm`** no post (`null` = não conferido). Só rota própria grava; o `PUT /api/posts/:id` descarta.
- **Rotas (admin):** `GET /api/posts/search-console/pendentes` lista os publicados, fora da lixeira, ainda sem conferência (mais recentes primeiro); `PATCH /api/posts/:id/search-console` com `{ "conferido": true | false }` (padrão `true`) marca ou desmarca. Não mexe em `updatedAt` nem em `contentUpdatedAt`.
- Sem migração: posts antigos não têm o campo e entram como pendentes. O aviso ao IndexNow na publicação já existia (PR #65) e não mudou.
- **Testes:** `tests/posts/searchConsole.test.mjs`.

## 14/12/2026 · P-20261214-31 · Verificador de termos proibidos (`check:termos`)

- **Novo:** `npm run check:termos` (`scripts/check-termos.mjs`) procura "freelanc*", "freela*", "PME/PMEs" e as frases do ticket em posts (`post.json` e `content.html`, inclusive alt) e em templates/páginas públicas. Sem acento nem caixa, com limite de palavra. Mostra arquivo, linha, termo e trecho. Só lê arquivos locais.
- **Lista e exceções num só lugar:** `config/termos-proibidos.json`. A `allowlist` exige arquivo, trecho e motivo.
- **Saída:** código 1 com achado em post publicado; rascunho e agendado só avisam (`--estrito` falha também).
- **Ligação desativada:** `npm run check:termos:gate` está no CI, mas só roda com `CHECK_TERMOS_ATIVO=1` ou `gate.ativo: true`. Ligar depois que o Marcos tratar os achados. Nenhum post foi alterado.

## 08/12/2026 · R-LI-08 · Comentário do LinkedIn com o post recém-criado

- **Problema:** desde 04/12 o post saía no LinkedIn, mas o comentário com o link falhava (`/v2` 404 e `/rest` 403 `partnerApiSocialActions.CREATE`), e o post ficava sem link.
- **Correção:** 404 na `/v2` é tratado como "post ainda não disponível": espera 2 s e 5 s e repete antes de cair na `/rest`. Esperas configuráveis em `LINKEDIN_COMMENT_RETRY_MS` (padrão `2000,5000`).
- **Rotina diária:** `retryFailedComments` refaz só o comentário dos posts com `status: failed` e `postUrn` gravado, tentados há mais de 10 min e menos de 3 dias. Resumo ganha `linkedinComments`.
- Não muda escopo nem conexão. Se o 404 persistir depois disso, o problema não é tempo: ver a ponte (P-20261207-07).

## 07/12/2026 · R-SUB-10 · Motivo do cancelamento e saldo mensal da newsletter

- **Motivo:** `Subscriber.unsubscribeReason` (`email` | `painel` | `limpeza`). Link e botão do Gmail gravam `email`; o painel grava `painel` (ou `limpeza` se pedido no corpo). Reativar limpa.
- **Correção:** cancelar pelo painel não gravava `unsubscribedAt`; a saída só aparecia nas Métricas pela data de alteração. Agora grava a data na troca de status (e não mexe se já estava cancelado).
- **Origem:** a inscrição aceita `utmContent` e `utmTerm`. Métricas (`/overview`) ganham `sources.byUtmSourceMedium` e `audience.unsubscribedByReason`.
- **Saldo mensal:** `GET /api/metrics/subscribers/monthly?months=12` (1 a 24): por mês, entradas, saídas por motivo e saldo líquido.
- Sem migração: cadastros antigos ficam com motivo `null` (aparece como `sem-registro`).

## 07/12/2026 · R-EMAIL-14/15 · Resumo semanal e limite de 1 e-mail por dia

- **Limite diário (R-EMAIL-14):** aviso de post e resumo respeitam 1 e-mail automático por dia por assinante. Trava atômica (`Subscriber.lastAutoEmailDay`); quem já recebeu fica `skipped` (novo status de destinatário, contado em `stats().skipped`).
- **Modo semanal (R-EMAIL-15):** `NewsletterSettings` (`mode`: `post` | `semanal`, `digestSubject`, `digestWeekday`, `digestLinks` 2–3). `GET/PATCH /api/newsletter/settings` (admin). Padrão continua `post`: nada muda até ligar.
- **Resumo:** `digest.service.runWeeklyDigest`, chamado pela rotina diária depois de publicar os agendados. Um por dia (`Campaign.digestKey` único), tipo de envio `digest`, links com UTM do Padrão de UTM.
- Não precisa de variável nova. Índice novo em `campaigns` (`digestKey`, único e esparso), criado pelo Mongoose.

## 07/12/2026 · Caixa de inscrição no meio do post (configuração)

- **Recurso `newsletterMidPost`** (P-20261207-08, item 1; par: blog-front): liga e desliga em Recursos. Nasce **desligado**, para o Marcos escrever a promessa antes.
- **Texto da caixa em `SiteSettings.newsletterBox`:**
  - `promessa`: o que a pessoa recebe (10 a 160 caracteres);
  - `isca` (opcional, até 120): material entregue na inscrição;
  - `iscaUrl`: link https do material, obrigatório quando há isca.

  Sem nada salvo, vale a promessa padrão.
- **Rotas:** `GET /api/settings/features` passa a devolver também `newsletterBox` (mesma memória de 30 s e mesmo cache); `PATCH /api/settings/newsletter-box` (admin) edita o texto.
- **Testes:** `tests/settings/newsletterBox.test.mjs`.

## 05/12/2026 · Data de conteúdo pode voltar a null

- **`PUT /api/posts/:id` aceita `contentUpdatedAt: null`** (P-20261205-01): correção que não é atualização (tirar um dado de cliente, por exemplo) volta o `lastmod` do sitemap, o `dateModified` e o "Atualizado em" do `/llms-full.txt` para a data de publicação. O null vence a data automática mesmo na gravação que muda o texto.
- Só `null` muda a data. Qualquer outro valor é ignorado, sem erro (P-20261205-10): o `PUT` com o post inteiro vindo do `GET` traz a data atual e continua 200, e ninguém "retroage" a data pública.
- **Cuidado com o backfill:** `scripts/backfill-content-updated-at.js --apply` preenche quem está com null pela última revisão de texto. Depois de um reset, não rode o `--apply` sem conferir o dry run. Detalhes em `docs/OPERACAO.md`.
## 05/12/2026 · Tabela no texto do post sem style

- **Sanitização da tabela** (P-20261203-06; par: blog-front, editor com TipTap Table): `table`, `thead`, `tbody`, `tr`, `th` e `td` continuam aceitas, agora **sem `style`**. O TipTap grava largura de coluna e `min-width`, mas o visual do post publicado vem do CSS do front.
- A célula guarda só `colspan`/`rowspan` (de 1 a 99) e o `th` guarda `scope`. `colgroup`/`col` saem: o editor os recria ao abrir.
- Testes em `tests/security/sanitize-html.test.mjs`: HTML do TipTap, tabela escrita à mão, ataques e ida e volta pela API.
## 06/12/2026 · SEG-BB-01/02 · Limite de tentativas atômico e por conta no 2FA

- **Rajada simultânea:** login, esqueci a senha e 2º fator conferiam o contador (`blockedFor`) e só somavam depois (`hit`). Pedidos ao mesmo tempo liam o contador antes de qualquer soma e passavam todos (30 senhas erradas simultâneas eram todas conferidas). Agora cada tentativa soma primeiro e só passa quem ficou dentro do limite (`limiter.consume`, uma atualização só no banco). O `hit` usa a mesma operação (o upsert em duas etapas podia voltar o contador a 1).
- **2º fator por conta:** além de 5 por IP, no máximo 10 códigos por conta a cada 15 min (`mfa-conta`, chave em HMAC como a do IP). Trocar de IP não zera mais. Código certo zera os dois contadores.
- **Testes:** `tests/security/ratelimit-atomico.test.mjs`.
## 06/12/2026 · SEG-BB-06/07 · Segredo do cron e state do LinkedIn

- **Cron (`/api/cron/daily`):** o `CRON_SECRET` passa a ser comparado em tempo constante (`crypto.timingSafeEqual`), como o `pullAuth` do `/api/r`. O `!==` parava no primeiro caractere diferente.
- **State do OAuth do LinkedIn:** assinado e conferido só com HS256. Era o único `jwt.verify` do projeto sem `algorithms` (aceitava HS384/HS512 com o mesmo segredo).
- **Testes:** `tests/security/segredos-cron-linkedin.test.mjs` (o de tempo constante não é mensurável em teste; os testes travam o comportamento).
## 07/12/2026 · Índice duplicado do assinante

- `Subscriber`: sai o `schema.index({ email: 1 })`, repetido com o `unique: true` do campo. Acaba o aviso "Duplicate schema index" do Mongoose; o índice único `email_1` no banco não muda.
- Teste novo (`tests/subscribers/indices.test.mjs`): um só índice de email, único, e email repetido recusado.
## 06/12/2026 · Testes de módulos sem cobertura

- **Testes novos:** `listSort` (ordenação das listas do painel), `subscription.service` (inscrição pública, R-SUB-02/03), `escapeHtml` e os três templates de e-mail, `tags` e `ttlCache`. Ficam em `tests/utils/`.
- **Correção achada pelos testes:** `unsubscribeUrl` da campanha e `userName`/`resetUrl` do e-mail de senha passam por `escapeHtml`, como os demais campos (achado pelos testes novos; risco baixo, valores vêm do servidor).
## 06/12/2026 · Relatório de links internos pendentes

- **Script `scripts/links-pendentes.mjs`** (só leitura): lista posts agendados que citam um post publicado sem linkar e posts de um tema que não linkam o pilar. Gera `links-pendentes-AAAA-MM-DD.md` em `C:\dev\saidas\blog` (`--out` muda). Lê pela API pública ou, com `--db`, pelo banco (só `find`); os agendados só aparecem com `--db`.
- Lógica pura em `scripts/lib/linksPendentes.mjs`; testes com dados inventados em `tests/scripts/links-pendentes.test.mjs`. Como rodar em `docs/OPERACAO.md`.
## 06/12/2026 · Testes: cobertura dos módulos menos testados

- Testes novos, sem mudança de código da app (só `tests/`):
  - `tests/security/auth-flow.test.mjs`: login com Google (start, callback, vínculo do `sub`), 2º fator (setup, enable, verify, códigos de recuperação, replay do código), `/session`, `/me`, logout e esqueci/redefinir senha; e `google-auth.service` (state, nonce, troca do code com `fetch` falso);
  - `tests/posts/upload.test.mjs`: `POST /api/upload/cover` (sem arquivo, sem Firebase, formato, 5 MB, sucesso) e `coverImage.service` com bucket falso e `sharp` de verdade;
  - `tests/metrics/postStats.test.mjs`: `recordEvent`, `viewsSince`, `weeklyHighlights`, `contentPerformance`;
  - `tests/config/indexnow-ping.test.mjs` (`pingIndexNow`/`pingPost` com `fetch` falso) e `tests/utils/sanitize.test.mjs`.
- Linhas: `auth.routes` 42% → 94%, `google-auth.service` 22% → 100%, `upload.routes` 35% → 100%, `coverImage.service` 37% → 100%, `postStats.service` 66% → 100%, `indexnow.service` 50% → 96%, `sanitize` 43% → 100%, `upload.middleware` 67% → 100%. Total de linhas 78,9% → 83,0%.

## 03/12/2026 · R-LIST-01 · Nome de público sem diferenciar acento

- **Índice do nome dos públicos:** de `name_1` (strength 2) para `name_unico_sem_acento` (strength 1, ignora maiúsculas e acentos), com nome próprio para os dois conviverem durante a troca. A mensagem "na lixeira" usa a mesma regra.
- **Script `scripts/migrate-audience-name-index.js`:**
  - só simula por padrão;
  - com `--apply`, cria o índice novo e depois apaga o antigo;
  - recusa se houver nomes que colidem.

  Passo a passo em `docs/OPERACAO.md`.
- **Testes:** o `it.fails` do TEST-06 virou teste normal, e há teste novo da migração (`tests/scripts/migrate-audience-name-index.test.mjs`).

## 03/12/2026 · Redirecionador /r e blog satélite

- **Redirecionador de cliques do prospect0101** (PR #85; par: blog-front #70):
  - `GET /r/:token` confere o HMAC (`REDIRECT_SECRET`), só redireciona para hosts permitidos e grava o clique em `linkclicks` sem IP;
  - `GET /api/r/clicks` (Bearer `REDIRECT_PULL_TOKEN`) entrega os cliques ao prospect0101;
  - sem as variáveis, todo `/r` volta para o blog sem registrar, e o pull responde 503 (conferido em produção em 03/12);
  - detalhes em `docs/OPERACAO.md`.
- **Blog satélite (Blogger)** ganha seção própria no `llms.txt` (PR #84; par: blog-front #69).

## 03/12/2026 · OPS-04 encerrada · `fix-updated-at.js` removido

- O script de 09/10 voltava o `updatedAt` dos posts publicados para a data de publicação. Desde o PR #64 as datas públicas vêm do `contentUpdatedAt`, então ele não corrige mais nada visível, e rodar `--apply` hoje apagaria as datas de edições legítimas. Para conferir datas de conteúdo, use `scripts/backfill-content-updated-at.js` (backlog, OPS-04).

## 03/12/2026 · OPS-05 · `cross-spawn` 7.1.2

- `npm audit fix`: `cross-spawn` 7.0.6 → 7.1.2 (aviso crítico, dependência de desenvolvimento via `cross-env`). Só o `package-lock.json`. Fica 1 aviso moderado do `minimatch` dentro do `nodemon` (só desenvolvimento local), registrado na OPS-05 do backlog.

## 03/12/2026 · PERF-02 · "Atualizar agora" no Desempenho

- `POST /api/dashboard/performance/refresh` (com login): roda na hora a coleta do GA4 e do Search Console da rotina diária (o PageSpeed fica de fora). Limite de 3 por hora pelo `ratelimit.service` (429 com `Retry-After`); sem credencial do Google = 409.
- Nova ação `performance.refresh` no registro de ações (R-AUD-01). `docs/OPERACAO.md`, seção "Desempenho (Google)". Testes em `tests/dashboard/performanceRefresh.test.mjs`.

## 02/12/2026 · Sitemap em índice, IndexNow do tema, monitor do llms-full e dependências

- Sitemap em índice por tipo com `lastmod` real a partir do novo campo `contentUpdatedAt` (PR #64; flag `edicaoMenor`, script `backfill-content-updated-at.js`, `docs/OPERACAO.md`).
- IndexNow também avisa a página do tema do post (PR #65).
- Monitor do tamanho do `/llms-full.txt`: header `X-Llms-Full-Bytes` e item no email de pendências acima de 2 MB (PR #71, OPS-02).
- Dependências: `websocket-driver` 0.8.3, por causa do `npm audit` crítico (PR #72); `mongodb-memory-server` 11.4.0 (PR #63).
- Dependências: `sanitize-html` 2.17.5 → 2.18.2 (4 avisos moderados de XSS), com `overrides` que mantém o `htmlparser2` 10 (CommonJS); o 12 é só ESM e derruba a API na Vercel (ver 85526b5). Saída idêntica nos 75 arquivos de `content/`; o teste de boot da Vercel passa. Payloads dos avisos em `tests/security/sanitize-html.test.mjs`. Ao subir o runtime da Vercel para aceitar `require()` de ESM, tirar o override.

## 02/12/2026 · P-27 S2 · Limite de tentativas sem IP cru (LGPD)

- `ratelimit.service` deixa de gravar o IP: a chave do `RateLimit` passa de `acao:IP` para `acao:<HMAC de 16 hex>`, o mesmo HMAC do `ipHash` do registro de ações (chave `JWT_SECRET`, sem variável nova). Vale para login, 2FA, esqueci a senha, inscrição, comentário, sugestão, engajamento, enquete, CSP e Cockpit. Contagens e janelas iguais; o TTL em `expiresAt` já existia.
- Novo `app/utils/ipHash.js` (`hashIp`, antes dentro de `audit.service`, que segue exportando). A enquete deixa de montar a requisição falsa só para isso.
- Novo `scripts/clean-ratelimit-ip.js` (simulação por padrão, `--apply` apaga) para chaves antigas com IP cru. Elas também somem sozinhas em até 60 min. `docs/OPERACAO.md`, seção "IP no banco".
- Regra R-AUD-08 em `docs/SISTEMA.md`. Testes em `tests/security/ratelimit-ip.test.mjs`; `tests/cockpit/ingest.test.mjs` usa a chave com hash.

## 30/11/2026 · P-31 · Exportar posts para revisão (só leitura)

- Novo: `scripts/export-posts.js` grava `<pasta>/<slug>/post.json` (formato do `import-draft`) e `content.html` dos posts com uma tag (ex.: `--tag em-revisao`) ou com os slugs dados. Só lê o banco. Não sobrescreve pasta existente sem `--force`, e dentro do repositório só aceita `content/`.
- Motivo: o Cowork não consegue copiar o HTML pelo painel (a proteção do navegador barra), e a revisão da série de Google Ads precisa do texto fora do banco.
- Testes: `tests/scripts/export-posts.test.mjs` (3).

## 29/11/2026 · P-28 · Post-piloto do laboratório (rascunho)

- Novo rascunho: `content/pensar-fora-da-caixa-testar-documentar-medir` ("Pensar fora da caixa: testar, documentar e medir"), com dois caminhos de leitura, uma enquete de 1 clique e 5 marcadores de figura. `plannedAt` vazio: a data é decisão do Marcos.
- Depende de #55 (marcação `data-path-*`) e #56 (`<div data-poll>`) para renderizar; a enquete `testou-ideia-nova-com-registro` precisa ser criada no painel. Nada foi gravado em banco.
- Teste: `tests/content/pensar-fora-da-caixa.test.mjs` (6): limites de metadados, ABNT, regras editoriais, marcação de caminhos e enquete, figuras e FAQ.

## 29/11/2026 · P-30 · Modo tutorial do painel (opcional)

- Novo recurso `adminTutorial` em `app/config/features.js`, em **Recursos do blog** (`/admin/recursos`, "Modo tutorial do painel"). **Global** (vale para quem entra no painel; não é por usuário, o que exigiria mudar o modelo de usuário) e **desligado por padrão**: o padrão vem da config, sem "ausente = ligado" no backend.
- Ligado, o front mostra a visão nova (menu em 4 grupos com descrição, botão "?" e Comece aqui); desligado, o painel fica como antes do P-27 A. A rota `PATCH /api/settings/features` e a leitura pública passam a aceitar e devolver a chave nova.
- **Deploy: backend antes do front.** Sem a chave no backend, o `PATCH` do front para `adminTutorial` seria ignorado e o painel não persistiria o estado.
- Testes: `tests/settings/features.test.mjs` (padrão desligado, liga, persiste, recusa valor que não é true/false).

## 29/11/2026 · P-28 · Enquete anônima de 1 clique (backend)

- Novo: coleção `polls` e rotas `/api/polls`. Público: `GET /:key` e `POST /:key/vote` (soma 1 na opção, atômico). Painel: `GET/POST /admin` e `PATCH/DELETE /admin/:id`, com registro de ações (`poll.create`, `poll.update`, `poll.delete`).
- Anônimo por desenho: só a contagem por opção. Sem IP, cookie, user-agent nem hora de voto. Porcentagem só com 20 votos ou mais (`percentages: null` antes disso).
- Limite de 5 votos por IP a cada 10 minutos, com o IP só como hash curto que expira sozinho.
- Recurso novo `polls` em Recursos do blog (padrão ligado). Sanitizador: passa `<div data-poll="chave">`; outros `div` e `data-*` seguem removidos.
- Regras em `docs/SISTEMA.md`, seção 27 (R-POLL-01 a 06). Testes em `tests/polls/polls.test.mjs`.
- O front (`feat/lab-enquete`) usa estas rotas. **O backend vai antes do front.**

## 02/12/2026 · update-published · data de conteúdo só com opção

- `scripts/update-published.js` ganha `--avancar-data-conteudo`: com `--apply`, grava `contentUpdatedAt` = agora, só nos posts em que o texto lido mudou (título, conteúdo sem tags HTML, resumo, resposta direta, FAQ; mesma comparação do backfill). Só tags, tema, SEO ou links mantêm a data, e a simulação mostra o motivo (muda o `lastmod` do sitemap e o "Atualizado em" do `/llms-full.txt`). **Sem a opção a data não muda**, que já era o comportamento (o script nunca mexeu nesse campo); agora é regra explícita, documentada e testada.
- Novo `--help`. A parte que fala com o banco virou `processItems`, testável com Mongo em memória.
- `docs/OPERACAO.md` descreve a opção. Testes em `tests/scripts/update-published.test.mjs`.

## 01/12/2026 · Dependência · opentype.js 2.0.0

- Atualiza `opentype.js` de 1.3.4 para 2.0.0 (substitui o PR #62 do Dependabot).
- Na 2.0.0, `path.toPathData(2)` às vezes escreve `NaN` no caminho (bug no arredondamento de números como 9.000000000000002). O sharp para de desenhar nesse ponto, e a capa automática saía com o rótulo e o rodapé cortados. `coverCard.service.js` agora monta o atributo `d` por conta própria, no mesmo formato da 1.x. A capa sai igual, pixel a pixel, à gerada com a 1.3.4.
- Teste novo em `tests/utils/coverCard.test.mjs`: nenhum caminho com `NaN`.

## 30/11/2026 · P-31 · Ep. 0: tamanho e carregamento das imagens

- `content/ep0-imagens-dimensoes/`: o HTML publicado de `midia-paga-na-pratica-processo-nomenclatura-utm` com `width="1200"` e a altura real nas 7 figuras, mais `loading="lazy"` da 2ª em diante. A 1ª continua carregando logo. Fora das `<img>`, o texto é idêntico ao publicado.
- `decoding="async"` não entra, porque o sanitizador não aceita esse atributo em `img`.
- Aplicar com `scripts/update-published.js` (o Marcos, com OK). Não muda status, data, título nem slug, e guarda a versão anterior nas revisões.

## 29/11/2026 · P-28 · Leitura em caminhos: marcação aceita pelo sanitizador

- `app/utils/sanitizeHtml.js` passa a aceitar `<section>` (`id`, `data-path`, `data-path-branch`, `data-path-end`), `<div>` (`data-path-choice`, `data-path-step`) e `id` em `h2`/`h3`. Valores só com `[a-z0-9-]{1,40}`; fora disso o atributo é removido. O resto não muda.
- Regra R-HTML-05 em `docs/SISTEMA.md`. Testes em `tests/security/sanitize-html.test.mjs` (permitido, outros atributos removidos, tentativas de injeção).
- Recurso novo `paths` ("Leitura em caminhos") em `app/config/features.js`, ligado por padrão; liga e desliga em Recursos.
- O front (`feat/lab-caminhos`) usa essa marcação. **O backend vai antes do front.**

## 29/11/2026 · P-27 S1 · Backup e teste de restauração

- Novo: `scripts/backup-db.js` (só lê a origem). Exporta todas as coleções em EJSON compactado, com um `manifest.json` que traz contagens, índices e sha256, sem a URI. Recusa uma pasta de saída dentro do repositório, porque o backup tem dado pessoal.
- Novo: `scripts/restore-db.js`, que restaura num banco de teste e confere o sha256 e as contagens. Recusa um destino igual ao DEV ou ao PROD, ou sem "restore"/"teste" no nome. Sem `--apply`, só simula.
- `docs/OPERACAO.md`, seção "Backup e restauração": o que conferir no Atlas, a rotina semanal, o teste mensal com tabela de registro e o que fazer em desastre.
- Testes: `tests/scripts/backup-restore.test.mjs` (5).

## 29/11/2026 · P-27 I · Cockpit: rotina não conectada não é atraso

- `GET /api/cockpit/hoje`: as rotinas que nunca deram sinal (`neverRan`: prospecção, benchmark e o bot de relatórios, ainda sem o item C1) deixam de contar como `atrasada` e de virar item em "Precisa de ação". Elas passam a contar no campo novo `automacoes.naoConectada`. Os outros campos continuam iguais.
- A regra entra em R-COCKPIT-04 (`docs/SISTEMA.md`). Testes em `tests/cockpit/hoje.test.mjs`.
- O front (blog-front, `feat/i-cockpit-rotulos`) mostra "Não conectada". **O backend vai antes do front.**

## 29/11/2026 · P-27 M1 · Métricas que carregam

- `/api/metrics/overview` e `/api/metrics/engagement` deixam de travar o painel. Formato das respostas igual ao de antes (testes em `tests/metrics/metrics.test.mjs`).
- Envios: `Campaign.trackedStatsSince()` faz em `$aggregate` a mesma conta do `stats()` (entregues, abertos, cliques, cancelamentos, taxas) sem carregar o array `recipients`. A conta das taxas é uma só (`withRates`), usada pelo documento e pela agregação.
- Engajamento: as somas por post e por canal saem de `$group` no Mongo, em vez de ler todas as linhas diárias de `PostDailyStat` e somar no Node.
- Cancelados no período: o primeiro filtro agora é indexável (`status` + `unsubscribedAt`, com `updatedAt` só para cancelados antigos sem a data). Mesma regra de antes. Novo índice `{ status: 1, unsubscribedAt: 1 }` em `Subscriber` (cria sozinho no próximo deploy).
- Cache em memória de 60 s por rota e por `?days` (`app/utils/ttlCache.js`), por instância, só para 200 e só depois do login. Cabeçalho `X-Cache: HIT|MISS`. `METRICS_CACHE_TTL_MS` muda o prazo (0 desliga); em teste fica desligado. Consequência: número novo pode levar até 1 minuto para aparecer.
- Front correspondente: timeout de 20 s nessas duas chamadas e botão "Tentar de novo". Sem mudança de regra de negócio.

## 29/11/2026 · P-31 · Agendar post: links de season e de tema

- `scripts/schedule-post.js` passa a recusar o agendamento quando o texto linka `/seasons/<slug>` ou `/temas/<slug>` (relativo ou com o domínio do blog) e essa página daria 404 na data: season inexistente, tema fora de `app/config/clusters.js`, ou nenhum post publicado (ou agendado até a mesma data) na season/tema. O próprio post conta: o ep. 0 que estreia a season no mesmo dia não é barrado.
- Mesma regra do `publicOne` das rotas de season e de tema. Só leitura no banco; nada muda nos posts já agendados.
- Testes: `tests/scripts/schedule-post.test.mjs` (2 novos) e `tests/scripts/schedule-post-hubs.test.mjs` (banco em memória).

## 29/11/2026 · P-27 · Diagnóstico do painel admin (fase 1)

- Novo: `docs/sprint-admin/diagnostico.md`, com notas de 0 a 3 e evidências para 8 itens: clareza, dados que faltam, segurança, testes, desempenho online, indexação, relatórios internos e automações do Cockpit. Termina com o backlog priorizado da fase 2, que o Marcos aprova antes de qualquer código.
- Sem mudança de código.

## 29/11/2026 · P-24 · Padrão ABNT do blog (proposta)

- Novo `docs/padrao-abnt-blog.md`: seções numeradas (NBR 6024), citações (NBR 10520:2023), figuras com título e fonte, REFERÊNCIAS (NBR 6023:2018) e onde as figuras ficam hospedadas (Firebase Storage, pelo painel ou `scripts/upload-image.js`). Só documento: nenhum post foi alterado. A aplicação em massa espera a aprovação do Marcos (2 decisões no próprio doc).

## 29/11/2026 · P-26 · Série de mídia paga: ep. 0 reescrito e 4 posts novos

- **Ep. 0 reescrito** (`midia-paga-na-pratica-processo-nomenclatura-utm`): um negócio fictício do começo ao fim (a clínica odontológica CLX) e uma figura por tópico, 11 no total. Explica por que padronizar (dashboards e públicos), mostra a UTM como fita métrica e traz 4 situações do dia a dia. Saiu a frase sobre o gclid que a documentação não confirma.
- **Posts novos, todos como rascunho e sem data:**
  - `documentar-processo-midia-paga` (ep. 19 da season);
  - `utm-meta-google-linkedin-ads`;
  - `rastreamento-server-side-negocio-local`, que usa uma escola de idiomas como exemplo;
  - `ia-para-analisar-campanhas-prompts-ferramentas`, que traz um prompt pronto.
- **Formato:** todos seguem o padrão ABNT e as regras editoriais de `docs/padrao-abnt-blog.md` (seção 4A). As regras de plataforma foram conferidas na documentação oficial em 29 nov. 2026.
- **Figuras:** `{{FIGURA-n}}`/`{{ALTURA-n}}` até o upload. Os SPECs estão em `dados\imagens\SPEC-<slug>.md`.
- **Links para posts ainda não publicados:** ficam em `LINKS-PENDENTES.md`, na pasta de cada post. O sanitizador apaga comentários HTML.
- O excerpt do ep. 0, do ep. 19 e do post de IA foi encurtado para até 160 caracteres, como exige o import.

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

- `content/pilar-site-rapido-seguro-encontravel` (agendado para 07/12): seções numeradas de 1 INTRODUÇÃO a 7 CONCLUSÃO, citações (AUTOR, ano), 3 figuras com título e fonte, e REFERÊNCIAS com acesso em 29 nov. 2026. A revisão de fontes está em `C:devsaidasseodados
evisao-fontes`: 17 afirmações conferidas e 3 reescritas como opinião (arquitetura e llms.txt, também no FAQ 4); a medição passa a dizer "página do blog", com a data de cada medida; o link da OWASP foi corrigido.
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
