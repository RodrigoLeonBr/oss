const express = require('express');
const ProducaoImportacaoController = require('../controllers/ProducaoImportacaoController');
const auth = require('../middlewares/auth');
const { checkPermission } = require('../middlewares/rbac');
const { auditar } = require('../middlewares/auditoria');

const router = express.Router();
const controller = new ProducaoImportacaoController();

// Módulo 'producao_importacao' (migração 20261210130000): só admin. Importa a produção SUS
// agregada (banco producao) para tb_producao_fato, por sistema × movimento.
router.get('/', auth(), checkPermission('producao_importacao', 'view'), controller.listar);
router.get('/verificar', auth(), checkPermission('producao_importacao', 'view'), controller.verificar);
router.post(
  '/importar',
  auth(),
  checkPermission('producao_importacao', 'insert'),
  auditar('tb_producao_carga', 'INSERT'),
  controller.importar,
);

module.exports = router;
