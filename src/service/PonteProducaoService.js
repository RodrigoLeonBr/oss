const { QueryTypes, Op } = require('sequelize');
const httpStatus = require('http-status');
const db = require('../models');
const { validarValorFiltro, validarCbo, normalizarCid } = require('../helper/filtroProducao');
const { janelaDoPeriodo } = require('../helper/periodoRelatorio');
const ApiError = require('../helper/ApiError');
const {
  assertUnidadeNoEscopoOSS, assertContratoNoEscopoOSS,
} = require('../helper/ossScopeHelper');

const cmpDeYmd = (ymd) => String(ymd).slice(0, 7).replace('-', ''); // 'YYYY-MM-01' → 'YYYYMM'

/** where de unidade/contrato conforme escopo + OSS (igual ao RelatorioCms). */
function escopoWhere({ escopo, contratoId, unidadeId }, ossIdFiltro) {
  const unidadeWhere = {};
  if (escopo === 'unidade' && unidadeId) unidadeWhere.unidade_id = unidadeId;
  const contratoWhere = {};
  if (escopo === 'contrato' && contratoId) contratoWhere.contrato_id = contratoId;
  if (ossIdFiltro) contratoWhere.oss_id = ossIdFiltro;
  return { unidadeWhere, contratoWhere };
}

/** Calcula diferença/divergência de uma linha (informado × registrado). */
function montarLinha({ informado, registrado, semMapeamento }) {
  const ambos = informado != null && registrado != null;
  const diferenca = ambos ? parseFloat((informado - registrado).toFixed(4)) : null;
  const divergenciaPerc = ambos && registrado > 0
    ? parseFloat((((informado - registrado) / registrado) * 100).toFixed(2))
    : null;
  return { informado, registrado, diferenca, divergenciaPerc, semMapeamento };
}

/**
 * Monta as linhas da comparação a partir de dados já carregados (sem DB).
 * @param {{
 *   indicadores: Array<{indicador_id:string, nome:string, unidade_medida:?string}>,
 *   informadoPorIndicador: Record<string, number>,   // valor_realizado
 *   produzidoPorIndicador: Record<string, number>,   // soma SIA/SIH dos filtros
 *   temMapa: Record<string, boolean>,                 // indicador tem ≥1 filtro ativo
 * }}
 */
function montarComparacao({
  indicadores, informadoPorIndicador, produzidoPorIndicador, temMapa, composicaoPorIndicador = {},
}) {
  return indicadores.map((ind) => {
    const id = ind.indicador_id;
    const semMapeamento = !temMapa[id];
    const informado = informadoPorIndicador[id] != null ? informadoPorIndicador[id] : null;
    const registrado = semMapeamento ? null
      : (produzidoPorIndicador[id] != null ? produzidoPorIndicador[id] : 0);
    const ambos = informado != null && registrado != null;
    const diferenca = ambos ? parseFloat((informado - registrado).toFixed(4)) : null;
    const divergenciaPerc = ambos && registrado > 0
      ? parseFloat((((informado - registrado) / registrado) * 100).toFixed(2))
      : null;
    return {
      indicadorId: id,
      nome: ind.nome,
      unidadeMedida: ind.unidade_medida || null,
      informado,
      registrado,
      diferenca,
      divergenciaPerc,
      semMapeamento,
      composicao: composicaoPorIndicador[id] || [],
    };
  });
}

// Fonte do mapa → leitura em tb_producao_fato (banco local; spec 2026-12-10-banco-producao-local).
// Período padrão: SIA pela competência de realização, SIH pelo movimento (apresentação).
const FONTE_FATO = {
  sia: { where: "origem IN ('bpa_c','bpa_i','apac')", periodo: 'competencia' },
  bpa: { where: "(origem = 'bpa_c' OR (origem = 'bpa_i' AND org = 'SMM'))", periodo: 'competencia' },
  bpi: { where: "origem = 'bpa_i'", periodo: 'competencia' },
  apac: { where: "origem = 'apac'", periodo: 'competencia' },
  sih: { where: "origem = 'aih_pa'", periodo: 'movimento' },
  aih: { where: "origem = 'aih'", periodo: 'movimento' },
  diarias: { where: "origem = 'aih'", periodo: 'movimento' },
};
// base do período: competencia (realização) ou movimento (apresentação); sem base, o padrão de cada fonte.
const BASES = ['competencia', 'movimento'];
// APACs distintas: coluna dist_* do nível do filtro (exata para filtro de prefixo único).
const DIST = {
  procedimento: 'dist_proc', forma: 'dist_forma', subgrupo: 'dist_subgrupo', grupo: 'dist_grupo',
};

