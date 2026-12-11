'use strict';

// Ponte por período longo (ano, todos os contratos): filtro por prefixo de procedimento + faixa de
// competência/movimento. Índice com o procedimento antes do período: ano caiu de 17,6 s para 0,9 s.
module.exports = {
  async up(queryInterface) {
    await queryInterface.addIndex('tb_producao_fato', ['cnes', 'origem', 'procedimento', 'competencia', 'movimento'], {
      name: 'ix_fato_proc',
    });
  },
  async down(queryInterface) {
    await queryInterface.removeIndex('tb_producao_fato', 'ix_fato_proc');
  },
};
