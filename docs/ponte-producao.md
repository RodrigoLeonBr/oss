# Ponte de Produção — informado × produção registrada (SIA/SIH)

Compara, por **unidade** e **competência**, o que a OSS informou na prestação de contas
(`tb_acompanhamento_mensal.valor_realizado`) contra a **produção oficialmente registrada**
nos bancos SIA/SIH do projeto **consultaprod** (`E:\xampp\htdocs\consultasia`).

Spec e plano de implementação: `docs/superpowers/specs/2026-10-18-ponte-producao-design.md`,
`docs/superpowers/plans/2026-10-18-ponte-producao.md`.

## Como funciona

1. O operador cadastra, na tela **Mapa de Produção**, um ou mais filtros por indicador
   quantitativo: fonte (SIA/SIH) + tipo (grupo/subgrupo/forma/procedimento) + código SIGTAP.
2. A tela **Ponte de Produção** escolhe unidade + competência e mostra, por indicador:
   informado × registrado × diferença × divergência %. Indicador sem filtro = "sem mapeamento".
3. O **registrado** é a soma da produção que casa com os filtros, lida do banco `producao`
   pelo CNES da unidade (`tb_unidades.cnes`) e pela competência (`AAAAMM`).

## Dois bancos no mesmo MySQL (localhost:3306)

| Banco | Projeto | Acesso |
|---|---|---|
| `oss` | este | Sequelize (models) |
| `producao` | consultaprod (Laravel) | conexão **read-only** `src/config/producaoDb.js` (só SELECT) |

Credenciais do `producao` (user `hospital`) vêm de envs `DB_PRODUCAO_*` (ver `env.docker.example`),
default apontando para o banco local. **Nenhuma escrita** é feita no `producao`.

## Fontes de produção

- **SIA** (`s_prd`): `prd_uid` (CNES), `prd_cmp` (`AAAAMM`), `prd_pa` (código SIGTAP 10 díg),
  `prd_qt_p` (quantidade **apresentada** — a comparada).
- **SIH** (`s_aih_pa`, detalhe): `CNES`, `COMPETENCIA` (`AAAAMM`), `PROC_DETALHADO`, `QUANTIDADE`.

Hierarquia SIGTAP é por **prefixo** do código: grupo = 2 díg, subgrupo = 4, forma = 6,
procedimento = 10. O helper `src/helper/filtroProducao.js` é a fonte única dessa regra:
grupo/subgrupo/forma → `coluna LIKE 'valor%'`; procedimento → `coluna = valor`. Os valores
são sempre bindados; só `coluna`/`operador` (constantes do helper) são interpolados.

## Camadas (backend)

```
tb_mapa_producao (model db.mapa_producao)      de-para indicador→filtro
src/config/producaoDb.js                        conexão read-only + pingProducao()
src/helper/filtroProducao.js                    clausulaFiltro / validarValorFiltro (+ self-check)
src/service/MapaProducaoService.js              CRUD do mapa (escopo por OSS)
src/service/PonteProducaoService.js             montarComparacao (pura) + comparar (orquestra)
src/controllers|route Mapa/PonteProducao        /api/mapa-producao, /api/ponte-producao
```

Tabela `tb_mapa_producao`: `mapa_id` (PK UUID), `indicador_id` (FK), `fonte` (`sia|sih`),
`tipo_filtro` (`grupo|subgrupo|forma|procedimento`), `valor_filtro` (2/4/6/10 díg), `ativo`, `cbo` (prefixo 4/6 díg),
`cid` (CID-10 principal, categorias ou faixas: `C00-C97,D00-D09`), `rotulo` (agrupa filtros na
composição) e `informativo` (1 = aparece na composição, **fora** do total apurado).

- CID no SIA usa `s_prd.PRD_CIDPRI` (só BPA-I traz CID); no SIH usa `s_aih.DIAG_PRINCIPAL` (join pelo AIH).
- SIH: `s_aih_pa` tem uma linha por procedimento × participante (cirurgião, auxiliar, anestesista).
  Para contar **procedimentos realizados**, filtre `cbo = 000000` (linha do serviço hospitalar, 1 por procedimento).
- Fonte `bpi` (`s_bpi`, BPA individualizado): CID (`BPI_CID`), `carater` (`BPI_CATEN`: `01` eletivo,
  `02` urgência) e `paciente_onco` (1 = paciente com APAC `0304` no mesmo CNES, casado por **nome +
  nascimento**, porque o CNS do `s_bpi` vem vazio desde fev/2026). Com `cid` e `paciente_onco` juntos
  vale um **ou** outro. `s_bpi` não tem índice: ~0,5 s por filtro.
