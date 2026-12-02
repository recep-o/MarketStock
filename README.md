# PazaryeriHub

**Open-source unified stock and order sync for Turkish marketplaces.**

**English** | [Türkçe](README.tr.md)

[![CI](https://github.com/recep-ui/MarketStock/actions/workflows/ci.yml/badge.svg)](https://github.com/recep-ui/MarketStock/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

PazaryeriHub ("marketplace hub") is a self-hosted back office for a seller who sells on several Turkish marketplaces at once (currently Trendyol, Hepsiburada and Beymen, plus an own web shop). A single append-only **stock ledger** is the source of truth; the marketplaces are treated as storefronts that mirror it. The hub pulls orders, cancellations and returns from every channel, reserves stock for each order line, computes the sellable quantity per channel and pushes stock (and, when explicitly enabled, prices) back in batches. Everything is shown in one web panel: orders from all channels in one list, stock vs. what each channel displays, sync errors in plain language, and reconciliation reports.

It is built as a .NET 10 modular monolith on SQL Server with a React + TypeScript panel, and it runs in production for a small textile business as a Windows service on SQL Server Express.

<!-- TODO: screenshot — Overview dashboard (Genel Bakış) -->

## Features

- **Single stock ledger.** Stock is never overwritten: every change is a `StockMovement` row; `StockBalance` is derived. Stock change + movement + outbox event are written in **one transaction** by stored procedures (`usp_StokRezerve`, `usp_StokSevk`, `usp_RezerveIptal`, …).
- **Concurrency-safe reservations.** A single conditional `UPDATE … WITH (UPDLOCK, ROWLOCK)`; tested with 100 parallel reservations that never drive stock negative.
- **Idempotent order ingestion.** `UNIQUE(ChannelId, KanalSiparisNo)`; the same order arriving five times creates one record and one reservation. Overlapping fetch windows, per-channel fetch intervals.
- **Oversell is recorded, not rejected.** An order that cannot be reserved is saved with a "stock insufficient" flag and shown as a warning.
- **Order state machine.** `Yeni → Onaylandi → Hazirlaniyor → Kargoda → TeslimEdildi`, plus `Iptal` / `Iade`; invalid transitions are rejected and every transition is logged in `OrderEvent`.
- **Sync pipeline.** Outbox → `SyncQueue` (debounced with a filtered unique index) → batched push per channel → batch status polling, exponential back-off, `HATA` after 5 attempts.
- **Stock allocation.** `Sellable = Physical − Reserved − SafetyStock`; per channel `MIN(FLOOR(Sellable × share% / 100), channel cap)`, negatives clamped to 0. Pure function (`StockAllocator`) with unit tests; per-listing stock rules.
- **Reconciliation.** Channel stock snapshots, deviation report, "take channel stock into the ledger" with preview, "missing in channel" detection.
- **Catalog & matching.** Product/SKU CRUD, channel catalog import (API or Excel), SKU ↔ channel product matching with suspicious-match warnings (size/colour comparison), Excel import/export everywhere (with row-numbered error reports).
- **Returns, customer questions, order status notifications, prices** — each behind a per-channel capability switch (`KAPALI` / `DENEME` / `ACIK`) and a global write lock.
- **Safety first.** Automatic stock push is **off by default** (`Senkron:AutoStockPush=false`); rule-based price push is off by default (`Senkron:AutoRulePricePush=false`); `Kanallar:YazmaKapali=true` blocks every write to a real marketplace.
- **Roles and privacy.** Admin, Warehouse, Accounting and Support roles; customer data minimised (KVKK) and masked for Support; API keys encrypted with ASP.NET Core Data Protection; sensitive values masked in logs (Serilog).
- **Panel.** Overview, stock list (ledger vs. each channel side by side, deviations in red), stock movements, orders (all channels, timeline), returns, matching, sync center with "retry", settings, global search, SKU detail, sales reports, audit log.

<!-- TODO: screenshot — Stock list with per-channel columns and a red deviation row -->
<!-- TODO: screenshot — Sync center with a simplified error and the "retry" button -->

## Supported marketplaces

| Channel | Adapter | Status |
|---|---|---|
| [Trendyol](https://www.trendyol.com) | `PazaryeriHub.Adapters.Trendyol` | Real adapter (stock, price, orders, status notification, returns, catalog, questions). Read paths verified against the live API; writes covered by recorded-response contract tests. |
| [Hepsiburada](https://www.hepsiburada.com) | `PazaryeriHub.Adapters.Hepsiburada` | Real adapter. Order, listing and catalog flows exercised on Hepsiburada's test environment (SIT); live catalog read verified. |
| [Beymen](https://www.beymen.com) | `PazaryeriHub.Adapters.Beymen` | Real adapter based on the Beymen Partner API documentation; read paths verified against the live API. |
| softcotton.com.tr (own shop) | `PazaryeriHub.Adapters.Mock` | **Mock only** — the shop platform is not yet confirmed. |
| Any channel | `PazaryeriHub.Adapters.Mock` | In-memory mock used by default, in tests and in demo mode. |

Every real adapter runs in `Mock` mode unless `Kanallar:{CODE}:Mod=Gercek` is set. Endpoint and field details that could not be confirmed from official documentation are marked `// TODO: doğrulanmalı` in the code. See [docs/kanal-api-notlari.md](docs/kanal-api-notlari.md) ([English](docs/en/channel-api-notes.md)).

Want another marketplace (n11, Amazon TR, Çiçeksepeti, Pazarama, a Shopify/WooCommerce/Ticimax/IdeaSoft shop …)? See the [connector guide](docs/connector-guide.md).

## Architecture

```
 Trendyol   Hepsiburada   Beymen   (own shop)        React panel (Vite, TanStack Table)
     \           |          /          /                         |
   IChannelAdapter implementations (Adapters.*)                  | HTTP, cookie auth
                    |                                            |
        Hangfire jobs: order fetch, outbox → sync queue,    ASP.NET Core minimal API
        stock/price push, batch check, reconciliation              |
                    \___________________  ____________________/
                                        \/
               Application (contracts) ← Domain (state machine, StockAllocator)
                                        |
               Infrastructure: Dapper + stored procedures (stock), EF Core (CRUD),
               DbUp migrations, Outbox, Serilog, Data Protection
                                        |
                              SQL Server (RCSI on)
```

- **Modular monolith, hub-and-spoke.** `Domain ← Application ← (Infrastructure | Adapters.*) ← Api`. The core never references a channel; each channel implements [`IChannelAdapter`](src/PazaryeriHub.Application/Channels/IChannelAdapter.cs). Layering is enforced by `ProjectReferenceRulesTests`.
- **Every external call is a Hangfire job** (SQL Server storage; no Redis/RabbitMQ), with Polly rate limiting, retries and per-record retry policy.
- **Writes to a real marketplace** always pass through `GuardedChannelAdapter` (global write lock, channel active, capability enabled).
- **Database:** SQL Server 2019+ (developed on 2025 Express), `READ_COMMITTED_SNAPSHOT` on, versioned T-SQL migrations with DbUp. SKU/barcode/channel-code columns use `Latin1_General_100_BIN2` to avoid the Turkish dotted/dotless i problem.

Design decisions are recorded as ADRs in [docs/decisions.md](docs/decisions.md) ([English](docs/en/decisions.md)). The original specification (Turkish) is [CLAUDE.md](CLAUDE.md).

## Quick start (Docker demo)

Requirements: Docker with Compose v2. No Windows or PowerShell needed.

```bash
git clone https://github.com/recep-ui/MarketStock.git
cd MarketStock
cp .env.example .env      # then edit both passwords in .env
docker compose up --build
```

| | |
|---|---|
| Panel | http://localhost:8080 |
| API / health | http://localhost:5080/health |
| User | `demo-yonetici` (Admin), password = `DEMO_ADMIN_PASSWORD` from `.env` |

What demo mode does:

- All four channels run the **in-memory mock adapter**; no call ever reaches a real marketplace. On top of that the global write lock (`Kanallar__YazmaKapali=true`) is on and automatic stock/price push stay off.
- All scheduled jobs are disabled, so data only changes when you act in the panel.
- A one-shot `demo-data` container loads tagged demo data (products, orders, a stock deviation, a failed sync, a return, a customer question). Set `DEMO_DATA=false` in `.env` to start empty.
- Data lives in the `mssql-data` volume; `docker compose down -v` removes it.

Without Docker you need the .NET 10 SDK, Node.js 20+ and a SQL Server you can create databases on:

```bash
export PAZARYERIHUB_TEST_DB='Data Source=localhost,1433;Initial Catalog=PazaryeriHub_Test;User ID=sa;Password=...;Encrypt=True;TrustServerCertificate=True'
./scripts/deneme-modu.sh --demo-data          # Linux / macOS
```

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\deneme-modu.ps1 -DemoVeri   # Windows
```

For a production install as a Windows service see [kurulum/KURULUM.md](kurulum/KURULUM.md) (Turkish).

## Development

```bash
dotnet build PazaryeriHub.slnx
dotnet test tests/PazaryeriHub.Tests.Unit            # no database needed
PAZARYERIHUB_TEST_DB='...' dotnet test tests/PazaryeriHub.Tests.Integration   # real SQL Server
cd panel && npm ci && npm run build
```

Integration tests always use a separate database named `PazaryeriHub_OtoTest` on the server you point them to, and are **skipped** (not passed) when no connection is configured. See [CONTRIBUTING.md](CONTRIBUTING.md) for details, Playwright e2e tests and coding conventions.

Repository layout:

| Path | Contents |
|---|---|
| `src/PazaryeriHub.Domain` | Order state machine, `StockAllocator`, `PriceAllocator`, listing stock rules |
| `src/PazaryeriHub.Application` | Contracts: `IChannelAdapter`, normalized order/return models, services' interfaces |
| `src/PazaryeriHub.Infrastructure` | SQL (Dapper, EF Core), migrations and stored procedures, Hangfire jobs, Excel, logging |
| `src/PazaryeriHub.Adapters.*` | One project per marketplace + `Mock` |
| `src/PazaryeriHub.Api` | ASP.NET Core API, auth, panel hosting, Windows-service hosting |
| `panel/` | React + TypeScript panel, Playwright e2e tests |
| `tests/` | xUnit unit and integration tests |
| `tools/` | Hepsiburada SIT verification tool, depot migration tool |
| `kurulum/` | Windows service installer scripts |
| `docs/` | ADRs, channel API notes, progress log, go-live audit |

## Roadmap

Taken from the open items in the docs; nothing here is promised by a date.

- Confirm the platform of the own web shop and write a real adapter for it (currently mock).
- Resolve the remaining `// TODO: doğrulanmalı` points in the Trendyol, Hepsiburada and Beymen adapters (listed in the ADRs and channel notes).
- Hepsiburada claims (returns) endpoints and some response schemas are still unverified.
- Make adding a channel a single-project change (see the proposal in the [connector guide](docs/connector-guide.md#proposal-a-single-registration-point)).
- Run integration tests in CI against a SQL Server service container.
- Archiving/cleanup policy for `StockMovement`, `Outbox` and Hangfire tables (SQL Server Express has a 10 GB limit).
- English UI (the panel is Turkish today).

Good first issues are drafted in [docs/good-first-issues.md](docs/good-first-issues.md).

## Contributing

Contributions are welcome — bug reports, new marketplace connectors, tests, docs and translations. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md). Security issues: see [SECURITY.md](SECURITY.md) (please do not open a public issue).

**Never** test against a real seller account with write access; use mocks and recorded-response contract tests.

## License

[MIT](LICENSE) © 2026 recep-ui
