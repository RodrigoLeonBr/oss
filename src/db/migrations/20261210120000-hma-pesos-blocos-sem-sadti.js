'use strict';

// Hospital Municipal (HMA) — redistribui os pesos dos blocos de produção sem o SADT Interno.
// Com HMA-SADTI a peso 0 (20261208120000), os 29,47% dele são repartidos entre os outros 7 blocos
// na proporção do valor_mensal_alocado de tb_blocos_producao (total R$ 7.655.769,19), somando 100.
// Vai em regra_recebimento.unidades[HMA].pesos_blocos das vigências do 009/2023 a partir de 2026-01-01;
// tb_blocos_producao fica como está (vale para as vigências anteriores). PS arredondado para 32,65
// para fechar 100,00. Down volta a só { HMA-SADTI: 0 }. Idempotente.

const C009 = 'cccc0001-0001-0001-0001-000000000001';
const HMA = 'uuuu0001-0001-0001-0001-000000000001';
const DESDE = '2026-01-01';
const PESOS = {
  'HMA-PS': 32.65,
  'HMA-CC': 28.74,
  'HMA-PC': 10.45,
  'HMA-TXOC': 9.14,
  'HMA-SADTE': 7.84,
  'HMA-HD': 6.61,
  'HMA-BS': 4.57,
  'HMA-SADTI': 0,
};

function ajustar(json, up) {
  const r = json ? JSON.parse(json) : {};
  const unidades = { ...(r.unidades || {}) };
  const u = { ...(unidades[HMA] || {}) };
  u.pesos_blocos = up ? { ...PESOS } : { 'HMA-SADTI': 0 };
  unidades[HMA] = u;
  return JSON.stringify({ ...r, unidades });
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
}

module.exports = {
  up: (queryInterface) => aplicar(queryInterface, true),
  down: (queryInterface) => aplicar(queryInterface, false),
};