/** CID principal por categoria (3 car.), faixas inclusivas, sobre cid3 do fato. */
function cidFato(cid, replacements) {
  return `(${normalizarCid(cid).split(',').map((faixa, i) => {
    const [ini, fim = ini] = faixa.split('-');
    replacements[`cidIni${i}`] = ini;
    replacements[`cidFim${i}`] = fim;
    return `cid3 BETWEEN :cidIni${i} AND :cidFim${i}`;
  }).join(' OR ')})`;
}

/**
 * Soma a produção de um filtro do mapa para um CNES e faixa de competências (AAAAMM, inclusive),
 * lendo o banco local tb_producao_fato. Mesma semântica das fontes de antes (ver FONTE_FATO):
 * sia/bpa/bpi = quantidade apresentada; apac = APACs distintas; aih = AIHs (cabeçalho);
 * diarias = pacientes-dia (DIARIAS ou DIARIAS_UTI); sih = itens do corpo da AIH (cbo 000000 = 1 por procedimento).
 * bpi: cid e paciente_onco juntos valem um OU outro.
 * `base` força o período (competencia | movimento) para qualquer fonte; omitida, vale o padrão da fonte.
 */
async function somaProducaoFiltro(
  cnes, cmpIni, cmpFim, fonte, tipoFiltro, valorFiltro, cbo = null, cid = null,
  {
    carater = null, pacienteOnco = false, uti = false, especialidade = null, base = null,
  } = {},
) {
  const f = FONTE_FATO[fonte];
  if (base && !BASES.includes(base)) throw new Error('base deve ser competencia ou movimento');
  if (!f) throw new Error(`fonte inválida: ${fonte}`);
  if (fonte !== 'bpi' && (carater || pacienteOnco)) throw new Error('carater e paciente_onco só valem para a fonte bpi');
  if (uti && !['sih', 'aih', 'diarias'].includes(fonte)) throw new Error('uti só vale para as fontes sih, aih e diarias');
  if (especialidade && fonte !== 'aih' && fonte !== 'diarias') throw new Error('especialidade só vale para as fontes aih e diarias');
  if (cbo && (fonte === 'aih' || fonte === 'diarias')) throw new Error(`cbo não se aplica à fonte ${fonte} (cabeçalho)`);
  if (cid && fonte === 'bpa') throw new Error('cid não se aplica à fonte bpa (BPA consolidado não tem CID)');
  validarValorFiltro(tipoFiltro, valorFiltro);
  const replacements = {
    cnes, ini: cmpIni, fim: cmpFim, valor: tipoFiltro === 'procedimento' ? valorFiltro : `${valorFiltro}%`,
  };
  const where = [
    'cnes = :cnes', f.where, `${base || f.periodo} BETWEEN :ini AND :fim`,
    `procedimento ${tipoFiltro === 'procedimento' ? '=' : 'LIKE'} :valor`,
  ];
  if (cbo) { validarCbo(cbo); where.push('cbo LIKE :cbo'); replacements.cbo = `${cbo}%`; }
  if (fonte === 'bpi') {
    if (carater) { where.push('carater = :carater'); replacements.carater = carater; }
    const conds = [];
    if (cid) conds.push(cidFato(cid, replacements));
    if (pacienteOnco) conds.push('paciente_onco = 1');
    if (conds.length) where.push(`(${conds.join(' OR ')})`);
  } else if (cid) where.push(cidFato(cid, replacements));
  if (uti && fonte !== 'diarias') where.push('uti = 1');
  if (especialidade) { where.push('especialidade = :esp'); replacements.esp = especialidade; }
  let medida = 'qt_apresentada';
  if (fonte === 'apac') medida = DIST[tipoFiltro];
  else if (fonte === 'diarias') medida = uti ? 'diarias_uti' : 'diarias';
  const [row] = await db.sequelize.query(
    `SELECT COALESCE(SUM(${medida}),0) AS total FROM tb_producao_fato WHERE ${where.join(' AND ')}`,
    { replacements, type: QueryTypes.SELECT },
  );
  return Number(row.total) || 0;
}

