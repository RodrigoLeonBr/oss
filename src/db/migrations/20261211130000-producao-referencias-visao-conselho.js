'use strict';

// Fase 4 do banco local da produção (spec 2026-12-10-banco-producao-local-design.md):
// - referências copiadas do producao a cada importação: nomes de procedimento (SIGTAP), forma e CBO;
// - vw_producao_conselho: visão agregada para o Conselho de Saúde. Só procedimento × CNES × mês: sem CBO,
//   CID, caráter, motivo de saída, especialidade, UTI nem paciente onco. Contagem de 1 a 4 é suprimida
//   (NULL, suprimido = 1) para não permitir identificar paciente em célula pequena.
module.exports = {
  async up(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q(`CREATE TABLE tb_sigtap_procedimento (
      codigo CHAR(10) NOT NULL PRIMARY KEY, nome VARCHAR(255) NOT NULL
    ) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`);
    await q(`CREATE TABLE tb_sigtap_forma (
      forma CHAR(6) NOT NULL PRIMARY KEY, grupo CHAR(2) NOT NULL, subgrupo CHAR(4) NOT NULL, descricao VARCHAR(120) NOT NULL
    ) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`);
    await q(`CREATE TABLE tb_cbo (
      cbo CHAR(6) NOT NULL PRIMARY KEY, descricao VARCHAR(120) NOT NULL
    ) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`);
    await q(`CREATE VIEW vw_producao_conselho AS
      SELECT t.cnes, t.competencia, t.movimento, t.origem, t.procedimento,
             p.nome AS procedimento_nome, LEFT(t.procedimento, 4) AS subgrupo, fo.descricao AS forma_descricao,
             IF(t.suprimido, NULL, t.qt_apresentada) AS qt_apresentada,
             IF(t.suprimido, NULL, t.qt_aprovada) AS qt_aprovada,
             IF(t.suprimido, NULL, t.vl_apresentado) AS vl_apresentado,
             IF(t.suprimido, NULL, t.vl_aprovado) AS vl_aprovado,
             IF(t.suprimido, NULL, t.dist_proc) AS pacientes_ou_internacoes,
             t.suprimido
      FROM (SELECT cnes, competencia, movimento, origem, procedimento,
                   SUM(qt_apresentada) AS qt_apresentada, SUM(qt_aprovada) AS qt_aprovada,
                   SUM(vl_apresentado) AS vl_apresentado, SUM(vl_aprovado) AS vl_aprovado, SUM(dist_proc) AS dist_proc,
                   (SUM(qt_apresentada) BETWEEN 1 AND 4 OR SUM(dist_proc) BETWEEN 1 AND 4) AS suprimido
            FROM tb_producao_fato GROUP BY cnes, competencia, movimento, origem, procedimento) t
      LEFT JOIN tb_sigtap_procedimento p ON p.codigo = t.procedimento
      LEFT JOIN tb_sigtap_forma fo ON fo.forma = LEFT(t.procedimento, 6)`);
  },

  async down(queryInterface) {
    const q = (sql) => queryInterface.sequelize.query(sql);
    await q('DROP VIEW IF EXISTS vw_producao_conselho');
    await q('DROP TABLE IF EXISTS tb_cbo');
    await q('DROP TABLE IF EXISTS tb_sigtap_forma');
    await q('DROP TABLE IF EXISTS tb_sigtap_procedimento');
  },
};
