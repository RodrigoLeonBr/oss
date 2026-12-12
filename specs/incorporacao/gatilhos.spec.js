/* eslint-env mocha */
const { expect } = require('chai');
const { detectar, inferirParametros } = require('../../src/incorporacao/gatilhos');

describe('incorporacao/gatilhos', () => {
    it('reconhece conversão, escalas, financeiro e importação', () => {
        expect(detectar('py -3.13 convert_prestacao.py --ano 2026 --mes agosto').tipo).to.equal(
            'conversao',
        );
        expect(detectar('node src/db/carregaEscalas.js prestacao-vault/vault').tipo).to.equal(
            'escalas',
        );
        expect(detectar('node src/db/carregaFinanceiro.js').tipo).to.equal('financeiro');
        expect(detectar('npm run extracoes:importar -- --unidade=pa_zanaga').tipo).to.equal(
            'extracao',
        );
        expect(detectar('npm run incorporar -- --unidade=hm').tipo).to.equal('orquestrador');
        expect(detectar('npm run reclassificar -- --unidade=pa_zanaga --aplicar').tipo).to.equal('catalogo');
        expect(detectar('npm run reclassificar -- --unidade=pa_zanaga')).to.equal(null);
    });

    it('ignora o que não muda dado e a própria rotina', () => {
        expect(detectar('npm test')).to.equal(null);
        expect(detectar('git status')).to.equal(null);
        expect(detectar('py -3.13 convert_prestacao.py --ano 2026 --dry-run')).to.equal(null);
        expect(detectar('npm run pos-incorporacao -- --etapa=memoria')).to.equal(null);
        expect(detectar('')).to.equal(null);
    });

    it('não dispara quando o nome do script é só texto', () => {
        [
            'grep -n "json|tsv" src/db/carregaEscalas.js | head -30',
            'cat src/db/carregaFinanceiro.js',
            "cat > a.js <<'EOF'\nnpm run extracoes:importar\nEOF\nnode a.js",
            'git commit -m "fix: ajusta; node src/db/carregaEscalas.js"',
            'echo npm run incorporar',
            'node --check src/db/carregaEscalas.js',
            'npx mocha specs/x/carregaFinanceiro.spec.js --exit',
        ].forEach((c) => expect(detectar(c), c).to.equal(null));
    });

    it('dispara em comando encadeado, com caminho entre aspas ou via docker', () => {
        [
            'cd prestacao-vault && py -3.13 convert_prestacao.py --ano 2026',
            'node "src/db/carregaEscalas.js" vault --aplicar',
            'docker compose exec api node src/db/carregaFinanceiro.js',
            'npm run pos-incorporacao -- --pendentes; node src/db/carregaEscalas.js vault',
            'PYTHONUTF8=1 python prestacao-vault/extrai_escalas.py',
            'node src/incorporacao/reclassificar.js --unidade=hm --aplicar',
        ].forEach((c) => expect(detectar(c), c).to.not.equal(null));
    });

    it('infere competência por --ano/--mes, por AAAA-MM e por pasta', () => {
        expect(
            inferirParametros('convert_prestacao.py --ano 2026 --mes marco').competencia,
        ).to.equal('2026-03');
        expect(inferirParametros('carregaEscalas.js --competencia=2026-08').competencia).to.equal(
            '2026-08',
        );
        expect(inferirParametros('x vault/2026/pa_zanaga/agosto/outros').competencia).to.equal(
            '2026-08',
        );
        expect(inferirParametros('convert_prestacao.py --ano 2025').competencia).to.equal('2025');
    });

    it('infere unidade pelas variações de nome', () => {
        expect(inferirParametros('x "2026/agosto/pa -  zanaga/a.pdf"').unidade).to.equal(
            'pa_zanaga',
        );
        expect(inferirParametros('x upa d. rosa/escala').unidade).to.equal('upa_dona_rosa');
        expect(inferirParametros('x UPA São José').unidade).to.equal('upa_cillos');
        expect(inferirParametros('x vault/2026/hm/agosto').unidade).to.equal('hm');
        expect(inferirParametros('x --unidade=unacon').unidade).to.equal('unacon');
        expect(inferirParametros('npm test').unidade).to.equal(null);
    });
});