/**
 * Soma os filtros de um indicador. Filtros `informativo` não entram no total,
 * só na composição (agrupada por `rotulo`; sem rótulo = fonte + código).
 * @returns {Promise<{ total:number, composicao:Array<{rotulo:string, registrado:number, informativo:boolean}> }>}
 */
async function produzidoDosFiltros(cnes, cmpIni, cmpFim, filtros, base = null) {
  let total = 0;
  let denominador = 0;
  const temDenominador = filtros.some((f) => f.denominador && !f.informativo);
  const grupos = new Map();
  for (const f of filtros) {
    let q = await somaProducaoFiltro(cnes, cmpIni, cmpFim, f.fonte, f.tipo_filtro, f.valor_filtro, f.cbo, f.cid, {
      carater: f.carater, pacienteOnco: Boolean(f.paciente_onco), uti: Boolean(f.uti), especialidade: f.especialidade || null, base,
    });
    // Denominador aparece na composição como informativo (não é parcela do total).
    const informativo = Boolean(f.informativo) || Boolean(f.denominador);
    if (f.deduz) q = -q; // dedução: subtrai do total e aparece negativa na composição
    if (!f.informativo) {
      if (f.denominador) denominador += q;
      else total += q;
    }
    const rotulo = f.rotulo || `${f.fonte.toUpperCase()} ${f.valor_filtro}`;
    const g = grupos.get(rotulo) || { rotulo, registrado: 0, informativo };
    g.registrado += q;
    grupos.set(rotulo, g);
  }
  // Com denominador, o apurado é taxa: numerador ÷ denominador × 100 (denominador 0 → 0).
  if (temDenominador) total = denominador ? Math.round((total / denominador) * 10000) / 100 : 0;
  return { total, composicao: [...grupos.values()] };
}

/** Leitos-dia na faixa de competências: mês a mês, leitos vigentes no mês × dias do mês. */
function leitosDia(leitos, cmpIni, cmpFim) {
  let total = 0;
  for (let a = +cmpIni.slice(0, 4), m = +cmpIni.slice(4); a * 100 + m <= +cmpFim; m === 12 ? (a += 1, m = 1) : (m += 1)) {
    const dias = new Date(a, m, 0).getDate();
    const mm = String(m).padStart(2, '0');
    const ini = `${a}-${mm}-01`;
    const fim = `${a}-${mm}-${dias}`;
    for (const l of leitos) {
      if (l.vigencia_inicio <= fim && (!l.vigencia_fim || l.vigencia_fim >= ini)) total += l.quantidade * dias;
    }
  }
  return total;
}

/**
 * Indicador com leitos (tb_leito.indicador_id): o total dos filtros é pacientes-dia e vira
 * taxa de ocupação = pacientes-dia ÷ leitos-dia × 100. Leitos-dia entra como linha informativa.
 */
function aplicarLeitos(r, leitos, cmpIni, cmpFim) {
  const ld = leitosDia(leitos, cmpIni, cmpFim);
  if (!ld) return r;
  return {
    total: Math.round((r.total / ld) * 10000) / 100,
    composicao: [...r.composicao, { rotulo: 'Leitos-dia (taxa = pacientes-dia ÷ leitos-dia × 100)', registrado: ld, informativo: true }],
  };
}

/**
 * Leitos de cada indicador. Setor com `conferencia` traz junto os setores do mesmo rótulo
 * (conferência conjunta: o apurado usa os leitos somados).
 */
