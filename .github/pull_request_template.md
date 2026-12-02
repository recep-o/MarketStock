## What and why

<!-- What does this change do, and which issue does it close? e.g. "Closes #12" -->

## How it was tested

<!-- Commands you ran and their results. Say clearly what you could NOT run (e.g. integration tests without SQL Server). -->

- [ ] `dotnet build PazaryeriHub.slnx`
- [ ] `dotnet test tests/PazaryeriHub.Tests.Unit`
- [ ] `dotnet test tests/PazaryeriHub.Tests.Integration` (needs `PAZARYERIHUB_TEST_DB`)
- [ ] `cd panel && npm run build` (if the panel changed)
- [ ] Playwright e2e (if a panel flow changed)

## Checklist

- [ ] No secrets, connection strings, real customer/order data or business Excel files are included.
- [ ] No calls to or writes against a real marketplace in tests; new adapter behaviour is covered by mock / recorded-response contract tests.
- [ ] Marketplace endpoints and fields come from official documentation; unconfirmed points are marked `// TODO: doğrulanmalı`.
- [ ] Stock is still append-only; stock change + movement + outbox stay in one transaction.
- [ ] Schema changes are a new versioned migration (`NNNN_*.sql`), existing migrations are not edited.
- [ ] Significant design decisions are recorded as an ADR in `docs/decisions.md`.
- [ ] Code comments/docs follow the repo convention (Turkish comments, English type/method names, Turkish DB columns) — English is fine for new contributor-facing docs.
