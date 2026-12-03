# Padrão ABNT do blog (adaptado à web)

Versão 2 · 29/11/2026 · P-20261129-24 (A). **Aprovado pelo Marcos em 29/11 ~18:30 (via Cowork, na ponte):** seções em CAIXA ALTA e citação no formato com autor em CAIXA ALTA, (GOOGLE, 2026).

Este padrão vale para os 60 posts: publicados, agendados e rascunhos. Os modelos são os posts que já seguem o formato:
- `pagespeed-e-clarity-como-decido-o-que-otimizar-primeiro`: seções em caixa alta e REFERÊNCIAS;
- `ssr-ssg-spa-qual-arquitetura-escolher`: seções e subseções numeradas;
- `blog-rapido-e-seguro-auditoria-e-roteiro-de-monitoramento`: figuras com título e fonte.

Normas de base:
- NBR 6024 (numeração das seções);
- NBR 10520:2023 (citações);
- NBR 6023:2018 (referências);
- NBR 14724 (ilustrações).

O que é da web e **não muda**:
- os campos `directAnswer` e `faq` (GEO);
- o slug;
- a capa;
- os links internos.

## 1 Seções numeradas (NBR 6024)

| Elemento | HTML | Formato | Exemplo |
|---|---|---|---|
| Seção primária | `<h2>` | número + espaço + título em CAIXA ALTA, sem ponto depois do número | `<h2>1 INTRODUÇÃO</h2>` |
| Subseção | `<h3>` | número.número + espaço + título com só a inicial maiúscula | `<h3>2.1 Onde fica o objetivo da campanha</h3>` |
| Terceiro nível (evitar) | `<h4>` | `2.1.1 Título` | (usar só se não houver outro jeito) |
| Sem número | `<h2>` | CAIXA ALTA, sem número | `REFERÊNCIAS`, `PARA CONTINUAR LENDO` |

Regras:
- **A primeira seção é sempre `1 INTRODUÇÃO`** e a última numerada é `N CONCLUSÃO`. As do meio **mantêm o título que já têm**, só ganham o número e a caixa alta, porque carregam a palavra-chave (SEO). Exemplo: "Como criar a campanha de pesquisa" vira `3 COMO CRIAR A CAMPANHA DE PESQUISA`.
- **Tutoriais e posts comerciais** não precisam de Justificativa, Hipóteses e Metodologia. Esse esqueleto completo (o do `_modelo`) fica para estudo de caso e para "bastidores".
- **Sem pular número.** Não pode ter `h3` sem `h2` acima, nem dois `h1` (o `h1` é o título do post e vem do front).
- **Resumo e palavras-chave** (`<p><strong>Resumo:</strong> ...</p>` e `<p><strong>Palavras-chave:</strong> a; b; c.</p>`) aparecem só em estudo de caso, antes da seção 1. Nos tutoriais quem faz esse papel é a resposta direta, então não se repete.

> **Decidido (Marcos, 29/11):** seções primárias em CAIXA ALTA, como no `pagespeed-e-clarity` e no `_modelo`.

## 2 Citações no texto (NBR 10520:2023)

**Decisão do Marcos (29/11):** o autor vai em CAIXA ALTA **dentro** dos parênteses, como já está em 15 arquivos de `content/`, e vale para todo o blog. Fora dos parênteses, só a inicial é maiúscula. A NBR 10520:2023 aceita só maiúsculas e minúsculas, mas o blog fica com o formato consagrado da versão de 2002, por consistência.

| Caso | Formato | Exemplo |
|---|---|---|
| Autor entre parênteses | (SOBRENOME, ano) | "...o LCP deve ficar abaixo de 2,5 s (GOOGLE, 2026)." |
| Autor na frase | Sobrenome (ano) | "Segundo a Meta (2026), a fase de aprendizado..." |
| Entidade com sigla | sigla em maiúsculas | (OWASP, 2025) · (IBGE, 2024) |
| Lei | jurisdição | (BRASIL, 2018) |
| Dois autores | (SOBRENOME; SOBRENOME, ano) | (DELOITTE; GOOGLE, 2020) |
| Três ou mais | (SOBRENOME *et al.*, ano) | (AN *et al.*, 2018) |
| Mesmo autor e ano | letra depois do ano | (GOOGLE, 2026a) · (GOOGLE, 2026b) |
| Citação direta (literal) até 3 linhas | entre aspas, com seção ou "n. p." | "texto literal" (GOOGLE, 2026, n. p.) |
| Citação direta longa | `<blockquote>`, sem aspas | (raro no blog) |
| Opinião ou experiência do autor | sem citação, assumida | "Na minha experiência com contas de clínica veterinária, ..." |

