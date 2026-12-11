// Importação da produção SUS (banco `producao`, consultaprod) para o banco local agregado
// tb_producao_fato, por sistema (sia|sih) × movimento. Agrega com SELECT no producao
// (conexão read-only producaoDb) e grava no oss numa transação: apaga o movimento e regrava.
// Spec: docs/superpowers/specs/2026-12-10-banco-producao-local-design.md
const { QueryTypes } = require('sequelize');
const httpStatus = require('http-status');
const db = require('../models');
const { producaoDb, pingProducao } = require('../config/producaoDb');
const ApiError = require('../helper/ApiError');

const DESDE = '202201'; // histórico importado (decisão do usuário; ampliar se precisar)
const ORIGENS = { sia: ['bpa_c', 'bpa_i', 'apac'], sih: ['aih', 'aih_pa'] };
const ORIGEM_ORG = {
  BPA: 'bpa_c', APA: 'apac', BPI: 'bpa_i', SMM: 'bpa_i',
};
const MEDIDAS = ['qt_apresentada', 'qt_aprovada', 'vl_apresentado', 'vl_aprovado',
  'dist_proc', 'dist_forma', 'dist_subgrupo', 'dist_grupo', 'diarias', 'diarias_uti'];

let emAndamento = null; // ponytail: trava em memória (1 processo da API); importação é manual e rara

const sel = (sql, replacements) => producaoDb.query(sql, { replacements, type: QueryTypes.SELECT });
const num = (v) => Number(v) || 0;
const r2 = (v) => Math.round(v * 100) / 100;

/** AAAAMM − n meses. */
function mesesAntes(mvm, n) {
  const d = new Date(+mvm.slice(0, 4), +mvm.slice(4) - 1 - n, 1);
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
}

async function cnesAlvo() {
  const rows = await db.sequelize.query(
    "SELECT DISTINCT cnes FROM tb_unidades WHERE cnes IS NOT NULL AND cnes <> ''",
    { type: QueryTypes.SELECT },
  );
  return rows.map((r) => r.cnes);
}

// Flags de "primeira ocorrência" por nível SIGTAP: somadas, dão APACs/AIHs distintas exatas
// para um filtro de prefixo único (ver spec, colunas dist_*).
const flagsDist = (chave, proc, ordem) => ['', 6, 4, 2].map((n, i) => {
  const nivel = n ? `LEFT(${proc},${n})` : proc;
  const nome = ['fp', 'ff', 'fs', 'fg'][i];
  return `ROW_NUMBER() OVER (PARTITION BY ${chave}, ${nivel} ORDER BY ${proc}, ${ordem}) = 1 AS ${nome}`;
}).join(',\n');

const somaDist = (cond = '1') => ['proc', 'forma', 'subgrupo', 'grupo']
  .map((n) => `SUM(IF(${cond}, f${n[0] === 'p' ? 'p' : n[0]}, 0)) dist_${n}`).join(', ');

// ── Impressão digital (o que existe no producao) ────────────────────────────

/**
 * Totais por sistema × movimento × chave, para detectar movimento novo ou alterado.
 * @returns {Promise<Record<string, Record<string, Record<string, {linhas:number, qt:number, vl:number}>>>>}
 *   { sia: { '202608': { 'prd:2058790:BPA': {...}, 'bpi:2058790': {...} } }, sih: {...} }
 */
