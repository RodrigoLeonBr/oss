'use strict';

// Mapa de produção: fonte 'bpi' (s_bpi, BPA individualizado: traz CID, caráter e paciente),
// filtro de caráter de atendimento (01 eletivo, 02 urgência) e vínculo com paciente oncológico
// (nome + nascimento com APAC 0304 do mesmo CNES).
module.exports = {
  up: async (queryInterface, Sequelize) => {
    await queryInterface.changeColumn('tb_mapa_producao', 'fonte', {
      type: Sequelize.ENUM('sia', 'sih', 'bpi'), allowNull: false, defaultValue: 'sia',
    });
    await queryInterface.addColumn('tb_mapa_producao', 'carater', {
      type: Sequelize.CHAR(2), allowNull: true, after: 'cid',
    });
    await queryInterface.addColumn('tb_mapa_producao', 'paciente_onco', {
      type: Sequelize.TINYINT(1), allowNull: false, defaultValue: 0, after: 'carater',
    });
  },
  down: async (queryInterface, Sequelize) => {
    await queryInterface.removeColumn('tb_mapa_producao', 'paciente_onco');
    await queryInterface.removeColumn('tb_mapa_producao', 'carater');
    await queryInterface.changeColumn('tb_mapa_producao', 'fonte', {
      type: Sequelize.ENUM('sia', 'sih'), allowNull: false, defaultValue: 'sia',
    });
  },
};
