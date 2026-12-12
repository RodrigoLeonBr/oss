---
name: api-design
description: Design RESTful APIs following best practices. Use when Designing new API endpoints, Restructuring existing APIs, or Planning API versioning strategy
---

## Workflow

1. Consultar `docs/ARQUITETURA_v2.md` para verificar endpoints já especificados (~50 endpoints REST)
2. Seguir padrão existente: `src/route/<recurso>Route.js` → `src/controllers/<Recurso>Controller.js`
3. Aplicar middlewares na ordem: `auth()` → `checkPermission(modulo, action)` → `auditar(tabela, operacao)` (em toda escrita) → controller
4. Definir request/response schemas com Joi em `src/validator/`
5. Usar UUIDs em URLs (nunca IDs sequenciais): `/api/contratos/:contrato_id`
6. Responder `res.status(...).json({ status: true, data, message })`; erro via `throw new ApiError(...)`
7. Registrar nova rota em `src/route/index.js`

## Examples

**Padrão de rotas OSS:**
```javascript
// src/route/contratoRoute.js
const router = require('express').Router();
const auth = require('../middlewares/auth');
const { checkPermission } = require('../middlewares/rbac');
const { auditar } = require('../middlewares/auditoria');
const ContratoController = require('../controllers/ContratoController');

const ctrl = new ContratoController();

router.get('/', auth(), checkPermission('contratos', 'view'), ctrl.listar);
router.get('/:id', auth(), checkPermission('contratos', 'view'), ctrl.buscarPorId);
router.post('/', auth(), checkPermission('contratos', 'insert'), auditar('tb_contratos', 'INSERT'), ctrl.criar);
router.put('/:id', auth(), checkPermission('contratos', 'update'), auditar('tb_contratos', 'UPDATE'), ctrl.atualizar);
router.post('/:id/aditivos', auth(), checkPermission('contratos', 'insert'), auditar('tb_aditivos', 'INSERT'), ctrl.adicionarAditivo);

module.exports = router;
```

**Resposta padronizada:**
```json
{
  "status": true,
  "data": { "contrato_id": "uuid-...", "numero_contrato": "SCMC 009/2023" },
  "message": "Contrato encontrado"
}
```

Erros: lançar `ApiError(httpStatus.X, msg)`; `middlewares/error.js` formata.

## Quality Bar

- Toda rota protegida com `auth()` (JWT obrigatório)
- RBAC definido: quais perfis acessam cada endpoint
- Validação Joi antes de processar request
- UUIDs em todos os parâmetros de URL e respostas
- Soft delete via `DELETE /recurso/:id` (marca `deleted_at`, não remove)
- Auditoria LGPD via middleware `auditar()` em toda escrita
- Respostas paginadas para listagens (offset/limit)

## Resource Strategy

- Manter validators como arquivos separados em `src/validator/` (reutilizáveis entre routes)
- Não criar helpers extras; usar `ApiError.js`
- Documentar endpoints em `docs/ARQUITETURA_v2.md` quando criados
