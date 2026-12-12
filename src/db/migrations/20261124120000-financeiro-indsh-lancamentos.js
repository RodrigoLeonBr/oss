// Detalhe financeiro da INDSH (517/2025): pagamento linha a linha, contas bancárias e conciliação mensal.
// O formulário da INDSH traz fornecedor/CNPJ/NF de cada pagamento e a conciliação bancária completa; as
// tabelas de execução (por rubrica) continuam sendo a soma dos lançamentos. Carga: carregaFinanceiroIndsh.js.

const CONTAS = ['custeio', 'investimento', 'provisao'];

module.exports = {
    async up(queryInterface, Sequelize) {
        const uuid = {
            type: Sequelize.CHAR(36),
            primaryKey: true,
            defaultValue: Sequelize.literal('(UUID())'),
        };
        const unidade = {
            type: Sequelize.CHAR(36),
            allowNull: false,
            references: { model: 'tb_unidades', key: 'unidade_id' },
            onDelete: 'CASCADE',
        };
        const conta = { type: Sequelize.ENUM(...CONTAS), allowNull: false };
        const mes = { type: Sequelize.DATEONLY, allowNull: false };
        const dinheiro = { type: Sequelize.DECIMAL(15, 2), allowNull: false, defaultValue: 0 };

        // Conta bancária por unidade; a troca de contas (INDSH, set/2026) entra com vigência.
        await queryInterface.createTable('tb_conta_bancaria', {
            conta_bancaria_id: uuid,
            unidade_id: unidade,
            conta,
            fonte_recurso: {
                type: Sequelize.ENUM('municipal', 'estadual', 'federal'),
                allowNull: false,
            },
            banco: Sequelize.STRING(10),
            agencia: Sequelize.STRING(20),
            numero: { type: Sequelize.STRING(30), allowNull: false },
            vigencia_ini: Sequelize.DATEONLY,
            vigencia_fim: Sequelize.DATEONLY,
        });
        await queryInterface.addIndex('tb_conta_bancaria', ['unidade_id', 'numero'], {
            unique: true,
            name: 'uk_conta_bancaria_numero',
        });

        // rubrica_id NULL = pagamento sem subcódigo (transferência entre contas)
        await queryInterface.createTable('tb_despesa_lancamento', {
            lancamento_id: uuid,
            unidade_id: unidade,
            conta,
            mes_referencia: mes,
            data_pagamento: Sequelize.DATEONLY,
            rubrica_id: {
                type: Sequelize.CHAR(36),
                references: { model: 'tb_rubricas', key: 'rubrica_id' },
                onDelete: 'SET NULL',
            },
            fornecedor: Sequelize.STRING(200),
            cnpj: Sequelize.STRING(20),
            documento: Sequelize.STRING(60),
            obs: Sequelize.STRING(200),
            valor: { type: Sequelize.DECIMAL(15, 2), allowNull: false },
            fonte: Sequelize.STRING(255),
        });
        await queryInterface.addIndex('tb_despesa_lancamento', ['unidade_id', 'conta', 'mes_referencia'], {
            name: 'idx_lanc_unidade_conta_mes',
        });
        await queryInterface.addIndex('tb_despesa_lancamento', ['cnpj'], { name: 'idx_lanc_cnpj' });

        // Conciliação bancária do mês (conta corrente + aplicação) e a conferência contra o detalhe:
        // despesa_detalhe = aba 2 com subcódigo; despesa_consolidada = aba 3; residuo = o que o extrato não explica.
        await queryInterface.createTable('tb_conciliacao_conta', {
            conciliacao_id: uuid,
            unidade_id: unidade,
            conta,
            mes_referencia: mes,
            saldo_ant_cc: dinheiro,
            saldo_ant_aplic: dinheiro,
            depositos: dinheiro,
            outras_entradas: dinheiro,
            devolucao_contas: dinheiro,
            rendimentos: dinheiro,
            despesas_aplicacao: dinheiro,
            pagamentos: dinheiro,
            despesas_bancarias: dinheiro,
            saldo_cc: dinheiro,
            saldo_aplic: dinheiro,
            despesa_detalhe: dinheiro,
            despesa_consolidada: dinheiro,
            residuo: dinheiro,
            fonte: Sequelize.STRING(255),
        });
        await queryInterface.addIndex('tb_conciliacao_conta', ['unidade_id', 'conta', 'mes_referencia'], {
            unique: true,
            name: 'uk_conciliacao_conta_mes',
        });
    },

    async down(queryInterface) {
        await queryInterface.dropTable('tb_conciliacao_conta');
        await queryInterface.dropTable('tb_despesa_lancamento');
        await queryInterface.dropTable('tb_conta_bancaria');
    },
};
