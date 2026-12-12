'use strict';

// Hospital Municipal (HMA) — SADT Interno como referência, sem peso na produção.
// O Plano de Trabalho 2026 e o de 2027 apresentam o SADT Interno como "não é meta, o quantitativo
// é referência de acordo com a série histórica". O bloco HMA-SADTI passa a peso 0 (informativo) na
// regra da unidade, como já ocorre com UNA-SADT; os demais blocos do HMA mantêm o peso de
// tb_blocos_producao e a média ponderada se renormaliza sobre eles (percentualRecebimento.mediaPonderada).
// Os 20 indicadores do bloco (ano 2026) passam a obrigatorio = 0 (acompanhamento, fora do alcance).
// Vale para as vigências do contrato 009/2023 iniciadas a partir de 2026-01-01. Preserva o restante
// de regra_recebimento.unidades[HMA] (ex.: repasse_info). Idempotente.

const C009 = 'cccc0001-0001-0001-0001-000000000001';
const HMA = 'uuuu0001-0001-0001-0001-000000000001';
const DESDE = '2026-01-01';
const SADTI = 'bbbb0004-0004-0004-0004-000000000004';

function ajustar(json, up) {
  const r = json ? JSON.parse(json) : {};
  const unidades = { ...(r.unidades || {}) };
  const u = { ...(unidades[HMA] || {}) };
  const pesos = { ...(u.pesos_blocos || {}) };
  if (up) pesos['HMA-SADTI'] = 0;
  else delete pesos['HMA-SADTI'];
  if (Object.keys(pesos).length) u.pesos_blocos = pesos;
  else delete u.pesos_blocos;
  if (Object.keys(u).length) unidades[HMA] = u;
  else delete unidades[HMA];
  const out = { ...r, unidades };
  if (!Object.keys(unidades).length) delete out.unidades;
  return Object.keys(out).length ? JSON.stringify(out) : null;
}

async function aplicar(queryInterface, up) {
  const q = (sql, replacements) => queryInterface.sequelize.query(sql, { replacements });
  const [hs] = await q(
    'SELECT historico_id, regra_recebimento FROM tb_historico_contrato WHERE contrato_id = ? AND vigencia_inicio >= ?',
    [C009, DESDE],
  );
  for (const h of hs) {
    await q('UPDATE tb_historico_contrato SET regra_recebimento = ? WHERE historico_id = ?', [ajustar(h.regra_recebimento, up), h.historico_id]);
  }
  // Os 20 indicadores do SADT Interno de 2026 viram acompanhamento (informativo): fora do alcance do bloco.
  await q(
    'UPDATE tb_indicadores SET obrigatorio = ? WHERE bloco_id = ? AND contrato_id = ? AND ano = 2026',
    [up ? 0 : 1, SADTI, C009],
  );
}

module.exports = {
  up: (queryInterface) => aplicar(queryInterface, true),
  down: (queryInterface) => aplicar(queryInterface, false),
};