async function digital(sistemas = ['sia', 'sih'], movimento = null) {
  const cnes = await cnesAlvo();
  const rep = { cnes, desde: movimento || DESDE, ate: movimento || '999999' };
  const out = { sia: {}, sih: {} };
  const put = (sis, mvm, chave, linhas, qt, vl) => {
    ((out[sis][mvm] ||= {}))[chave] = { linhas: num(linhas), qt: num(qt), vl: r2(num(vl)) };
  };
  if (sistemas.includes('sia')) {
    const prd = await sel(`SELECT PRD_MVM mvm, prd_uid cnes, PRD_ORG org, COUNT(*) linhas, SUM(PRD_QT_P) qt, SUM(PRD_VL_P) vl
      FROM s_prd WHERE prd_uid IN (:cnes) AND PRD_MVM BETWEEN :desde AND :ate GROUP BY 1,2,3`, rep);
    prd.forEach((r) => put('sia', r.mvm, `prd:${r.cnes}:${r.org}`, r.linhas, r.qt, r.vl));
    const bpi = await sel(`SELECT BPI_MVM mvm, BPI_UID cnes, COUNT(*) linhas, SUM(BPI_QT_P) qt
      FROM s_bpi WHERE BPI_UID IN (:cnes) AND BPI_MVM BETWEEN :desde AND :ate GROUP BY 1,2`, rep);
    bpi.forEach((r) => put('sia', r.mvm, `bpi:${r.cnes}`, r.linhas, r.qt, 0));
  }
  if (sistemas.includes('sih')) {
    const aih = await sel(`SELECT COMPETENCIA mvm, CNES cnes, COUNT(*) linhas, SUM(DIARIAS) qt, SUM(VALOR_TOTAL_AIH) vl
      FROM s_aih WHERE CNES IN (:cnes) AND COMPETENCIA BETWEEN :desde AND :ate GROUP BY 1,2`, rep);
    aih.forEach((r) => put('sih', r.mvm, `aih:${r.cnes}`, r.linhas, r.qt, r.vl));
    const pa = await sel(`SELECT COMPETENCIA mvm, CNES cnes, COUNT(*) linhas, SUM(QUANTIDADE) qt, SUM(VALOR_ITEM) vl
      FROM s_aih_pa WHERE CNES IN (:cnes) AND COMPETENCIA BETWEEN :desde AND :ate GROUP BY 1,2`, rep);
    pa.forEach((r) => put('sih', r.mvm, `pa:${r.cnes}`, r.linhas, r.qt, r.vl));
  }
  return out;
}

const canon = (o) => JSON.stringify(Object.keys(o || {}).sort().map((k) => [k, o[k]]));

// ── Extração de um movimento ────────────────────────────────────────────────

