# Sprint do painel admin · Fase 1: diagnóstico

Pedido P-20261129-27, do Marcos, recebido em 29/11/2026. O levantamento foi feito no mesmo dia, lendo o código da `main` dos dois repositórios (blog-backend `da2b3b6` e blog-front `ba58bd0`), rodando os testes e o `npm audit`, e rodando o Lighthouse no blog público. **Nenhum código foi alterado.** A fase 2 (o backlog no fim deste documento) só começa com a aprovação do Marcos.

**Escala das notas**

| Nota | Significado |
|---|---|
| 0 | Não existe |
| 1 | Existe, mas fraco ou parcial |
| 2 | Bom, com lacunas conhecidas |
| 3 | Completo e testado |

Caminhos:
- `B/`: blog-backend, raiz do repositório;
- `F/`: blog-front, com o código em `src`.

## Resumo

| # | Item | Nota | Em uma frase |
|---|---|---|---|
| 1 | Clareza do admin | 1 | O menu tem grupos, mas os nomes não explicam as páginas, três páginas mostram números parecidos e não há página de ajuda. |
| 2 | Dados que faltam | 0 | Leads, orgânico, IA, mídia paga e previsão não aparecem no admin. Vão só para o GA4, e o backend não se conecta às APIs do Google. |
| 3 | Segurança | 2 | Login e sessão estão fortes. Faltam backup testado, varredura de segredos e permissões por papel. |
| 4 | Testes | 2 | São 721 testes no backend e 421 no front, mas sem cobertura medida e sem E2E. Upload e telas do admin estão sem teste. |
| 5 | Desempenho online | 2 | O desktop tem nota 99 em todas as páginas. No celular, home e /blog ficam entre 75 e 81, e não há orçamento de desempenho no CI. |
| 6 | Indexação | 2 | Sitemap, robots, llms.txt e IndexNow estão certos. O admin não mostra o que está indexado. |
| 7 | Relatórios internos | 1 | Há alerta diário por e-mail (só quando há pendência) e resumo no Telegram. Não há relatório semanal. |
| 8 | Automações do Cockpit | 2 | As 3 sem sinal são o esperado: as fontes externas ainda não foram ligadas (item C1 do backlog). O rótulo confunde "nunca conectada" com "parou". |

## 1. Clareza · nota 1

**O que existe**
- **Menu:** fica em `F/components/Header/index.jsx:35-69` e tem 3 grupos com rótulo: **Conteúdo** (9 itens), **Audiência** (6) e **Conta** (2). Não é um menu solto, mas nenhum item tem descrição.
- **Páginas:** quase todas têm título e uma frase de apoio, e várias têm estado vazio que explica o que fazer, como Seasons, Comentários, Auditoria e Mapa.

**Problemas**
- **Três lugares com números:** Cockpit, Dashboard e Métricas. Quem chega não sabe qual abrir primeiro. Cockpit e Dashboard ficam em "Conteúdo", e Métricas fica em "Audiência".
- **Nomes que não dizem o que a página faz:**
  - "Cockpit" abre uma página chamada "Hoje" e esconde 5 abas: Hoje, Placar, Automações, Experimentos e Links.
  - "Recursos" parece biblioteca de materiais, mas liga e desliga recursos do blog.
  - "Vitrine" é a seleção de posts do topo da home.
  - "Mapa" mostra como os posts se ligam.
  - "Envios" são os e-mails, e "Públicos" são listas de e-mail.
  - "Seasons" é uma palavra em inglês num menu em português.
- **Páginas sem frase de apoio:** Posts, Lixeira e Assinantes mostram só o título ou um contador.
- **Ajuda:** não há página "Comece aqui", ajuda nem onboarding no admin.