async function leitosPorIndicador(ids) {
  const out = {};
  if (!ids.length) return out;
  const proprios = await db.leito.findAll({ where: { indicador_id: { [Op.in]: ids }, ativo: 1 }, raw: true });
  const rotulos = [...new Set(proprios.map((l) => l.conferencia).filter(Boolean))];
  const conjuntos = rotulos.length
    ? await db.leito.findAll({ where: { conferencia: { [Op.in]: rotulos }, ativo: 1 }, raw: true }) : [];
  for (const l of proprios) {
    const lista = l.conferencia ? conjuntos.filter((c) => c.conferencia === l.conferencia) : [l];
    const atual = new Map((out[l.indicador_id] || []).map((x) => [x.leito_id, x]));
    for (const x of lista) atual.set(x.leito_id, x);
    out[l.indicador_id] = [...atual.values()];
  }
  return out;
}

/**
 * Conferência conjunta (leitos de mais de um indicador): o informado comparável é a média dos
 * informados ponderada pelos leitos de cada indicador; o informado próprio vai para a composição.
 * ponytail: peso = leitos ativos hoje, sem vigência; ponderar por leitos-dia se a vigência mudar no período.
 * Muta informado e composicao.
 */
function aplicarInformadoConjunto(leitos, informado, composicao) {
  const original = { ...informado };
  for (const [id, lista] of Object.entries(leitos)) {
    const peso = {};
    for (const l of lista) peso[l.indicador_id] = (peso[l.indicador_id] || 0) + l.quantidade;
    const membros = Object.keys(peso);
    if (membros.length < 2 || membros.some((m) => original[m] == null)) continue;
    const soma = membros.reduce((s, m) => s + original[m] * peso[m], 0);
    const total = membros.reduce((s, m) => s + peso[m], 0);
    informado[id] = Math.round((soma / total) * 100) / 100;
    if (original[id] != null) {
      (composicao[id] ||= []).push({ rotulo: 'Informado próprio (conferência conjunta: informado = média ponderada pelos leitos)', registrado: original[id], informativo: true });
    }
  }
}

// Entram na ponte os quantitativos e qualquer indicador com mapa ativo (ex.: qualitativo de taxa).
const comparavel = () => ({
  [Op.or]: [
    { tipo: 'quantitativo' },
    { indicador_id: { [Op.in]: db.sequelize.literal('(SELECT indicador_id FROM tb_mapa_producao WHERE ativo = 1)') } },
  ],
});

/**
 * @param {{ unidadeId:string, competencia:string }} params  competencia = 'AAAAMM'
 * @param {string|null} ossIdFiltro
 */
async function comparar({ unidadeId, competencia, base = null }, ossIdFiltro = null) {
  if (!/^\d{6}$/.test(competencia)) {
    throw new ApiError(httpStatus.BAD_REQUEST, 'competencia deve ser AAAAMM');
  }
  await assertUnidadeNoEscopoOSS(unidadeId, ossIdFiltro);

  const unidade = await db.unidade.findByPk(unidadeId);
  if (!unidade) throw new ApiError(httpStatus.NOT_FOUND, 'Unidade não encontrada');
  if (!unidade.cnes) throw new ApiError(httpStatus.BAD_REQUEST, 'Unidade sem CNES cadastrado');

  const indicadores = await db.indicador.findAll({
    where: { unidade_id: unidadeId, ativo: 1, ...comparavel() },
    order: [['nome', 'ASC']],
  });
  const ids = indicadores.map((i) => i.indicador_id);

  const mesRef = `${competencia.slice(0, 4)}-${competencia.slice(4, 6)}-01`;
  const acomps = ids.length ? await db.acompanhamento_mensal.findAll({
    where: { indicador_id: { [Op.in]: ids }, mes_referencia: mesRef },
  }) : [];
  const informadoPorIndicador = {};
  for (const a of acomps) {
    if (a.valor_realizado != null) informadoPorIndicador[a.indicador_id] = Number(a.valor_realizado);
  }

  const mapas = ids.length ? await db.mapa_producao.findAll({
    where: { indicador_id: { [Op.in]: ids }, ativo: 1 },
  }) : [];
  const filtrosPorIndicador = {};
  for (const m of mapas) (filtrosPorIndicador[m.indicador_id] ||= []).push(m);

  const leitos = await leitosPorIndicador(ids);
  const produzidoPorIndicador = {};
  const composicaoPorIndicador = {};
  const temMapa = {};
  for (const id of ids) {
    const filtros = filtrosPorIndicador[id] || [];
    temMapa[id] = filtros.length > 0;
    if (!filtros.length) continue;
    let r = await produzidoDosFiltros(unidade.cnes, competencia, competencia, filtros, base);
    if (leitos[id]) r = aplicarLeitos(r, leitos[id], competencia, competencia);
    produzidoPorIndicador[id] = r.total;
    composicaoPorIndicador[id] = r.composicao;
  }
  aplicarInformadoConjunto(leitos, informadoPorIndicador, composicaoPorIndicador);

  const linhas = montarComparacao({
    indicadores, informadoPorIndicador, produzidoPorIndicador, temMapa, composicaoPorIndicador,
  });
  return {
    competencia,
    unidade: { id: unidade.unidade_id, nome: unidade.nome, cnes: unidade.cnes },
    linhas,
  };
}

