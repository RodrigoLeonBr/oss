# Banco local da produção (ponte independente do `producao`) — design

Status: fase 1 implementada em 2026-12-11 (tabelas, carga, tela Administração › Importar produção SUS, histórico 2022+). Fase 2 feita em 2026-12-11: ponte e MCP leem o fato.

## Objetivo

Copiar do banco `producao` (consultaprod) a produção **agregada** dos 4 CNES das nossas unidades,
para a Ponte de Produção e outras consultas rodarem sem o `producao` e sem dado pessoal (LGPD;
uso pelo Conselho de Saúde). Grão: procedimento + dimensões. Importa **tudo** (não só o mapeado).

CNES: 2058790 (HM/UNACON), 7471777 (Cillos), 4777220 (Dona Rosa), 2028050 (Zanaga), lidos de
`tb_unidades.cnes`. `s_aih` só tem o HM.

## Diagnóstico do `producao` (testado em 03 e 08/2026)

- `s_prd.PRD_ORG`: BPA (consolidado), BPI (individualizado), APA (APAC), SMM (mamografia).
- `s_bpi` = `s_prd` BPI + SMM (linhas, qt e CID iguais). Traz caráter e paciente; não traz valor;
  folha+seq não casa 1:1 com `s_prd`. Sem índice.
- `s_pap` = `s_prd` APA (não usar).
- `s_apa` (cabeçalho APAC, com nome) sem movimentos 2025-05..08 e 2026-09 → recarregar no consultaprod.
- Corpo AIH tinha itens de AIH não aprovada (16 AIHs em 08/2026): `consultasia/hpa.sql` corrigido;
  a carga daqui só aceita item com cabeçalho.
- Procedimento principal aparece várias vezes no corpo (1 por CBO): internação/cirurgia vem do cabeçalho.
- Defasagem apresentação × realização: SMM sempre +1/+2 meses; APAC 8% +1; AIH por DT_INT 18% +1, até +6.

## Regras de negócio (decisões do usuário)

- Quantidade padrão = **apresentada**; aprovada e valores guardados para uso futuro.
- APAC conta como paciente **mesmo com qt 0** (ainda vinculado ao CNES no mês).
- APAC distinta **por procedimento** (opção b); exatidão por nível SIGTAP via colunas `dist_*`.
- Paciente onco (BPA-I): paciente com APAC 0304 na **mesma competência**, qualquer quantidade;
  casado por nome+nascimento **só durante a carga** (vira flag).
- Fonte `bpa` = BPA + SMM (meta de mamografia) — já aplicado no código atual.
- Competência = realização (SIA `prd_cmp`/`BPI_CMP`; SIH `LEFT(DT_INT,6)`); movimento = apresentação
  (SIA `PRD_MVM`/`BPI_MVM`; SIH `s_aih.COMPETENCIA`).
- Período padrão da ponte: SIA por **competência**; SIH (aih, aih_pa, diarias) por **movimento** (igual ao comportamento atual). Depois: dropdown competência × movimento, para SIA e SIH.

## Tabelas

### `tb_producao_fato`

| Coluna | Conteúdo |
|---|---|
| `fato_id` BIGINT AI PK | exceção à PK UUID (volume/carga) |
| `carga_id` | FK `tb_producao_carga` |
| `cnes`, `competencia`, `movimento` | CHAR(7), CHAR(6), CHAR(6) |
| `origem` | `bpa_c` (s_prd BPA) · `bpa_i` (s_bpi: BPI+SMM) · `apac` (s_prd APA) · `aih` (s_aih) · `aih_pa` (s_aih_pa com cabeçalho) |
| `org` | BPA/BPI/SMM/APA; '' no SIH |
| `procedimento` CHAR(10), `principal` | aih_pa: 1 = procedimento principal da AIH |
| `cbo`, `cid` (+ `cid3` gerada), `carater`, `especialidade`, `uti`, `motivo_saida`, `paciente_onco` | dimensões; '' quando não se aplica; aih_pa herda CID/esp./uti/DT_INT do cabeçalho |
| `qt_apresentada`, `qt_aprovada`, `vl_apresentado`, `vl_aprovado` | bpa_i: valor rateado de `s_prd` por procedimento/mês; aih: `VALOR_TOTAL_AIH`; aih_pa: `VALOR_ITEM` |
| `dist_proc`, `dist_forma`, `dist_subgrupo`, `dist_grupo` | APACs/AIHs distintas; cada uma conta 1 no 1º procedimento dela em cada nível → `SUM(dist_<nível>)` com filtro de prefixo único é exato (030501: 93, não 96). Não exato em aih_pa com filtro de CBO |
| `diarias`, `diarias_uti` | aih |

