// Carrega os <stem>.escala.json (prestacao-vault, fora do git) nas tabelas tb_escala_*.
// Uso: node src/db/carregaEscalas.js <dir-do-vault> [--unidade=unacon] [--mes=2026-05] [--aplicar]
//      node src/db/carregaEscalas.js --self-check
// Sem --aplicar é simulação: roda tudo numa transação, mostra o que mudaria e desfaz.
// <dir-do-vault> deve ser o vault inteiro (é dele que sai a identidade dos profissionais); --unidade/--mes escolhem
// o que gravar. Idempotente: arquivo é chaveado por `origem`; recarga apaga e reinsere os plantões dele.
// Nunca apaga apelido nem arquivo do banco que não tenha JSON (só avisa).

const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { randomUUID } = require('crypto');
const db = require('../models');
const {
  normalizaNome, nomeCanonico, assinaturaNome, nomeParecido, chaveProfissional, CATEGORIA_POR_CONSELHO, sobreposicoes,
} = require('../helper/escalaNormaliza');

const SIGLA = { hm: 'HMA', upa_cillos: 'UPA-CIL', pa_zanaga: 'UPA-ZAN', unacon: 'UNACON', upa_dona_rosa: 'UPA-DR' };
const AREA_POR_CONSELHO = { CRM: 'medica', CRO: 'medica', COREN: 'enfermagem' };

const q = (sql, replacements, transaction) => db.sequelize.query(sql, { replacements, transaction, logging: false });
const chaveStr = (k) => `${k.conselho}|${k.registro_numero}|${k.registro_uf}`;

function lerJsons(dir) {
  return fs.readdirSync(dir, { recursive: true })
    .filter((f) => f.endsWith('.escala.json'))
    .map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
}

function areaDoArquivo(arq, plantoes) {
  if (arq.area) return arq.area;
  const cont = {};
  plantoes.forEach((p) => { cont[p.conselho] = (cont[p.conselho] || 0) + 1; });
  const [maior] = Object.entries(cont).sort((a, b) => b[1] - a[1])[0] || [];
  return AREA_POR_CONSELHO[maior] || 'multiprofissional';
}

// Escala só com nome (PDF sem CRM): casa com quem já tem registro pelo nome normalizado e, senão,
// pela assinatura ("Jose H. Inamonico" = "JOSE HUGO INAMONICO") — só quando o candidato é único.
// Só os arquivos (não o banco): toda carga lê o vault inteiro, e CRM corrigido não pode herdar nome antigo.
function montarResolvedor(arquivos) {
  const porNome = new Map();
  const porAssinatura = new Map();
  const add = (nome, chave) => {
    [[porNome, nome], [porAssinatura, assinaturaNome(nome)]].forEach(([m, k]) => {
      if (!k) return;
      if (!m.has(k)) m.set(k, new Set());
      m.get(k).add(chave);
    });
  };
  arquivos.forEach(({ plantoes }) => plantoes.forEach((p) => {
    const k = chaveProfissional(p);
    if (p.nome && k.conselho !== 'SEM_REGISTRO') add(normalizaNome(p.nome), chaveStr(k));
  }));
  // 3º critério: grafia parecida (erro de digitação/OCR), também só com candidato único
  const cache = new Map();
  const parecido = (nome) => {
    if (!cache.has(nome)) {
      const chaves = new Set();
      porNome.forEach((ks, conhecido) => { if (nomeParecido(nome, conhecido)) ks.forEach((c) => chaves.add(c)); });
      cache.set(nome, chaves.size === 1 ? chaves : null);
    }
    return cache.get(nome);
  };
  return (p) => {
    const k = chaveProfissional(p);
    if (k.conselho !== 'SEM_REGISTRO') return k;
    const unico = (m, k) => (m.get(k)?.size === 1 ? m.get(k) : null);
    const achados = unico(porNome, normalizaNome(p.nome)) || unico(porAssinatura, assinaturaNome(p.nome))
      || parecido(p.nome);
    if (achados) {
      const [conselho, registro_numero, registro_uf] = [...achados][0].split('|');
      return { conselho, registro_numero, registro_uf };
    }
    return k;
  };
}

