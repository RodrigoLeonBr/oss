'use strict';

const { randomUUID } = require('crypto');

// Banco local da produção SUS (cópia agregada do banco `producao`, sem dado pessoal).
// Spec: docs/superpowers/specs/2026-12-10-banco-producao-local-design.md
// - tb_producao_fato: grão procedimento + dimensões, por CNES × competência (realização) × movimento (apresentação).
// - tb_producao_carga: uma linha por importação de sistema (sia|sih) × movimento, com a conferência.
// - módulo RBAC 'producao_importacao' (Administração › Importar produção): só admin.
const PERFIS = [
  'admin', 'gestor_sms', 'auditora', 'conselheiro_cms',
  'contratada_scmc', 'contratada_indsh', 'central_regulacao', 'visualizador',
];

module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      CREATE TABLE tb_producao_carga (
        carga_id      CHAR(36)    NOT NULL DEFAULT (UUID()) PRIMARY KEY,
        sistema       ENUM('sia','sih') NOT NULL,
        movimento     CHAR(6)     NOT NULL,
        status        ENUM('ok','divergente','erro') NOT NULL,
        linhas_fato   INT         NOT NULL DEFAULT 0,
        conferencia   JSON        NOT NULL,
        iniciado_em   DATETIME    NOT NULL,
        concluido_em  DATETIME    NULL,
        usuario       VARCHAR(120) NULL,
        KEY ix_carga_ultima (sistema, movimento, concluido_em)
      ) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`);

    await queryInterface.sequelize.query(`
      CREATE TABLE tb_producao_fato (
        fato_id        BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
        carga_id       CHAR(36)   NOT NULL,
        cnes           CHAR(7)    NOT NULL,
        competencia    CHAR(6)    NOT NULL,
        movimento      CHAR(6)    NOT NULL,
        origem         ENUM('bpa_c','bpa_i','apac','aih','aih_pa') NOT NULL,
        org            CHAR(3)    NOT NULL DEFAULT '',
        procedimento   CHAR(10)   NOT NULL,
        principal      TINYINT(1) NOT NULL DEFAULT 0,
        cbo            CHAR(6)    NOT NULL DEFAULT '',
        cid            VARCHAR(4) NOT NULL DEFAULT '',
        cid3           CHAR(3) AS (LEFT(cid,3)) STORED,
        carater        CHAR(2)    NOT NULL DEFAULT '',
        especialidade  CHAR(2)    NOT NULL DEFAULT '',
        uti            TINYINT(1) NOT NULL DEFAULT 0,
        motivo_saida   CHAR(2)    NOT NULL DEFAULT '',
        paciente_onco  TINYINT(1) NOT NULL DEFAULT 0,
        qt_apresentada INT        NOT NULL DEFAULT 0,
        qt_aprovada    INT        NOT NULL DEFAULT 0,
        vl_apresentado DECIMAL(14,2) NOT NULL DEFAULT 0,
        vl_aprovado    DECIMAL(14,2) NOT NULL DEFAULT 0,
        dist_proc      INT        NOT NULL DEFAULT 0,
        dist_forma     INT        NOT NULL DEFAULT 0,
        dist_subgrupo  INT        NOT NULL DEFAULT 0,
        dist_grupo     INT        NOT NULL DEFAULT 0,
        diarias        INT        NOT NULL DEFAULT 0,
        diarias_uti    INT        NOT NULL DEFAULT 0,
        UNIQUE KEY uk_producao_fato (cnes, competencia, movimento, origem, org, procedimento, principal, cbo, cid,
                                     carater, especialidade, uti, motivo_saida, paciente_onco),
        KEY ix_fato_competencia (cnes, origem, competencia, procedimento),
        KEY ix_fato_movimento (cnes, origem, movimento, procedimento),
        KEY ix_fato_cid (cnes, competencia, cid3),
        CONSTRAINT fk_fato_carga FOREIGN KEY (carga_id) REFERENCES tb_producao_carga (carga_id)
      ) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci`);

    await queryInterface.bulkInsert('tb_permissoes_perfil', PERFIS.map((perfil) => ({
      perm_id: randomUUID(),
      perfil,
      modulo: 'producao_importacao',
      can_view: perfil === 'admin' ? 1 : 0,
      can_insert: perfil === 'admin' ? 1 : 0,
      can_update: perfil === 'admin' ? 1 : 0,
      can_delete: perfil === 'admin' ? 1 : 0,
      escopo: 'global',
    })));
  },

  async down(queryInterface) {
    await queryInterface.bulkDelete('tb_permissoes_perfil', { modulo: 'producao_importacao' });
    await queryInterface.dropTable('tb_producao_fato');
    await queryInterface.dropTable('tb_producao_carga');
  },
};