Chave única: todas as dimensões + `movimento`. Índices `(cnes, origem, competencia, procedimento)`
e `(movimento, origem)`.

### `tb_producao_carga`

`carga_id` UUID · `sistema` (sia|sih) · `movimento` · `status` (ok|divergente|erro) · `conferencia` JSON
(por cnes×origem: linhas/qt/valor no producao × gravado; itens de AIH sem cabeçalho; s_bpi × s_prd
BPI+SMM) · `iniciado_em`, `concluido_em`, `usuario`. Só acréscimo.

Carga = **sistema × movimento**, numa transação: apaga o fato daquele sistema/movimento e regrava.
Idempotente. Reimportação no consultaprod = recarregar o mesmo movimento aqui. Verificação barata
compara as somas guardadas com o `producao` atual e aponta movimentos que mudaram.

### Referências

`tb_sigtap_procedimento` (de `producao.procedimento`), `tb_sigtap_forma` (de `producao.forma`),
`tb_cbo` (de `producao.cbo`), `tb_cid10` (não existe no producao: DATASUS).

## Leitura pela ponte (fonte do mapa → fato)

| Fonte | Origem | Medida | Período |
|---|---|---|---|
| sia | bpa_c+bpa_i+apac | `qt_apresentada` | competência |
| bpa | bpa_c + bpa_i org SMM | `qt_apresentada` | competência |
| bpi | bpa_i | `qt_apresentada` | competência |
| apac | apac | `dist_<nível do filtro>` | competência |
| sih | aih_pa | `qt_apresentada` | movimento |
| aih | aih | `dist_proc` | movimento |
| diarias | aih | `diarias` / `diarias_uti` | **movimento** |

Competências perto do último movimento carregado aparecem como "abertas" (podem receber AIH/APAC).

## LGPD

Sem nome, CNS, nascimento, endereço, nº de AIH/APAC. Conselho: view sem `motivo_saida`, CID agregado
e supressão de células < 5. Tabelas entram em `scripts/claude_ro.sql`.

## Importação (proposta)

Medido: ~5 mil linhas de fato por movimento (BPA-I ~3,3 mil, s_prd BPA+APA ~600, corpo AIH ~800,
cabeçalho AIH); histórico SIA desde 2008-01 (226 movimentos, 2,6 mi linhas nos 4 CNES), s_bpi
desde 2008 em 93 movimentos, s_aih desde 2020-01. Impressão digital de todos os movimentos ≈ 3 s.

**Onde:** `src/db/carregaProducao.js` (CLI + função exportada para cron/rota). Agrega com SELECT no
`producao` (conexão read-only `producaoDb`, `GROUP BY` e `ROW_NUMBER()` lá), traz ~5 mil linhas e
grava no `oss` numa transação. Sem SQL entre bancos: funciona se os servidores se separarem.
O hook `pos-incorporacao` não dispara (produção SUS não é dado da prestação).

**Comandos:**
- `--verificar` — impressão digital (linhas, qt, valor) por sistema × movimento × CNES × origem,
  comparada com a última carga ok → novo | mudou | igual. Nada grava.
- `--sincronizar` — verificar + carregar novos e mudados (o que o cron roda).
- `--sistema=sia|sih --movimento=AAAAMM` — força um movimento. `--desde=AAAAMM` — faixa.
- `--comparar=AAAAMM` — ponte antiga (producao) × fato, filtro a filtro do mapa: o check de aceite.
- `--dry-run` em todos.

**Um movimento SIA:** (1) `bpa_c` e `apac` de `s_prd` (`apac` com `dist_*` por `ROW_NUMBER` sobre
APAC × prefixo); (2) `bpa_i` de `s_bpi` com paciente onco (APAC 0304 de `s_prd` na mesma competência
→ `s_apa` por número → nome+nascimento) e valor rateado de `s_prd`; se `s_bpi` não bater com
`s_prd` BPI+SMM naquele CNES/movimento (anos antigos sem s_bpi), `bpa_i` sai de `s_prd`, sem caráter
nem onco, e a conferência registra.
**Um movimento SIH:** (1) `aih` do cabeçalho (`dist_proc` = AIHs distintas; reabertura conta 1);
(2) `aih_pa` só com cabeçalho (atributos do episódio com maior `DT_SAIDA`, `uti` se algum episódio
tem UTI), `principal` e `dist_*` por AIH × prefixo; itens sem cabeçalho só na conferência.

