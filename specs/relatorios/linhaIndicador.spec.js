const { expect } = require('chai');
const { linhaIndicador } = require('../../src/service/RelatorioCmsService');

// ZAN26-QL-04 (transferências ≤ 1%): ago/set lançados, out sem dado.
const ind = (meta_tipo) => ({
  indicador_id: 'x', codigo: 'X', tipo: 'qualitativo', obrigatorio: true,
  metas: [{ meta_tipo, meta_valor_qualit: 1 }],
});
const acomps = [
  { mes_referencia: '2026-08-01', valor_realizado: 0.8 },
  { mes_referencia: '2026-09-01', valor_realizado: 0.85 },
];
const janela = { inicio: '2026-08-01', fim: '2026-10-01', meses: 3, anual: false };

describe('linhaIndicador — mês sem lançamento', () => {
  it('menor_igual ignora mês vazio (não conta como 0)', () => {
    const l = linhaIndicador(ind('menor_igual'), acomps, janela);
    expect(l.metaPeriodo).to.equal(2);
    expect(l.percentual).to.equal(82.5);
  });
  it('menor_igual sem nenhum lançamento fica aguardando', () => {
    const l = linhaIndicador(ind('menor_igual'), [], janela);
    expect(l.percentual).to.equal(null);
  });
  it('maior_igual mantém base de todos os meses', () => {
    expect(linhaIndicador(ind('maior_igual'), acomps, janela).metaPeriodo).to.equal(3);
  });
});
