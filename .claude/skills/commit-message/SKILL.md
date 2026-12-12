---
name: commit-message
description: Generate commit messages that follow conventional commits and repository scope conventions. Use when Creating git commits after code changes, Writing commit messages for staged changes, or Following conventional commit format for the project
---

## Workflow

1. Executar `git diff --staged` para ver alterações
2. Identificar tipo: feat, fix, refactor, chore, docs, test, perf
3. Escopo = módulo alterado (ex.: `producao`, `escalas`, `ponte`, `relatorios`, `backup`, `db`, `frontend`)
4. Subject em português, curto, sem ponto final
5. Body em português quando precisar explicar o porquê

## Examples

```
feat(producao): banco local da produção SUS lido pela ponte e pelo MCP
style(escalas): desfaz reformatação acidental do prettier
```

## Quality Bar

- Seguir o estilo de `git log --oneline`
- Body explica "por quê", não "o quê" (o diff mostra o quê)
- Referenciar seções do PRD ou banco_v2 quando relevante
- Um commit por mudança lógica

## Resource Strategy

- Não criar hooks de commit adicionais por enquanto
- Manter convenção documentada nesta skill como referência única