/** Linhas do fato do SIA (bpa_c, apac, bpa_i) de um movimento + conferência. */
async function extrairSia(mvm, cnes, dig) {
  const rep = { cnes, mvm, cmpMin: mesesAntes(mvm, 12) };
  const prd = await sel(`SELECT prd_uid cnes, prd_cmp competencia, PRD_ORG org, prd_pa procedimento,
      COALESCE(prd_cbo,'') cbo, COALESCE(TRIM(PRD_CIDPRI),'') cid,
      SUM(PRD_QT_P) qt_apresentada, SUM(PRD_QT_A) qt_aprovada, SUM(PRD_VL_P) vl_apresentado, SUM(PRD_VL_A) vl_aprovado,
      ${somaDist("PRD_ORG = 'APA'")}
    FROM (SELECT p.*, ${flagsDist('prd_uid, prd_cmp, PRD_ORG, PRD_APANUM', 'prd_pa', 'id')}
          FROM s_prd p WHERE prd_uid IN (:cnes) AND PRD_MVM = :mvm) x
    GROUP BY 1,2,3,4,5,6`, rep);

  // BPA-I detalhado (s_bpi): caráter + paciente onco (APAC 0304 na MESMA competência e CNES,
  // casada por nome + nascimento só aqui na carga; o fato guarda só o flag).
  // ponytail: nome+nascimento; homônimo com mesma data entra. Trocar por CNS se a carga voltar a trazê-lo.
  const bpi = await sel(`SELECT b.BPI_UID cnes, b.BPI_CMP competencia, IF(b.BPI_ORG = 'SMM','SMM','BPI') org,
      b.BPI_PA procedimento, COALESCE(b.BPI_CBO,'') cbo, COALESCE(TRIM(b.BPI_CID),'') cid, COALESCE(b.BPI_CATEN,'') carater,
      IF(po.nm IS NULL, 0, 1) paciente_onco, SUM(b.BPI_QT_P) qt_apresentada, SUM(b.BPI_QT_A) qt_aprovada
    FROM s_bpi b
    LEFT JOIN (SELECT DISTINCT p.prd_uid uid, p.prd_cmp cmp, a.APA_NMPCN nm, a.APA_DTNASC dn
               FROM s_prd p JOIN s_apa a ON a.APA_NUM = p.PRD_APANUM
               WHERE p.prd_uid IN (:cnes) AND p.PRD_ORG = 'APA' AND p.prd_pa LIKE '0304%'
                 AND p.prd_cmp BETWEEN :cmpMin AND :mvm AND a.APA_NMPCN <> '') po
      ON po.uid = b.BPI_UID AND po.cmp = b.BPI_CMP AND po.nm = b.BPI_NMPAC AND po.dn = b.BPI_DTNASC
    WHERE b.BPI_UID IN (:cnes) AND b.BPI_MVM = :mvm
    GROUP BY 1,2,3,4,5,6,7,8`, rep);

  const conf = { bpaIFonte: {} };
  const qtPrdDetalhe = (c) => ['BPI', 'SMM'].reduce((s, o) => s + num(dig[`prd:${c}:${o}`]?.qt), 0);
  const usaBpi = new Set(cnes.filter((c) => dig[`bpi:${c}`] && dig[`bpi:${c}`].qt === qtPrdDetalhe(c) && qtPrdDetalhe(c) > 0));
  for (const c of cnes) {
    if (qtPrdDetalhe(c) || dig[`bpi:${c}`]) conf.bpaIFonte[c] = usaBpi.has(c) ? 's_bpi' : 's_prd (sem caráter/onco)';
  }

  // Valor do BPA-I: s_bpi não tem valor; rateia o valor do s_prd por procedimento/competência
  // proporcional à quantidade. ponytail: centavos podem sobrar no arredondamento do rateio.
  const valorDet = new Map();
  const linhas = [];
  for (const r of prd) {
    const detalhe = r.org === 'BPI' || r.org === 'SMM';
    if (detalhe && usaBpi.has(r.cnes)) {
      const k = `${r.cnes}|${r.competencia}|${r.org}|${r.procedimento}`;
      const v = valorDet.get(k) || { qp: 0, qa: 0, vp: 0, va: 0 };
      v.qp += num(r.qt_apresentada); v.qa += num(r.qt_aprovada);
      v.vp += num(r.vl_apresentado); v.va += num(r.vl_aprovado);
      valorDet.set(k, v);
      continue;
    }
    linhas.push({ ...r, origem: ORIGEM_ORG[r.org] || 'bpa_c' });
  }
  for (const r of bpi) {
    if (!usaBpi.has(r.cnes)) continue;
    const v = valorDet.get(`${r.cnes}|${r.competencia}|${r.org}|${r.procedimento}`) || { qp: 0, qa: 0, vp: 0, va: 0 };
    linhas.push({
      ...r,
      origem: 'bpa_i',
      vl_apresentado: v.qp ? r2((v.vp * num(r.qt_apresentada)) / v.qp) : 0,
      vl_aprovado: v.qa ? r2((v.va * num(r.qt_aprovada)) / v.qa) : 0,
    });
  }
  return { linhas, conf };
}