/**
 * Confronto informado × apurado por período e escopo.
 * @param {{mes:string, periodo:string, escopo:string, contratoId?:string, unidadeId?:string}} params
 *   mes = 'YYYY-MM-01'; periodo = mes|acumulado|trimestre|quadrimestre|ano
 * @param {string|null} ossIdFiltro
 */
async function compararPeriodo(params, ossIdFiltro = null) {
  const {
    mes, periodo, escopo, contratoId, unidadeId, base = null,
  } = params;
  const janela = janelaDoPeriodo(mes, periodo);
  const cmpIni = cmpDeYmd(janela.inicio);
  const cmpFim = cmpDeYmd(janela.fim);

  if (escopo === 'contrato') await assertContratoNoEscopoOSS(contratoId, ossIdFiltro);
  if (escopo === 'unidade') await assertUnidadeNoEscopoOSS(unidadeId, ossIdFiltro);

  const { unidadeWhere, contratoWhere } = escopoWhere({ escopo, contratoId, unidadeId }, ossIdFiltro);
  const indicadores = await db.indicador.findAll({
    where: { ativo: 1, ...comparavel() },
    include: [{
      model: db.unidade,
      as: 'unidade',
      required: true,
      where: Object.keys(unidadeWhere).length ? unidadeWhere : undefined,
      include: [{
        model: db.contrato,
        as: 'contrato',
        required: true,
        where: Object.keys(contratoWhere).length ? contratoWhere : undefined,
      }],
    }],
    order: [['codigo', 'ASC']],
  });

  const ids = indicadores.map((i) => i.indicador_id);

  // Informado (prestação) somado na janela
  const acomps = ids.length ? await db.acompanhamento_mensal.findAll({
    where: {
      indicador_id: { [Op.in]: ids },
      mes_referencia: { [Op.between]: [janela.inicio, janela.fim] },
    },
  }) : [];
  const informadoPorIndicador = {};
  const mesesInformados = {};
  for (const a of acomps) {
    if (a.valor_realizado != null) {
      informadoPorIndicador[a.indicador_id] = (informadoPorIndicador[a.indicador_id] || 0) + Number(a.valor_realizado);
      mesesInformados[a.indicador_id] = (mesesInformados[a.indicador_id] || 0) + 1;
    }
  }
  const mapas = ids.length ? await db.mapa_producao.findAll({
    where: { indicador_id: { [Op.in]: ids }, ativo: 1 },
  }) : [];
  const filtrosPorIndicador = {};
  for (const m of mapas) (filtrosPorIndicador[m.indicador_id] ||= []).push(m);

  // Taxas (indicador com leitos ou com denominador) não somam: informado do período = média dos meses.
  const leitos = await leitosPorIndicador(ids);
  for (const id of ids) {
    const taxa = leitos[id] || (filtrosPorIndicador[id] || []).some((m) => m.denominador);
    if (taxa && mesesInformados[id]) informadoPorIndicador[id] /= mesesInformados[id];
  }

  // Apurado (faturamento) por indicador — soma dos filtros na faixa de competências.
  // ponytail: 1 query SQL por filtro; escopo "todos" × período longo = muitas queries, aceitável p/ relatório.
  const produzidoPorIndicador = {};
  const composicaoPorIndicador = {};
  for (const ind of indicadores) {
    const id = ind.indicador_id;
    const filtros = filtrosPorIndicador[id] || [];
    const cnes = ind.unidade && ind.unidade.cnes;
    if (!filtros.length || !cnes) continue;
    let r = await produzidoDosFiltros(cnes, cmpIni, cmpFim, filtros, base);
    if (leitos[id]) r = aplicarLeitos(r, leitos[id], cmpIni, cmpFim);
    produzidoPorIndicador[id] = r.total;
    composicaoPorIndicador[id] = r.composicao;
  }
  aplicarInformadoConjunto(leitos, informadoPorIndicador, composicaoPorIndicador);

  // Agrupa contrato → unidade → linhas
  const contratosMap = new Map();
  const totais = { informado: 0, registrado: 0 };
  for (const ind of indicadores) {
    const u = ind.unidade;
    const c = u.contrato;
    if (!contratosMap.has(c.contrato_id)) {
      contratosMap.set(c.contrato_id, { contratoId: c.contrato_id, numero: c.numero, unidades: new Map() });
    }
    const cEntry = contratosMap.get(c.contrato_id);
    if (!cEntry.unidades.has(u.unidade_id)) {
      cEntry.unidades.set(u.unidade_id, {
        unidadeId: u.unidade_id,
        nome: u.nome,
        sigla: u.sigla,
        cnes: u.cnes || null,
        semCnes: !u.cnes,
        linhas: [],
        subtotais: { informado: 0, registrado: 0 },
      });
    }
    const uEntry = cEntry.unidades.get(u.unidade_id);

    const semMapeamento = !filtrosPorIndicador[ind.indicador_id];
    const informado = informadoPorIndicador[ind.indicador_id] != null
      ? parseFloat(informadoPorIndicador[ind.indicador_id].toFixed(4)) : null;
    const registrado = (semMapeamento || !u.cnes) ? null
      : (produzidoPorIndicador[ind.indicador_id] != null ? produzidoPorIndicador[ind.indicador_id] : 0);

    uEntry.linhas.push({
      indicadorId: ind.indicador_id,
      codigo: ind.codigo,
      nome: ind.nome,
      unidadeMedida: ind.unidade_medida || null,
      ...montarLinha({ informado, registrado, semMapeamento }),
      composicao: composicaoPorIndicador[ind.indicador_id] || [],
    });
    if (informado != null) { uEntry.subtotais.informado += informado; totais.informado += informado; }
    if (registrado != null) { uEntry.subtotais.registrado += registrado; totais.registrado += registrado; }
  }

  const arred = (n) => parseFloat(n.toFixed(4));
  const contratos = [...contratosMap.values()].map((c) => ({
    contratoId: c.contratoId,
    numero: c.numero,
    unidades: [...c.unidades.values()].map((u) => ({
      ...u,
      subtotais: {
        informado: arred(u.subtotais.informado),
        registrado: arred(u.subtotais.registrado),
        diferenca: arred(u.subtotais.informado - u.subtotais.registrado),
      },
    })).sort((a, b) => a.nome.localeCompare(b.nome)),
  })).sort((a, b) => String(a.numero).localeCompare(String(b.numero)));

  return {
    periodo,
    janela,
    escopo,
    totais: {
      informado: arred(totais.informado),
      registrado: arred(totais.registrado),
      diferenca: arred(totais.informado - totais.registrado),
    },
    contratos,
  };
}

module.exports = {
  montarComparacao, comparar, compararPeriodo, somaProducaoFiltro, produzidoDosFiltros, leitosDia, aplicarLeitos, aplicarInformadoConjunto,
};
