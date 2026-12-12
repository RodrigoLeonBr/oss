'use strict';

// UPA Cillos — quantitativos com as mesmas faixas do HMA: cumprido ≥ 85% (meta_parcial = 85),
// parcial 70–84,99% (meta_minima = 70), não cumprido < 70%. Igual ao HMA/UNACON (mesmo contrato
// SCMC 009/2023). Antes as faixas estavam vazias e valia o padrão 100/85.
// Atualiza também o snapshot dos lançamentos (Recebimento lê o snapshot) e o status gravado.

const { avaliar } = require('../../helper/avaliacaoCumprimento');

const CIL = 'uuuu0003-0003-0003-0003-000000000003';

async function aplicar(queryInterface, up) {
  const q = (sql, replacements) => queryInterface.sequelize.query(sql, { replacements });
  const [minimo, parcial] = up ? [70, 85] : [null, null];
  const quant = 'i.unidade_id = ? AND i.tipo = \'quantitativo\'';

  await q(`UPDATE tb_metas m JOIN tb_indicadores i USING (indicador_id) SET m.meta_minima = ?, m.meta_parcial = ? WHERE ${quant}`, [minimo, parcial, CIL]);
  await q(`UPDATE tb_acompanhamento_mensal a JOIN tb_indicadores i USING (indicador_id) SET a.meta_minima = ?, a.meta_parcial = ? WHERE ${quant}`, [minimo, parcial, CIL]);

  const [linhas] = await q(
    `SELECT a.acomp_id, a.valor_realizado, a.meta_vigente_mensal base, a.meta_minima, a.meta_parcial, a.meta_tipo_snap
       FROM tb_acompanhamento_mensal a JOIN tb_indicadores i USING (indicador_id)
      WHERE ${quant} AND a.valor_realizado IS NOT NULL AND a.meta_vigente_mensal > 0`,
    [CIL],
  );
  for (const l of linhas) {
    const status = avaliar((Number(l.valor_realizado) / Number(l.base)) * 100, l);
    await q('UPDATE tb_acompanhamento_mensal SET status_cumprimento = ? WHERE acomp_id = ?', [status, l.acomp_id]);
  }
}

module.exports = {
  up: (queryInterface) => aplicar(queryInterface, true),
  down: (queryInterface) => aplicar(queryInterface, false),
};
