'use strict';

// Mapa de produção: uti = 1 restringe fontes de AIH (sih/aih) às AIHs com diárias de UTI.
module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.addColumn('tb_mapa_producao', 'uti', {
      type: Sequelize.TINYINT(1), allowNull: false, defaultValue: 0, after: 'deduz',
    });
  },
  down: async (queryInterface) => {
    await queryInterface.removeColumn('tb_mapa_producao', 'uti');
  },
};
