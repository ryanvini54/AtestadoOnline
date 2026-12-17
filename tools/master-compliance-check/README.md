# Master Compliance Checker — Meu Atestado 2.0

Sistema automatizado de auditoria de engenharia pré-deploy que valida os requisitos do Master Command sem simulações otimistas: requisitos sem credenciais externas reais são reportados explicitamente como `BLOCKED`, e qualquer falha em testes ou exposição em bundles marca `FAIL` e interrompe com exit code `1`.

## Execução

```bash
npm run audit:master
```

## Saídas Geradas

- `tools/master-compliance-check/reports/master-compliance-report.json` e `reports/master-compliance-report.json`
- `tools/master-compliance-check/reports/master-compliance-report.md` e `reports/master-compliance-report.md`