| Página | Rota | Para que serve (pelo código) | Grupo hoje | Grupo sugerido |
|---|---|---|---|---|
| Cockpit ("Hoje") | `/admin/cockpit` | Receita, prospecção, pendências, leituras, inscritos e automações, com a fonte de cada número | Conteúdo | Resultados |
| Dashboard | `/admin` | Posts mais lidos, buscas internas, heatmap e avisos de envio | Conteúdo | Resultados |
| Posts | `/admin/posts` | Lista e edição de posts | Conteúdo | Conteúdo |
| Calendário | `/admin/calendar` | Datas dos posts, com arrastar para remarcar | Conteúdo | Conteúdo |
| Seasons | `/admin/seasons` | Séries de posts, com FAQ | Conteúdo | Conteúdo |
| Mapa | `/admin/mapa` | Ligações entre posts, órfãos e links quebrados | Conteúdo | Conteúdo |
| Vitrine | `/admin/showcase` | Fixados e destaques da home | Conteúdo | Conteúdo |
| Recursos | `/admin/recursos` | Liga e desliga recursos do blog | Conteúdo | Operação |
| Lixeira | `/admin/trash` | Restaurar posts e públicos excluídos | Conteúdo | Conteúdo |
| Assinantes | `/admin/subscribers` | Lista e gestão de assinantes | Audiência | Audiência |
| Públicos | `/admin/audiences` | Listas para mirar envios | Audiência | Audiência |
| Envios | `/admin/campaigns` | Newsletter, exclusivos e aviso de post novo | Audiência | Audiência |
| Comentários | `/admin/comments` | Moderação | Audiência | Audiência |
| Sugestões | `/admin/sugestoes` | Caixinha dos leitores | Audiência | Audiência |
| Métricas | `/admin/metrics` | Assinantes, e-mails e engajamento | Audiência | Resultados |
| Segurança | `/admin/security` | 2FA e login com Google | Conta | Operação |
| Auditoria | `/admin/auditoria` | Quem fez o quê no painel (365 dias) | Conta | Operação |

**Métricas fica em "Carregando…".** Pelo código, a causa provável é o peso das consultas, não uma falha (`B/app/routes/metrics.routes.js`, `B/app/services/postStats.service.js:115`):
- `Campaign.find` carrega a lista inteira de destinatários de cada campanha;
- `PostDailyStat.find` traz todos os dias de todos os posts no período, que chega a 365 dias, e soma em JS;
- a agregação de descadastros não usa índice;
- nenhuma das duas rotas tem cache, e o front não tem limite de tempo nas chamadas (`F/services/api.js`);
- se a chamada de engajamento falhar, o erro some sem aviso (`F/pages/Admin/Metrics.jsx:246`).

Falta medir o tempo em produção, o que fica para a fase 2.

## 2. Dados que faltam · nota 0

| Dado | Situação hoje |
|---|---|
| **Inbound** (`whatsapp_click`, `generate_lead`, `pre_diagnostico_cta`, `service_click`) | Os eventos vão só para o GA4. O backend não guarda nada, e o Placar avisa isso (R-PLACAR-03, `B/docs/SISTEMA.md:1235`). |
| **Orgânico e Search Console** | O Placar tem um bloco "aguardando acesso", sem número. O admin só classifica "busca orgânica" como origem de assinante novo, pelo referrer. O Dashboard manda o usuário para o Clarity e o Search Console. |
| **Menções em IA** (`ai_source`) | O site manda o evento `ai_referral` ao GA4 e ao Clarity (`F/utils/analytics.js:207`). Nada aparece no admin, e não há registro do teste manual. |
| **Mídia paga** | Não existe. |
| **Previsibilidade** | Não existe projeção. O que há de mais próximo é o Placar (12 números × 13 semanas contra a meta) e o ritmo da receita no Cockpit, que só diz "no caminho", "atenção" ou "fora". |

Também não há `googleapis` no backend. Os itens PERF-01 a 05 do `B/docs/BACKLOG.md:306-372` (GA4, Search Console e PageSpeed) estão abertos. Hoje esses dados chegam por exportação do Cowork, fora do sistema.

## 3. Segurança · nota 2

