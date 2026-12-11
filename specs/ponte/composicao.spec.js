const { expect } = require('chai');
const sinon = require('sinon');
const db = require('../../src/models');
const {
  produzidoDosFiltros, leitosDia, aplicarLeitos, aplicarInformadoConjunto,
} = require('../../src/service/PonteProducaoService');

describe('produzidoDosFiltros', () => {
  afterEach(() => sinon.restore());

  it('soma só não-informativos no total e agrupa a composição por rótulo', async () => {
    const q = sinon.stub(db.sequelize, 'query');
    q.onCall(0).resolves([{ total: 25 }]);
    q.onCall(1).resolves([{ total: 30 }]);
    q.onCall(2).resolves([{ total: 21 }]);
    q.onCall(3).resolves([{ total: 9 }]);
    const filtros = [
      { fonte: 'sih', tipo_filtro: 'subgrupo', valor_filtro: '0416', cbo: '000000', rotulo: 'Onco 04.16', informativo: 0 },
      { fonte: 'sih', tipo_filtro: 'subgrupo', valor_filtro: '0401', cbo: '000000', cid: 'C00-C97', rotulo: 'Outras CID', informativo: 1 },
      { fonte: 'sih', tipo_filtro: 'subgrupo', valor_filtro: '0413', cbo: '000000', cid: 'C00-C97', rotulo: 'Outras CID', informativo: 1 },
      { fonte: 'sia', tipo_filtro: 'grupo', valor_filtro: '04', cid: 'C00-C97,D00-D09', informativo: 1 },
    ];
    const r = await produzidoDosFiltros('2058790', '202608', '202608', filtros);
    expect(r.total).to.equal(25);
    expect(r.composicao).to.deep.equal([
      { rotulo: 'Onco 04.16', registrado: 25, informativo: false },
      { rotulo: 'Outras CID', registrado: 51, informativo: true },
      { rotulo: 'SIA 04', registrado: 9, informativo: true },
    ]);
    // SIH lê o corpo da AIH no fato pelo movimento; CID principal pela categoria (cid3)
    expect(q.getCall(1).args[0]).to.match(/origem = 'aih_pa'/).and.match(/movimento BETWEEN/).and.match(/cid3 BETWEEN/);
    expect(q.getCall(3).args[0]).to.match(/competencia BETWEEN/).and.match(/cid3 BETWEEN/);
  });

  it('bpi: caráter eletivo e (CID onco OU paciente com APAC 0304)', async () => {
    const q = sinon.stub(db.sequelize, 'query').resolves([{ total: 133 }]);
    const r = await produzidoDosFiltros('2058790', '202605', '202605', [{
      fonte: 'bpi', tipo_filtro: 'subgrupo', valor_filtro: '0205', cid: 'C00-C97,D00-D09', carater: '01', paciente_onco: 1, informativo: 0,
    }]);
    expect(r.total).to.equal(133);
    const [sql, { replacements }] = q.getCall(0).args;
    expect(sql).to.match(/origem = 'bpa_i'/).and.match(/carater = :carater/).and.match(/OR paciente_onco = 1\)/);
    expect(replacements).to.include({ carater: '01', valor: '0205%', cidIni1: 'D00' });
  });

  it('recusa caráter fora da fonte bpi', async () => {
    let erro;
    try {
      await produzidoDosFiltros('1', '202605', '202605', [{ fonte: 'sia', tipo_filtro: 'grupo', valor_filtro: '02', carater: '01' }]);
    } catch (e) { erro = e; }
    expect(erro).to.be.an('error');
  });

  it('aih conta cabeçalho e deduz subtrai do total (composição negativa)', async () => {
    const q = sinon.stub(db.sequelize, 'query');
    q.onCall(0).resolves([{ total: 41 }]);
    q.onCall(1).resolves([{ total: 6 }]);
    const r = await produzidoDosFiltros('2058790', '202608', '202608', [
      { fonte: 'aih', tipo_filtro: 'subgrupo', valor_filtro: '0409', rotulo: '0409', informativo: 0 },
      { fonte: 'aih', tipo_filtro: 'procedimento', valor_filtro: '0409050083', rotulo: '(−) postectomia', informativo: 0, deduz: 1 },
    ]);
    expect(r.total).to.equal(35);
    expect(r.composicao).to.deep.equal([
      { rotulo: '0409', registrado: 41, informativo: false },
      { rotulo: '(−) postectomia', registrado: -6, informativo: false },
    ]);
    expect(q.getCall(0).args[0]).to.match(/origem = 'aih'/).and.match(/movimento BETWEEN/).and.match(/procedimento LIKE :valor/);
  });

  it('bpa = BPA consolidado + mamografia (SMM)', async () => {
    const q = sinon.stub(db.sequelize, 'query').resolves([{ total: 250 }]);
    const r = await produzidoDosFiltros('2058790', '202601', '202601', [
      { fonte: 'bpa', tipo_filtro: 'subgrupo', valor_filtro: '0205', informativo: 1 },
    ]);
    expect(r.composicao[0]).to.deep.equal({ rotulo: 'BPA 0205', registrado: 250, informativo: true });
    expect(q.getCall(0).args[0]).to.match(/origem = 'bpa_c' OR \(origem = 'bpa_i' AND org = 'SMM'\)/);
  });

  it('apac conta APACs distintas por competência', async () => {
    const q = sinon.stub(db.sequelize, 'query').resolves([{ total: 94 }]);
    const r = await produzidoDosFiltros('2058790', '202608', '202608', [
      { fonte: 'apac', tipo_filtro: 'forma', valor_filtro: '030501', informativo: 0 },
    ]);
    expect(r.total).to.equal(94);
    expect(q.getCall(0).args[0]).to.match(/SUM\(dist_forma\)/).and.match(/origem = 'apac'/);
  });

  it('uti restringe o corpo da AIH às AIHs com diárias de UTI', async () => {
    const q = sinon.stub(db.sequelize, 'query').resolves([{ total: 19 }]);
    await produzidoDosFiltros('2058790', '202608', '202608', [
      { fonte: 'sih', tipo_filtro: 'procedimento', valor_filtro: '0205010032', cbo: '000000', uti: 1, informativo: 0 },
    ]);
    expect(q.getCall(0).args[0]).to.match(/origem = 'aih_pa'/).and.match(/uti = 1/);
  });

  it('diarias soma pacientes-dia do cabeçalho por especialidade (UTI = DIARIAS_UTI)', async () => {
    const q = sinon.stub(db.sequelize, 'query').resolves([{ total: 450 }]);
    await produzidoDosFiltros('2058790', '202608', '202608', [
      { fonte: 'diarias', tipo_filtro: 'grupo', valor_filtro: '03', especialidade: '07', uti: 1, informativo: 0 },
    ]);
    const [sql, { replacements }] = q.getCall(0).args;
    expect(sql).to.match(/SUM\(diarias_uti\)/).and.match(/especialidade = :esp/).and.not.match(/uti = 1/);
    expect(replacements).to.include({ esp: '07' });
  });

  it('base do período: padrão por fonte (SIA competência, SIH movimento) e override para qualquer fonte', async () => {
    const q = sinon.stub(db.sequelize, 'query').resolves([{ total: 1 }]);
    const sql = async (fonte, base) => {
      q.resetHistory();
      await produzidoDosFiltros('2058790', '202608', '202608', [{ fonte, tipo_filtro: 'grupo', valor_filtro: '04' }], base);
      return q.getCall(0).args[0];
    };
    expect(await sql('sia')).to.match(/ competencia BETWEEN/);
    expect(await sql('sih')).to.match(/ movimento BETWEEN/);
    expect(await sql('sih', 'competencia')).to.match(/ competencia BETWEEN/);
    expect(await sql('sia', 'movimento')).to.match(/ movimento BETWEEN/);
    let erro;
    try { await sql('sia', 'outra'); } catch (e) { erro = e; }
    expect(erro).to.be.an('error');
  });

  it('taxa de ocupação: pacientes-dia ÷ leitos-dia (vigência por mês)', () => {
    const leitos = [
      { quantidade: 10, vigencia_inicio: '2026-01-01', vigencia_fim: null },
      { quantidade: 7, vigencia_inicio: '2026-02-01', vigencia_fim: null },
    ];
    expect(leitosDia(leitos, '202601', '202602')).to.equal(10 * 31 + 17 * 28);
    expect(leitosDia(leitos, '202612', '202701')).to.equal(17 * 31 * 2);
    const r = aplicarLeitos({ total: 155, composicao: [] }, [leitos[0]], '202601', '202601');
    expect(r.total).to.equal(50);
    expect(r.composicao[0]).to.include({ registrado: 310, informativo: true });
  });

  it('denominador: apurado = numerador ÷ denominador × 100, denominador informativo na composição', async () => {
    const q = sinon.stub(db.sequelize, 'query');
    q.onCall(0).resolves([{ total: 90 }]);
    q.onCall(1).resolves([{ total: 80 }]);
    q.onCall(2).resolves([{ total: 40 }]);
    const r = await produzidoDosFiltros('2058790', '202608', '202608', [
      { fonte: 'sia', tipo_filtro: 'procedimento', valor_filtro: '0301060118', rotulo: 'Acolhimentos', informativo: 0 },
      { fonte: 'sia', tipo_filtro: 'procedimento', valor_filtro: '0301060061', rotulo: 'Den', informativo: 0, denominador: 1 },
      { fonte: 'sia', tipo_filtro: 'procedimento', valor_filtro: '0301060029', rotulo: 'Den', informativo: 0, denominador: 1 },
    ]);
    expect(r.total).to.equal(75);
    expect(r.composicao[1]).to.deep.equal({ rotulo: 'Den', registrado: 120, informativo: true });
  });

  it('conferência conjunta: informado = média ponderada pelos leitos dos indicadores', () => {
    const grupo = [
      { leito_id: 'a', indicador_id: 'X', quantidade: 12 },
      { leito_id: 'b', indicador_id: 'Y', quantidade: 17 },
    ];
    const informado = { X: 50, Y: 80 };
    const comp = {};
    aplicarInformadoConjunto({ X: grupo, Y: grupo }, informado, comp);
    expect(informado.X).to.equal(67.59);
    expect(informado.Y).to.equal(67.59);
    expect(comp.X[0]).to.include({ registrado: 50, informativo: true });
  });
});