Regras:
- **Toda citação tem referência na lista, e toda referência é citada.** O checklist do `_modelo` já pede isso.
- O link para a fonte fica **na referência**. No texto, a citação pode linkar para a referência (`#ref-google-2026`), mas não precisa.
- Número, estatística ou regra de plataforma **sem fonte** vira opinião assumida ou sai do texto (P-24 B).

> **Decidido (Marcos, 29/11):** formato (GOOGLE, 2026) em todo o blog.

## 3 Figuras (NBR 14724 e IBGE)

O título vai acima da imagem e a fonte abaixo. É o mesmo HTML que já está no ar no `blog-rapido-e-seguro` e que passa pelo editor do painel e pelo sanitizador:

```html
<p><strong>Figura 1 – Estrutura de uma campanha de pesquisa</strong></p>
<img src="https://storage.googleapis.com/<bucket>/covers/<id>.webp"
     alt="Diagrama: campanha, grupos de anúncios por serviço, palavras-chave e anúncios dentro de cada grupo"
     width="1200" height="675" loading="lazy" />
<p><em>Fonte: elaborado pelo autor (2026).</em></p>
```

- **Título:** "Figura N – Título". O travessão é o "–" (meia-risca) e a numeração recomeça em 1 em cada post.
- **Fonte:** "Fonte: elaborado pelo autor (2026)." Se a figura vier de outro lugar, a fonte real, como "Fonte: Google (2026)." (e ela também entra nas REFERÊNCIAS). Tela ilustrativa ganha uma nota: "Fonte: elaborado pelo autor (2026). Tela ilustrativa, não é print de conta real."
- **No texto,** a figura é chamada antes de aparecer: "...como mostra a Figura 1."
- **Alt:** até 125 caracteres e diz o que a figura mostra. Não repete o título.
- **Tabela e quadro:** "Tabela N – ..." (números) ou "Quadro N – ..." (texto) acima, e "Fonte: ..." abaixo, com o mesmo HTML.
- **Desempenho:**
  - WebP de até 120 KB, sempre com `width` e `height`;
  - `loading="lazy"` em todas, **menos na primeira se ela ficar acima da dobra** no celular (aí vai sem `lazy`, para não piorar o LCP).
  - **`decoding="async"` hoje é removido** pelo sanitizador (`app/utils/sanitizeHtml.js` só aceita `src, alt, title, width, height, style, loading`). Para usar, é preciso um PR pequeno no backend que coloque `decoding` na lista. Esse PR fica para depois da aprovação.
- **Hospedagem:** Firebase Storage, no mesmo caminho das capas. Dá para subir de dois jeitos:
  - pelo upload de imagem do painel (o Cowork);
  - ou por `node scripts/upload-image.js <arquivo>`, que precisa das credenciais do Firebase no `.env` (o Marcos).

  Os dois geram WebP de até 1200 px com versões de 480w e 800w e devolvem a URL, a largura e a altura. Não usamos o `public/` do front, porque cada figura nova exigiria um deploy.

## 4 REFERÊNCIAS (NBR 6023:2018)

`<h2>REFERÊNCIAS</h2>` é a última seção, sem número, em ordem alfabética, com uma referência por `<p>`. O título do documento vai em negrito, e o link é a própria URL.

| Tipo | Modelo |
|---|---|
| Página de ajuda / documentação | GOOGLE. Sobre as campanhas de pesquisa. **Ajuda do Google Ads**, [*s. l.*], 2026. Disponível em: <URL>. Acesso em: 29 nov. 2026. |
| Artigo com autor | AN, Daniel. Find out how you stack up to new industry benchmarks for mobile page speed. **Think with Google**, [*s. l.*], fev. 2018. Disponível em: <URL>. Acesso em: 26 nov. 2026. |
| Estudo / relatório | DELOITTE; GOOGLE. **Milliseconds make millions**: a study on how improvements in mobile site speed positively affect a brand's bottom line. Dublin: Deloitte, 2020. Disponível em: <URL>. Acesso em: 26 nov. 2026. |
| Lei | BRASIL. Lei nº 13.709, de 14 de agosto de 2018. Lei Geral de Proteção de Dados Pessoais (LGPD). **Diário Oficial da União**, Brasília, DF, 2018. Disponível em: <URL>. Acesso em: 27 nov. 2026. |
| Post do próprio blog | CORRÊA, Marcos Henrique. Título do post. **Blog marck0101**, [*s. l.*], 9 nov. 2026. Disponível em: <URL>. Acesso em: 29 nov. 2026. |

