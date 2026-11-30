const Joi = require('joi');

const ID = () => Joi.string().pattern(/^[0-9A-Za-z]{8}-[0-9A-Za-z]{4}-[0-9A-Za-z]{4}-[0-9A-Za-z]{4}-[0-9A-Za-z]{12}$/);

const COMPRIMENTO = { grupo: 2, subgrupo: 4, forma: 6, procedimento: 10 };

const criarMapa = Joi.object({
  indicadorId: ID().required().messages({ 'any.required': 'indicadorId é obrigatório' }),
  fonte: Joi.string().valid('sia', 'sih', 'bpi', 'aih', 'bpa', 'apac', 'diarias').required(),
  tipoFiltro: Joi.string().valid('grupo', 'subgrupo', 'forma', 'procedimento').required(),
  valorFiltro: Joi.string().pattern(/^\d+$/).required()
    .messages({ 'string.pattern.base': 'valorFiltro deve conter apenas dígitos' }),
  cbo: Joi.string().pattern(/^\d{4}$|^\d{6}$/).optional().allow(null, '')
    .messages({ 'string.pattern.base': 'cbo deve ter 4 (família) ou 6 (ocupação) dígitos' }),
  cid: Joi.string().pattern(/^\s*[A-Za-z]\d{2}(\s*-\s*[A-Za-z]\d{2})?(\s*,\s*[A-Za-z]\d{2}(\s*-\s*[A-Za-z]\d{2})?)*\s*$/).max(60).optional().allow(null, '')
    .messages({ 'string.pattern.base': 'cid deve ser categorias CID-10 ou faixas, ex.: C00-C97,D00-D09' }),
  rotulo: Joi.string().trim().max(80).optional().allow(null, ''),
  informativo: Joi.boolean().optional(),
  deduz: Joi.boolean().optional(),
  denominador: Joi.boolean().optional(),
  uti: Joi.boolean().optional(),
  especialidade: Joi.string().pattern(/^\d{2}$/).optional().allow(null, ''),
  carater: Joi.string().valid('01', '02').optional().allow(null, ''),
  pacienteOnco: Joi.boolean().optional(),
}).custom((obj, helpers) => {
  const len = COMPRIMENTO[obj.tipoFiltro];
  if (len && obj.valorFiltro.length !== len) {
    return helpers.error('any.invalid');
  }
  return obj;
}).messages({ 'any.invalid': 'valorFiltro com comprimento incompatível com tipoFiltro' });

const atualizarMapa = Joi.object({
  fonte: Joi.string().valid('sia', 'sih', 'bpi', 'aih', 'bpa', 'apac', 'diarias').optional(),
  tipoFiltro: Joi.string().valid('grupo', 'subgrupo', 'forma', 'procedimento').optional(),
  valorFiltro: Joi.string().pattern(/^\d+$/).optional(),
  cbo: Joi.string().pattern(/^\d{4}$|^\d{6}$/).optional().allow(null, ''),
  cid: Joi.string().pattern(/^\s*[A-Za-z]\d{2}(\s*-\s*[A-Za-z]\d{2})?(\s*,\s*[A-Za-z]\d{2}(\s*-\s*[A-Za-z]\d{2})?)*\s*$/).max(60).optional().allow(null, '')
    .messages({ 'string.pattern.base': 'cid deve ser categorias CID-10 ou faixas, ex.: C00-C97,D00-D09' }),
  rotulo: Joi.string().trim().max(80).optional().allow(null, ''),
  informativo: Joi.boolean().optional(),
  deduz: Joi.boolean().optional(),
  denominador: Joi.boolean().optional(),
  uti: Joi.boolean().optional(),
  especialidade: Joi.string().pattern(/^\d{2}$/).optional().allow(null, ''),
  carater: Joi.string().valid('01', '02').optional().allow(null, ''),
  pacienteOnco: Joi.boolean().optional(),
  ativo: Joi.boolean().optional(),
}).min(1);

const listarMapa = Joi.object({
  indicadorId: ID().optional(),
  unidadeId: ID().optional(),
});

module.exports = { criarMapa, atualizarMapa, listarMapa };
