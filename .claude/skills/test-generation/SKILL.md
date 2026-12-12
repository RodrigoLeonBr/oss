---
name: test-generation
description: Generate comprehensive test cases for code. Use when Writing tests for new functionality, Adding tests for bug fixes (regression tests), or Improving test coverage for existing code
---

## Workflow

1. Identificar a função/endpoint a testar
2. Listar comportamentos: happy path, edge cases, erros
3. Mockar dependências externas (Sequelize models, Redis, Email)
4. Escrever testes com dados reais do PRD quando possível
5. Rodar: `npx mocha specs/<pasta>/<arquivo>.spec.js --exit`
6. Confirmar que testes são determinísticos e isolados

## Examples

**Teste de cálculo de desconto (service):**
```javascript
const { calcularFaixaProducao, calcularStatusCumprimento } = require('../src/service/AcompanhamentoService');

describe('AcompanhamentoService', () => {
  describe('calcularFaixaProducao', () => {
    it('deve retornar abaixo_70 quando percentual < 70', () => {
      expect(calcularFaixaProducao(65.5)).toBe('abaixo_70');
    });

    it('deve classificar as demais faixas', () => {
      expect(calcularFaixaProducao(72)).toBe('entre_70_84');
      expect(calcularFaixaProducao(90)).toBe('entre_85_100');
      expect(calcularFaixaProducao(100)).toBe('acima_meta');
    });
  });

  describe('calcularStatusCumprimento', () => {
    // recebe (percentual, meta); sem meta, faixas padrão 100/85
    it('deve retornar cumprido em 100%', () => {
      expect(calcularStatusCumprimento(100)).toBe('cumprido');
    });

    it('deve retornar nao_cumprido em 60%', () => {
      expect(calcularStatusCumprimento(60)).toBe('nao_cumprido');
    });
  });
});
```

## Quality Bar

- Arrange-Act-Assert em todos os testes
- Nomes descritivos: "deve retornar X quando Y"
- Dados reais do PRD: meta HMA Urgência 12.000/mês, valor contrato R$10M
- Testar RBAC com os 8 perfis de `PERFIS` em `src/middlewares/rbac.js`
- Testar ambos modelos de desconto: flat (blocos) e ponderado (indicadores qualidade)
- Mocks apenas nas fronteiras (DB, Redis, Email), nunca no código sendo testado
- Testes isolados: não dependem de ordem de execução

## Resource Strategy

- Arquivos de teste em `specs/` ou `__tests__/` espelhando a estrutura de `src/`
- Fixtures com dados dos seeders para consistency
- Não criar helpers de teste excessivos; preferir setup inline simples
