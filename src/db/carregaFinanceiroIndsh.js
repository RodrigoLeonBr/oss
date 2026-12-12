// Carrega os <stem>.indsh.json (extraiFinanceiroIndsh.py) do contrato INDSH 517/2025 (UPA-ZAN).
// Uso: node src/db/carregaFinanceiroIndsh.js [--dry-run] <json>...      (todos os meses e contas que quiser)
//      node src/db/carregaFinanceiroIndsh.js --self-check
// Grava: tb_conta_bancaria, tb_despesa_lancamento (linha a linha), tb_execucao_financeira (soma por rubrica + receitas),
// tb_movimentacao_conta, tb_saldo_conta e tb_conciliacao_conta. Idempotente por (conta, mês).
// Despesa vem da aba 2 (detalhe); a aba 3 e o extrato só conferem: a diferença vai para tb_conciliacao_conta.residuo,
// não bloqueia a carga. Bloqueia: subcódigo fora do plano, pagamento sem subcódigo que não seja transferência,
// conta estadual/federal com movimento (o enum de conta ainda não distingue fonte), conta repetida no mês, mês fechado.

/* eslint-disable no-restricted-syntax, no-await-in-loop -- script CLI: escrita sequencial na transação */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assert = require('assert');
const db = require('../models');
const { codDespesa } = require('./carregaFinanceiro');

const cent = (v) => {
    return Math.round(v * 100);
};
const reais = (c) => {
    return c / 100;
};
const soma = (xs, f) => {
    return xs.reduce((s, x) => {
        return s + cent(f(x));
    }, 0);
};

// Transforma um .indsh.json no que será gravado, sem tocar no banco.
function planeja(d) {
    const c = { ...d.conciliacao };
    // resumo da aba 1 zerado com a lista da 1.1 preenchida: vale a lista
    ['depositos', 'devolucao_contas', 'outras_entradas'].forEach((k) => {
        c[k] = c[k] || (d.entradas && d.entradas[k]) || 0;
    });
    const comCod = d.lancamentos.filter((l) => {
        return l.subcodigo;
    });
    const semCod = d.lancamentos.filter((l) => {
        return !l.subcodigo;
    });
    // sem subcódigo: transferência para outra conta da INDSH (vira movimentação) ou saída sem rubrica (só lançamento + aviso)
    const ehTransf = (l) => {
        return /INDSH|N D S H|PROVIS|TRANSFER[EÊ]NCIA MESMA/i.test(`${l.descricao} ${l.fornecedor}`);
    };
    const transf = semCod.filter(ehTransf);
    const semRubrica = semCod.filter((l) => {
        return !ehTransf(l);
    });
    const vazia =
        !d.lancamentos.length &&
        ['saldo_total', 'saldo_ant_cc', 'saldo_ant_aplic', 'rendimentos', 'pagamentos'].every((k) => {
            return !cent(c[k]);
        });
    if (d.fonte_recurso !== 'municipal') {
        if (!vazia) {
            throw new Error(
                `${d.arquivo}: conta ${d.fonte_recurso} com movimento — o modelo ainda não separa a fonte do recurso`,
            );
        }
    }
    const exec = new Map();
    comCod.forEach((l) => {
        const { codigo } = codDespesa(l.subcodigo);
        exec.set(codigo, (exec.get(codigo) || 0) + cent(l.valor));
    });
    const custeio = d.conta === 'custeio';
    const repasseJson = soma(d.repasses, (r) => {
        return r.valor;
    });
    const repasse = custeio ? cent(c.depositos) || repasseJson : 0;
    const outras = custeio ? cent(c.outras_entradas) : 0;
    const entradaTransf = custeio
        ? cent(c.devolucao_contas)
        : cent(c.depositos) + cent(c.outras_entradas) + cent(c.devolucao_contas);
    const saidaTransf = soma(transf, (l) => {
        return l.valor;
    });
    const saidaSemRubrica = soma(semRubrica, (l) => {
        return l.valor;
    });
    const despDet = soma(comCod, (l) => {
        return l.valor;
    });
    const despCons = Object.entries(d.subcodigos).reduce((s, [k, v]) => {
        return k.endsWith('.0') ? s : s + cent(v);
    }, 0);
    const ant = cent(c.saldo_ant_cc) + cent(c.saldo_ant_aplic);
    const saldo = cent(c.saldo_total);
    const residuo =
        saldo -
        (ant +
            repasse +
            cent(c.rendimentos) +
            outras +
            entradaTransf -
            saidaTransf -
            saidaSemRubrica -
            despDet -
            cent(c.despesas_aplicacao));
    const avisos = [...d.avisos];
    if (cent(c.saldo_cc) + cent(c.saldo_aplic) !== saldo) {
        avisos.push(`saldo cc + aplicação (${c.saldo_cc} + ${c.saldo_aplic}) ≠ saldo total ${c.saldo_total}`);
    }
    if (despDet !== despCons) {
        avisos.push(`detalhe (aba 2) ${reais(despDet)} ≠ consolidado (aba 3) ${reais(despCons)}`);
    }
    if (saidaSemRubrica) {
        avisos.push(`${semRubrica.length} pagamento(s) sem subcódigo, R$ ${reais(saidaSemRubrica)}: ver tb_despesa_lancamento (rubrica nula)`);
    }
    const movs = [];
    if (entradaTransf) {
        movs.push({
            descricao: 'Entrada de transferência (origem a confirmar)',
            valor: entradaTransf,
        });
    }
    if (saidaTransf) {
        movs.push({ descricao: 'Transferência mesma titularidade (saída)', valor: -saidaTransf });
    }
    return {
        arquivo: d.arquivo,
        mes: d.mes,
        conta: d.conta,
        fonte_recurso: d.fonte_recurso,
        banco: d.banco,
        agencia: d.agencia,
        numero: d.numero,
        vazia,
        lancamentos: d.lancamentos,
        exec,
        receitas: { 'R01.01': repasse, 'R02.01': cent(c.rendimentos), 'R03.01': outras },
        movs,
        ant,
        saldo,
        conc: { ...c, despDet, despCons, residuo },
        residuo,
        avisos,
    };
}