**Transação:** impressão digital antes → DELETE do sistema/movimento → INSERT → conferência
(somas gravadas = somas da origem) → impressão digital depois; se mudou no meio (consultaprod
importando), rollback e fica para a próxima rodada. `status` divergente não bloqueia a gravação;
a ponte avisa.

**Agendamento:** sem cron (decisão do usuário): importação manual 1x/mês pela tela Administração › Importar produção SUS (mês/ano do movimento + SIA/SIHD), com botão "Verificar o que mudou no producao". Módulo RBAC `producao_importacao` (só admin).
Depois: botão "Sincronizar agora" na Ponte (rota com `checkPermission('relatorios','update')` + `auditar`).

**Referências:** `--referencias` copia `procedimento`, `forma` e `cbo` a cada sincronização
(pequenas). CID-10 do DATASUS uma vez.

## Fases

1. FEITO 2026-12-11: migração `20261210130000-producao-fato-carga`, `src/service/ProducaoImportacaoService.js`, CLI `src/db/carregaProducao.js` (`--movimento`, `--desde/--ate`, `--sistema`, `--verificar`, `--dry-run`), rota `/api/producao-importacao`, tela `frontend/src/pages/Admin/ImportarProducaoPage.tsx`, carga 2022-01+. `s_bpi` só existe desde 2025-01: antes disso BPA-I vem do `s_prd`.
2. FEITO 2026-12-11: `somaProducaoFiltro` lê `tb_producao_fato` (`FONTE_FATO` em `PonteProducaoService`); MCP sem dependência do producao; GRANT claude_ro/claude_sql; índice `ix_fato_proc` (ano todos os contratos 17,6 s → 0,9 s). Comparação antiga × nova em 12/2024, 08/2025, 03/2026, 06/2026: 1.324 de 1.340 filtros iguais; diferenças só em `bpi`: 2024 antes dava 0 (sem s_bpi) e agora vem do s_prd; paciente onco agora exige APAC 0304 na mesma competência (−2 por mês).
3. FEITO 2026-12-11: parâmetro `base` (competencia | movimento) em `somaProducaoFiltro`/`produzidoDosFiltros`/`comparar`/`compararPeriodo`, query `?base=` em `/ponte-producao` e `/ponte-producao/periodo`, seletor "Base do período" em `PonteProducaoPage`, `base` nas ferramentas MCP `ponte_producao` e `producao_sigtap`. Sem base: SIA por competência, SIH por movimento; com base, vale para todas as fontes. Exemplo 08/2026: UNA-QT-QT-01 551 por competência × 650 por movimento.
4. FEITO 2026-12-11: migração `20261211130000-producao-referencias-visao-conselho`. Referências `tb_sigtap_procedimento`, `tb_sigtap_forma`, `tb_cbo` copiadas do producao a cada importação (`--referencias` avulso); CID-10 não existe no producao (fica sem nome; a visão expõe só procedimento). Visão `vw_producao_conselho` (SQL SECURITY DEFINER): CNES × competência × movimento × origem × procedimento, sem CBO, CID, caráter, motivo de saída, especialidade, UTI nem paciente onco; célula com 1 a 4 casos (qt ou pacientes/internações) vira NULL com `suprimido = 1`. Em 2022+: 81.027 linhas, 59,6% suprimidas (corpo da AIH tem muita célula pequena), nenhuma contagem 1–4 vaza. GRANTs em `scripts/claude_ro.sql`; `scripts/conselho_ro.sql` cria o usuário `conselho_ro` só com a visão (NÃO executado: exige senha).
   Limite: supressão simples; o total de um grupo pode ser derivado por subtração se as células vizinhas forem publicadas. Para divulgação pública, publicar só níveis agregados (subgrupo/forma) ou aplicar supressão complementar.
   Checagem: `SELECT SUM(qt_apresentada BETWEEN 1 AND 4) FROM vw_producao_conselho` deve dar 0.
