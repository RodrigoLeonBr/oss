'use strict';

// Mapa de produção: fonte 'apac' = nº de APACs distintas (pacientes) por competência no SIA
// (s_prd, PRD_ORG = 'APA'): COUNT(DISTINCT competência, PRD_APANUM).
module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.changeColumn('tb_mapa_producao', 'fonte', {
      type: Sequelize.ENUM('sia', 'sih', 'bpi', 'aih', 'bpa', 'apac'), allowNull: false, defaultValue: 'sia',
    });
  },
  down: async (queryInterface, Sequelize) => {
    await queryInterface.changeColumn('tb_mapa_producao', 'fonte', {
      type: Sequelize.ENUM('sia', 'sih', 'bpi', 'aih', 'bpa'), allowNull: false, defaultValue: 'sia',
    });
  },
};