/** Linhas do fato do SIH (aih, aih_pa) de um movimento + conferência. */
async function extrairSih(mvm, cnes) {
  const rep = { cnes, mvm };
  // Cabeçalho: 1 linha por AIH (episódio). Competência de realização = mês de internação (DT_INT).
  const aih = await sel(`SELECT CNES cnes, COALESCE(LEFT(DT_INT,6), :mvm) competencia, PROC_PRINCIPAL procedimento,
      COALESCE(DIAG_PRINCIPAL,'') cid, COALESCE(CARATER_INTERNACAO,'') carater, COALESCE(ESPECIALIDADE,'') especialidade,
      IF(DIARIAS_UTI > 0, 1, 0) uti, COALESCE(MOTIVO_SAIDA,'') motivo_saida,
      COUNT(*) qt_apresentada, COUNT(*) qt_aprovada, SUM(VALOR_TOTAL_AIH) vl_apresentado, SUM(VALOR_TOTAL_AIH) vl_aprovado,
      ${somaDist()}, SUM(DIARIAS) diarias, SUM(DIARIAS_UTI) diarias_uti
    FROM (SELECT a.*, ${flagsDist('CNES, AIH', 'PROC_PRINCIPAL', 'DT_SAIDA DESC')}
          FROM s_aih a WHERE CNES IN (:cnes) AND COMPETENCIA = :mvm) x
    GROUP BY 1,2,3,4,5,6,7,8`, rep);

  // Corpo: só itens de AIH com cabeçalho. Atributos do episódio com maior DT_SAIDA; uti se algum episódio teve UTI.
  const pa = await sel(`SELECT p.CNES cnes, h.competencia, p.PROC_DETALHADO procedimento,
      IF(p.PROC_DETALHADO = h.PROC_PRINCIPAL, 1, 0) principal, COALESCE(p.CBO_PROFISSIONAL,'') cbo,
      h.cid, h.carater, h.especialidade, h.uti,
      SUM(p.QUANTIDADE) qt_apresentada, SUM(p.QUANTIDADE) qt_aprovada, SUM(p.VALOR_ITEM) vl_apresentado, SUM(p.VALOR_ITEM) vl_aprovado,
      ${somaDist()}
    FROM (SELECT i.*, ${flagsDist('CNES, AIH', 'PROC_DETALHADO', 'id')}
          FROM s_aih_pa i WHERE CNES IN (:cnes) AND COMPETENCIA = :mvm) p
    JOIN (SELECT CNES, AIH, COALESCE(LEFT(DT_INT,6), :mvm) competencia, PROC_PRINCIPAL,
                 COALESCE(DIAG_PRINCIPAL,'') cid, COALESCE(CARATER_INTERNACAO,'') carater, COALESCE(ESPECIALIDADE,'') especialidade,
                 MAX(IF(DIARIAS_UTI > 0, 1, 0)) OVER (PARTITION BY CNES, AIH) uti,
                 ROW_NUMBER() OVER (PARTITION BY CNES, AIH ORDER BY DT_SAIDA DESC) rn
          FROM s_aih WHERE CNES IN (:cnes) AND COMPETENCIA = :mvm) h
      ON h.CNES = p.CNES AND h.AIH = p.AIH AND h.rn = 1
    GROUP BY 1,2,3,4,5,6,7,8,9`, rep);

  const orfaos = await sel(`SELECT CNES cnes, COUNT(*) linhas, COUNT(DISTINCT AIH) aihs, SUM(QUANTIDADE) qt
    FROM s_aih_pa p WHERE CNES IN (:cnes) AND COMPETENCIA = :mvm
      AND NOT EXISTS (SELECT 1 FROM s_aih a WHERE a.CNES = p.CNES AND a.COMPETENCIA = p.COMPETENCIA AND a.AIH = p.AIH)
    GROUP BY CNES`, rep);

  const linhas = [
    ...aih.map((r) => ({ ...r, origem: 'aih' })),
    ...pa.map((r) => ({ ...r, origem: 'aih_pa' })),
  ];
  const corpoSemCabecalho = Object.fromEntries(orfaos.map((o) => [o.cnes, { linhas: num(o.linhas), aihs: num(o.aihs), qt: num(o.qt) }]));
  return { linhas, conf: { corpoSemCabecalho } };
}

/**
 * Confere o gravado com o producao: quantidade por CNES × origem.
 * @returns {{ ok:boolean, itens:Array<{chave:string, producao:number, gravado:number}> }}
 */
function conferir(sistema, linhas, dig, cnes, extra) {
  const soma = (pred, campo = 'qt_apresentada') => linhas.filter(pred).reduce((s, r) => s + num(r[campo]), 0);
  const itens = [];
  for (const c of cnes) {
    if (sistema === 'sia') {
      for (const org of ['BPA', 'APA']) {
        const producao = num(dig[`prd:${c}:${org}`]?.qt);
        const gravado = soma((r) => r.cnes === c && r.origem === ORIGEM_ORG[org]);
        if (producao || gravado) itens.push({ chave: `${c} ${org}`, producao, gravado });
      }
      const producao = num(dig[`prd:${c}:BPI`]?.qt) + num(dig[`prd:${c}:SMM`]?.qt);
      const gravado = soma((r) => r.cnes === c && r.origem === 'bpa_i');
      if (producao || gravado) itens.push({ chave: `${c} BPI+SMM`, producao, gravado });
    } else {
      const nAih = num(dig[`aih:${c}`]?.linhas);
      const gAih = soma((r) => r.cnes === c && r.origem === 'aih');
      if (nAih || gAih) itens.push({ chave: `${c} AIHs`, producao: nAih, gravado: gAih });
      const qPa = num(dig[`pa:${c}`]?.qt);
      const gPa = soma((r) => r.cnes === c && r.origem === 'aih_pa');
      // itens de AIH sem cabeçalho ficam de fora de propósito: esperado = producao − órfãos
      const orf = num(extra.corpoSemCabecalho?.[c]?.qt);
      if (qPa || gPa) itens.push({ chave: `${c} itens AIH (sem ${orf} órfãos)`, producao: qPa - orf, gravado: gPa });
    }
  }
  return { ok: itens.every((i) => i.producao === i.gravado), itens };
}