- A ponte devolve, por linha, `composicao: [{rotulo, registrado, informativo}]`; a tela lista as parcelas
  quando há mais de uma ou alguma informativa.

### Exemplo: UNACON PC-01 × PC-02 (cadastrado 25/11/2026)

Regra: **cada código SIGTAP entra no total de um indicador só**. Reconstrução vai para a
Cirurgia Reparadora (PC-02); ressecção fica na Cirurgia Oncológica (PC-01). Ressecção com
enxerto no mesmo ato conta como ressecção.

| Indicador | Rótulo | Filtros (SIH, cbo `000000`) | No total? |
|---|---|---|---|
| PC-01 | Cirurgia oncológica 04.16 exceto reconstrução | formas `041600`–`041613` menos `041608`; procedimentos `0416080014`, `0416080030`, `0416080120` | sim |
| PC-01 | Cateter de longa permanência c/ CID onco | `0406020078`, CID `C00-C97,D00-D09` | sim |
| PC-01 | Outras cirurgias c/ CID onco | subgrupos `0402`–`0409`, `0411`, `0412`, `0414` + mama `0410010057/0065/0111/0120`, CID `C00-C97,D00-D09` | informativo |
| PC-02 | Reconstrução / simetrização mamária | `0410010073` (CID `C50,D05,N64,Z42,Z85`), `0410010090`, `0410010219` | sim |
| PC-02 | Reconstrução com retalho em oncologia | `0416080081`, `0416080090`, `0416080111` | sim |
| PC-02 | Ressecção c/ enxerto no mesmo ato (já no PC-01) | `0416080014`, `0416030157` | informativo |
| PC-02 | Retirada/troca de prótese mamária | `0410010138/0146/0154/0162` | sim |

`0415` (cirurgias múltiplas / sequenciais em oncologia) fica de fora: é a AIH "guarda-chuva", e os
`0416` que ela contém já são contados pela linha de detalhe. O CNES 2058790 é o hospital inteiro: as
"outras com CID onco" incluem cirurgia de pele C44 de outras equipes, por isso são informativas.

### Exemplo: UNACON SADT (cadastrado 25/11/2026)

US (`UNA-QT-SADT-01`, subgrupo `0205`) e TC (`UNA-QT-SADT-02`, `0206`) são do CNES do hospital inteiro.
Total = BPA-I eletivo (caráter `01`) **e** (CID `C00-C97,D00-D09` **ou** paciente com APAC onco).
Informativos: "só CID onco" e "eletivo do hospital inteiro". Só o CID não basta: em mai/2026 a US
eletiva com CID onco foi 1, com o vínculo do paciente 133 (informado 103).

QT-01: cada forma `030402`–`030408` tem rótulo abreviado (paliativa, controle temporário, prévia,
adjuvante, curativa, criança/adolescente, proc. especiais).

### Exemplo: UNA-QT-PC-03 Pequena Cirurgia (oncológica; cadastrado 25/11/2026)

A UNACON não tem CNES próprio e divide equipe com o Hospital: não se filtra por profissional.

| Rótulo | Filtros | No total? |
|---|---|---|
| Cirurgia de pele ambulatorial | BPA-I subgrupo `0401`, CID `C00-C97,D00-D09` ou paciente APAC onco | sim |
| Pele c/ retalho ou enxerto na internação | SIH subgrupos `0401` e `0413`, CID onco (na prática `0401020045`, `0401020053`, `0413040178`); saiu do PC-01 | informativo |
| Biópsia de mama / pele e partes moles / cabeça e pescoço / linfonodo / medula óssea / ginecológica / urológica | BPA-I, procedimentos `020101…` por tipo, CID `C00-D48,N63,R22` (neoplasia ou suspeita) ou paciente APAC onco; as mesmas linhas no SIH pegam biópsia feita dentro de AIH | informativo |
| Biópsia de mama: punção tumor superficial por mastologista | SIA `0201010020`, CBO `225255` (BPA-C, sem CID) | informativo |
| Biópsias/punções: todas | BPA-I forma `020101`, mesmo critério (confere se algum tipo ficou de fora) | informativo |

**Achado (mai, jul, ago/2026):** o PC-01 informado é igual ao número de linhas da lista nominal
"Cirurgias realizadas" do RA, e essa lista contém as plásticas mamárias e os enxertos que a OSS
também declara no PC-02. A mesma cirurgia é contada nos dois indicadores.

### Exemplo: Hospital Municipal — PS, centro cirúrgico, pequenas cirurgias, SADT externo e interno, banco de sangue e hemodiálise (cadastrado 29/11/2026)

