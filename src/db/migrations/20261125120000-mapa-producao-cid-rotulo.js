'use strict';

// Mapa de produção: filtro por CID-10 principal, rótulo de composição e flag informativo
// (filtro que aparece na composição da ponte mas não entra no total registrado).
module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.addColumn('tb_mapa_producao', 'cid', {
      type: Sequelize.STRING(60), allowNull: true, after: 'cbo',
    });
    await queryInterface.addColumn('tb_mapa_producao', 'rotulo', {
      type: Sequelize.STRING(80), allowNull: true, after: 'cid',
    });
    await queryInterface.addColumn('tb_mapa_producao', 'informativo', {
      type: Sequelize.TINYINT(1), allowNull: false, defaultValue: 0, after: 'rotulo',
    });
  },
  down: async (queryInterface) => {
    await queryInterface.removeColumn('tb_mapa_producao', 'informativo');
    await queryInterface.removeColumn('tb_mapa_producao', 'rotulo');
    await queryInterface.removeColumn('tb_mapa_producao', 'cid');
  },
};