const selecionar = (arquivos, { unidade, mes } = {}) => arquivos.filter(({ arquivo: a }) => (
  (!unidade || a.unidade === unidade) && (!mes || a.competencia === mes)));

// compara duas fotos (origem -> linhas de plantão); linha repetida conta quantas vezes aparece
function compara(antes, depois) {
  return [...new Set([...antes.keys(), ...depois.keys()])].map((origem) => {
    const saldo = new Map();
    (antes.get(origem) || []).forEach((l) => saldo.set(l, (saldo.get(l) || 0) - 1));
    (depois.get(origem) || []).forEach((l) => saldo.set(l, (saldo.get(l) || 0) + 1));
    const v = [...saldo.values()];
    const entram = v.filter((n) => n > 0).reduce((a, n) => a + n, 0);
    const saem = v.filter((n) => n < 0).reduce((a, n) => a - n, 0);
    let situacao = entram || saem ? 'alterado' : 'igual';
    if (!antes.has(origem)) situacao = 'novo';
    return { origem, situacao, entram, saem };
  });
}

async function foto(unidadeIds, t) {
  const [linhas] = await q(
    `SELECT a.origem, p.inicio, p.fim, p.profissional_id, p.marcacao, p.vinculo, p.modalidade, p.setor_id
       FROM tb_escala_arquivos a LEFT JOIN tb_escala_plantoes p USING (arquivo_id) WHERE a.unidade_id IN (?)`,
    [unidadeIds], t,
  );
  const m = new Map();
  linhas.forEach(({ origem, ...l }) => {
    if (!m.has(origem)) m.set(origem, []);
    if (l.inicio) m.get(origem).push(JSON.stringify(l));
  });
  return m;
}

async function contagemOutras(unidadeIds, t) {
  const [l] = await q(
    'SELECT unidade_id, COUNT(*) n, BIT_XOR(CRC32(CONCAT_WS(\'|\', plantao_id, vinculo, marcacao))) x FROM tb_escala_plantoes WHERE unidade_id NOT IN (?) GROUP BY unidade_id ORDER BY unidade_id',
    [unidadeIds], t,
  );
  return JSON.stringify(l);
}

// parcial = carga filtrada: não renomeia profissional que já existe. Apelido só se acrescenta.
async function carregarProfissionais(arquivos, selecionados, resolver, parcial, t) {
  const porChave = new Map();
  arquivos.forEach(({ plantoes }) => plantoes.filter((p) => p.nome).forEach((p) => {
    const k = resolver(p);
    const s = chaveStr(k);
    if (!porChave.has(s)) porChave.set(s, { ...k, variantes: new Map() });
    const v = porChave.get(s).variantes;
    v.set(p.nome, (v.get(p.nome) || 0) + 1);
  }));

  const usadas = new Set(selecionados.flatMap(({ plantoes }) => plantoes.filter((p) => p.nome)
    .map((p) => chaveStr(resolver(p)))));
  [...porChave.keys()].filter((s) => !usadas.has(s)).forEach((s) => porChave.delete(s));

  for (const p of porChave.values()) {
    const nome = nomeCanonico(p.variantes);
    await q(
      `INSERT INTO tb_escala_profissionais (nome, nome_normalizado, conselho, registro_numero, registro_uf, categoria)
       VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE ${parcial ? 'nome = nome' : 'nome = VALUES(nome), nome_normalizado = VALUES(nome_normalizado)'}`,
      [nome, normalizaNome(nome), p.conselho, p.registro_numero, p.registro_uf, CATEGORIA_POR_CONSELHO[p.conselho] || null], t,
    );
  }
  const [linhas] = await q('SELECT profissional_id, conselho, registro_numero, registro_uf FROM tb_escala_profissionais', [], t);
  const ids = new Map(linhas.map((l) => [chaveStr(l), l.profissional_id]));

  const aliases = [];
  porChave.forEach((p, s) => p.variantes.forEach((_, bruto) => aliases.push([ids.get(s), bruto, normalizaNome(bruto)])));
  for (const a of aliases) {
    await q('INSERT IGNORE INTO tb_escala_profissional_alias (profissional_id, nome_bruto, nome_normalizado) VALUES (?, ?, ?)', a, t);
  }
  return ids;
}

