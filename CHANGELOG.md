# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

Entries are derived from the git history and the ADRs in [docs/decisions.md](docs/decisions.md) ([English](docs/en/decisions.md)).

## [Unreleased]

### Added
- Open-source project files: MIT `LICENSE`, English `README.md` (Turkish moved to `README.tr.md`), `CONTRIBUTING.md`, `CODE_OF_CONDUCT.md` (Contributor Covenant 2.1), `SECURITY.md`, issue and PR templates.
- GitHub Actions CI: .NET build + unit tests, integration tests against a SQL Server service container, panel type check + build, Docker image build.
- Docker demo mode: `docker compose up` runs SQL Server, API, panel (nginx) and a one-shot demo-data loader with all channels mocked, the global write lock on and scheduled jobs off. New `panel/Dockerfile`; API `Dockerfile` updated.
- `scripts/deneme-modu.sh`: Linux/macOS equivalent of `scripts/deneme-modu.ps1`.
- `docs/connector-guide.md` (how to add a marketplace connector), `docs/good-first-issues.md`, English translations under `docs/en/`.
- `npm run typecheck` script in the panel.

## [0.1.0] - 2026-12-01

First tagged version: the state of `main` that runs in production for one seller. Developed 2026-11-16 → 2026-12-01.

### Added
- **Stage 0–1: skeleton, database and stock engine** — modular monolith (`Domain`, `Application`, `Infrastructure`, `Adapters.*`, `Api`), .NET 10 (ADR-002), SQL Server with DbUp migrations (ADR-004), append-only `StockMovement` ledger, stored procedures that write stock + movement + outbox in one transaction, `StockAllocator`, Serilog with sensitive-data masking, Hangfire on SQL Server, `/health` endpoints.
- **Stage 2: catalog + Excel** — product/SKU CRUD, stock entry, Excel import/export with templates and row-numbered error reports (ClosedXML, ADR-009), channel and matching APIs.
- **Stage 3: order core** — normalized order model, idempotent ingestion (`UNIQUE(ChannelId, KanalSiparisNo)`), order state machine with `OrderEvent`, `SiparisCek` job, oversell flag (ADR-012).
- **Stage 4: sync pipeline** — outbox processor, debounced `SyncQueue`, batched stock push, batch status polling, retries with exponential back-off, reconciliation and deviation report (ADR-013).
- **Stage 5: panel** — React + TypeScript panel with overview, stock list, stock movements, orders, returns, matching, sync center, settings; cookie auth with Admin / Warehouse / Accounting / Support roles and customer masking for Support (ADR-014); Playwright scenarios.
- **Stage 6: marketplace adapters** — Trendyol (ADR-017), Hepsiburada (ADR-018), Beymen (ADR-019); encrypted channel credentials and `Mock`/`Gercek` adapter mode (ADR-016); HTTP pipeline with logging, rate limiting, retries and timeouts.
- Demo mode script `scripts/deneme-modu.ps1` with mock channels and disabled jobs.
- Channel catalog import from Excel and from the channel APIs, matching order and unmatched list (ADR-020, ADR-022).
- Multiple listings for the same SKU on one channel; global low-stock threshold (ADR-023).
- Reconciliation: write deviation to the channel or take channel stock into the ledger (ADR-024).
- Integration milestones: seller reference data (M1, ADR-025), write infrastructure and order status notifications with per-capability gate (M2, ADR-026), return requests (M3, ADR-027), prices with channel rules and approval threshold (M4, ADR-028), customer questions (M5, ADR-029).
- Per-channel order fetch interval (ADR-030); variant separation, product links and channel price when creating products from a catalog (ADR-031).
- Automated tests run in a separate database `PazaryeriHub_OtoTest` (ADR-032).
- Channel status cards with readable errors (ADR-033); global search, SKU detail, sales reports, order Excel (ADR-034).
- Stock list per-channel view and wrong-match warnings, with a persistent "correct match" approval (ADR-035, ADR-036).
- Hepsiburada test-environment (SIT) verification tool `tools/PazaryeriHub.Tools.HbSit` (ADR-037).
- Screens explain why data is missing (ADR-038); listings missing in the channel are recorded as such (ADR-040).
- Per-listing stock rules, channel product images, single place to edit stock + price (ADR-042); channel product status column and filter (ADR-043); channel product ↔ linked SKU side by side in matching (ADR-044).
- Installation as a Windows service with LAN access, user management and an audit log (ADR-045); data migration from an old computer (ADR-046); admin password reset (ADR-047).
- Per-channel approval for stock pushes (ADR-048); per-product channel prices (ADR-049); "Price & Stock Edit" screen (ADR-050, ADR-051, ADR-070).
- Suspicious-match highlighting with size comparison and an "to review" filter (ADR-053); case-insensitive stock-code matches only as suggestions (ADR-055).
- Hepsiburada catalog enriched with the product-info service (ADR-056); seller stock code instead of HB-generated barcodes (ADR-057).
- Depot Excel → shared SKU migration command-line tool (ADR-059, ADR-066).
- "Export to Excel" on every list screen, bulk price for variants, fixed side menu (ADR-060, ADR-061, ADR-062).
- Suggestions & requests page (ADR-064); "on sale" filter, per-user price change history, protected admin account (ADR-069).

### Changed
- Scope decisions: single warehouse (ADR-015); prices were first out of scope and later brought in (ADR-028).
- Docker replaced by local execution and tests against a local SQL Server (ADR-008) — Docker files kept but unverified until now.
- Trendyol and Hepsiburada sale prices treated as VAT-inclusive with the owner's approval (ADR-041, ADR-065); VAT rule also applied at push time (ADR-039).
- Trendyol product colour read from the live response format (ADR-058).
- Stock list channel tab is read-only for stock and price (ADR-052).
- **Automatic stock push is off by default**; stock goes to a channel only with admin approval (ADR-067), and no automatic stock records are created (ADR-068).
- **Rule-based prices are not pushed**; only manually entered listing prices go to channels (ADR-072).
- Hepsiburada credential form clarified (user name = store ID, User-Agent = integrator name, ADR-054).

### Fixed
- Price input lost focus on every keystroke in table cells.
- Hepsiburada: charset-less `Content-Type`, non-array `errors` treated as errors, packaged orders fetched, timezone-less dates read as Turkey time; SIT inventory price sent as a number (text price was stored 100× too high).
- Trendyol: null lists no longer break return fetching; stock batch results without a status field are treated as completed.
- `kur.ps1`: `ayarlar.json` permissions were left empty (access denied).
- Matched-but-unmatched listings opened without channel price, link and variant (ADR-063).
- No "cannot be sent" warning when a SKU has no base price; manual price still works (ADR-071).

### Security
- Channel API credentials encrypted with ASP.NET Core Data Protection, never returned by the API (ADR-016).
- Global write lock `Kanallar:YazmaKapali` and per-capability states (`KAPALI`/`DENEME`/`ACIK`) guard every write to a real marketplace (ADR-026).
- Transitive `Newtonsoft.Json` pinned to a patched version (ADR-006); FluentAssertions pinned to the Apache-2.0 7.x line (ADR-005).

[Unreleased]: https://github.com/recep-ui/MarketStock/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/recep-ui/MarketStock/releases/tag/v0.1.0
