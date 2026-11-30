'use strict';

// tb_leito.conferencia: setores com o mesmo rótulo formam uma conferência conjunta (leitos somados,
// informado = média dos indicadores ponderada pelos leitos). tb_mapa_producao.denominador: filtro que
// soma no denominador; com denominador, o apurado vira taxa = numerador ÷ denominador × 100.
module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.addColumn('tb_leito', 'conferencia', { type: Sequelize.STRING(60), allowNull: true, after: 'setor' });
    await queryInterface.addColumn('tb_mapa_producao', 'denominador', {
      type: Sequelize.TINYINT(1), allowNull: false, defaultValue: 0, after: 'deduz',
    });
  },
  down: async (queryInterface) => {
    await queryInterface.removeColumn('tb_mapa_producao', 'denominador');
    await queryInterface.removeColumn('tb_leito', 'conferencia');
  },
};
