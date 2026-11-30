'use strict';

// Mapa de produção: filtro que deduz do total (ex.: subgrupo 0409 − postectomia).
// Aparece na composição com valor negativo.
module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.addColumn('tb_mapa_producao', 'deduz', {
      type: Sequelize.TINYINT(1), allowNull: false, defaultValue: 0, after: 'informativo',
    });
  },
  down: async (queryInterface) => {
    await queryInterface.removeColumn('tb_mapa_producao', 'deduz');
  },
};