- **Na lista de referências, o sobrenome e a entidade também vão em CAIXA ALTA.**
- **Meses abreviados:** jan. fev. mar. abr. maio jun. jul. ago. set. out. nov. dez.
- **Página sem data:** `[2026?]`. **Sem local:** `[s. l.]`, em itálico.
- **Link que caiu:** troque pela cópia do Web Archive e mantenha a data de acesso original (CHECKLIST).
- **Regra de plataforma** (Google Ads, Meta, LinkedIn): a data de acesso precisa ser da revisão atual, porque a regra muda (P-24 B4).
- **Post do próprio blog** só entra nas REFERÊNCIAS se o texto citar um dado dele. O link de "leia também" fica em "PARA CONTINUAR LENDO".

## 4A Regras editoriais (Marcos, 29/11/2026, P-26)

Valem para todos os posts novos e para os que forem reescritos.

- **Uma figura por tópico:** cada h2 tem a sua figura ilustrativa, e os h3 relevantes também. Elas entram no SPEC do post (`dados\imagens\SPEC-<slug>.md`) para o Cowork desenhar.
  - **Estilo:** o guia "guia-estilo-figuras" no Figma (cópia em `dados\imagens\guia-estilo-figuras.png`).
  - **No SPEC,** use os nomes dos componentes: card principal, alerta, neutro ou destaque; selo; passo numerado; seta certa, de problema ou pontilhada; tela ilustrativa (campo, interruptor, botão); tabela; barras antes × depois; semáforo.
  - **Cores:** ciano é o caminho certo ou o positivo, laranja é alerta ou erro, azul-marinho é neutro.
- **Um negócio fictício do mesmo nicho do começo ao fim:** todos os exemplos do post usam o mesmo negócio (ex.: uma clínica odontológica), com campanha, conjunto, criativo, UTM e planilha desse negócio. O nicho aparece logo na INTRODUÇÃO.
- **Caso real:** só com fonte pública ou com dado do Marcos autorizado, e sempre em % (ROAS, CPA, CAC, CPL). Nada de R$ absoluto de faturamento ou verba. Exemplo de conta usa "X" (ex.: "verba diária de 10 × X").
- **Regras de plataforma:** conferidas na documentação oficial no dia da revisão, com a data de acesso. Afirmação sem fonte vira opinião assumida ("Na minha experiência…").
- Continua valendo escrever "negócios locais", nunca pequeno, grande ou PME.

## 5 Ordem do post

1. (Estudo de caso) Resumo e palavras-chave.
2. `1 INTRODUÇÃO` … `N CONCLUSÃO`, com figuras e tabelas no meio.
3. `PARA CONTINUAR LENDO` (links internos do cluster: pilar e posts irmãos), sem número.
4. `REFERÊNCIAS`, sem número.

FAQ e resposta direta continuam saindo do `post.json` / `season.json`. O front mostra os dois e gera o JSON-LD `FAQPage`, por isso **não se repete o FAQ no corpo**.

## 6 Como aplicar

1. **Ordem:**
   - agendados por data, começando pelo de 07/12 (o de 30/11 sai como está);
   - depois os rascunhos com `em-revisao`;
   - por último os publicados.
2. **Publicados:** só formatação (números, caixa alta, citação, figura, referências). O sentido não muda, o slug não muda e não sai e-mail.
3. **Lotes:**
   - script de simulação primeiro (`import-season.js --update` ou `update-published.js`, sem `--apply`), com o diff na ponte;
   - `--prod --apply` só depois de o Marcos aprovar o primeiro lote.
4. **Verificação automática:** um teste novo (`tests/abnt.test.js`) lê os `content.html` e confere:
   - números sequenciais;
   - `1 INTRODUÇÃO` e `CONCLUSÃO`;
   - figuras numeradas, com "Fonte:" logo depois;
   - toda citação com referência;
   - nenhum "A COMPLETAR".

   O teste entra junto com o primeiro lote.
