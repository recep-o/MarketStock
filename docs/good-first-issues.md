# Issue drafts for new contributors

Drafts to be opened as GitHub issues by the maintainer. Each has a title, description, acceptance criteria and suggested labels. They are based on open points in the README roadmap, the ADRs and the connector guide.

Labels used: `good first issue`, `help wanted`, `documentation`, `connector`, plus area labels where useful (`panel`, `ci`, `docker`, `tests`).

---

## 1. Add ESLint to the panel and run it in CI

**Labels:** `good first issue`, `panel`, `ci`

The panel (`panel/`, React 18 + TypeScript + Vite) has a strict TypeScript config but no linter. CI currently runs `npm run typecheck` as its "lint" step.

**Acceptance criteria**
- ESLint (flat config) with `typescript-eslint` and `eslint-plugin-react-hooks` added as dev dependencies with pinned versions.
- `npm run lint` script; the existing code passes (fix or explicitly configure rules — no blanket disables).
- The `panel` job in `.github/workflows/ci.yml` runs `npm run lint` in addition to `typecheck` and `build`.
- `CONTRIBUTING.md` mentions the new command.

---

## 2. Run ShellCheck on the shell scripts in CI

**Labels:** `good first issue`, `ci`

`scripts/deneme-modu.sh` and `scripts/docker-demo-data.sh` are new and only syntax-checked.

**Acceptance criteria**
- A CI step (or job) runs `shellcheck` on `scripts/*.sh`.
- All findings are fixed or justified with an inline `# shellcheck disable=SCxxxx` comment and reason.
- No behaviour change in the scripts (demo mode still mock-only, write lock on).

---

## 3. Add a health check to the `api` service in docker-compose

**Labels:** `good first issue`, `docker`

In `docker-compose.yml` the `panel` and `demo-data` services only wait for the `api` container to *start*, not to be *healthy*. The `aspnet` runtime image has no `curl`.

**Acceptance criteria**
- The `api` service has a `healthcheck` against `/health/live` (or `/health`) that works with the runtime image (e.g. a tiny check built into the image, or a different base image — explain the choice).
- `panel` and `demo-data` use `depends_on: condition: service_healthy`.
- `docker compose up --build` from a clean checkout still works; describe how you tested it in the PR.

---

## 4. Unit tests for `MockChannelAdapter`

**Labels:** `good first issue`, `tests`

`src/PazaryeriHub.Adapters.Mock/MockChannelAdapter.cs` drives demo mode and many integration tests, but has no focused unit tests of its own.

**Acceptance criteria**
- New `tests/PazaryeriHub.Tests.Unit/Channels/MockChannelAdapterTests.cs`.
- Covers: stock push stores values and `FetchStockAsync` returns them; failing items configured via `MockChannelStore` appear as batch errors; catalog paging returns `NextCursor == null` on the last page; unsupported reference types throw `NotSupportedException`; `DescribeOrderNotification` rules for `Hazirlaniyor` / `Kargoda`.
- Tests are deterministic (no wall-clock dependence) and pass with `dotnet test tests/PazaryeriHub.Tests.Unit`.

---

## 5. Make integration tests pass on Linux CI

**Labels:** `help wanted`, `tests`, `ci`

The integration tests were developed against a local SQL Server on Windows (ADR-008, ADR-032). CI now runs them on `ubuntu-latest` against the `mcr.microsoft.com/mssql/server:2025-latest` service container. Any Linux-specific failure (paths, time zones, culture, collation, timing) needs fixing.

**Acceptance criteria**
- The `integration` job in `.github/workflows/ci.yml` is green on `main`.
- Fixes do not weaken assertions; real platform differences are explained in the PR.
- If a test is inherently Windows-only, it is skipped on other platforms with a clear reason, and this is documented.

---

## 6. Translate the installation guide to English

**Labels:** `documentation`, `good first issue`

[kurulum/KURULUM.md](../kurulum/KURULUM.md) explains installing PazaryeriHub as a Windows service. It is Turkish only.

**Acceptance criteria**
- New `docs/en/installation.md`, a faithful translation (commands, parameters and file paths unchanged).
- The Turkish original is kept; both files link to each other.
- README "Quick start" links the English guide.

---

## 7. Prepare the panel for an English UI (i18n groundwork)

**Labels:** `help wanted`, `panel`

All panel texts are Turkish string literals. A first step towards an English UI is extracting them without changing behaviour.

**Acceptance criteria**
- A minimal i18n mechanism (a dependency-free dictionary + hook, or a small library — justify the choice) with Turkish as default.
- At least the navigation menu, login page and Overview screen use it; an English dictionary exists for those strings.
- Language choice persists per browser; Turkish remains the default.
- Playwright tests still pass (they select by Turkish text today).

---

## 8. New connector: n11

**Labels:** `connector`, `help wanted`

Add an adapter for the n11 marketplace following [docs/connector-guide.md](connector-guide.md).

**Acceptance criteria**
- Endpoints, auth and fields come only from n11's official documentation, linked in `docs/kanal-api-notlari.md`; unconfirmed points marked `// TODO: doğrulanmalı`.
- First slice: stock push + batch/status check; other capabilities return "not supported".
- Contract tests with sample responses from the docs (no real account data).
- Channel registered as described in the guide (new migration, `Mock` by default, credentials form).
- ADR added to `docs/decisions.md`.

---

## 9. New connector: WooCommerce shop

**Labels:** `connector`, `help wanted`

Many sellers also run their own shop. Add a connector for WooCommerce stores using the official WooCommerce REST API documentation, following the connector guide.

**Acceptance criteria**
- Same rules as issue 8 (official docs only, contract tests, mock by default, ADR).
- Orders: fetch with an overlapping time window; map WooCommerce order statuses to `OrderStatus` explicitly (unknown → skip and log).
- Stock push per product/variation with the documented batch endpoint and limits.
- The shop's base URL is part of the credentials JSON, not hard-coded.

---

## 10. Single registration point for channels (`IChannelModule`)

**Labels:** `help wanted`

Adding a channel currently touches about ten shared files (see the table in [connector-guide.md §3 step 6](connector-guide.md#step-6--register-the-channel-in-the-core)). The guide's [proposal](connector-guide.md#5-proposal-a-single-registration-point) describes an `IChannelModule` per adapter.

**Acceptance criteria**
- Done in small PRs; each keeps all existing unit, integration and Playwright tests green.
- Step 1: `ChannelAdapterRegistration`, the credentials endpoint and `ChannelStatusQuery` no longer switch on channel codes.
- Architecture rules (`ProjectReferenceRulesTests`) still hold: core projects do not reference adapters.
- An ADR records the decision and the migration path for the `CK_Channel_Kod` constraint.