// ── Referências (nomes de procedimento, forma e CBO) ────────────────────────

/** Copia procedimento, forma e CBO do producao (tabelas pequenas) para as tabelas de referência do oss. */
async function atualizarReferencias() {
  const [procs, formas, cbos] = await Promise.all([
    sel('SELECT codigo, procedimento nome FROM procedimento'),
    sel('SELECT forma, grupo, subgrupo, descricao FROM forma'),
    sel('SELECT CBO cbo, DS_CBO descricao FROM cbo'),
  ]);
  const qi = db.sequelize.getQueryInterface();
  await db.sequelize.transaction(async (t) => {
    for (const [tabela, linhas] of [['tb_sigtap_procedimento', procs], ['tb_sigtap_forma', formas], ['tb_cbo', cbos]]) {
      await db.sequelize.query(`DELETE FROM ${tabela}`, { transaction: t });
      for (let i = 0; i < linhas.length; i += 1000) {
        await qi.bulkInsert(tabela, linhas.slice(i, i + 1000), { transaction: t });
      }
    }
  });
  return { procedimentos: procs.length, formas: formas.length, cbos: cbos.length };
}

// ── Importação ──────────────────────────────────────────────────────────────

/**
 * Importa um sistema × movimento: apaga o que havia desse movimento no fato e regrava.
 * @param {{ sistema:'sia'|'sih', movimento:string, usuario?:string, dryRun?:boolean }} p
 */
async function importarMovimento({ sistema, movimento, usuario = null, dryRun = false }) {
  if (!ORIGENS[sistema]) throw new ApiError(httpStatus.BAD_REQUEST, 'sistema deve ser sia ou sih');
  if (!/^\d{6}$/.test(movimento)) throw new ApiError(httpStatus.BAD_REQUEST, 'movimento deve ser AAAAMM');
  const iniciado = new Date();
  const cnes = await cnesAlvo();
  const dig = (await digital([sistema], movimento))[sistema][movimento] || {};
  const { linhas, conf } = sistema === 'sia'
    ? await extrairSia(movimento, cnes, dig)
    : await extrairSih(movimento, cnes);
  const conferencia = { ...conf, ...conferir(sistema, linhas, dig, cnes, conf), digital: dig };
  const status = conferencia.ok ? 'ok' : 'divergente';
  const resumo = {
    sistema, movimento, status, linhasFato: linhas.length, conferencia: { ...conferencia, digital: undefined },
  };
  if (dryRun) return resumo;

  await db.sequelize.transaction(async (t) => {
    await db.sequelize.query('DELETE FROM tb_producao_fato WHERE movimento = :movimento AND origem IN (:origens)', {
      replacements: { movimento, origens: ORIGENS[sistema] }, transaction: t,
    });
    const [[{ id }]] = await db.sequelize.query('SELECT UUID() id', { transaction: t });
    await db.sequelize.query(`INSERT INTO tb_producao_carga
        (carga_id, sistema, movimento, status, linhas_fato, conferencia, iniciado_em, concluido_em, usuario)
        VALUES (:id, :sistema, :movimento, :status, :n, :conf, :ini, NOW(), :usuario)`, {
      replacements: {
        id, sistema, movimento, status, n: linhas.length, conf: JSON.stringify(conferencia), ini: iniciado, usuario,
      },
      transaction: t,
    });
    const campos = ['carga_id', 'cnes', 'competencia', 'movimento', 'origem', 'org', 'procedimento', 'principal', 'cbo',
      'cid', 'carater', 'especialidade', 'uti', 'motivo_saida', 'paciente_onco', ...MEDIDAS];
    const registros = linhas.map((r) => ({
      carga_id: id,
      cnes: r.cnes,
      competencia: r.competencia,
      movimento,
      origem: r.origem,
      org: r.org || '',
      procedimento: r.procedimento,
      principal: num(r.principal),
      cbo: r.cbo || '',
      cid: r.cid || '',
      carater: r.carater || '',
      especialidade: r.especialidade || '',
      uti: num(r.uti),
      motivo_saida: r.motivo_saida || '',
      paciente_onco: num(r.paciente_onco),
      ...Object.fromEntries(MEDIDAS.map((m) => [m, m.startsWith('vl_') ? r2(num(r[m])) : num(r[m])])),
    }));
    for (let i = 0; i < registros.length; i += 1000) {
      await db.sequelize.getQueryInterface().bulkInsert('tb_producao_fato', registros.slice(i, i + 1000), { transaction: t, fields: campos });
    }
  });
  return resumo;
}

