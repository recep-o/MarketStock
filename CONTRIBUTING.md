# Contributing to PazaryeriHub

Thanks for your interest! Bug reports, marketplace connectors, tests, documentation and translations are all welcome.
By participating you agree to the [Code of Conduct](CODE_OF_CONDUCT.md).

> Türkçe konuşan katkıcılar issue ve PR'ları Türkçe de yazabilir. Issues and PRs can be written in English or Turkish.

## Ground rules

These come from the project specification ([CLAUDE.md](CLAUDE.md)) and the ADRs ([docs/decisions.md](docs/decisions.md)):

1. **No writes to real marketplaces from tests or development.** Adapters are tested with mocks and recorded-response contract tests. Never commit real credentials, seller IDs, customer data, order data or business Excel files.
2. **Do not invent marketplace APIs.** Endpoints, auth and field names come only from official documentation. If something is not confirmed, leave it mocked and mark it `// TODO: doğrulanmalı`, and note the source in [docs/kanal-api-notlari.md](docs/kanal-api-notlari.md).
3. **Stock is append-only.** Every change is a `StockMovement`; stock change + movement + outbox event are written in one transaction (stored procedures with `SET XACT_ABORT ON`).
4. **Every external call runs as a Hangfire job**, with rate limiting and retries.
5. **Scope:** stock, orders, returns, prices, sync and the panel. Accounting, e-invoicing and shipping-label generation are out of scope.
6. **Significant decisions get an ADR** appended to `docs/decisions.md` (context, decision, consequences). Old ADRs are never deleted; mark them superseded.

## Setting up

Requirements: [.NET 10 SDK](https://dotnet.microsoft.com/download) (version pinned in [global.json](global.json)), Node.js 20+, and — for integration tests and running the API — a SQL Server 2019+ where you can create databases (Docker is the easiest: see below).

```bash
git clone https://github.com/<you>/MarketStock.git
cd MarketStock
dotnet build PazaryeriHub.slnx
cd panel && npm ci && npm run build
```

Quick look at the whole app: `cp .env.example .env && docker compose up --build` (see [README](README.md#quick-start-docker-demo)).

A throwaway SQL Server for tests:

```bash
docker run -d --name pazaryerihub-sql -e ACCEPT_EULA=Y -e MSSQL_COLLATION=Turkish_CI_AS \
  -e 'MSSQL_SA_PASSWORD=Local_Only_Passw0rd!' -p 14331:1433 mcr.microsoft.com/mssql/server:2025-latest
export PAZARYERIHUB_TEST_DB='Data Source=localhost,14331;Initial Catalog=PazaryeriHub_OtoTest;User ID=sa;Password=Local_Only_Passw0rd!;Encrypt=True;TrustServerCertificate=True'
```

Instead of the environment variable you can use user-secrets:
`dotnet user-secrets set "ConnectionStrings:PazaryeriHubTest" "<connection string>" --project tests/PazaryeriHub.Tests.Integration`.

Running the API locally (`dotnet run --project src/PazaryeriHub.Api`, http://localhost:5080) needs `ConnectionStrings:PazaryeriHub` in user-secrets of the API project; the panel dev server is `cd panel && npm run dev` (http://localhost:5173, proxies `/api`). All channels default to `Mock`.

## Running tests

| Suite | Command | Needs |
|---|---|---|
| Unit (xUnit) | `dotnet test tests/PazaryeriHub.Tests.Unit` | nothing |
| Integration (xUnit, real SQL Server) | `dotnet test tests/PazaryeriHub.Tests.Integration` | `PAZARYERIHUB_TEST_DB` or user-secrets |
| Panel type check | `cd panel && npm run typecheck` | Node |
| Panel build | `cd panel && npm run build` | Node |
| End-to-end (Playwright) | `cd panel && npm run e2e` | SQL Server connection, installed Chrome |

Notes:

- Integration and e2e tests always use a database named **`PazaryeriHub_OtoTest`** on the server you point to (created if missing). They never touch other databases on that server.
- Without a connection, integration tests are **skipped**. A skipped run is not a passing run — say so in your PR.
- Playwright starts the API in the `Testing` environment on port 5091 and uses the installed Chrome (`channel: 'chrome'`).
- CI ([.github/workflows/ci.yml](.github/workflows/ci.yml)) runs build + unit tests, integration tests against a SQL Server service container, the panel type check and build, and a Docker image build.

## Branches, commits and pull requests

1. Fork the repository and create a branch from `main`: `feature/<short-name>`, `fix/<short-name>`, `docs/<short-name>` or `connector/<marketplace>`.
2. Keep each PR focused on one thing. For larger changes (a new connector, a schema change) open an issue first.
3. Commit messages: one short summary line describing the change (English or Turkish), optionally followed by a blank line and details. Reference the ADR when you add one, e.g. `Stok listesine depo filtresi (ADR-073)`. The existing history follows this style.
4. Write tests first for new behaviour; do not delete or rewrite existing code just to restructure it.
5. Open the PR using the template, fill in **how it was tested** and anything you could not run.
6. A maintainer reviews; CI must be green before merging.

## Code style

The [.editorconfig](.editorconfig) is the source of truth (UTF-8, 4 spaces for C#, 2 spaces for JSON/YAML/XML, file-scoped namespaces, `var` where the type is apparent). Builds use `TreatWarningsAsErrors=true` and nullable reference types — a warning fails the build.

Language conventions (from the specification):

- **Type, method and variable names: English.** (`StockAllocator`, `FetchOrdersAsync`)
- **Database tables/columns: the Turkish names from the spec.** (`StockBalance.Fiziksel`, `[Order].KanalSiparisNo`)
- **Code comments and project docs: Turkish.** New contributor-facing documents may be in English; translations live under `docs/en/`.
- SKU, barcode, channel product code and channel order number columns use `Latin1_General_100_BIN2`; text such as product names uses `Turkish_CI_AS`.
- Dates are `DATETIME2(3)` in UTC; money is `DECIMAL(18,2)`; flexible data is `NVARCHAR(MAX)` with `CHECK (ISJSON(...)=1)`.
- Schema changes are new numbered migrations in `src/PazaryeriHub.Infrastructure/Database/Migrations/` (DbUp). Never edit a migration that has shipped.

Panel: React 18 + TypeScript (strict) + Vite + TanStack Table. UI text is Turkish today.

## Adding a marketplace connector

See [docs/connector-guide.md](docs/connector-guide.md) and open a "New marketplace connector" issue first.

## Reporting security issues

Do not open a public issue. See [SECURITY.md](SECURITY.md).