async function setorId(unidadeId, nome, area, cache, t) {
  const k = `${unidadeId}|${nome}`;
  if (!cache.has(k)) {
    await q(
      'INSERT IGNORE INTO tb_escala_setores (unidade_id, nome, especialidade, area) VALUES (?, ?, ?, ?)',
      [unidadeId, nome, nome.toLowerCase(), area], t,
    );
    const [[r]] = await q('SELECT setor_id FROM tb_escala_setores WHERE unidade_id = ? AND nome = ?', [unidadeId, nome], t);
    cache.set(k, r.setor_id);
  }
  return cache.get(k);
}

async function carregarArquivo({ arquivo: a, plantoes }, unidades, ids, setores, resolver, t) {
  const unidadeId = unidades[SIGLA[a.unidade]];
  if (!unidadeId) throw new Error(`unidade sem sigla mapeada: ${a.unidade} (${a.origem})`);
  const area = areaDoArquivo(a, plantoes);
  const semRegistro = plantoes.some((p) => p.nome && resolver(p).conselho === 'SEM_REGISTRO');

    const [[existente]] = await q('SELECT arquivo_id FROM tb_escala_arquivos WHERE origem = ?', [a.origem], t);
    const arquivoId = existente ? existente.arquivo_id : randomUUID();
    if (existente) await q('DELETE FROM tb_escala_plantoes WHERE arquivo_id = ?', [arquivoId], t);
    await q(
      `REPLACE INTO tb_escala_arquivos (arquivo_id, unidade_id, competencia, assunto, origem, md_path, periodo_inicio,
         periodo_fim, metodo, status, qtd_plantoes, obs)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [arquivoId, unidadeId, a.competencia, a.assunto, a.origem, a.md_path || null, a.periodo_inicio, a.periodo_fim,
        a.metodo, semRegistro && a.status === 'ok' ? 'revisar' : a.status, plantoes.length, a.obs || null], t,
    );
    for (const p of plantoes) {
      const sid = await setorId(unidadeId, (p.setor || a.assunto || 'geral').slice(0, 150), area, setores, t);
      await q(
        `INSERT INTO tb_escala_plantoes (arquivo_id, unidade_id, setor_id, profissional_id, data, inicio, fim,
           modalidade, marcacao, vinculo, texto_bruto) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [arquivoId, unidadeId, sid, p.nome ? ids.get(chaveStr(resolver(p))) : null, p.data, p.inicio, p.fim,
          p.modalidade || 'plantao', p.marcacao || 'normal', p.vinculo || 'oss', (p.texto || '').slice(0, 500)], t,
      );
    }
}

