// Importa a produção SUS (banco producao) para tb_producao_fato.
// Uso:
//   node src/db/carregaProducao.js --movimento=202608 [--sistema=sia|sih] [--dry-run]
//   node src/db/carregaProducao.js --desde=202201 [--ate=202610] [--sistema=sia|sih]
//   node src/db/carregaProducao.js --verificar
//   node src/db/carregaProducao.js --referencias   (nomes de procedimento/forma/CBO)
// A tela Administração › Importar produção chama o mesmo serviço.
const S = require('../service/ProducaoImportacaoService');
const db = require('../models');

const arg = (k) => (process.argv.find((a) => a.startsWith(`--${k}=`)) || '').split('=')[1];
const flag = (k) => process.argv.includes(`--${k}`);

async function main() {
  if (flag('referencias')) {
    console.log(await S.atualizarReferencias());
    return;
  }
  if (flag('verificar')) {
    const v = await S.verificar();
    v.filter((x) => x.situacao !== 'igual').forEach((x) => console.log(x.sistema, x.movimento, x.situacao));
    console.log(`${v.length} movimentos; ${v.filter((x) => x.situacao === 'igual').length} iguais à última carga`);
    return;
  }
  const sistemas = arg('sistema') ? [arg('sistema')] : ['sia', 'sih'];
  let movimentos;
  if (arg('movimento')) movimentos = [arg('movimento')];
  else {
    const desde = arg('desde') || S.DESDE;
    const ate = arg('ate') || '999999';
    const dig = await S.digital(sistemas);
    movimentos = [...new Set(sistemas.flatMap((s) => Object.keys(dig[s])))].filter((m) => m >= desde && m <= ate).sort();
  }
  for (const movimento of movimentos) {
    const dig = await S.digital(sistemas, movimento);
    const sis = sistemas.filter((s) => dig[s][movimento]);
    if (!sis.length) continue;
    const t0 = Date.now();
    const res = await S.importar({ sistemas: sis, movimento, usuario: 'cli', dryRun: flag('dry-run') });
    for (const r of res) {
      const div = r.conferencia.itens.filter((i) => i.producao !== i.gravado);
      console.log(`${r.sistema} ${r.movimento} ${r.status} ${r.linhasFato} linhas ${((Date.now() - t0) / 1000).toFixed(1)}s`
        + (div.length ? ` DIVERGE: ${JSON.stringify(div)}` : '')
        + (r.conferencia.bpaIFonte ? ` bpaI=${JSON.stringify(r.conferencia.bpaIFonte)}` : '')
        + (r.conferencia.corpoSemCabecalho && Object.keys(r.conferencia.corpoSemCabecalho).length
          ? ` órfãos=${JSON.stringify(r.conferencia.corpoSemCabecalho)}` : ''));
    }
  }
}

main()
  .then(() => db.sequelize.close())
  .then(() => process.exit(0))
  .catch((e) => { console.error(e.message); process.exit(1); });