| Item | Nota | Evidência | Lacuna |
|---|---|---|---|
| Login e 2FA | 3 | JWT em cookie, em 2 etapas: Google OAuth ou senha, depois TOTP ou código de recuperação. O middleware recusa sessão sem `mfa:true` (`B/app/middlewares/auth.middleware.js:50-77`). Só pula o 2FA em desenvolvimento local, fora da Vercel. | Falta um teste que liste todas as rotas e confirme que cada uma exige login. |
| Sessão e cookies | 3 | `admin_session` com httpOnly, `secure` em produção, `sameSite=lax`, `path=/api` e 7 dias. O logout derruba todos os aparelhos (`sessionVersion`). | Não expira por inatividade e não há lista de sessões. |
| CSRF | 2 | `sameSite=lax` mais checagem do header Origin contra a lista permitida (`auth.middleware.js:11-24`). | A lista de produção ainda tem localhost e 2 IPs da rede local (`B/app/config/origins.js`). |
| Limite de tentativas | 2 | Por IP: login 10/15 min, 2FA 5/15 min, esqueci a senha 5/h, além de limites nos formulários públicos. | Não há limite global, bloqueio por conta nem limite no `reset-password`. A senha exige só 8 caracteres. |
| Papéis | 1 | O modelo prevê `admin`, `editor` e `user`, mas só `admin` entra. | Não há permissão por papel. Basta para um único admin e não basta para uma equipe. |
| Auditoria | 2 | `adminauditlogs` (365 dias) e a tela Auditoria, com teste. | Não registra mudanças de recursos, upload, moderação, públicos, 2FA nem logout. O `SISTEMA.md:1254` ainda diz "sem tela". |
| `npm audit` | 2 | Front: 0 alertas. Backend: 1 moderado em produção (`sanitize-html` ≤2.17.7), mantido de propósito porque a versão corrigida derruba a API na Vercel (`.github/dependabot.yml`, teste `tests/boot/vercel-require.test.mjs`). O CI só barra os alertas `high` ou mais graves. | Registrar como risco aceito, com data de revisão, e confirmar com um teste que as tags do alerta não passam pelo filtro. |
| Segredos fora do repositório | 2 | `git grep` não achou nenhum segredo. O `.gitignore` do backend cobre `.env*` e `service-account.json`. | O CI não faz varredura de segredos, e o `.gitignore` do front não cobre `.env`. O `JWT_SECRET` é reaproveitado no hash de IP e como reserva da chave do 2FA. |
| Backup e restauração | 0 | Nada no repositório: nem script, nem rotina, nem documentação ou teste de restauração. | Confirmar no Atlas o que existe (o plano gratuito não tem backup contínuo), documentar e fazer um teste de restauração. |
| Cabeçalhos | 2 | O front tem CSP aplicada, com relatório para `/api/csp-report`, mais nosniff, X-Frame-Options e Permissions-Policy (`F/vercel.json`). A API tem nosniff, X-Frame-Options e Referrer-Policy (`B/app/app.js:23-32`). | A CSP aceita `style-src 'unsafe-inline'`, `img-src https:` e curingas do Google e do Clarity. O HSTS não está no repositório; a Vercel costuma injetar, mas falta conferir em produção. Não há CodeQL. |

## 4. Testes · nota 2

**Totais**

| Repositório | Arquivos | Testes | Tempo |
|---|---|---|---|
| Backend (`main`) | 61 | 721 passed, mais 1 falha esperada | 110 s |
| Front (`main`) | 46 | 421 passed | 11 s |

Os 745 citados nos PRs de conteúdo incluem os testes novos do #49, que ainda não está na `main`.

**Por área**
- **Backend:**
  - cockpit 104;
  - posts 97;
  - segurança 60;
  - e-mail 46;
  - utilitários 42;
  - LinkedIn 40;
  - cron 38;
  - os demais com menos de 35 cada.
- **Front:**
  - utilitários 195;
  - funções serverless 44;
  - páginas do admin 40, em só 6 arquivos (Audit, Cockpit e abas do Cockpit, UnsentNotices);
  - componentes 61.
- **Cobertura:** não é medida em nenhum dos dois repositórios.
- **E2E:** não há Playwright nem Cypress. O CI roda só testes unitários e de integração.

| Fluxo crítico | Backend | Front | E2E |
|---|---|---|---|
| Agendar | sim (`tests/posts/schedule`, `rules`) | só a regra de status, sem a tela | não |
| Publicar (rotina das 9h) | sim (`tests/cron/*`) | não se aplica | não |
| Enviar e-mail | regras sim (46); o endpoint de envio tem **2 casos** | só utilitário | não |
| Upload de capa | **não há teste** | só um stub no editor | não |
| Lixeira | sim (`tests/posts/trash`) | **`Trash.jsx` sem teste** | não |

## 5. Desempenho online · nota 2

Lighthouse local (Chromium do Playwright), em 29/11/2026, sem aceitar cookies. Os números variam um pouco a cada execução.