Fonte `aih` = **cabeçalho** da AIH (`s_aih.PROC_PRINCIPAL`), conta 1 por AIH, sem ler o corpo
(`s_aih_pa`). CID filtra `s_aih.DIAG_PRINCIPAL`. CBO não se aplica.

Coluna `deduz` (1 = subtrai do total): permite "subgrupo menos procedimento". Na composição a
parcela aparece negativa, com rótulo `(−) …`; no Excel do Confronto sai como "Dedução do total".

| Indicador | Filtros | No total? |
|---|---|---|
| PS-01 Urgência/Emergência | SIA `0301060061`, `0301060029`, `0301060100`, CBO médico `2251/2252/2253` | sim |
| PS-01 | SIA `0301010072` consulta médica especializada | informativo |
| CC-01 / 02 / 03 / 04 / 06 | AIH subgrupo `0404` / `0406`+`0418` / `0407` / `0408` / `0403` | sim |
| CC-05 Geniturinário | AIH `0409` − postectomia `0409050083` (vai para o PC-02) | sim |
| CC-08 Partos | AIH forma `031001` (normal) + `0411010026/0034` (cesárea) + `0411010042` (cesárea c/ laqueadura) | sim |
| CC-07 Outras | AIH formas `041501–041503` (múltiplas, sequenciais, politraumatizado) | sim |
| CC-07 | AIH `041504` debridamentos / proc. cirúrgicos gerais | informativo |
| CC-07 | AIH `0402, 0410, 0412, 0414, 0417` e forma `041102`, CID `A00-B99,D10-Z99` (não onco) | informativo |
| PC-01 Pele | SIA e AIH formas `040101` + `040102`; SIA − curativo `0401010015`, sutura simples (pontos) `0401010066`, drenagem `0401010031/0104`, corpo estranho `0401010112`; SIA e AIH − enxertos/retalhos (vão para o PC-05) | sim |
| PC-01 | SIA `0406020140` excisão de linfangioma/nevus (ago/set 2026 a excisão de pele veio com este código) | sim |
| PC-02 Geniturinário | SIA subgrupo `0409` + AIH postectomia `0409050083` | sim |
| PC-03 Outras | BPA-I `0404` + `0407` + `0408` − corpo estranho/tamponamento `0404010300/0318/0342`, `0407010246`, paracentese `0407040196`, reduções incruentas (formas `040801/02/05`) | sim |
| PC-03 | SIA debridamento `0415040035/0043` | informativo |
| PC-04 Oftalmológica | SIA `0405` − corpo estranho de córnea `0405050259`; AIH `0405` | sim |
| PC-05 Enxerto | SIA e AIH: enxertos e excisão c/ retalho de rotação `0401020010/0029/0037/0045/0053/0118/0169` + subgrupo `0413` | sim |
| PC-06 Circ./Nefrologia | SIA formas `041801` (fístula, cateter de hemodiálise) + `041802` | sim |
| PC-06 | SIA subgrupo `0406` | informativo |
| SADTE-01 Mamografia | SIA `0204030030` (diagnóstica) + `0204030188` (rastreamento), origem SISMAMA | sim |
| SADTE-01 | SIA `0204030048` marcação pré-cirúrgica | informativo |
| SADTE-02 US externo | BPA-I forma `020502` caráter `01` − eletivo onco (CID onco ou paciente APAC 0304: é o total do UNA-QT-SADT-01); eco/doppler (`020501`) são SADT interno | sim |
| SADTE-02 | fonte `bpa` `0205` (BPA consolidado, sem caráter; jan–mai/2026), BPA-I `0205` urgência (caráter `02`) e outros caráteres (BPA-I todo − `01` − `02`, mesmo rótulo) | informativo |
| SADTE-03 Gasometria | SIA `0202010732` + `0211080020` (todo o BPA-C; não separa externo) | sim |
| SADTE-04 Espermograma | SIA `0202090264` | sim |
| SADTE-05 TC externa | BPA-I `0206` caráter `01` − eletivo onco (total do UNA-QT-SADT-02); SIGTAP não separa contraste | sim |
| SADTE-05 | BPA-I `0206` urgência (caráter `02`), outros caráteres (todo − `01` − `02`) e fonte `bpa` `0206` | informativo |

| BS-01 Doadores | SIA `0306010011` coleta de sangue p/ transfusão | sim |
| BS-01 | triagem clínica `0306010038`, sorologia de doador `0212010050`, processamento `0212020064`; sangue utilizado: pré-transfusionais `0212010026/0034` (SIA e SIH cbo `000000`) e transfusões/sangria (SIA forma `030602`) | informativo |
| HD-02 Pacientes | fonte `apac` forma `030501` (APACs distintas de hemodiálise) | sim |
| HD-02 | SIA forma `030501` sessões | informativo |
| HD-01 Atend. ambulatorial | SIA forma `030101` CBO `225109` (nefrologista) | sim |