const mesAnterior = (mes) => {
    const [a, m] = mes.split('-').map(Number);
    return m === 1 ? `${a - 1}-12-01` : `${a}-${String(m - 1).padStart(2, '0')}-01`;
};

// Plano de contas do 517: cópia do plano do 009/2023 (mesmo modelo de demonstrativo) + R03 para devoluções.
async function garantePlano(q, contratoId, t) {
    const [[{ n }]] = await q('SELECT COUNT(*) AS n FROM tb_rubricas WHERE contrato_id = ?', [contratoId], t);
    if (!Number(n)) {
        const [base] = await q(
            `SELECT r.*, p.codigo AS pai_codigo FROM tb_rubricas r
               JOIN tb_contratos c ON c.contrato_id = r.contrato_id AND c.numero = '009/2023'
               LEFT JOIN tb_rubricas p ON p.rubrica_id = r.rubrica_pai_id
              WHERE r.ativo = 1 AND r.codigo NOT LIKE 'H-%'`,
            [],
            t,
        );
        const id = new Map(
            base.map((r) => {
                return [r.codigo, crypto.randomUUID()];
            }),
        );
        for (const r of base.sort((a, b) => {
            return (a.nivel === 'grupo' ? 0 : 1) - (b.nivel === 'grupo' ? 0 : 1);
        })) {
            await q(
                `INSERT INTO tb_rubricas (rubrica_id, contrato_id, rubrica_pai_id, codigo, nome, nivel, natureza, grupo_financeiro_id)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                    id.get(r.codigo),
                    contratoId,
                    r.pai_codigo ? id.get(r.pai_codigo) : null,
                    r.codigo,
                    r.nome,
                    r.nivel,
                    r.natureza,
                    r.grupo_financeiro_id,
                ],
                t,
            );
        }
    }
    const [[achou]] = [await q("SELECT 1 FROM tb_rubricas WHERE contrato_id = ? AND codigo = 'R03'", [contratoId], t)];
    if (!achou.length) {
        const pai = crypto.randomUUID();
        await q(
            `INSERT INTO tb_rubricas (rubrica_id, contrato_id, codigo, nome, nivel, natureza) VALUES (?, ?, 'R03', 'OUTRAS RECEITAS', 'grupo', 'receita')`,
            [pai, contratoId],
            t,
        );
        await q(
            `INSERT INTO tb_rubricas (rubrica_id, contrato_id, rubrica_pai_id, codigo, nome, nivel, natureza)
             VALUES (?, ?, ?, 'R03.01', 'Devoluções e outras receitas', 'categoria', 'receita')`,
            [crypto.randomUUID(), contratoId, pai],
            t,
        );
    }
    const [rubricas] = await q(
        'SELECT codigo, rubrica_id FROM tb_rubricas WHERE contrato_id = ?',
        [contratoId],
        t,
    );
    return Object.fromEntries(
        rubricas.map((r) => {
            return [r.codigo, r.rubrica_id];
        }),
    );
}

const DRY_RUN = Symbol('dry-run');

async function carregar(arquivos, { dryRun = false } = {}) {
    const q = (sql, replacements, transaction) => {
        return db.sequelize.query(sql, { replacements, transaction, logging: false });
    };
    const planos = arquivos
        .map((a) => {
            return planeja(typeof a === 'string' ? JSON.parse(fs.readFileSync(a, 'utf8')) : a);
        })
        .sort((a, b) => {
            return a.mes.localeCompare(b.mes) || a.conta.localeCompare(b.conta);
        });
    const vistos = new Set();
    planos
        .filter((p) => {
            return p.fonte_recurso === 'municipal';
        })
        .forEach((p) => {
            const k = `${p.mes}|${p.conta}`;
            if (vistos.has(k)) {
                throw new Error(`conta ${p.conta} de ${p.mes} aparece em mais de um arquivo`);
            }
            vistos.add(k);
        });

    const [[contrato]] = await q("SELECT contrato_id FROM tb_contratos WHERE numero = '517/2025'");
    const [[unidade]] = await q('SELECT unidade_id FROM tb_unidades WHERE contrato_id = ?', [
        contrato.contrato_id,
    ]);
    const meses = [
        ...new Set(
            planos.map((p) => {
                return p.mes;
            }),
        ),
    ];
    const [fechados] = await q(
        "SELECT DATE_FORMAT(mes_referencia, '%Y-%m-%d') AS mes FROM tb_fechamento_financeiro WHERE contrato_id = ? AND mes_referencia IN (?)",
        [contrato.contrato_id, meses],
    );
    if (fechados.length) {
        throw new Error(
            `mês fechado: ${fechados
                .map((f) => {
                    return f.mes;
                })
                .join(', ')} — reabra antes de importar`,
        );
    }

    const resumo = { dryRun, contas: [], totais: {} };
    await db.sequelize
        .transaction(async (t) => {
            const idRubrica = await garantePlano(q, contrato.contrato_id, t);
            const faltam = new Set();
            planos.forEach((p) => {
                [...p.exec.keys(), ...Object.keys(p.receitas)].forEach((cod) => {
                    if (!idRubrica[cod]) {
                        faltam.add(cod);
                    }
                });
            });
            if (faltam.size) {
                throw new Error(`subcódigos fora do plano de contas: ${[...faltam].join(', ')}`);
            }
            const tot = { lancamentos: 0, execucao: 0, movimentacoes: 0 };
            for (const p of planos.filter((x) => {
                return x.fonte_recurso === 'municipal';
            })) {
                const fonte = p.arquivo.slice(0, 255);
                const onde = [unidade.unidade_id, p.conta, p.mes];
                for (const tb of [
                    'tb_despesa_lancamento',
                    'tb_execucao_financeira',
                    'tb_movimentacao_conta',
                    'tb_saldo_conta',
                    'tb_conciliacao_conta',
                ]) {
                    await q(
                        `DELETE FROM ${tb} WHERE unidade_id = ? AND conta = ? AND mes_referencia = ?`,
                        onde,
                        t,
                    );
                }
                for (const l of p.lancamentos) {
                    await q(
                        `INSERT INTO tb_despesa_lancamento (unidade_id, conta, mes_referencia, data_pagamento, rubrica_id,
                           fornecedor, cnpj, documento, obs, valor, fonte) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                        [
                            ...onde,
                            l.data,
                            l.subcodigo ? idRubrica[codDespesa(l.subcodigo).codigo] : null,
                            l.fornecedor.slice(0, 200),
                            l.cnpj.slice(0, 20),
                            l.documento.slice(0, 60),
                            l.obs.slice(0, 200),
                            l.valor,
                            `${fonte} L${l.linha}`.slice(0, 255),
                        ],
                        t,
                    );
                }
                const exec = [
                    ...[...p.exec].map(([cod, v]) => {
                        return [cod, v];
                    }),
                    ...Object.entries(p.receitas),
                ].filter(([, v]) => {
                    return v;
                });
                for (const [cod, v] of exec) {
                    await q(
                        `INSERT INTO tb_execucao_financeira (rubrica_id, unidade_id, conta, mes_referencia, valor_realizado,
                           status_aprovacao, fonte) VALUES (?, ?, ?, ?, ?, 'aprovado', ?)`,
                        [idRubrica[cod], ...onde, reais(v), fonte],
                        t,
                    );
                }
                for (const m of p.movs) {
                    await q(
                        `INSERT INTO tb_movimentacao_conta (unidade_id, conta, mes_referencia, tipo, descricao, valor, fonte)
                         VALUES (?, ?, ?, 'transferencia', ?, ?, ?)`,
                        [...onde, m.descricao, reais(m.valor), fonte],
                        t,
                    );
                }
                await q(
                    'INSERT INTO tb_saldo_conta (unidade_id, conta, mes_referencia, saldo, fonte) VALUES (?, ?, ?, ?, ?)',
                    [...onde, reais(p.saldo), fonte],
                    t,
                );
                // saldo inicial: grava no mês anterior só se ainda não houver (não sobrescreve carga anterior)
                const [prevRows] = await q(
                    'SELECT saldo FROM tb_saldo_conta WHERE unidade_id = ? AND conta = ? AND mes_referencia = ?',
                    [unidade.unidade_id, p.conta, mesAnterior(p.mes)],
                    t,
                );
                const prev = prevRows[0] || {};
                if (prev.saldo == null) {
                    await q(
                        'INSERT INTO tb_saldo_conta (unidade_id, conta, mes_referencia, saldo, fonte) VALUES (?, ?, ?, ?, ?)',
                        [
                            unidade.unidade_id,
                            p.conta,
                            mesAnterior(p.mes),
                            reais(p.ant),
                            `${fonte} saldo inicial`,
                        ],
                        t,
                    );
                } else if (cent(Number(prev.saldo)) !== p.ant) {
                    p.avisos.push(`saldo anterior ${reais(p.ant)} ≠ saldo final do mês anterior ${prev.saldo}`);
                }
                const c = p.conc;
                await q(
                    `INSERT INTO tb_conciliacao_conta (unidade_id, conta, mes_referencia, saldo_ant_cc, saldo_ant_aplic, depositos,
                       outras_entradas, devolucao_contas, rendimentos, despesas_aplicacao, pagamentos, despesas_bancarias, saldo_cc,
                       saldo_aplic, despesa_detalhe, despesa_consolidada, residuo, fonte) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                    [
                        ...onde,
                        c.saldo_ant_cc,
                        c.saldo_ant_aplic,
                        c.depositos,
                        c.outras_entradas,
                        c.devolucao_contas,
                        c.rendimentos,
                        c.despesas_aplicacao,
                        c.pagamentos,
                        c.despesas_bancarias,
                        c.saldo_cc,
                        c.saldo_aplic,
                        reais(c.despDet),
                        reais(c.despCons),
                        reais(c.residuo),
                        fonte,
                    ],
                    t,
                );
                tot.lancamentos += p.lancamentos.length;
                tot.execucao += exec.length;
                tot.movimentacoes += p.movs.length;
                resumo.contas.push({
                    mes: p.mes,
                    conta: p.conta,
                    lancamentos: p.lancamentos.length,
                    despesaDetalhe: reais(c.despDet),
                    saldo: reais(p.saldo),
                    residuo: reais(p.residuo),
                    avisos: p.avisos,
                });
            }
            // contas bancárias (inclui estadual/federal zeradas)
            for (const p of planos) {
                await q(
                    `INSERT INTO tb_conta_bancaria (unidade_id, conta, fonte_recurso, banco, agencia, numero)
                     VALUES (?, ?, ?, ?, ?, ?)
                     ON DUPLICATE KEY UPDATE conta = VALUES(conta), fonte_recurso = VALUES(fonte_recurso),
                       banco = VALUES(banco), agencia = VALUES(agencia)`,
                    [unidade.unidade_id, p.conta, p.fonte_recurso, p.banco, p.agencia, p.numero],
                    t,
                );
            }
            resumo.totais = tot;
            if (dryRun) {
                throw DRY_RUN;
            }
        })
        .catch((e) => {
            if (e !== DRY_RUN) {
                throw e;
            }
        });
    return resumo;
}

function selfCheck() {
    const base = {
        arquivo: 't.xlsx',
        mes: '2026-01-01',
        fonte_recurso: 'municipal',
        conta: 'custeio',
        banco: '1',
        agencia: 'x',
        numero: '1',
        repasses: [{ valor: 100 }],
        subcodigos: { '1.0': 30, '1.17': 30 },
        avisos: [],
        conciliacao: {
            saldo_ant_cc: 10, saldo_ant_aplic: 0, depositos: 0, devolucao_contas: 0, pagamentos: 30,
            cheque_nao_apresentado: 0, despesas_bancarias: 0, outras_entradas: 0, aplicacao: 0, resgate: 0,
            rendimentos: 5, despesas_aplicacao: 1, estorno: 0, saldo_cc: 54, saldo_aplic: 0, saldo_total: 54,
        },
        lancamentos: [
            { linha: 9, subcodigo: '1.17', valor: 30, descricao: 'FOPAG', fornecedor: 'X', cnpj: '', documento: '', obs: '' },
        ],
    };
    // 10 + 100 repasse (1.2, depositos = 0) + 5 rendimentos - 30 detalhe - 1 aplicação = 84 ≠ 54 -> resíduo -30 não: 84 vs 54
    const p = planeja(base);
    assert.strictEqual(p.exec.get('01.17'), 3000);
    assert.strictEqual(p.receitas['R01.01'], 10000);
    assert.strictEqual(p.residuo, 5400 - 8400);
    base.conciliacao.saldo_total = 84;
    base.conciliacao.saldo_cc = 84;
    assert.strictEqual(planeja(base).residuo, 0);
    // transferência (sem subcódigo) sai como movimentação negativa e não entra na despesa
    const t = planeja({
        ...base,
        lancamentos: [
            ...base.lancamentos,
            { linha: 10, subcodigo: null, valor: 20, descricao: 'TRANSFERENCIA MESMA TITULARIDADE', fornecedor: '', cnpj: '', documento: '', obs: '' },
        ],
        conciliacao: { ...base.conciliacao, saldo_total: 64, saldo_cc: 64 },
    });
    assert.strictEqual(t.movs[0].valor, -2000);
    assert.strictEqual(t.residuo, 0);
    const sr = planeja({
        ...base,
        lancamentos: [{ ...base.lancamentos[0], subcodigo: null, descricao: 'BLOQUEIO JUDICIAL' }],
    });
    assert.ok(sr.avisos.some((x) => {
        return /sem subcódigo/.test(x);
    }));
    assert.strictEqual(sr.movs.length, 0);
    assert.throws(() => {
        return planeja({ ...base, fonte_recurso: 'estadual' });
    }, /estadual/);
    console.log('OK');
}

if (require.main === module) {
    const args = process.argv.slice(2);
    if (args[0] === '--self-check') {
        selfCheck();
    } else {
        const dryRun = args.includes('--dry-run');
        const arqs = args
            .filter((a) => {
                return a !== '--dry-run';
            })
            .map((a) => {
                return path.resolve(a);
            });
        if (!arqs.length) {
            console.error('uso: node src/db/carregaFinanceiroIndsh.js [--dry-run] <arquivo.indsh.json>...');
            process.exitCode = 1;
        } else {
            carregar(arqs, { dryRun })
                .then((r) => {
                    console.log(
                        `${r.dryRun ? '[dry-run] ' : ''}${r.totais.lancamentos} lançamentos, ${r.totais.execucao} valores de rubrica, ${r.totais.movimentacoes} movimentações`,
                    );
                    r.contas.forEach((c) => {
                        console.log(
                            `  ${c.mes.slice(0, 7)} ${c.conta.padEnd(12)} ${String(c.lancamentos).padStart(3)} lanç.  despesa ${c.despesaDetalhe}  saldo ${c.saldo}  resíduo ${c.residuo}`,
                        );
                        c.avisos.forEach((a) => {
                            return console.log(`      aviso: ${a}`);
                        });
                    });
                })
                .catch((e) => {
                    console.error(e.message);
                    process.exitCode = 1;
                })
                .finally(() => {
                    return db.sequelize.close();
                });
        }
    }
}

module.exports = { carregar, planeja };
