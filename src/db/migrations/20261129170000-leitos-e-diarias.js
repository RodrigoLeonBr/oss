'use strict';

// Leitos por setor (para taxa de ocupação) e fonte 'diarias' no mapa de produção:
// pacientes-dia do cabeçalho da AIH (s_aih.DIARIAS = enfermaria; DIARIAS_UTI com uti = 1),
// filtrável pela especialidade do leito SIH (01 cirúrgico, 02 obstétrico, 03 clínico, 07 pediátrico...).
module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.createTable('tb_leito', {
      leito_id: { type: Sequelize.CHAR(36), primaryKey: true, defaultValue: Sequelize.literal('(UUID())') },
      unidade_id: {
        type: Sequelize.CHAR(36), allowNull: false, references: { model: 'tb_unidades', key: 'unidade_id' },
      },
      indicador_id: {
        type: Sequelize.CHAR(36), allowNull: true, references: { model: 'tb_indicadores', key: 'indicador_id' },
      },
      setor: { type: Sequelize.STRING(80), allowNull: false },
      quantidade: { type: Sequelize.INTEGER, allowNull: false },
      vigencia_inicio: { type: Sequelize.DATEONLY, allowNull: false },
      vigencia_fim: { type: Sequelize.DATEONLY, allowNull: true },
      origem: { type: Sequelize.STRING(255), allowNull: true },
      observacao: { type: Sequelize.TEXT, allowNull: true },
      ativo: { type: Sequelize.TINYINT(1), allowNull: false, defaultValue: 1 },
      criado_em: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
      atualizado_em: { type: Sequelize.DATE, allowNull: false, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
    });
    await queryInterface.addIndex('tb_leito', ['indicador_id']);
    await queryInterface.changeColumn('tb_mapa_producao', 'fonte', {
      type: Sequelize.ENUM('sia', 'sih', 'bpi', 'aih', 'bpa', 'apac', 'diarias'), allowNull: false, defaultValue: 'sia',
    });
    await queryInterface.addColumn('tb_mapa_producao', 'especialidade', {
      type: Sequelize.CHAR(2), allowNull: true, after: 'uti',
    });
  },
  down: async (queryInterface, Sequelize) => {
    await queryInterface.removeColumn('tb_mapa_producao', 'especialidade');
    await queryInterface.changeColumn('tb_mapa_producao', 'fonte', {
      type: Sequelize.ENUM('sia', 'sih', 'bpi', 'aih', 'bpa', 'apac'), allowNull: false, defaultValue: 'sia',
    });
    await queryInterface.dropTable('tb_leito');
  },
};