| SADTI (todos) | um rótulo "(SIA)" (`s_prd`, todos os instrumentos) e outro "(AIH)" (corpo `s_aih_pa`, cbo `000000`) | — |
| SADTI-01 RX | `0204` − mamografias `0204030030/0188/0048` (SADTE-01) | sim |
| SADTI-02 Endoscopia | `0209010037` EDA, `0209010029` colonoscopia, `0209010053` retossigmoidoscopia | sim |
| SADTI-03 Laboratório | `0202` − SIA gasometria `0202010732` (SADTE-03) e espermograma `0202090264` (SADTE-04) | sim |
| SADTI-04 TC urgência | BPA-I `0206` caráter `02` + AIH `0206` − contraste `0206030045/0053` | sim |
| SADTI-05 Anátomo | `0203` | sim |
| SADTI-06 Polipectomia | `0407010254`, `0407020390` (AIH sem filtro de CBO: só aparece com CBO do médico) | sim |
| SADTI-07 CPRE | `0209010010`, `0407030255` | sim |
| SADTI-08 / 09 Cintilografia | óssea forma `020805` + linfocintilografia `0208080040` / miocárdio `0208010025/0033/0041` | sim |
| SADTI-11 Eco transesofágico | `0205010024` | sim |
| SADTI-13 Eco enfermaria | `0205010032` SIA + AIH − AIH com diária de UTI | sim |
| SADTI-14 Eco UTI | `0205010032` AIH com `uti` = 1 (`s_aih.DIARIAS_UTI > 0`) | sim |
| SADTI-15 Angiografia cerebral | `0210010010` | sim |
| SADTI-16 RNM | toda RM `0207` (SIA e AIH); contraste p/ RM `0206030053` só como ciência (nunca lançado em 2026) | sim |
| SADTI-17 RNM s/ contraste | sem mapeamento: toda RM está no SADTI-16 (decisão do usuário) | — |
| SADTI-18 Doppler | `0205010040` doppler colorido de vasos (SIGTAP não tem código por região) | sim |
| SADTI-19 ENMG | `0211050083` | sim |
| SADTI-10 / 12 / 20 | hiperbárica, biópsia guiada por US e Adolfo Lutz: sem código SIGTAP próprio, sem mapeamento | — |

Coluna `uti` (1 = só AIH com diárias de UTI; fontes `sih`/`aih`).

Fonte `bpa` = `s_prd` com `PRD_ORG IN ('BPA','SMM')` (BPA consolidado + mamografia SMM; sem caráter). Fonte `apac` = nº de APACs distintas
(`COUNT(DISTINCT prd_cmp, PRD_APANUM)`, `PRD_ORG = 'APA'`): pacientes por competência, somados mês a mês num período.

### Taxa de ocupação (fonte `diarias` + `tb_leito`; cadastrado 29/11/2026)

Fonte `diarias` = pacientes-dia do cabeçalho da AIH (`s_aih.DIARIAS`; com `uti` = 1, `DIARIAS_UTI`), filtrável pela
coluna `especialidade` do mapa (`s_aih.ESPECIALIDADE`: 01 cirúrgico, 02 obstétrico, 03 clínico, 07 pediátrico; vale
também para a fonte `aih`). O corpo (`s_aih_pa`) não serve: a diária de UTI `0802010083` vem repetida (serviço
hospitalar + profissional), cerca do dobro do cabeçalho.

`tb_leito` guarda leitos por setor da unidade, com vigência e `indicador_id`. Indicador com leitos vira taxa:
`apurado = pacientes-dia ÷ leitos-dia × 100`, sendo leitos-dia = Σ por mês (leitos vigentes × dias do mês); a
composição ganha a linha informativa "Leitos-dia". No período (`compararPeriodo`), o informado desses indicadores é a
média dos meses, não a soma. Funções `leitosDia`/`aplicarLeitos` em `PonteProducaoService.js`.

Conferência conjunta: setores de `tb_leito` com o mesmo `conferencia` somam os leitos no apurado de cada indicador
do grupo, e o informado comparável passa a ser a média dos informados ponderada pelos leitos (o informado próprio vai
para a composição). Função `aplicarInformadoConjunto`.

