# Padrão ABNT do blog (adaptado à web)

Versão 1 · 29/11/2026 · P-20261129-24 (A). **Proposta: só aplicar em massa depois de o Marcos aprovar.**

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

> **Decisão do Marcos 1:** seções primárias em CAIXA ALTA, como no `pagespeed-e-clarity` (recomendado: é o que a NBR 6024 mostra e o que o `_modelo` já usa), ou com só a inicial maiúscula, como no `ssr-ssg-spa`, que fica mais leve no celular?

## 2 Citações no texto (NBR 10520:2023)

A versão de 2023 da norma **deixou de usar caixa alta no autor**, tanto dentro quanto fora dos parênteses.

| Caso | Formato | Exemplo |
|---|---|---|
| Autor entre parênteses | (Sobrenome, ano) | "...o LCP deve ficar abaixo de 2,5 s (Google, 2026)." |
| Autor na frase | Sobrenome (ano) | "Segundo a Meta (2026), a fase de aprendizado..." |
| Entidade com sigla | sigla em maiúsculas | (OWASP, 2025) · (IBGE, 2024) |
| Lei | jurisdição | (Brasil, 2018) |
| Dois autores | (Sobrenome; Sobrenome, ano) | (Deloitte; Google, 2020) |
| Três ou mais | (Sobrenome *et al.*, ano) | (An *et al.*, 2018) |
| Mesmo autor e ano | letra depois do ano | (Google, 2026a) · (Google, 2026b) |
| Citação direta (literal) até 3 linhas | entre aspas, com seção ou "n. p." | "texto literal" (Google, 2026, n. p.) |
| Citação direta longa | `<blockquote>`, sem aspas | (raro no blog) |
| Opinião ou experiência do autor | sem citação, assumida | "Na minha experiência com contas de clínica veterinária, ..." |

Regras:
- **Toda citação tem referência na lista, e toda referência é citada.** O checklist do `_modelo` já pede isso.
- O link para a fonte fica **na referência**. No texto, a citação pode linkar para a referência (`#ref-google-2026`), mas não precisa.
- Número, estatística ou regra de plataforma **sem fonte** vira opinião assumida ou sai do texto (P-24 B).

> **Decisão do Marcos 2:** padronizar no formato de 2023, (Google, 2026), recomendado porque é a norma em vigor, ou manter o formato antigo em caixa alta, (GOOGLE, 2026), que já aparece em 15 arquivos de `content/`? Com o de 2023, esses 15 mudam só nas citações.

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

- **Na lista de referências, o sobrenome e a entidade continuam em CAIXA ALTA.** A mudança de 2023 é só nas citações no texto.
- **Meses abreviados:** jan. fev. mar. abr. maio jun. jul. ago. set. out. nov. dez.
- **Página sem data:** `[2026?]`. **Sem local:** `[s. l.]`, em itálico.
- **Link que caiu:** troque pela cópia do Web Archive e mantenha a data de acesso original (CHECKLIST).
- **Regra de plataforma** (Google Ads, Meta, LinkedIn): a data de acesso precisa ser da revisão atual, porque a regra muda (P-24 B4).
- **Post do próprio blog** só entra nas REFERÊNCIAS se o texto citar um dado dele. O link de "leia também" fica em "PARA CONTINUAR LENDO".

## 5 Ordem do post

1. (Estudo de caso) Resumo e palavras-chave.
2. `1 INTRODUÇÃO` … `N CONCLUSÃO`, com figuras e tabelas no meio.
3. `PARA CONTINUAR LENDO` (links internos do cluster: pilar e posts irmãos), sem número.
4. `REFERÊNCIAS`, sem número.

FAQ e resposta direta continuam saindo do `post.json` / `season.json`. O front mostra os dois e gera o JSON-LD `FAQPage`, por isso **não se repete o FAQ no corpo**.

## 6 Como aplicar (depois da aprovação)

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