async function main() {
  const args = process.argv.slice(2);
  const opcao = (n) => args.find((x) => x.startsWith(`--${n}=`))?.split('=')[1];
  const desconhecida = args.find((x) => x.startsWith('--') && !/^--(aplicar$|unidade=|mes=)/.test(x));
  const dir = args.find((x) => !x.startsWith('--'));
  if (!dir || desconhecida) throw new Error('uso: node src/db/carregaEscalas.js <dir-do-vault> [--unidade=u] [--mes=AAAA-MM] [--aplicar]');
  const filtro = { unidade: opcao('unidade'), mes: opcao('mes') };
  const aplicar = args.includes('--aplicar');
  const parcial = Boolean(filtro.unidade || filtro.mes);
  const arquivos = lerJsons(dir);
  const selecionados = selecionar(arquivos, filtro);
  if (!selecionados.length) throw new Error('nenhum .escala.json para o filtro pedido (rode extrai_escalas.py antes)');
  const [us] = await q('SELECT unidade_id, sigla FROM tb_unidades WHERE deleted_at IS NULL');
  const unidades = Object.fromEntries(us.map((u) => [u.sigla, u.unidade_id]));
  const unidadeIds = [...new Set(selecionados.map(({ arquivo: a }) => unidades[SIGLA[a.unidade]]))];
  const resolver = montarResolvedor(arquivos);

  const t = await db.sequelize.transaction();
  try {
    const antes = await foto(unidadeIds, t);
    const outras = await contagemOutras(unidadeIds, t);
    const origens = selecionados.map(({ arquivo: a }) => a.origem);
    const [ant] = await q(`SELECT DISTINCT p.profissional_id FROM tb_escala_plantoes p JOIN tb_escala_arquivos a USING (arquivo_id)
                           WHERE a.origem IN (?) AND p.profissional_id IS NOT NULL`, [origens], t);
    const anteriores = ant.map((x) => x.profissional_id);
    const ids = await carregarProfissionais(arquivos, selecionados, resolver, parcial, t);
    const setores = new Map();
    for (const arq of selecionados) await carregarArquivo(arq, unidades, ids, setores, resolver, t);
    const [regravados] = await q('SELECT arquivo_id FROM tb_escala_arquivos WHERE origem IN (?)', [origens], t);
    const carregados = regravados.map((x) => x.arquivo_id);
    // UPA-DR: ciclo 16→15 repetido no PDF do mês seguinte, às vezes revisado → vale o mais recente (por pessoa).
    // ponytail: só UPA-DR; HM/Cillos/Zanaga seguem no dedup exato abaixo — estender se aparecer versão revisada lá.
    const [arqsDr] = await q(`SELECT a.arquivo_id, a.unidade_id, a.assunto, a.competencia,
        DATE_FORMAT(a.periodo_inicio, '%Y-%m-%d') periodo_inicio, DATE_FORMAT(a.periodo_fim, '%Y-%m-%d') periodo_fim
      FROM tb_escala_arquivos a WHERE a.unidade_id = ? AND a.periodo_inicio IS NOT NULL`, [unidades['UPA-DR']], t);
    for (const s of sobreposicoes(arqsDr).filter((x) => carregados.includes(x.arquivo_id) || carregados.includes(x.novo_id))) {
      // por pessoa (decisão do usuário 2026-11-22): quem aparece no novo dentro do período é todo substituído
      // (célula em branco não vira linha, então não dá para ir dia a dia); quem sumiu da reemissão mantém o antigo.
      // Dia sem nenhuma linha no novo (scan cortado) também mantém o antigo.
      await q(`DELETE p FROM tb_escala_plantoes p
               WHERE p.arquivo_id = ? AND p.data BETWEEN ? AND ?
                 AND EXISTS (SELECT 1 FROM tb_escala_plantoes n WHERE n.arquivo_id = ? AND n.data BETWEEN ? AND ?
                             AND n.profissional_id <=> p.profissional_id)
                 AND EXISTS (SELECT 1 FROM tb_escala_plantoes d WHERE d.arquivo_id = ? AND d.data = p.data)`,
      [s.arquivo_id, s.inicio, s.fim, s.novo_id, s.inicio, s.fim, s.novo_id], t);
    }
    // escalas de ciclo 21→20 se sobrepõem entre meses: mantém um plantão por profissional+horário+unidade
    // (tb_escala_arquivos.qtd_plantoes segue contando o que veio no arquivo, antes da deduplicação)
    await q(`DELETE p2 FROM tb_escala_plantoes p1 JOIN tb_escala_plantoes p2
             ON p2.unidade_id = p1.unidade_id AND p2.profissional_id = p1.profissional_id
            AND p2.inicio = p1.inicio AND p2.fim = p1.fim AND p2.arquivo_id <> p1.arquivo_id AND p2.plantao_id > p1.plantao_id
             WHERE p1.arquivo_id IN (?) OR p2.arquivo_id IN (?)`, [carregados, carregados], t);
    // médico PMA = titular de posto da Prefeitura em alguma escala (RI+PMA ou PMA; quem só cobre não conta).
    // Plantão dele sem PMA marcado (cor sem legenda, "(CO)" sem cor) é posto PMA também — decidido pelo registro.
    await q(`UPDATE tb_escala_plantoes p
             JOIN (SELECT DISTINCT profissional_id, unidade_id FROM tb_escala_plantoes
                   WHERE vinculo = 'pma' AND marcacao IN ('normal', 'riscado') AND unidade_id IN (?)) pma
               ON pma.profissional_id = p.profissional_id AND pma.unidade_id = p.unidade_id
             SET p.vinculo = 'pma'
             WHERE p.vinculo = 'oss' AND p.marcacao IN ('normal', 'riscado', 'cobertura')
               AND p.profissional_id IN (SELECT profissional_id FROM (SELECT DISTINCT profissional_id FROM tb_escala_plantoes
                   WHERE arquivo_id IN (?) AND profissional_id IS NOT NULL) x)`, [unidadeIds, carregados], t);
    // SEM_REGISTRO que passou a casar com alguém com registro fica órfão (só quem estava nos arquivos regravados)
    if (anteriores.length) {
      await q(`DELETE pr FROM tb_escala_profissionais pr LEFT JOIN tb_escala_plantoes p USING (profissional_id)
               WHERE pr.conselho = 'SEM_REGISTRO' AND p.plantao_id IS NULL AND pr.profissional_id IN (?)`, [anteriores], t);
    }
    if (await contagemOutras(unidadeIds, t) !== outras) throw new Error('a carga mexeria em outra unidade: desfeita');
    relatorio(compara(antes, await foto(unidadeIds, t)), selecionados, arquivos, filtro);
    if (aplicar) {
      await t.commit();
      console.log('GRAVADO');
    } else {
      await t.rollback();
      console.log('SIMULAÇÃO: nada gravado (use --aplicar)');
    }
  } catch (e) {
    await t.rollback();
    throw e;
  }
}

