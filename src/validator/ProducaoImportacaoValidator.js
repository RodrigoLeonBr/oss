const Joi = require('joi');

const importar = Joi.object({
  movimento: Joi.string().pattern(/^\d{6}$/).required().messages({ 'string.pattern.base': 'movimento deve ser AAAAMM' }),
  sistemas: Joi.array().items(Joi.string().valid('sia', 'sih')).min(1).unique().required(),
});

module.exports = { importar };