| Página | Desempenho no celular | LCP no celular | TBT no celular | Desempenho no desktop | Acessibilidade | Boas práticas | SEO |
|---|---|---|---|---|---|---|---|
| Home `/` | **75** | 4,0 s | 460 ms | 99 | 100 | 100 | 100 |
| `/blog` | **81** | 3,8 s | 280 ms | 99 | 100 | 100 | 100 |
| Post (`/blog/pagespeed-e-clarity-…`) | 89 | 3,3 s | 160 ms | 99 | 96 | 100 | 100 |
| Season (`/seasons/seguranca-e-pauta-de-diretoria`) | 95 | 2,6 s | 50 ms | 99 | 100 | 100 | 100 |

- O CLS é 0 em todas as páginas.
- O ponto fraco é o LCP no celular na home e em `/blog`, acima dos 2,5 s recomendados.
- O CI não tem Lighthouse CI nem limite de tamanho do bundle: o build só confere se o projeto compila.

## 6. Indexação · nota 2

- **`sitemap.xml`:** gerado pela API a cada acesso, com cache de 1 h (`B/app/routes/sitemap.routes.js:50-102`). Entram só os posts publicados e fora da lixeira, mais temas e seasons com episódio publicado. Rascunho, agendado e admin ficam de fora.
- **`robots.txt`:** estático (`F/public/robots.txt`). Bloqueia `/admin` e `/api/`, libera os robôs de IA e aponta o sitemap. O `vercel.json` ainda manda `noindex` no admin e nas páginas privadas.
- **`llms.txt` e `llms-full.txt`:** gerados do banco, só com conteúdo público, e cache de 5 min.
- **IndexNow:** avisa Bing e Yandex quando um post é publicado ou editado. O resultado não é guardado, e o Google não usa IndexNow.
- **Lacuna:** o admin não mostra, por post, se ele está no sitemap, se o aviso saiu ou se o Google indexou. Isso depende do Search Console (PERF-04).

## 7. Relatórios internos · nota 1

| Relatório | Quando | O que leva | Precisa de |
|---|---|---|---|
| Alerta por e-mail | Todo dia às 9h, dentro da rotina diária, **só se houver pendência** | Rotina que falhou, agendado que não foi ao ar, envio com falha ou parado, LinkedIn falhou ou perto de expirar | `GMAIL_USER`, `GMAIL_APP_PASSWORD` e `ADMIN_EMAIL` (opcional) |
| Resumo no Telegram | Todo dia às 9h | A semana do Placar contra as metas e as pendências. Só números, com filtro de dado pessoal | `TELEGRAM_BOT_TOKEN` e `TELEGRAM_CHAT_ID`. Sem eles, devolve "não configurado" |
| Relatório semanal | **Não existe** | n/a | n/a |

O código não mostra se o Telegram está ligado em produção. Isso aparece em `summary.telegram`, na resposta da rotina.

O "bot de relatórios" do Cockpit não é um relatório para o Marcos. É uma rotina externa que ainda não foi ligada (ver o item 8).

## 8. Automações do Cockpit · nota 2

Como o Cockpit calcula o estado (`B/app/services/cockpitJobs.service.js:62-111`): cada rotina manda um sinal de vida, `POST /api/cockpit/heartbeat/:job`, assinado com HMAC. O segredo de cada fonte fica em `COCKPIT_INGEST_SECRET_PROSPECT`, `_BENCHMARK` e `_REPORTS`.

| Rotina | Intervalo esperado | Quem manda o sinal | Situação |
|---|---|---|---|
| `blog-cron-daily` | 24 h (+1 h de tolerância) | A própria API (`B/app/routes/cron.routes.js:29-37`) | ok |
| `prospect-worker` | 15 min | prospect0101 | nunca mandou sinal |
| `benchmark-worker` | 1 h | benchmark0101 | nunca mandou sinal |
| `reports-bot` | 24 h | bot de relatórios | nunca mandou sinal |

**É o esperado, não é bug.** O item **C1 · Fontes reais** (`B/docs/BACKLOG.md:413-415`) continua aberto: nenhum desses sistemas foi ligado ao sinal de vida. O cálculo funciona como foi desenhado.

**O que confunde:** a tela "Hoje" mostra "Atrasada / sem sinal ainda" tanto para quem nunca mandou nada quanto para quem parou de mandar. Só a aba Automações separa os dois casos ("Nunca rodou").

## Fase 2 · Backlog proposto, por prioridade