function relatorio(diff, selecionados, arquivos, filtro) {
  const lidos = new Set(selecionados.map(({ arquivo: a }) => a.origem));
  const comJson = new Set(arquivos.map(({ arquivo: a }) => a.origem));
  const mudou = diff.filter((d) => d.situacao !== 'igual');
  const soma = (campo) => diff.reduce((s, d) => s + d[campo], 0);
  const conta = (sit) => diff.filter((d) => lidos.has(d.origem) && d.situacao === sit).length;
  console.log(`arquivos lidos: ${lidos.size} (novos ${conta('novo')}, alterados ${conta('alterado')}, iguais ${conta('igual')})`);
  console.log(`plantões: entram ${soma('entram')}, saem ${soma('saem')}`);
  mudou.slice(0, 40).forEach((d) => console.log(`  ${d.situacao.padEnd(8)} +${d.entram} -${d.saem}  ${d.origem}`));
  if (mudou.length > 40) console.log(`  ... e mais ${mudou.length - 40}`);
  // só no escopo sem --mes dá para saber quais arquivos do banco não têm JSON (o banco não é filtrado por mês aqui)
  const semJson = diff.filter((d) => !comJson.has(d.origem)).length;
  if (semJson && !filtro.mes) console.log(`aviso: ${semJson} arquivo(s) do banco sem .escala.json no vault (mantidos)`);
}

function selfCheck() {
  const arq = (unidade, competencia) => ({ arquivo: { unidade, competencia } });
  const todos = [arq('hm', '2026-05'), arq('unacon', '2026-05'), arq('unacon', '2026-07')];
  assert.strictEqual(selecionar(todos, { unidade: 'unacon', mes: '2026-05' }).length, 1);
  assert.strictEqual(selecionar(todos, {}).length, 3);
  const d = compara(new Map([['a', ['x', 'x']], ['b', ['y']]]), new Map([['a', ['x']], ['b', ['y']], ['c', ['z']]]));
  assert.deepStrictEqual(d.map((x) => [x.situacao, x.entram, x.saem]), [['alterado', 0, 1], ['igual', 0, 0], ['novo', 1, 0]]);
  console.log('OK');
}

if (process.argv.includes('--self-check')) selfCheck();
else main().then(() => db.sequelize.close()).catch((e) => { console.error(e.message || e); process.exit(1); });
