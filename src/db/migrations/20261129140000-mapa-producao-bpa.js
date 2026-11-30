'use strict';

// Mapa de produção: fonte 'bpa' = SIA só BPA consolidado (s_prd.PRD_ORG = 'BPA'), sem CID nem caráter.
module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.changeColumn('tb_mapa_producao', 'fonte', {
      type: Sequelize.ENUM('sia', 'sih', 'bpi', 'aih', 'bpa'), allowNull: false, defaultValue: 'sia',
    });
  },
  down: async (queryInterface, Sequelize) => {
    await queryInterface.changeColumn('tb_mapa_producao', 'fonte', {
      type: Sequelize.ENUM('sia', 'sih', 'bpi', 'aih'), allowNull: false, defaultValue: 'sia',
    });
  },
};