Cada item vira um PR com testes. **O Marcos aprova antes de codar**, e o merge e a ativação de e-mail ou cron também são dele.

| Prioridade | Item | Por quê | Tamanho | Precisa do Marcos |
|---|---|---|---|---|
| **P0** | **S1 · Backup e teste de restauração**: confirmar o plano do Atlas, documentar em `OPERACAO.md` e fazer uma restauração num banco de teste | É a única nota 0 de segurança. Perder o banco é perder o blog. | P | Acesso ao Atlas |
| **P0** | **M1 · Métricas que carregam**: medir em produção, projetar `recipients` fora da consulta, somar `PostDailyStat` no banco, cache curto e limite de tempo no front, com mensagem de erro clara | A tela trava hoje. | P | — |
| **P0** | **A · Organização**: menu em Conteúdo, Audiência, Resultados e Operação, com uma frase por item; nomes claros ("Hoje", "Destaques da home", "Liga/desliga"); "?" em cada página; página "Comece aqui"; frase de apoio em Posts, Lixeira e Assinantes | É a nota 1 de clareza, com custo baixo. | M | Aprovar os nomes |
| **P0** | **I · Cockpit**: separar "Não conectada" de "Atrasada"; mostrar "último sinal", "esperado a cada" e link para o histórico | Tira o alarme falso. | P | — |
| P1 | **B · Aquisição**: página nova com Search Console e GA4 Data API (orgânico por post e consulta; sessões por canal; inbound por post e origem; `ai_source`), com o token no servidor e cache | Responde "de onde vem o cliente" sem sair do admin. | G | Conta de serviço do Google (fora do repositório) |
| P1 | **H1 · Testes que faltam**: rota de upload, endpoint de envio de e-mail, telas Lixeira e Agendar, teste que lista todas as rotas e confere o login | Cobre os fluxos críticos sem teste. | M | — |
| P1 | **H2 · Qualidade no CI**: cobertura medida, varredura de segredos (gitleaks), CodeQL, Lighthouse CI com orçamento (celular ≥ 80 na home) e bloquear `planned` se o texto tiver "A COMPLETAR" ou `em-revisao` | Mantém o que foi conquistado. | M | — |
| P1 | **W1 · Desempenho no celular**: LCP da home e de `/blog` abaixo de 2,5 s | São as notas 75 e 81. | M | — |
| P1 | **S2 · Ajustes de segurança**: tirar localhost e IPs da rede local da lista de produção; limite no `reset-password` e bloqueio por conta; registrar o risco do `sanitize-html` com data de revisão; auditar mudanças de recursos, upload, moderação e 2FA; conferir o HSTS em produção; `.env` no `.gitignore` do front | Fecha as lacunas de nota 2. | P | — |
| P2 | **F · Indexação por post**: status no Search Console (URL Inspection API, respeitando a cota), último rastreamento e botão que abre o GSC | Depende do B. | M | Mesma conta de serviço |
| P2 | **G · Relatório semanal**: e-mail de segunda com publicados, orgânico, inbound, IA, automações com falha e próximos agendados, sem dado pessoal de assinante | Depende do B. **Fica desligado até o OK.** | M | OK para ativar |
| P2 | **C · Menções em IA**: visitas por `ai_source` e registro mensal do teste manual (data, pergunta, se citou e qual URL), com gráfico | Depende do B. O registro manual pode vir antes. | P | — |
| P3 | **D · Simulador de mídia paga** (uso interno; pode mostrar R$) | Útil, mas não destrava nada. | M | Dados históricos |
| P3 | **E · Previsibilidade**: 90 dias de orgânico, leads e assinantes, com intervalo e marcadores de publicação | Precisa de histórico do B. | G | — |
| P3 | **S3 · Papéis** (editor sem acesso a assinantes e envios) | Só se entrar mais gente no painel. | M | Decidir se precisa |
| fora daqui | **C1 · Ligar prospect0101, benchmark0101 e o bot de relatórios ao sinal de vida** | É trabalho nos outros sistemas. | M | Prioridade entre os sistemas |

**Ordem sugerida:** S1, M1, I e A primeiro, porque são rápidos e não dependem de ninguém. B em seguida, assim que a conta de serviço chegar. Depois H1, H2, W1 e S2. Por último F, G e C, que dependem do B.