/**
 * Importa um ou os dois sistemas de um movimento (uma importação por vez).
 * @param {{ sistemas:Array<'sia'|'sih'>, movimento:string, usuario?:string, dryRun?:boolean }} p
 */
async function importar({ sistemas, movimento, usuario = null, dryRun = false }) {
  if (emAndamento) throw new ApiError(httpStatus.CONFLICT, `Importação em andamento: ${emAndamento}`);
  if (!(await pingProducao())) throw new ApiError(httpStatus.SERVICE_UNAVAILABLE, 'Banco de produção indisponível');
  emAndamento = `${sistemas.join('+')} ${movimento}`;
  try {
    const out = [];
    for (const sistema of sistemas) out.push(await importarMovimento({ sistema, movimento, usuario, dryRun }));
    if (!dryRun) await atualizarReferencias(); // nomes para leitura (visão do Conselho)
    return out;
  } finally {
    emAndamento = null;
  }
}

/** Última carga de cada sistema × movimento. */
async function listarCargas() {
  return db.sequelize.query(`SELECT c.carga_id, c.sistema, c.movimento, c.status, c.linhas_fato, c.concluido_em, c.usuario,
      JSON_EXTRACT(c.conferencia, '$.itens') itens, JSON_EXTRACT(c.conferencia, '$.corpoSemCabecalho') corpoSemCabecalho,
      JSON_EXTRACT(c.conferencia, '$.bpaIFonte') bpaIFonte
    FROM tb_producao_carga c
    JOIN (SELECT sistema, movimento, MAX(concluido_em) ult FROM tb_producao_carga GROUP BY 1,2) u
      ON u.sistema = c.sistema AND u.movimento = c.movimento AND u.ult = c.concluido_em
    ORDER BY c.movimento DESC, c.sistema`, { type: QueryTypes.SELECT });
}

/** Compara o producao atual com a última carga: novo | alterado | igual, por sistema × movimento. */
async function verificar() {
  if (!(await pingProducao())) throw new ApiError(httpStatus.SERVICE_UNAVAILABLE, 'Banco de produção indisponível');
  const atual = await digital();
  const cargas = await db.sequelize.query(`SELECT c.sistema, c.movimento, JSON_EXTRACT(c.conferencia, '$.digital') digital
    FROM tb_producao_carga c
    JOIN (SELECT sistema, movimento, MAX(concluido_em) ult FROM tb_producao_carga GROUP BY 1,2) u
      ON u.sistema = c.sistema AND u.movimento = c.movimento AND u.ult = c.concluido_em`, { type: QueryTypes.SELECT });
  const ult = new Map(cargas.map((c) => [`${c.sistema}|${c.movimento}`, typeof c.digital === 'string' ? JSON.parse(c.digital) : c.digital]));
  const out = [];
  for (const sistema of ['sia', 'sih']) {
    for (const movimento of Object.keys(atual[sistema]).sort().reverse()) {
      const antes = ult.get(`${sistema}|${movimento}`);
      let situacao = 'igual';
      if (!antes) situacao = 'novo';
      else if (canon(antes) !== canon(atual[sistema][movimento])) situacao = 'alterado';
      out.push({ sistema, movimento, situacao });
    }
  }
  return out;
}

module.exports = {
  importar, importarMovimento, listarCargas, verificar, digital, mesesAntes, atualizarReferencias, DESDE,
};
