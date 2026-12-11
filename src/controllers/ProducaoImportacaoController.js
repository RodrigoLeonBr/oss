const httpStatus = require('http-status');
const S = require('../service/ProducaoImportacaoService');
const { importar } = require('../validator/ProducaoImportacaoValidator');
const ApiError = require('../helper/ApiError');
const logger = require('../config/logger');

class ProducaoImportacaoController {
  listar = async (req, res, next) => {
    try {
      const cargas = await S.listarCargas();
      return res.status(httpStatus.OK).json({ status: true, data: { desde: S.DESDE, cargas } });
    } catch (e) { logger.error(e); return next(e); }
  };

  verificar = async (req, res, next) => {
    try {
      const data = await S.verificar();
      return res.status(httpStatus.OK).json({ status: true, data });
    } catch (e) { logger.error(e); return next(e); }
  };

  importar = async (req, res, next) => {
    try {
      const { error, value } = importar.validate(req.body);
      if (error) return next(new ApiError(httpStatus.BAD_REQUEST, error.details[0].message));
      const usuario = req.user?.email || req.user?.nome || req.user?.usuario_id || null;
      const data = await S.importar({ ...value, usuario });
      const resumo = data.map((r) => `${r.sistema.toUpperCase()} ${r.status} (${r.linhasFato} linhas)`).join(' · ');
      return res.status(httpStatus.CREATED).json({ status: true, message: `Movimento ${value.movimento}: ${resumo}`, data });
    } catch (e) { logger.error(e); return next(e); }
  };
}

module.exports = ProducaoImportacaoController;