HMA-QT-TXOC-01..06: TXOC-01 (pós-operatório) e TXOC-03 (Ala 2) formam a conferência conjunta "leitos cirúrgicos"
(diárias AIH esp. 01, grupos 03 e 04); 03 = clínica médica; 07 = pediatria; UTI adulto = `DIARIAS_UTI` exceto esp. 07;
UTI neonatal = `DIARIAS_UTI` esp. 07.

### Taxa com denominador (coluna `denominador`; cadastrado 29/11/2026)

Filtro com `denominador` = 1 soma no denominador e aparece na composição como informativo; havendo denominador, o
apurado é `numerador ÷ denominador × 100`. No período, o informado desses indicadores é a média dos meses. A ponte
passa a incluir, além dos quantitativos, qualquer indicador com mapa ativo (ex.: qualitativos de taxa).

HMA-QL-19 = SIA `0301060118` (acolhimento com classificação de risco). HMA-QL-20 = `0301060118` ÷ filtros do
HMA-QT-PS-01 copiados como denominador × 100 (se o mapa do PS-01 mudar, atualizar a cópia).
Limites: o SIH conta as diárias na competência de apresentação da AIH (não é censo do mês), então o mês oscila e o
acumulado é mais fiel; e a especialidade do leito não é a ala física (cirúrgico internado na Ala 3 entra no TXOC-01).

`0416` (oncologia) fica de fora do HM: é da UNACON (mesmo CNES). Sobreposição conhecida: o BPA-I
`0401` com CID onco é total do UNA-QT-PC-03 e também entra no SIA `040101` do HMA-QT-PC-01.

## Endpoints

| Método | Rota | Permissão (módulo `relatorios`) |
|---|---|---|
| GET | `/api/mapa-producao?unidadeId=&indicadorId=` | view |
| POST | `/api/mapa-producao` `{indicadorId,fonte,tipoFiltro,valorFiltro}` | insert |
| PUT | `/api/mapa-producao/:id` | update |
| DELETE | `/api/mapa-producao/:id` | delete |
| GET | `/api/ponte-producao?unidadeId=&competencia=AAAAMM` | view |

Todas sob `auth()` + `checkPermission('relatorios', …)` + escopo por OSS
(`getOssIdSeEscopoProprio`, filtra pelo CNES/contrato da OSS do usuário). Escritas do mapa
passam por `auditar('tb_mapa_producao', …)`. A comparação é read-only (sem `auditar`).

## Erros / comportamento

- Unidade sem CNES → 400 ("Unidade sem CNES cadastrado").
- Banco `producao` indisponível → 503.
- `competencia` fora de `AAAAMM` → 400.
- Sem produção no período → registrado 0. Sem acompanhamento → informado `null` (≠ 0).
- Filtros que se sobrepõem (ex.: grupo + procedimento do mesmo grupo) **somam em dobro** —
  responsabilidade do cadastro; a tela avisa.

## Fora de escopo (v1)

Export PDF/Excel, snapshot persistido da comparação, regra de negócio sobre divergência
(só realce visual ±10%), qualquer escrita no banco `producao`.

## Gotcha

`model.create()` devolve a instância com o PK ainda como `Literal '(UUID())'` (MySQL não
retorna o PK gerado). Sempre `findByPk` antes de `.destroy()`/`.update()` — vale para todo o
repo (todos os models usam `DEFAULT (UUID())`). Os services `remover`/`atualizar` já fazem isso.

## Banco local da produção (fase 1, 2026-12-11)

Cópia agregada do `producao` em `tb_producao_fato` (por CNES × competência × movimento × procedimento
+ dimensões, sem dado de paciente) e `tb_producao_carga` (uma linha por importação de sistema × movimento,
com conferência). Importação manual em **Administração › Importar produção SUS** (`/api/producao-importacao`,
módulo `producao_importacao`, só admin) ou `node src/db/carregaProducao.js --movimento=AAAAMM`.
Desde 2026-12-11 (fase 2) a ponte e o MCP leem `tb_producao_fato`; o `producao` só é lido na importação. Desenho: `docs/superpowers/specs/2026-12-10-banco-producao-local-design.md`.

### Base do período (fase 3)

`?base=competencia|movimento` em `/ponte-producao` e `/ponte-producao/periodo` (seletor "Base do período" na tela; `base`
nas ferramentas MCP `ponte_producao` e `producao_sigtap`). **Competência** = mês de realização (SIA `prd_cmp`; AIH pelo mês de
`DT_INT`). **Movimento** = mês de apresentação ao SUS. Sem `base`: SIA por competência e SIH (aih, aih_pa, diárias) por movimento.
Com `base`, vale para todas as fontes. Mamografia (SMM), APAC e AIH chegam com atraso: o movimento de um mês inclui produção de
competências anteriores.
