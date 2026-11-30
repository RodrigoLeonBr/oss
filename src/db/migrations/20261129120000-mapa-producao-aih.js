'use strict';

// Mapa de produção: fonte 'aih' = cabeçalho da AIH (s_aih.PROC_PRINCIPAL), conta 1 por AIH,
// sem ler o corpo (s_aih_pa). CID filtra s_aih.DIAG_PRINCIPAL.
module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.changeColumn('tb_mapa_producao', 'fonte', {
      type: Sequelize.ENUM('sia', 'sih', 'bpi', 'aih'), allowNull: false, defaultValue: 'sia',
    });
  },
  down: async (queryInterface, Sequelize) => {
    await queryInterface.changeColumn('tb_mapa_producao', 'fonte', {
      type: Sequelize.ENUM('sia', 'sih', 'bpi'), allowNull: false, defaultValue: 'sia',
    });
  },
};
