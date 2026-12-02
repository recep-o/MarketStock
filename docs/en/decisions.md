# Architecture Decision Records (ADR)

> English translation of [docs/decisions.md](../decisions.md). The Turkish file is the source of truth; if they differ, the Turkish one wins. Database column names, setting keys, status values and UI labels are kept in Turkish (with a translation in parentheses where helpful), because that is how they appear in the code.
>
> Frequent Turkish terms: *Yönetici* = Admin, *Depo* = Warehouse (role) / warehouse, *Muhasebe* = Accounting, *Destek* = Support, *Fiziksel* = physical stock, *Rezerve* = reserved, *Satılabilir* = sellable, *Güvenlik stoğu* = safety stock, *ilan* = (channel) listing, *eşleştirme* = matching, *mutabakat* = reconciliation, *sapma* = deviation, *defter* = (stock) ledger, *deneme modu* = demo/trial mode, *yetenek* = capability, *KAPALI / DENEME / ACIK* = off / trial (approval required) / on.

Each record: context, decision, consequences. New decisions are appended at the end; old decisions are never deleted and are marked "superseded" when needed.

---

## ADR-001: Solution structure (modular monolith)
**Date:** 2026-11-16 (recorded retroactively during the takeover)
**Context:** The specification asks for a modular monolith and hub-and-spoke.
**Decision:** `Domain ← Application ← (Infrastructure | Adapters.*) ← Api`. Adapters depend only on `Application` (contracts). The rules are protected by `ProjectReferenceRulesTests`. Tests are split into `Tests.Unit` and `Tests.Integration`.
**Consequence:** The core does not know the channels; a new channel = a new adapter project.

## ADR-002: .NET 10 (instead of .NET 8 in the specification)
**Date:** 2026-11-16
**Context:** The specification says .NET 8; the previous agent had used `net10.0` without justification. .NET 8 LTS support ends in November 2026; .NET 10 is the current LTS.
**Decision:** With the product owner's approval **.NET 10** is used (`global.json` 10.0.100, `rollForward: latestFeature`).
**Consequence:** Package versions are chosen to be .NET 10 compatible (Serilog.AspNetCore 10.x, Mvc.Testing 10.x).

## ADR-003: SQL Server version
**Date:** 2026-11-16
**Context:** The specification says 2019/2022. The target server (internal network; address in user-secrets) is **SQL Server 2025 (17.0) Express**, server collation `Turkish_CI_AS`.
**Decision:** The development container is kept on the same major version as the target server: `mssql/server:2025-latest`. T-SQL is written to be 2019-compatible (no 2022/2025-specific syntax); this keeps portability to 2019/2022.
**Consequences / risks:** Express has a **10 GB** per-database limit and no SQL Agent (not a problem since scheduling is in Hangfire). An archiving/cleanup policy for `StockMovement`, `Outbox` and the Hangfire tables will be needed in Stage 4. The image should later be pinned to a specific CU tag.

## ADR-004: Migration tool: DbUp (versioned SQL scripts)
**Date:** 2026-11-16
**Context:** The weight of the schema is in stored procedures, filtered indexes, column-level collation, `PERSISTED` computed columns and `CHECK (ISJSON(...))` constraints. EF migrations would require expressing most of these in raw SQL. Stock writes are also done with Dapper + stored procedures.
**Decision:** **DbUp** + versioned T-SQL scripts `db/migrations/NNNN_*.sql`. EF Core is used only as a read/write model for general CRUD and does not generate the schema.
**Consequence:** Creating the database (CREATE DATABASE + RCSI/snapshot) needs high privileges and is kept separate: `db/provision/001_create_database.sql` (run once by a sysadmin). The application user is only `db_owner` in its own database.

## ADR-005: Pinning FluentAssertions to 7.x
**Date:** 2026-11-16 (recorded retroactively)
**Context:** FluentAssertions 8.x and later require a commercial license; 7.x is Apache-2.0.
**Decision:** `FluentAssertions 7.2.2` is pinned; no upgrade to 8.x.
**Consequence:** No licensing issue. Shouldly/AwesomeAssertions can be evaluated later if needed.

## ADR-006: Transitive dependency pinning (Newtonsoft.Json)
**Date:** 2026-11-16
**Context:** `Hangfire.Core` → `Newtonsoft.Json >= 11.0.1` (GHSA-5crp-9r3c-p9vr, high severity). Because of `TreatWarningsAsErrors`, NU1903 broke the build.
**Decision:** Instead of suppressing the warning, `CentralPackageTransitivePinningEnabled` is enabled and `Newtonsoft.Json 13.0.4` is pinned centrally.
**Consequence:** Clean build; the security warning is resolved.

## ADR-007: Secret management (development)
**Date:** 2026-11-16
**Context:** The repository is a public GitHub repository.
**Decision:** The connection string is given only via `dotnet user-secrets` (local) or an environment variable (container); it stays empty in `appsettings*.json`. `.env` and `*.xlsx` (business data) are in `.gitignore`. Tests never use real credentials.
**Consequence:** Channel API keys for Stage 2+ will be stored with `KimlikSifreli` + `IDataProtector` (specification §9).

## ADR-008: Local execution and testing with a local SQL Server instead of Docker
**Date:** 2026-11-16
**Context:** The specification asks for running with docker-compose (Stage 0) and integration tests with Testcontainers (Stage 1). The development machine has no Docker; the target SQL Server (2025 Express) runs on the same machine.
**Decision (with the product owner's approval):**
- The application runs locally with `dotnet run` (`.claude/launch.json` → `api`, http://localhost:5080). The connection string is in user-secrets.
- Integration tests run in a separate **`PazaryeriHub_Test`** database on the local SQL Server (connection: user-secrets of the test project or `PAZARYERIHUB_TEST_DB`). The Testcontainers dependency was removed.
- `docker-compose.yml` and `Dockerfile` stay in the repo but are **not verified**; they must be verified if container deployment is needed later.
**Consequences:**
- The Stage 0 acceptance "`docker compose up` + `/health` 200" is evaluated as "local run + `/health` 200".
- Tests do not reset tables on each run; each test creates its own unique SKU. The test database grows over time; it can be cleaned manually if needed (only `PazaryeriHub_Test`).
- Safety: the test fixture refuses to run on a database whose name does not contain "Test".

## ADR-009: Excel library (ClosedXML) and import rules
**Date:** 2026-11-16
**Context:** Stage 2 asks for Excel import/export. EPPlus 5+ requires a commercial license; NPOI is lower level.
**Decision:**
- **ClosedXML 0.105.1** (MIT) is used; `.xlsx` only. Reading/writing lives in `Infrastructure/Excel/ExcelWorkbook`, business rules in `Application/Excel/ImportValidators` (pure, unit tested).
- Headers are Turkish; matching ignores case, spaces and Turkish characters (`Ürün Adı` = `URUN ADI`). Column order is free; unknown columns (e.g. the grey info columns in exports) are ignored.
- **Partial apply:** all rows are validated, only valid rows are applied; errors are reported with the Excel row number. `validateOnly=true` writes nothing.
- **Duplicates within the file** (same SKU, same barcode, same SKU+warehouse, same SKU+channel): since it is unclear which one is right, ALL duplicate rows are rejected.
- **Product grouping:** the Product table has no model code column; new SKUs are attached to the product with the same *Product Name + Brand* (Turkish, case-insensitive). A row for an existing SKU also updates product fields (last row wins).
- **Stock file:** `GIRIS` (receipt) adds (uploading the file twice adds twice; the template warns about this), `SAYIM` (count) sets the value and writes no movement if there is no difference (safe to re-upload). Each row is written in its own transaction via the ledger procedure; there is no atomicity across rows.
- Limits: 10 MB, 20,000 data rows.

## ADR-010: Limits of EF Core usage
**Date:** 2026-11-16
**Decision:** EF Core 10 only for catalog/channel/matching CRUD. The schema stays in DbUp (no EF migrations). `StockBalance` is read-only in EF; stock writes only via stored procedures (`IStockLedger`). Constraint violations (2601/2627/547) return a plain 409/400 message to the user; SQL text does not leak.

## ADR-011: Safety stock changes
**Date:** 2026-11-16
**Decision:** `usp_GuvenlikStoguAyarla` does not write a `StockMovement` because it does not change physical/reserved stock (movement types are fixed in the specification); since sellable stock changes, it writes `StokDegisti` (Tip=`GUVENLIK_STOGU`) to the outbox in the same transaction.

## ADR-012: Order core: idempotency, stock reconciliation and job state
**Date:** 2026-11-16
**Context:** The same order can arrive many times because of the overlapping window, retries or parallel runs; stock must not be affected twice (principle 4). Saving the order and the stock procedures run in separate transactions (the procedures manage their own transaction and, with XACT_ABORT, also roll back an outer transaction).
**Decision:**
- Order: `UNIQUE(ChannelId, KanalSiparisNo)`; a concurrent second insert gets 2601/2627 and continues with the existing record.
- Line stock movements use `KaynakTip='SIPARIS_SATIRI'`, `KaynakId='OL:{OrderLine.Id}'`; a filtered `UNIQUE(KaynakId, Tip)` allows REZERVE / REZERVE_IPTAL / SEVK at most once per line. A second attempt makes the procedure roll back its transaction (2601) and is treated as "already done".
- **Reconcile to the target state:** on every processing, the missing stock step is performed according to the order status (Yeni/Onaylandı/Hazırlanıyor → reserve; Kargoda/TeslimEdildi/İade → ship; İptal → release reservation). An interrupted operation is completed on the next processing.
- **Oversell:** a line that cannot be reserved does not reject the order; `StokYetersiz=1` (stock insufficient). If stock is available on a later processing it is reserved and the flag is cleared.
- **Status transitions:** only one step at a time from the panel; when a channel jumps ahead (e.g. Yeni → Kargoda) the intermediate steps are also written to OrderEvent. Going back and leaving a final state (İptal/İade) are rejected from both sources. The order row is locked with `UPDLOCK`.
- **Matching order:** channel barcode → channel product code (ChannelListing) → SKU barcode → seller SKU code. An unmatched line is saved with `SkuId=NULL` and does not affect stock.
- **Warehouse:** until the multi-warehouse strategy is settled, reservations come from the `Siparis:DefaultWarehouseName` ("Ana Depo", main warehouse) warehouse.
- **SiparisCek (order fetch):** recurring job per channel (`*/2 * * * *`); window start = start of the last successful run − 10 min (24 hours back on the first run). `DisableConcurrentExecution`; no automatic retry (the next trigger retries). On an unexpected error the window is not advanced. State is kept in the new `ChannelJobState` table (an **addition** to the specification's list).
- Dapper instead of EF for orders: so that conditional updates, lock hints and transaction boundaries can be written explicitly (exception to ADR-010).
- Channel adapters: until Stage 6 all channels use the in-memory `MockChannelAdapter` (`Adapters.Mock`). No real marketplace API is called.
**Out of scope / later:** notifying the channel of the order status (`UpdateOrderStatusAsync`, as a Hangfire job) and `IadeCek` (return fetch).

## ADR-013: Sync pipeline (Outbox → SyncQueue → channel)
**Date:** 2026-11-16
**Decision:**
- **OutboxIsle (10 s):** events are taken with `TOP(100) … WITH (ROWLOCK, UPDLOCK, READPAST)` + `UPDATE … OUTPUT`; taking + writing to the queue is one transaction (error → events remain unprocessed). At most 50 batches per run. Event types: `StokDegisti` (stock changed; SkuId), `EslestirmeDegisti` (matching changed; ListingId; written by the matching API and Excel), `KanalStokYenile` (refresh channel stock; ChannelId; when channel share/activity/settings change or via `POST /api/sync/channels/{id}/refresh`).
- **Debounce:** `UX_SyncQueue_Listing_Tip_Bekleyen` + `NOT EXISTS … WITH (UPDLOCK, HOLDLOCK)`. The queue **does not hold a value**; the value is computed from the latest stock at send time.
- **A record being sent** stays `BEKLIYOR` (pending; BatchId set); a change arriving meanwhile cannot open a new record. When the batch is confirmed the target is recomputed and a new record is opened if it differs (no change is lost). The specification's 3 states are kept (no extra state added).
- **Claiming:** StokGonder (stock push) claims records with `BatchId = 'claim:{guid}'` (READPAST); if the process crashes, BatchSorgula (batch check) releases them after 10 minutes.
- **Retry:** the attempt counter is incremented when claiming. On failure, exponential back-off 30 s × 2^(n−1) (at most 30 min); **HATA (error) on the 5th failure** + a `UYARI` (warning) log; visible in the sync summary/list; reset with `POST /api/sync/queue/{id}/retry`. A matching without a channel code/barcode becomes HATA without an attempt.
- **Partial batch failure:** only the failed items are retried.
- **Target stock:** `StockAllocator(Σ Satilabilir, Channel.PayYuzde, Channel.Ayarlar.stokUstLimit)`; only ACTIVE matchings + active channels.
- **Reconciliation:** per channel, nightly at 00:00 UTC (03:00 Turkey) + `POST /api/sync/reconciliation/{kanal}/run` (queued as a Hangfire job; no direct external call). Result in `ChannelStockSnapshot`; report `GET /api/sync/reconciliation?onlyDeviations=true` (expected ≠ channel, or not found in channel).
- **Schema additions (0004):** `SyncQueue.SonrakiDeneme` (next attempt), `SonDeneme` (last attempt), `GonderilenDeger` (sent value) (ADDITIONS to the specification's list).
- **Queue isolation:** the `Hangfire:Queues` setting; in tests the shared server listens on an empty queue so it does not pick up real jobs.
- The temporary `HeartbeatJob` from Stage 0 was removed (deleted at startup if registered).
**Out of scope:** PRICE sync: there is no price source in the schema (open question). Notifying the channel of the order status.

## ADR-014: Panel, identity and roles
**Date:** 2026-11-16

**Decision:** React 18 + TypeScript + Vite + TanStack Table (`panel/`); the built panel is served by the API (`Panel:DistPath`), with a Vite `/api` proxy in development. Cookie session (HttpOnly, SameSite=Strict); `AppUser` table (0005), PasswordHasher (PBKDF2), 5-minute lockout after 5 failed logins. Roles: Yönetici/Admin (everything), Depo/Warehouse (stock writes, order status, return receipt), Muhasebe/Accounting (read), Destek/Support (read; customer name/district masked in the API). Seed user passwords are not in the repo (user-secrets / random in test runs). Playwright with the installed Chrome, on the test database, with demo data (`POST /api/dev/demo-data`, Development/Testing only).

## ADR-015: Single warehouse and price out of scope
**Date:** 2026-11-16 (product owner decision)
**Decision:**
- **Single warehouse:** all stock is in "Ana Depo" (main warehouse). The endpoint to add a warehouse was removed. The specification's `WarehouseId` columns and procedure parameters are kept (moving to multiple warehouses later needs no schema change); order reservations come from the `Siparis:DefaultWarehouseName` warehouse.
- **Price:** ~~Prices are entered in the marketplace seller panels. This application neither stores nor sends prices.~~ **2026-11-18: this item was cancelled by ADR-028** (product owner decision). The single-warehouse item still applies.

## ADR-016: Channel credentials and adapter mode
**Date:** 2026-11-16
**Decision:**
- Channel API credentials are stored as JSON in `Channel.KimlikSifreli`, encrypted with ASP.NET Core Data Protection (`IDataProtector`, purpose `PazaryeriHub.ChannelCredentials.v1`). From the panel they can only be written/deleted (`PUT/DELETE /api/channels/{id}/credentials`, Admin); they are never returned in any response (except a `hasCredentials` flag). The key ring is in the user profile by default; on a server a persistent, backed-up folder must be given with `DataProtection:KeysPath` (if the keys are lost, credentials must be re-entered).
- Adapter mode `Kanallar:{KOD}:Mod` = `Mock` (default) | `Gercek` (real). Channels without a real adapter are always Mock.
- Real adapter HTTP pipeline: call logging (channel, method, endpoint, duration, status; no headers/body) → rate limiter (Trendyol: sliding window 40/10 s; docs say 50/10 s) → retry (429/5xx/network, 3 attempts, exponential + jitter, Retry-After) → 30 s timeout per attempt. On top of that there is per-record Hangfire retry (5 → HATA).
- Raw channel errors are translated into plain Turkish messages via `ChannelApiException`; the Sync Center shows this message.

## ADR-017: Trendyol adapter
**Date:** 2026-11-16
**Decision (source: developers.trendyol.com/v2.0, see docs/kanal-api-notlari.md):**
- Matching key is the **barcode** (`KanalBarkod`, otherwise `KanalUrunKodu`). Stock push sends only `barcode` + `quantity` (no price, ADR-015); clamped to the 20,000-per-product upper limit; ≤1000 items per request.
- In Trendyol the unit is the **shipment package**; one order can be split into several packages. Channel order no = `"{orderNumber}/{packageId}"`. A split (UnPacked) old package counts as İptal (cancelled); its items are reserved with the new packages.
- Status mapping: Created/Awaiting → Yeni; Picking/Invoiced → Hazırlanıyor; Shipped/AtCollectionPoint → Kargoda; Delivered → Teslim edildi; Cancelled/UnSupplied/UnPacked → İptal; Returned/UnDelivered → İade. Packages with an unknown status are skipped and logged.
- Unverified points are marked `// TODO: doğrulanmalı` in the code: which date the order date range applies to and its upper limit; that the `price` field is the unit price; that the batch `requestItem` contains `barcode`; the `barcodes` query format; the meanings of UnDelivered/UnSupplied.
- Out of scope: price push; order status notification to Trendyol (to be added once package line ids are stored).

## ADR-018: Hepsiburada adapter
**Date:** 2026-11-16
**Decision (source: developers.hepsiburada.com — read with the in-app browser because the portal renders client-side):**
- Auth: Basic Auth + required User-Agent. The exact meaning of user name/password is not clear in the docs → **Merchant ID, user name, password/service key** and an optional User-Agent are entered separately in the panel. Environment: Test = `*-sit` hosts, Production = hosts without `-sit`.
- Matching key is the **HBSKU** ("Kanal Ürün Kodu"): the paid-order response only carries `items.sku` (HBSKU); stock update accepts `hepsiburadaSku`.
- Stock: `POST listing-external/listings/merchantid/{id}/stock-uploads` `[{hepsiburadaSku, availableStock}]` (≤4000), result `GET …/stock-uploads/id/{id}` (`status: Done`, `errors`).
- Orders are line-item based and statuses come from separate endpoints: awaiting payment (→ Yeni; the docs ask to reserve stock), paid/Open (→ Onaylandı), shipped (→ Kargoda), delivered (→ Teslim edildi), cancelled (→ İptal). Because the shipped/delivered/cancelled lists carry no lines, the order ingestion service now accepts **line-less status updates for an existing order**; a new order without lines is rejected.
- Status lists only return the last month and the date window is at most 24 hours → the fetch range is split into 24-hour chunks.
- **Unverified (TODO):** meaning of user name/password; begindate/enddate format and time zone (for now `yyyy-MM-dd HH:mm`, Turkey time); the `id` in the POST stock response; the result `errors[]` schema; the root schema of list responses (root array or `items`/`listings`); `orderDate` time zone; the undeliverable endpoint path; partial cancellation (for now the whole order becomes İptal); the "at most 5 pending uploads at once" limit; return (Claim Integration) endpoints not read → `FetchReturnsAsync` not supported.

## ADR-019: Beymen adapter
**Date:** 2026-11-16
**Decision (source: https://partner-docs.beymen.com/en):**
- Auth: `Basic Base64(ApiKey:ApiPassword)`; Prod `partner-api.beymen.com`, Stage `stage-partner-api.beymen.com`.
- Matching key is the Beymen **productId (GUID)** ("Kanal Ürün Kodu"); barcode is "Kanal Barkod". Stock: `POST /batch/products/price-stock` `{items:[{productId, quantity}]}` (≤1000, 0–1,000,000), result `GET /batch/products/price-stock/{processId}`; HTTP 400 "The matching is incomplete." = pending.
- Channel order no = `"{orderNumber}/{shipmentNumber}"` (packages can be split). Statuses: NewOrder 1 → Yeni, ReadyToShip 2 → Hazırlanıyor, Shipped 4 → Kargoda, DeliveredToCustomer 8 → Teslim edildi, Cancelled 16 → İptal (an undeliverable shipment `isReturnedShipment` → İade), Divided 32 → İptal (items in new packages).
- Orders have no last-updated field; the date filter is by order date → each run looks back at least **7 days** (for status changes) + cancellations are fetched separately by cancellation date.
- Returns `GET /claims`; channel stock `GET /products/price-stock/search` (no filter by productId → paged and filtered).
- **Unverified (TODO):** date parameter format (ISO 8601 UTC is sent); rate limit (not documented; 5 requests/s applied); whether a 7-day lookback suits the volume; order status notification (picking/shipping) not implemented yet.

## ADR-020: Channel catalog import and matching order
**Date:** 2026-11-17
**Context:** The catalog in the main database is empty; the products are already listed on the channels. Product files downloaded from the seller panels (Trendyol "Ürünler", Beymen "Ürün Listesi") will be the source of matching and of the initial catalog.
**Decision:**
- A channel file is recognised by its header signature (Trendyol: Partner ID, Barkod, Tedarikçi Stok Kodu, Model Kodu, Ürün Rengi, Beden; Beymen: Id, Satış Kanalı, Barkod, Model Kodu, Satıcı Renk, Beden). A file that does not match the selected channel is rejected. Only the defined product columns are read; the company/e-mail/address columns in the Beymen file are not read.
- Barcodes and codes are read as text and trimmed. Scientific notation or decimal codes are **invalid rows**. Integer codes stored as numbers are accepted with a warning. A barcode or channel code repeated within the file is an invalid row.
- *(Several rows for the same SKU and the meanings of "ambiguous/conflict" were updated by ADR-023.)*
- Matching order (pure function `ChannelCatalogMatcher`):
  0. Existing matching on this channel (barcode or channel code).
  1. Channel barcode = `Sku.Barkod`.
  2. Seller stock code = `SkuKodu`; only if the stock code is unique in the file. On Trendyol the stock code is often at model/colour level.
  3. Model code + colour + size; only if there is a single candidate. Comparison uses Turkish upper case and is not fuzzy.

  If several rows land on the same SKU, none is linked.
- Product name similarity (trigram Dice ≥ 0.60; brand, colour and size must agree) produces **suggestions only**. No automatic linking; a suggestion only pre-fills the SKU box in the panel.
- If an existing matching points to a different barcode or code, it is **not overwritten** ("conflict"). The channel status only sets the matching to PASIF when it is "closed" (Trendyol "Ürün arşivlendi", Beymen "Beymen'e Seçilmedi"); otherwise a manually set status is kept.
- Unmatched, ambiguous and conflicting rows are written to the `UnmatchedChannelItem` table (`UNIQUE(ChannelId, KanalAnahtar)`; re-uploading does not create new records). They are closed in the panel with "Bağla" (link) or "Yok say" (ignore); on a later upload a record that now matches becomes BAGLANDI automatically.
- **Creating products/SKUs from unmatched rows** happens only when explicitly chosen. Products are grouped by Model Code + Brand. SKU code, in order: unique stock code → MODEL-COLOUR-SIZE → barcode. SKUs are **not** created from:
  - ambiguous, conflicting or suggested rows;
  - rows that appear more than once in the file with the same model + colour + size (Trendyol "Çoklanan Ürün Satışı" / duplicated product sale; a separate SKU would split the stock).
- The default is preview (`validateOnly=true`); to write, `validateOnly=false` must be sent explicitly.
- **A SKU with no stock ever entered is not pushed to channels** (`SyncStore` Syncable condition: the SKU must have a balance row). This way SKUs created from the catalog do not pull the marketplace stock to 0. Once stock or a count is entered (including a count of 0) it is sent through the normal flow.
**Unverified:** that `Id` in the Beymen file is the same value as the API `productId` (to be checked on the first real stock push).

## ADR-021: Product.ModelKodu
**Date:** 2026-11-17
**Decision:** `ModelKodu NVARCHAR(100) BIN2 NULL` was added to the `Product` table (migration 0006). This is an **addition** to the specification's table list. The channels' "Model Code" field defines the product group and is needed for step 3 of matching. The column was added to the product Excel as an optional "Model Kodu" column; an empty cell does not clear the existing value.

## ADR-022: Fetching the catalog from the channel API (KatalogCek)
**Date:** 2026-11-17
**Decision:**
- `IChannelAdapter.FetchCatalogAsync(cursor, ct)` → `ChannelCatalogPage(Items, NextCursor)`. This is an **addition** to the specification's contract (§6). The cursor is adapter-specific and opaque.
- `CatalogFetchJob`, triggered manually from the panel (Hangfire, principle 5), merges the pages. Safety limit: 2,000 pages or 50,000 items. The result goes through the **same** matching and write path as the Excel import (`ApplyAsync`, source `API`). The default is preview. The last state and report are kept in `ChannelJobState` (`IsTipi = KATALOG_CEK`, `SonSonuc` JSON; migration 0007). A second request for the same channel returns 409 while the job is running.
- Per channel, only fields verified in the official docs are used:

  | Channel | Endpoint | Fields |
  |---|---|---|
  | Trendyol | `GET /product/sellers/{sellerId}/products/approved` (filterApprovedProducts; size ≤ 100, page × size ≤ 10,000, beyond that nextPageToken; read 2026-11-17) | productMainId → model, title, brand.name, category.name; variant barcode, stockCode, archived (→ PASIF), onSale/locked; colour/size attributes |
  | Hepsiburada | listing query (same endpoint as FetchStock) | hepsiburadaSku → channel code, merchantSku → stock code, isSalable. No barcode/model/colour/size, so SKUs cannot be created from this channel. |
  | Beymen | `GET /products/price-stock/search` | id → channel code, barcode |
  | softcotton | — | mock |

- **Unverified (TODO):**
  - That Trendyol's colour/size attribute names are "Renk"/"Beden" (may vary by category).
  - A Beymen listing endpoint that returns model/colour/size.
- In demo mode Hangfire listens on the default queue; scheduled jobs are off because their cron is empty. This way manually triggered jobs still run.

## ADR-023: Multiple listings of the same SKU on one channel, and a global low-stock threshold
**Date:** 2026-11-17
**Context:** On Trendyol the same variant can be sold through several listings ("Çoklanan Ürün Satışı"). Because of `UNIQUE(SkuId, ChannelId)` only one of them could be linked. The ignored listing's stock was not updated and, since its orders did not resolve to a SKU, they were **not reserved**; this was an oversell gap.
**Decision (option a; the SkuAlias option was rejected):**
- **Stock policy "full shared pool":** a single StockBalance pool. Every channel and every listing sees the same sellable stock (PayYuzde = 100). Every listing of the same SKU on the same channel receives the full stock; stock is not split. When stock is 0, 0 goes to all listings.
- **Migration 0008:**
  - `UQ_ChannelListing_Sku_Channel` was removed.
  - A listing's identity within a channel became its barcode or channel product code: `UX_ChannelListing_Channel_KanalBarkod` and `UX_ChannelListing_Channel_KanalUrunKodu` (UNIQUE filtered to exclude NULL).
  - `IX_ChannelListing_Sku_Channel` was added.
  - **Pre-check:** if the existing data has conflicts on these keys, the script stops with THROW 50080/50081. Since DbUp uses one transaction per script, nothing changes; no data is deleted or merged.
  - An "at least one is set" CHECK constraint was **not added**: the test database has old listings without codes. This rule is validated in the application layer.
- **Unchanged behaviour** (already per listing): target stock calculation, queue uniqueness (debounce), push, partial batch error mapping (barcode/code is now unique within a channel, so the mapping is unambiguous), reconciliation and order line resolution.
- **Matching API (`PUT /api/listings`):** takes an optional `id`. Without it, the listing with the same channel + barcode/code is updated; if none exists a **new listing** is created. An existing listing of the same SKU is not overwritten. If the barcode/code is linked to another SKU, 409 is returned.
- **Excel matching import:** the row key became channel + barcode/code. Several rows for the same SKU + channel are allowed. If the barcode is linked to another SKU the row gets an error; a listing is never silently moved to another SKU.
- **Catalog import (updates ADR-020):**
  - The rule "if several rows land on the same SKU, none is linked" was removed.
  - At the model + colour + size step, if we have a single candidate SKU, all rows in the file become separate listings of that SKU.
  - **BELIRSIZ (ambiguous):** the row has more than one candidate SKU.
  - **CAKISMA (conflict):** the barcode or code is linked to another SKU on this channel, or the barcode and code are linked to different listings. A new barcode of the same SKU is not a conflict but a second listing.
  - "Create SKUs from unmatched": **one SKU** is created for rows with the same model + colour + size and a listing is linked to each row. The SKU barcode is that of the group's first row.
- **Global low-stock threshold:**
  - `AppSetting.DusukStokEsigi` (default 0 = behaviour unchanged). If sellable ≤ N, 0 is sent to the channels.
  - `StockAllocator.Allocate(..., lowStockThreshold)` stays a pure function. The threshold is applied to the shared-pool value, **before the share**.
  - `SyncStore` reads the threshold in the same query; panel, reconciliation and push use the same calculation.
  - When the threshold changes, `PUT /api/settings` (Admin) writes a `StokEsigiDegisti` outbox event in the same transaction. OutboxIsle recomputes all active listings for this event and queues **only the changed targets**. `KanalStokYenile` was not used because of Trendyol's "the same request cannot be repeated within 15 minutes" rule.
  - A per-product threshold is out of scope.
- **Panel:**
  - In the Stock List, several listings of one channel are shown in a single cell as "(n ilan)" (n listings). If any listing deviates the cell turns red; the tooltip shows barcode, expected and channel value per listing.
  - Settings → "Kanala 0 gönderme eşiği" (threshold for sending 0 to channels) was added.
- **Oversell window** (from configuration; worst case on our side about 140 s):

  | Step | At most |
  |---|---|
  | SiparisCek (`*/2 * * * *`) | 120 s |
  | OutboxIsle | 10 s |
  | StokGonder | 10 s (100 records per channel per run) |

  Not verifiable: Hangfire recurring-job trigger delay, job durations, the channels' batch processing time and the delay until an order appears in the channel API.
- **Not verified:** whether Trendyol accepts stock updates for listings in the "Çoklanan Ürün Satışı" state. If it rejects them, the queue record becomes HATA after 5 attempts and shows up in the Sync Center.
- **Separate step (out of scope):** bundle multiplier (Carpan). It needs a multiplier column per listing, `FLOOR(sellable / multiplier)` and quantity × multiplier on reservation; to be planned in a separate ADR.

**Pre-migration check query:**
```sql
SELECT 'KanalBarkod' AS Anahtar, c.Kod AS Kanal, l.KanalBarkod AS Deger, COUNT(*) AS IlanSayisi,
       STRING_AGG(CAST(l.Id AS varchar(20)), ',') AS IlanIdleri, STRING_AGG(CAST(l.SkuId AS varchar(20)), ',') AS SkuIdleri
  FROM dbo.ChannelListing l JOIN dbo.Channel c ON c.Id = l.ChannelId
 WHERE l.KanalBarkod IS NOT NULL GROUP BY c.Kod, l.KanalBarkod HAVING COUNT(*) > 1
UNION ALL
SELECT 'KanalUrunKodu', c.Kod, l.KanalUrunKodu, COUNT(*),
       STRING_AGG(CAST(l.Id AS varchar(20)), ','), STRING_AGG(CAST(l.SkuId AS varchar(20)), ',')
  FROM dbo.ChannelListing l JOIN dbo.Channel c ON c.Id = l.ChannelId
 WHERE l.KanalUrunKodu IS NOT NULL GROUP BY c.Kod, l.KanalUrunKodu HAVING COUNT(*) > 1;
```
Result on 2026-11-17: 993 listings and 0 conflicts in the test database; 0 listings in the main database.

## ADR-024: Reconciling channel stock with ledger stock
**Date:** 2026-11-17
**Context:**
- Reconciliation only wrote the channel value to `ChannelStockSnapshot`.
- Because OutboxIsle only sends listings whose target differs from the last sent value, stock changed manually in the channel did not correct itself.
- The refresh endpoint (`KanalStokYenile`, forces a push of all active listings of a channel) had no counterpart in the panel.

**Decision 1 — Write the deviation to the channel:**
- `POST /api/sync/reconciliation/push {listingIds}` (Admin) writes an `EslestirmeDegisti` outbox event for the selected listings. For this event OutboxIsle queues the listing even if the target is the same.
- **No new pipeline:** pending-record uniqueness, Polly rate limiting and retries apply unchanged.
- Listings that cannot be sent are skipped with a reason: not found, listing passive, channel passive, no stock entered for the SKU.
- **15-minute guard:** on Trendyol and Beymen a row is skipped if the same value was sent in the last 15 minutes (docs: "the same request cannot be resent within 15 minutes"; the rejection response is not verified).
- **Panel (Sync Center):** "Kanala gönder" (send to channel) per row, send selected or listed deviations, SKU search, "Kanalı tamamen yenile" (fully refresh channel; the existing refresh, with confirmation).

**Decision 2 — Take channel stock into the ledger:**
- **Preview:** `GET /api/stock/channel-intake/preview` (Admin + Warehouse). Returns the latest reconciliation values for SKUs with an ACTIVE listing on the source channel, and the preview time (database clock).
- **Apply:** `POST /api/stock/channel-intake/apply` (Admin only; not a physical count but an external source).
- **Formula** (new procedure `usp_KanalStokAl`, balance row locked):
  - Target sellable = MAX(0, channel value − net reservations since the fetch). Suggested in the preview; the user can edit it.
  - New physical = Reserved + Safety stock + MAX(0, target − net reservations since the preview). Reserved and safety stock are the values at apply time.
  - Net reservations = REZERVE − REZERVE_IPTAL movements.
  - Rationale: the channel value is the sellable stock we sent. Orders arriving after the fetch or preview are not reflected in it, so they are subtracted; otherwise sellable stock would look too high. If an order was placed before the fetch but recorded after it, it is subtracted twice; the result is lower stock, i.e. the safe side regarding oversell.
  - Reserved ≤ Physical always holds.
- **Conflicting movement:** if the physical stock changed since the preview (receipt, count, shipment) the row is rejected with 50030.
- **Partial failure:** each row in its own transaction; the result is returned per row (UYGULANDI / FARK_YOK / REDDEDILDI = applied / no difference / rejected). With no difference no movement is written; re-applying is safe.
- **Audit trail:** in StockMovement Tip = SAYIM, KaynakTip = `KANAL_ALIM`, KaynakId = `KANAL_ALIM:{batch}:{channel}`, Kullanici = the session user.
- **Propagation:** all active listings of the applied SKUs are force-pushed via Decision 1; this way all channels see the same value.
- **If channels show different values:** the user picks a source channel; rows are filled with the source value and each row can be edited. All channels' values and the lowest value are shown. If several listings on the same channel show different values, the lowest is taken (marked "ilanlar farklı" / listings differ).
- **Rows not selected by default** (`ChannelIntakeRules`, pure function):
  - no value in the channel;
  - listings differ;
  - channel share is not 100%;
  - the channel shows 0 and the low-stock threshold > 0;
  - the value is at the channel upper limit;
  - the fetch is older than 24 hours;
  - there is a receipt, return receipt or count in the ledger after the fetch;
  - there is a pending push for the listing;
  - no difference.

  "Order after fetch" is only an informational marker and does not prevent selection.
- **Single warehouse (ADR-015):** the feature is disabled if there is more than one warehouse.
- **Migration:** no table change (KaynakTip is free text). Only the new procedure `Procedures/08_usp_KanalStokAl.sql`; procedures are re-run on every start.

**Not verified / risks:**
- How Trendyol and Beymen respond to the same request repeated within 15 minutes.
- Whether the channels increase their own stock when an order is cancelled.
- The delay until an order appears in the channel API.
- The reconciliation time (`CekilmeZamani`) is written with the application server clock and the movement time (`Tarih`) with the database clock; a difference between the two clocks can shift the "reservations since the fetch" calculation by a few seconds.

## ADR-025: Seller information: channel reference data (M1)
**Date:** 2026-11-18
**Context:** First module of the integration expansion plan (approved order: Seller Information → Orders/Delivery → Returns → Price → Questions & Answers). Only reference data that other modules will actually use is fetched. Since product creation and content updates are out of scope, address, brand and category lists are not fetched.
**Decision:**
- **Types:**
  - `KARGO_FIRMASI` (carrier): carrier choice for "shipping with our own carrier" in M2.
  - `IADE_RED_GEREKCE` (return rejection reason): Admin's return rejection in M3.
- **Migration 0009:**
  - `ChannelReference(Id, ChannelId, Tip, KanalKimlik BIN2, Ad, Veri JSON, Kaynak [API|DOKUMAN], CekilmeZamani, Aktif)` + `UNIQUE(ChannelId, Tip, KanalKimlik)`. An **addition** to the specification's list.
  - `REFERANS_CEK` added to `ChannelJobState.IsTipi`.
- **Contract:** `IChannelAdapter.FetchReferenceAsync(ChannelReferenceType, ct)` → `ChannelReferenceList(Items, Source, Note)`. An **addition** to specification §6; read-only. If the channel does not provide a type from a verified source: `NotSupportedException`.
- **Per channel:**

  | Channel | Carriers | Return rejection reasons |
  |---|---|---|
  | Trendyol | API: `GET /product/lookup/cargo-providers` → `[{code,name}]` (Cargo Providers Service) | API: `GET /order/claim-issue-reasons` → `[{id,name}]` (getClaimsIssueReasons); `id` goes to createClaimIssue |
  | Hepsiburada | **Not supported:** `GET shipping-external/cargoFirms/{merchantId}` exists, but its response schema is not in the docs | **Not supported:** the rejection service takes `ClaimRejectionReason` as free text; there is no value list |
  | Beymen | Docs: fixed "Cargo Companies" table (32 records) | Docs: `SellerReasonType` enum (0–11); `Veri` holds the numeric value + `gorselZorunlu` (image required except for PackageIsEmpty) |
  | Mock | In-memory sample | In-memory sample |

- **ReferansCek job** (`ReferenceFetchJob`, Hangfire):
  - Weekly per channel (`Senkron:ReferenceCron`, default Monday 01:00 UTC); passive channels are skipped in scheduled runs.
  - Can be triggered manually from the panel (`POST /api/channels/{id}/references/refresh`, Admin; 409 while running).
  - Upsert is done with MERGE; a second fetch does not create new records.
  - A record that disappears from the channel is **not deleted**; it becomes `Aktif=0`.
  - If the channel returns an **empty list**, existing records are kept (a temporary error must not wipe the list).
  - An unsupported type does not touch existing records and is not counted as an error.
  - The result is kept per type in `ChannelJobState.SonSonuc`.
- **Read:** `GET /api/channels/{id}/references?type=&includeInactive=` (all roles).
- **Panel:** Settings → "Kanal referans verisi" (channel reference data) card: channel and type selection, show inactive, last fetch status, "Kanaldan yenile" (refresh from channel; Admin).
- **Trial mode:** `Senkron__ReferenceCron` was added to the list of disabled crons. Manual refresh is read-only, so it works in trial mode.
- **Playwright:** the installed browser channel can be selected with `E2E_BROWSER_CHANNEL` (default chrome). Because Chrome was uninstalled on the machine, the tests were run with `msedge`.
**Not verified:**
- Trendyol: that the lookup codes (e.g. `YKMP`) are used as-is on the order side (alternative delivery / carrier change) (per the docs these codes are for product creation/update) → to be read in M2.
- Hepsiburada: the `cargoFirms` response schema and valid `ClaimRejectionReason` values.
- Beymen: whether the fixed tables in the docs are current (no service).

## ADR-026: Channel write infrastructure and order status notification (M2)
**Date:** 2026-11-18
**Context:**
- New write operations to real channels are being added (order status and shipping; later return decisions, price, answers to questions).
- They must not reach a live channel by accident.
- `UpdateOrderStatusAsync` threw `NotSupportedException` in all three real adapters and was not called anywhere.
- Channel package and line ids were not stored (ADR-017).

**Decision 1 — Write gate (four conditions):**
- **Global lock:** `Kanallar:YazmaKapali` (configuration; not in the database). Trial mode sets it to `true` and refuses to start if it cannot.
- **Mode:** only `Gercek` (real) adapters are wrapped with `GuardedChannelAdapter`. Mock is in-memory; nothing goes out.
- The **channel** must be active.
- **Capability:** `ChannelCapability` (migration 0010) KAPALI/DENEME/ACIK (off/trial/on).
  - Default KAPALI. STOK was seeded as ACIK so existing behaviour does not break.
  - Capabilities: STOK, SIPARIS_DURUM, IADE_KARAR, FIYAT, SORU_CEVAP (stock, order status, return decision, price, question answer).
- `GuardedChannelAdapter` routes write methods (stock, price, order status) through the gate; reads pass straight through. Because the gate is applied at the composition root, a new code path cannot bypass it (unit tested).
- Capability changes are recorded with user name and time and logged at WARNING level.

**Decision 2 — Channel command queue (`ChannelCommand`, migration 0010):**
- For writes other than stock and price (stock/price stay in SyncQueue).
- The capability is checked at creation time: KAPALI → not created; DENEME → `ONAY_BEKLIYOR` (awaiting approval); ACIK → `BEKLIYOR` (pending). The content to send (Payload) is written at creation time and can be seen before approval.
- **Idempotency and debounce:**
  - `UNIQUE(IdempotencyKey) WHERE Durum <> 'IPTAL'`: the same notification is not created twice; a cancelled one can be recreated.
  - A single pending record per target.
- **KanalKomutGonder** (Hangfire, per channel, `Senkron:CommandCron` = 30 s): claims with READPAST; the attempt counter increases at claim time.
  - Success → GONDERILDI (sent).
  - Write blocked → not an error; the attempt is rolled back and the record waits.
  - `ArgumentException` / `NotSupportedException` → HATA (error) immediately.
  - Other errors → exponential backoff (30 s × 2^(n−1), at most 30 min); **HATA on the 5th failure** + WARNING log.
- **Panel and API:** Sync Center → "Kanal işlemleri" (channel operations); Approve / Retry / Cancel (Admin).

**Decision 3 — Order status notification:**
- **Contract deviation (specification §6):** `UpdateOrderStatusAsync(OrderStatusUpdate)`. The request carries the order no, package id, line ids and quantities, the target status, carrier and "own carrier" information.
  - Addition: `DescribeOrderNotification(target, ownCargo)`, a static rule (supported / not needed / required fields).
  - `NormalizedOrder.ChannelPackageId` and `NormalizedOrderLine.ChannelLineId` were added.
- **Migration 0011:** `[Order].KanalPaketNo`, `OrderLine.KanalSatirNo`. Empty for old orders; the next fetch fills empty fields. If they are not filled, the record is rejected as "channel id missing".
- **No echo:** only orders whose last transition came from the PANEL are notified. A status coming from the channel becomes "not needed".
- **Notification mode** (`Channel.Ayarlar.bildirimModu`):
  - `ONAYLA_GONDER` (confirm and send; default): Warehouse changes the status, then chooses "Kanala bildir" (notify channel) for the selected orders (with a confirmation box).
  - `OTOMATIK` (automatic): a panel transition queues the Hazırlanıyor (preparing) notification by itself. Kargoda (shipped) is not automatic because it needs shipping information.
  - Automatic creation runs in a **separate transaction** from the status transition: if it cannot be created, the order stays in the "not notified" list.
- **Shipping:** carrier, tracking number and tracking link are optional; required if the channel rule requires them. The carrier code must be in the channel's M1 carrier reference list if that list is populated. A "Kargoda" notification is not needed when the channel's own carrier is used.
- **Per channel** (official docs, 2026-11-18):

  | Channel | Preparing | Shipped (own carrier) | Shipped (channel carrier) |
  |---|---|---|---|
  | Trendyol | `PUT /order/sellers/{sellerId}/shipment-packages/{packageId}` `{lines:[{lineId,quantity}],params:{},status:"Picking"}`. **Invoiced is optional** (Order Process Flow) and not sent; no invoice is produced. | `PUT …/{packageId}/alternative-delivery` `{isPhoneNumber:false, trackingInfo:<tracking link>, params:{}}` (link required) | no notification (Shipped once the carrier picks it up) |
  | Hepsiburada | `POST oms-external/packages/merchantid/{merchantId}` `{lineItemRequests:[{id,quantity}]}` (item id = `items[].id`) | **not supported**: the intransit endpoint needs a package number; the packaging response is not verified | no notification |
  | Beymen | `PUT /orders/{id}/status/picking` (id = order GUID) | `PUT /orders/{id}/shipment/status` `{trackingNumber, trackingUrl, cargoCompanyCode, status:4}` (number + code required) | no notification |

- **Trendyol Order V2:** according to the docs `/order/sellers/{sellerId}/orders` **is deprecated as of 15.10.2026**; `/v2/orders` is mandatory.
  - Order fetching was moved to V2 (size 50, range at most two weeks).
  - V2 fields: `shipmentPackageId`, `shipmentPackageStatus`, `packageHistories`, `packageTotalPrice`, `orderDate`, `lines[].lineId/lineUnitPrice/stockCode`. Old fields are read for backwards compatibility.
  - This is the likely cause of the order 401s seen on the real account (not verified).
- **Authorisation:** notification Admin + Warehouse (`OrderWrite`); capability, notification mode and command actions Admin only.
- **Panel:**
  - Settings → "Kanala yazma yetenekleri" (channel write capabilities; including notification mode).
  - Orders → "Kanala bildirim" (channel notification) card (filter, order no search, bulk selection, own-carrier form, result table); notification history in the order detail.
  - Sync Center → "Kanal işlemleri".

**Deviations from the plan:**
- The "verified on the channel" marker was not implemented. An order set to Hazırlanıyor from the panel leaves no trace when the channel reports Picking, because the status does not change on our side. Verification shows up in the timeline on the next fetch when the channel status moves on.
- M2 is a single commit (infrastructure and notification depend on each other).

**Not verified:**
- Trendyol: the response to a repeated Picking.
- Trendyol: the requirement that alternative delivery be enabled on the account, and the `isPhoneNumber` contradiction.
- Trendyol: the upper limit for size in V2.
- Hepsiburada: the packaging response (package number).
- Hepsiburada: the intransit `shippedDate` format.
- Beymen: the picking response code and the result of a repeated call.
- The Polly retry on write requests (on 5xx) may repeat the Hepsiburada packaging POST; a second packaging should be rejected by the channel (not verified).

## ADR-027: Channel return requests: reading, warehouse receipt and decision notification (M3)
**Date:** 2026-11-18
**Context:**
- The Trendyol and Beymen return read methods were written but never called; specification flow 6 (IadeCek) had not been built.
- There was no table for returns. The panel could only do a per-line "Depoya girdi" (received in warehouse, `OL:`) on orders with status İade.
- Hepsiburada return reading threw `NotSupportedException`.

**Decision:**
- **Migration 0012:**
  - `ReturnRequest`: `UNIQUE(ChannelId, KanalIadeNo)`, no customer personal data.
  - `ReturnRequestLine`: `UNIQUE(ReturnRequestId, SatirAnahtar)`; `KanalKalemleri` JSON = the item ids the channel's decision service needs.
  - `ReturnDecision`: append-only (audit trail; user, time, reason, command).
  - `UX_StockMovement_IadeSatiri`: `UNIQUE(KaynakId, Tip)` for `KaynakTip='IADE_SATIRI'`.
- **IadeCek** (`ReturnFetchJob`, `Siparis:ReturnFetchCron` = 15 min, per channel; manual `POST /api/returns/fetch/{channel}`):
  - Window: last successful − 1 hour, 7 days on the first run. One record no matter how many times the same request arrives.
  - If the channel does not support reading, it is skipped and not counted as an error.
  - Order matching: exact channel order no; otherwise, if there is a single package with that order number, that one.
  - Line matching: channel line id (M2 `KanalSatirNo`), then SKU.
- **Warehouse receipt (Warehouse + Admin):** `usp_IadeGiris`, KaynakId `RL:{line}`.
  - Only lines whose order is matched and **that have a SEVK (shipment) movement** can be received. Goods that were not sold do not inflate stock.
  - Total return receipts cannot exceed the order quantity.
  - The old order-screen path (`OL:`) and the channel request path (`RL:`) block each other; no double receipt.
  - Warehouse receipt does **not** trigger a decision notification to the channel.
- **Decision (Admin only):** ONAY | RED | TESLIM_ALINDI (approve | reject | received).
  - `ReturnDecision` and the `IADE_KARAR` channel command are written in the same transaction (M2 queue; capability `IADE_KARAR`, default KAPALI).
  - The same decision is not created twice.
  - A rejection reason is required. It must be one the channel allows, and must be in the M1 rejection reasons if those are populated.
- **Contract addition (§6):** `DecideReturnAsync(ReturnDecisionRequest)`, `DescribeReturnDecision(kind)`.
  - `NormalizedReturn.ChannelStatus`; `NormalizedReturnLine.LineKey` and `ChannelItemIds`.
  - In a real adapter it passes through the write gate (`IADE_KARAR`).
- **Per channel** (official docs, 2026-11-18):

  | Channel | Read | Approve | Reject | Received |
  |---|---|---|---|---|
  | Trendyol | getClaims (startDate/endDate = lastModifiedDate) | `PUT /claims/{claimId}/items/approve` `{claimLineItemIdList, params:{}}` (WaitingInAction only) | `POST /claims/{claimId}/issue?claimIssueReasonId&claimItemIdList&description`. Other reasons require a file attachment; **only 1651, 451, 2101**. | none |
  | Beymen | `GET /claims` | `PATCH /claims/{id}/approve` `[{productId, quantity}]` | `PATCH /claims/{id}/dispute`. Image required; **only PackageIsEmpty (9)**. | `PATCH /claims/{id}/receive` |
  | Hepsiburada | **not supported**: the claim list response schema is not on the portal | (in the docs, not used) | (in the docs, not used) | — |

- **Panel:** Returns / Cancellations → "Kanal iade talepleri" (channel return requests; default tab).
  - List and detail: lines, a "Depoya ulaştı" (arrived at warehouse) button and, if it cannot be received, the reason.
  - For Admin: Approve / Received / Reject (reason from the channel's list; only allowed ones).
  - Decisions and channel command status.
- **Demo data:** a return request for the shipped Trendyol order.

**Not verified:**
- Trendyol: whether `orderShipmentPackageId` is the return package or the original package (the docs say "return package") → the order matches by number if it has a single package.
- Trendyol: that the claim `orderLine.id` is the same value as the V2 `lineId`.
- Trendyol: that `claimItemIdList` is comma-separated; the body of an `issue` POST without attachments.
- Beymen: the meaning of the line `status` codes; the format of the `images` field.
- Hepsiburada: the GET /claims response (a real sample should be put under `docs/`).

## ADR-028: Price: SKU price, channel rule, approval threshold and push (M4)
**Date:** 2026-11-18 (product owner decision; cancels the price item of ADR-015)
**Context:**
- Prices were entered manually in the channel panels.
- The product owner's requests:
  - Keep a list price and a sale price per SKU.
  - A rule per channel (multiplier, fixed addition, rounding, floor) and a manual price per listing.
  - Push off by default; show a preview before enabling it.
  - The floor must never be undercut.
  - A change larger than X% (default 30%) relative to the last sent price must not go automatically; it waits for approval.
  - VAT-included/excluded must be verified from the channel's official docs; no assumptions.

**Decision:**
- **Migration 0013:**
  - `Sku.ListeFiyati` / `Sku.SatisFiyati` (VAT included, TRY; NULL = no price → not sent to channels).
  - `ChannelListing.FiyatOverride`, `SonGonderilenSatisFiyati`, `SonGonderilenListeFiyati`, `SonFiyatSenkron`.
  - `SyncQueue.GonderilenSatisFiyati` / `GonderilenListeFiyati`.
  - `PriceApproval` (one pending per listing; filtered UNIQUE).
  - `PriceHistory` (append-only).
  - `AppSetting.FiyatSapmaEsigiYuzde` = 30.
  - Channel rule `Channel.Ayarlar.fiyatKurali` = `{carpan, sabitEk, yuvarlama: YOK|TAM|KURUS_99|KURUS_90, taban}` (multiplier, fixed addition, rounding: none|whole|.99|.90, floor).
- **Calculation** (`Domain/Pricing/PriceAllocator`, pure):
  - sale = listing price ?? round(SKU sale × multiplier + addition)
  - list = round(SKU list × multiplier + addition) (otherwise sale)
  - sale = MAX(sale, floor)
  - list = MAX(list, sale)
  - .99 and .90 rounding never lowers the computed value.
- **Decision** (`PriceSyncPolicy`, pure). Order:
  1. Cannot be sent (no price, invalid rule, variant prices differ) → not queued.
  2. Same as last sent → not sent.
  3. This value was approved after the last push → send.
  4. This value was rejected → do not send and do not open a new approval.
  5. Capability DENEME → approval (including the first push).
  6. Threshold exceeded → approval.
  7. Otherwise send.
  - The first push (no last sent value) is not caught by the threshold; it is counted as "first push" in the preview before enabling.
- **Pipeline:**
  - SKU price, listing price, channel rule, threshold, approval decision and enabling the FIYAT capability write a `FiyatDegisti` outbox event in the same transaction.
  - OutboxIsle only evaluates active listings of channels whose FIYAT capability is not KAPALI: `SyncQueue(Tip=FIYAT)` (debounce) or `PriceApproval`.
  - `FiyatGonder` (`Senkron:PricePushCron`, 10 s; per channel) recalculates and decides at push time; `BatchSorgula` processes by type.
  - A queue record that falls into approval or no longer has anything to send is deleted. A record that cannot be sent becomes HATA with a plain reason.
  - If the write gate blocks, the record waits without counting an attempt.
  - The stock pipeline is unchanged (StokGonder only takes STOK records).
- **Places that write to channels:** the `PushStockAsync` and `PushPriceAsync` calls in `SyncJobs.cs` and KanalKomutGonder. In a real adapter they all pass through the `GuardedChannelAdapter` write gate (FIYAT capability). Trial mode also disables `Senkron__PricePushCron`.
- **Enabling the capability:** `PUT /api/channels/{id}/capabilities/FIYAT` for DENEME/ACIK requires the adapter's `DescribePriceUpdate().CanEnable` (endpoint verified **and** VAT-included stated in the docs); otherwise 400 with a reason. FiyatGonder checks the same condition separately.
- **Channels** (official docs, 2026-11-18):

  | Channel | Endpoint | Fields | VAT | Price capability |
  |---|---|---|---|---|
  | Trendyol | `POST /inventory/sellers/{id}/products/price-and-inventory` | `{barcode, salePrice, listPrice}`; list ≥ sale; price alone can be sent | **not in the docs** | **cannot be enabled** |
  | Hepsiburada | `POST listing-external…/listings/merchantid/{id}/price-uploads`, result `…/price-uploads/id/{id}` | `[{hepsiburadaSku, price}]` (single price); a price outside the threshold locks the listing (MinLock/MaxLock) | **not in the docs** | **cannot be enabled** |
  | Beymen | `POST /batch/products/price-stock` | `{productId, salesPrice, platformPrice}`; list → salesPrice, sale → platformPrice; salesPrice ≥ platformPrice; same price for the size variants of the same product | **"VAT included" (both fields)** | can be enabled |
  | softcotton | — | mock | — | mock |

- **Beymen variant rule:** if the active listings of the same product on the same channel come out at different prices, none of that product's listings is sent; the reason is visible in the preview.
- **Authorisation:**
  - Read: all roles.
  - Admin only: SKU price, listing price, channel rule, threshold, approve/reject and Excel price import.
  - Every decision is written to `PriceApproval` and `PriceHistory` with user name and time.
- **Panel:** new "Fiyat" (price) screen:
  - Pending approvals (approve/reject).
  - Channel rule, VAT status and source.
  - Preview ("N listings will change price": old → new, first push, needs approval, cannot be sent), manual listing price.
  - Enable push (ACIK/DENEME) and disable it.
  - SKU price, Excel (template, import/export), threshold and history.
  - In Settings → capability table, choosing FIYAT first shows the preview summary.
- **Excel:** `prices` type: SKU Kodu, Satış Fiyatı, Liste Fiyatı (SKU code, sale price, list price). Comma and dot are accepted; ambiguous values like "1,234" are rejected. Errors are reported with row numbers.

**Not verified / open:**
- **Trendyol and Hepsiburada VAT:** not in the official docs → the price capability cannot be enabled. Once an official source (e.g. a written answer from the integration team) is put under `docs/`, `DescribePriceUpdate` is updated.
- **Beymen:** that the price shown to customers is `platformPrice` was inferred from the docs' wording "Beymen sales price"; to be checked on the first real attempt.
- **Hepsiburada:** the tracking field in the price-uploads POST response (`id` assumed); the result `errors[]` schema.
- **Trendyol:** that `requestItem` contains the barcode in a price-only batch result (same assumption as for stock).
- The channels' "same request within 15 min" rule: price and stock bodies differ so they do not collide; but resending the same price within 15 minutes (e.g. retry after HATA) may be rejected.

## ADR-029: Customer questions (Questions & Answers, M5)
**Date:** 2026-11-18
**Context:**
The product owner's decisions:
- Q&A is only enabled on channels verified in the official docs; Trendyol first. Unverified channels stay mock.
- Support can write and send answers; the customer name stays masked. This needs a new "SoruCevap" (Q&A) permission.
- No second-person approval. But every sent answer is recorded with user name and time, and a "Gönderilecek cevap" (answer to be sent) confirmation box is mandatory before sending.
- KVKK: question text and product information are stored; customer name and contact details are not.

**Decision:**
- **Migration 0014:**
  - `CustomerQuestion`: `UNIQUE(ChannelId, KanalSoruNo)`; question text, product name/code, SKU (via listing match), status (CEVAP_BEKLIYOR | CEVAPLANDI | KAPANDI = awaiting answer | answered | closed), channel status, answer on the channel, answer deadline. Customer name/id **do not exist as columns**.
  - `QuestionAnswerLog`: append-only (answer text, user, time, channel command).
  - `ChannelJobState.IsTipi` += `SORU_CEK`.
- **Contract addition (§6):** `FetchQuestionsAsync(since)`, `AnswerQuestionAsync(QuestionAnswerRequest)`, `DescribeQuestionAnswer()`.
  - `NormalizedQuestion` carries no customer field; adapters do not model customer fields and therefore do not read them.
  - In a real adapter the answer passes through the write gate (`SORU_CEVAP`).
- **SoruCek** (`Senkron:QuestionFetchCron`, 5 min, per channel; manual `POST /api/questions/fetch/{channel}`, Admin):
  - Window: last successful − 1 hour, 7 days on the first run.
  - One record no matter how many times the same question arrives; updated when the status changes.
  - Channels whose question API is not verified are skipped, not counted as errors.
- **Answer** (`POST /api/questions/{id}/answer`; SoruCevap permission = Admin + Support):
  - The confirmation box (`confirmed`) is mandatory.
  - Length is checked against the channel rule.
  - The question must be awaiting an answer and the deadline must not have passed.
  - One active answer per question; to change it, cancel it from channel operations.
  - The audit record and the `SORU_CEVAP` channel command are written in the same transaction.
  - If the capability is KAPALI no record is created (409). If DENEME it waits for Admin approval (M2 queue).
- **Channels** (official docs, 2026-11-18):

  | Channel | Read | Answer | Status |
  |---|---|---|---|
  | Trendyol | `GET /qna/sellers/{id}/questions/filter` (startDate/endDate ms, ≤2 weeks → 14-day chunks; page from 0, size ≤50) | `POST …/questions/{id}/answers` `{text}` (10–2000; only WAITING_FOR_ANSWER) | implemented |
  | Beymen | `GET /questions/filter` (`items[]{id, question, answer, productName, modelCode, status, maxPermittedResponseTime, createdDate}`) | `POST /questions/{id}/answer` `{answer}` | implemented (status codes assumed) |
  | Hepsiburada | `GET api-asktoseller-merchant-sit…/api/v1.0/issues` (merchantId in a header) — **no root schema of the list and no date format** | `POST …/issues/{number}/answer` multipart (Answer ≤2000) | **not supported (mock)** |

- **Panel:** new "Soru-Cevap" screen.
  - List: channel, status and search filter; questions awaiting an answer and with the nearest deadline first.
  - Detail and answer form: character counter, "Gönderilecek cevap" preview and confirmation box. "Cevabı gönder" (send answer) is disabled until the box is ticked.
  - Sent answers: user, time, channel operation status.
  - Accounting and Warehouse can only view.

**Not verified:**
- Trendyol: whether startDate/endDate apply to question creation or last update (the parameter description says "orders"). An overlapping window is used.
- Beymen:
  - `status` is numeric; per the order of the `QnAStatus` enum in the docs, 0 PendingResponse … 5 PlatformResponded was assumed.
  - Dates have no 'Z' → Turkey time assumed.
  - The answer length limit is not in the docs; 10–2000 is applied.
- Hepsiburada: a sample list response (under `docs/`) and the date parameter format are needed.

## ADR-030: Order fetch interval per channel (short polling instead of webhooks)
**Date:** 2026-11-18
**Context:**
- Webhooks were postponed; the application has no public HTTPS address.
- Order fetching ran every 2 minutes on all channels. This widens the overselling window (the time between a sale on the channel and the reservation on our side).
- The product owner asked to shorten the interval after verifying the rate limits in the official docs.

**Decision:**
- A `Siparis:ChannelFetchCron` dictionary (channel code → cron) was added; `OrderOptions.FetchCronFor(channel)`:
  - If the global `Siparis:FetchCron` is empty, SiparisCek is registered for no channel. This is the global off switch; tests and trial mode work this way.
  - If the channel setting is set it is used, otherwise the global setting.
- **Defaults:**

  | Channel | Interval | Basis (official docs, 2026-11-18) |
  |---|---|---|
  | Trendyol | **1 min** | "Service Limitations → Order Services": Get Shipment Packages **30 requests/min** (lowest tier, 50,000 products) … 100 requests/min. Usually 1 request per run (V2 orders, page of 50, 10-minute overlapping window). Client-side limiter 40 requests / 10 s. |
  | Hepsiburada | **1 min** | Order services **1000 requests/s**. About 5 requests per run (awaiting payment, open, shipped, delivered, cancelled). |
  | Beymen | 2 min (unchanged) | Rate limit not documented; each run looks back 7 days. The limit must be confirmed before shortening. |
  | softcotton | 2 min | mock |

- The overselling window on Trendyol and Hepsiburada drops from about 140 s to about 80 s: at most 60 s fetch wait, plus OutboxIsle, StokGonder and the channel's processing time.
- Configurable, e.g. `Siparis__ChannelFetchCron__TRENDYOL="*/2 * * * *"`.

**Not verified:**
- The store's Trendyol listing tier is unknown; the lowest tier (30 requests/min) was assumed.
- In busy periods a run may need to fetch several pages. If it approaches 30 requests per minute, Polly waits on 429.

## ADR-031: Variant separation when creating products from the catalog, product link and channel price
**Date:** 2026-11-18
**Context:**
- "Create products/SKUs from unmatched" fetched 584 products from Trendyol and created 209 SKUs; 82 SKUs were linked to between 2 and 15 listings.
- The code grouped barcodes by model code + colour + size. On Trendyol colour and size were only read from attributes named "Renk"/"Beden" (TODO). For towels these names did not come through, so different colours and sizes of the same model were merged into a single SKU.
- Example: `Bambu85150000…006` and `Bambu50100004` (50×100, different stock code) were linked to BAMBU85150; 3 colours of CHAIN75150 became one SKU.
- Result: a single stock pool. Had writes been enabled, one colour's stock would have been sent to the others too, causing overselling.
- No stock had been written to the ledger (0 movements); the data was deleted and recreated.

**Decision:**
- **Trendyol catalog reading** (filterApprovedProducts response, verified in the docs):
  - `content.contentId`: each colour under the same productMainId is a separate content.
  - `variants[].attributes`: all variant attributes.
  - `variants[].productUrl`: the trendyol.com product page.
  - `variants[].price.salePrice` / `listPrice`.
  - Besides "Beden", "Ebat", "Boyut", "Ölçü", "Numara" are also read as size (TODO: doğrulanmalı — may vary by category).
- **Variant key** `c{contentId}|Attribute=Value…`. The content id separates variants even if the colour cannot be read.
- **Grouping when creating products** (`ChannelCatalogService.GroupKey`):
  1. If there is a variant key: model + key + stock code.
  2. If colour or size is known: model + colour + size + stock code.
  3. Otherwise each barcode is a separate SKU.
  - Different seller stock codes never merge. A second listing of the same variant (duplicated listing, ADR-023) is still linked to the same SKU.
- **Matcher:** the "model + colour + size" step is not applied if neither colour nor size is known. A new colour is not linked to an existing SKU's stock pool by model code alone; it falls into unmatched.
- **Listing record:** colour, size, variant (readable text), `urunLinki`, `kanalSatisFiyati`, `kanalListeFiyati` were added to the `ChannelListing.KanalVerisi` JSON. No schema change. Read-only; nothing is written to the channel.
- **Panel:**
  - A "Trendyol ↗" link under the product name in the Stock List and in Matching. Opens in a new tab without a referrer; only https addresses are shown.
  - A "Kanalda görünen" (shown on the channel) price column in the price preview.
  - The Hepsiburada and Beymen docs have no product page address → no link; the address format is not guessed.
- **Channel stock → ledger:** when some listings return no channel value (blacklist, archive), instead of the misleading "Channel value older than 24 hours", `ILAN_DEGERI_YOK` ("Some listings were not returned by the channel stock query") is shown. The stale-fetch check applies to listings that have a value.

**Not verified:**
- Trendyol variant attribute names in the towel/bed linen categories. Will be visible in the "Kanalda" (on channel) column of the Matching screen after a re-fetch.
- Whether `price.salePrice` includes VAT (ADR-028); labelled "shown on the channel" on screen.

### ADR-031 addendum: Hepsiburada and Beymen (2026-11-18)
- **Beymen:** "Kanaldan ürün çek" (fetch products from channel) now fetches from `GET /products` ("Product Listing"); previously `products/price-stock/search` was used and only id + barcode came back.
  - Read: name, model code, stock code, brand, category, colour (`platformColor.name`, otherwise `merchantColorCode`), size (`size.name`), status.
  - Price: `salesPrice` → list, `platformSalesPrice` → sale (same mapping as ADR-028).
  - Each productId is a separate variant → variant key `p{id}`; never merged when creating products.
  - Because colour and size are populated, Beymen products can match SKUs created from Trendyol at the model + colour + size step. If colour names differ between channels they fall into unmatched.
  - Reconciliation (stock reading) is unchanged: `products/price-stock/search`.
  - TODO: doğrulanmalı — the maximum page size and 10,000-record limit for `/products` are not documented; pages of 100 are used.
- **Hepsiburada:** `price` (field table: "the price of the listing") and `productName` are read from the listing query.
  - Each HBSKU is a separate variant (`h{HBSKU}`). This endpoint has no model, colour or size.
  - TODO: doğrulanmalı — JSON field names; the docs have a field table and an XML sample, no JSON sample.
- **Product link:** the Hepsiburada and Beymen docs have no product page address field → links only for Trendyol. The address format is not guessed.

## ADR-032: Automated tests on a separate database (PazaryeriHub_OtoTest)
**Date:** 2026-11-18 (product owner approval)
**Context:**
- Integration tests and Playwright shared `PazaryeriHub_Test` with trial mode.
- After the user fetched real Trendyol/Beymen data in trial mode and did "take into ledger", the OutboxIsle run by the tests processed those events too. The user's stock was counted as "sent" to the mock channel in the test application. No request went to a real channel; the records were fixed by hand.
- The tests could also change the user's API credentials and channel activity (fixed without an ADR: fixture restore).

**Decision:**
- **Connection:** `TestDatabase` uses the server and identity of the same connection string and always sets the database name to `PazaryeriHub_OtoTest`.
  - Source order unchanged: `PAZARYERIHUB_TEST_DB` or user-secrets `ConnectionStrings:PazaryeriHubTest`.
- **Creation:** if the database does not exist it is created: Turkish_CI_AS, RCSI, snapshot isolation, AUTO_CLOSE OFF (same as DatabaseBootstrapper).
- **Safety lock:** if the target is `PazaryeriHub_Test` the tests do not start.
- **Playwright:** uses the same database (`Database__AutoCreate=true`).
- **Trial mode** (`scripts/deneme-modu.ps1`): stays on `PazaryeriHub_Test`. The user's manual test data is not affected by tests.
- **Fixture restore** (channel settings, API credentials, capabilities, AppSetting, ChannelJobState) stays as an extra safeguard.

**Verification:** row counts and a CHECKSUM summary of 13 tables in `PazaryeriHub_Test` were identical before the tests, after the integration tests (135/135) and after Playwright (11/11).

## ADR-033: Channel status cards and understandable error display
**Date:** 2026-11-19 (product owner approval; reviewed with the UI/UX Pro Max checklist)
**Context:**
- Whether a channel was working was spread across four places. Whether the channel ran in Mock or Real mode and the selected environment were not visible in the panel at all (the cause of the Beymen "not fetching data" case).
- In trial mode capabilities looked "Açık" (on) while the global write lock blocked everything; this was only in a small description text.
- Error texts were shown raw ("Kanal hata döndü (HTTP 503): …"); the user was not told what to do. Status was only distinguished by a red row colour.

**Decision:**
- **`GET /api/channels/status`** (read, all roles): per channel the mode (`Kanallar:{KOD}:Mod`), whether API credentials exist, **only** the selected environment (Prod/Stage/Test), the global write lock, capabilities, job states and overall status.
  - No other field of the API credentials enters the response (an integration test verifies that the secret value is not in the response).
  - Overall status is the pure function `ChannelHealth.Evaluate`: KAPALI (passive) → SAHTE (mock) → HATA (no API credentials / permanent error) → DIKKAT (only temporary errors or never fetched) → CALISIYOR (working).
- **Error classification:** pure function `ChannelErrorExplainer.Explain`. It classifies the text the adapters already simplified: KIMLIK, ERISIM_REDDI, HIZ_LIMITI, KANAL_ERISILEMIYOR, YAZMA_KILITLI, DESTEKLENMIYOR, TEKRAR_ENGELI, GECERSIZ_VERI, BILINMEYEN (credentials, access denied, rate limit, channel unreachable, write locked, not supported, repeat blocked, invalid data, unknown).
  - For each type a title ("what happened"), a suggestion ("what to do") and whether it is temporary. Problems joined with " | " are split into a list (at most 3 + "N more problems").
  - A computed `errorInfo` was added to the `SyncQueueItem`, `JobStateItem`, `ChannelCommandDto`, `ChannelJobStateDto` responses; the stored text is unchanged.
  - **The proposed migration (0015, error type column) was not done:** the type is computed at read time from the stored text. Old records are classified without a schema change; if a new adapter message is added, the classifier and its unit test must be updated.
- **Panel:**
  - Settings was split into tabs (Kanallar / Stok kuralları / Kullanıcılar = channels / stock rules / users; `?sekme=`, `?kanal=`). The channels tab has status cards, the selected channel's settings (general, API credentials, capabilities, references) and a capability summary for all channels.
  - In trial mode a "Kanala yazma kilitli" (writing to channels locked) band appears at the top; the capability summary says "Açık · kilitli" (on · locked).
  - The top of the Overview has compact cards for active channels. "Kanal işleri" (channel jobs) is shown with Turkish job names, as "x dk önce" (x min ago), failures first and healthy ones optional.
  - `ErrorExplain` component: title, suggestion and a collapsible "Teknik ayrıntı" (technical detail). Used in the Sync Center, channel operations, the manual fetch row and the Overview. `ErrorBox` offers "Tekrar dene" (retry) on server errors.
  - Status is shown everywhere with icon + text + colour. `:focus-visible` focus ring, `prefers-reduced-motion`, `tabular-nums` in numeric columns and `aria-live` for fetch status were added.
- Existing components (`Card`, `badge`, `alert`, `tabs`, `stats`, `kv`) and colour variables were kept; no new colour was added.

**Verification:** unit (ChannelStatusTests 24), integration (ChannelStatusEndpointTests), Playwright (channel status scenario; the sync error scenario was updated to the new display). Checked manually in trial mode with the user's data.

## ADR-034: Global search, SKU detail screen, sales reports and order Excel
**Date:** 2026-11-19 (product owner request: items 3, 4 and 7 of the suggestion list)
**Context:**
- A product's state (balance, channel listings, sales, movements) was spread across four screens; there was no view focused on a single product.
- To find a record by SKU, barcode or order no you first had to go to the right screen.
- The Overview only showed today's channel revenue; there was no period comparison, cancellation/return rate or best-seller information.

**Decision:**
- **Global search** `GET /api/search?q=&limit=` (read, all roles; at least 2 characters, at most 100; at most 8 per group, upper limit 20):
  - SKU, in order: barcode (exact) → SKU code prefix → channel barcode / channel product code (exact) → product name (contains).
  - Order: channel order no prefix.
  - Because SKU code and order no have BIN2 collation, the prefix is searched both as is and with `UPPER` (non-Turkish rule, i → I); the column collation is unchanged.
  - No customer data is returned. In the panel, a "Hızlı bul" (quick find) box in the top bar (`/` or Ctrl+K, ↑/↓, Enter, Esc). SKU → `/stok/:id`, order → `/siparisler?order=:id`.
- **SKU detail** `GET /api/skus/{id}/detail` + the `/stok/:id` screen:
  - Product information, price, warehouse balances, channel listings (same calculation as the Stock List: `BuildRowsAsync` + `ComputeTargetsAsync`), 7/30-day net sales and last sale time, last 20 movements and last 20 orders.
  - Linked from the Stock List, critical stock, reports, order lines and search. The Movements screen takes a pre-filter with `?sku=`.
- **Sales report** `GET /api/reports/sales?from=&to=&channelId=` (read, all roles):
  - Days in Turkey time, both ends inclusive. Default last 30 days, at most 366 days; a reversed period → 400.
  - **Net = orders other than İptal and İade.** Revenue from `Order.Toplam` (amount reported by the channel); SKU revenue from the line amount (quantity × unit price). Cancellation rate = cancelled / all orders; return rate = returned / (all − cancelled).
  - The Overview's "today's revenue" is unchanged (does not subtract İade). There may be a small difference from the report for the same day; deliberately left as is.
  - Pure parts `ReportPeriod` and `SalesReportMath` (period resolution, UTC range, filling empty days with 0, rates); unit tested.
  - Top 10 best sellers (by quantity) and top 10 "in stock, did not sell in the period" (by physical stock). The number of unmatched lines is reported separately.
- **Order Excel** `GET /api/orders/export` (same filters as the order list; read, all roles):
  - One row per order line; **customer summary and shipping information are deliberately not selected** (KVKK; therefore open to all roles including Support).
  - At most 50,000 rows; if exceeded, 400 and "narrow the date range".
  - The filter condition is shared between list and export via `OrderService.FilterSql` / `FilterParameters` (behaviour unchanged).
- **Chart:** no library added. A single-series SVG bar chart (daily net revenue): no legend, the title names it; hover shows day, revenue, orders and channel breakdown; the same data in "Tablo olarak göster" (show as table). Colour is the existing `--primary` variable; no new colour. The channel breakdown is given by a table, not colour.
- **Out of scope:** accounting report, VAT breakdown, profit/cost (no cost data). Stock-out forecasting (suggestion 2) is separate work.

**Verification:** unit (SalesReportMathTests 13, SearchTermTests 4), integration (SearchDetailReportTests 7; the report test uses a random day in the past with a before/after difference, isolated from other tests' data), Playwright (2 new scenarios + Reports in the screen tour).

## ADR-035: Per-channel view in the Stock List and wrong-match warnings
**Date:** 2026-11-19 (product owner request: "keep the matching; to guard against wrong matches, let me see each marketplace's fetched stock list separately")
**Context:**
- Cross-channel matching (one SKU linked to listings on several channels, shared stock pool) is to be kept.
- The Stock List was ledger-centric only: each SKU row had channel cells. What a channel listing *corresponds to on the channel* (the channel's name, colour/size, stock code) was not visible; a wrongly linked listing went unnoticed.
- The product name and brand given by the channel were not written to the listing data (`KanalVerisi`); they only existed in the unmatched table.

**Decision:**
- **`GET /api/stock-overview/channels/{channelId}`** (read, all roles; `search`, `onlyDeviations`, `onlyReview`, paging). All listings of the channel; each row shows what the channel reports (barcode, channel product code, stock code, name, brand, colour/size, variant, stock fetched at the last reconciliation and its time, product link) ↔ the SKU it is linked to (code, barcode, name, colour/size) and the stock that should go (same `ComputeTargetsAsync` as the Stock List).
  - Summary counts (listings, to check, deviations, never fetched, unmatched waiting on the channel, last fetch) are for **the whole channel**, independent of the search.
  - Because warnings and channel name are computed in memory, all listings of the channel are read (~800 listings today; should move to SQL if it grows a lot).
- **Wrong-match check:** pure function `ListingMatchCheck.Evaluate` (unit tested). **It only produces warnings; it does not change the matching.** A warning for a field only if both sides have a value:
  - `BARKOD_FARKLI` (barcode differs) — not warned if the stock code confirms the match (e.g. duplicated listing, ADR-023).
  - `STOK_KODU_FARKLI` (stock code differs) — not warned if the barcode confirms it (the channel's own code). Comparison is case- and leading/trailing-whitespace-insensitive.
  - `RENK_FARKLI`, `BEDEN_FARKLI` (colour/size differ) — via `CatalogText.Normalize` (Turkish upper case; not fuzzy).
  - `AD_BENZEMIYOR` (name dissimilar) — trigram Dice similarity < 0.30 (`ChannelCatalogMatcher.NameSimilarity`; same measure as suggestions, threshold deliberately lower than the suggestion threshold of 0.60: channel names carry brand/colour/size suffixes).
  - Basis: `BARKOD` / `STOK_KODU` / `DIGER` (could not be confirmed by code: manual link, model match or code unknown). `DIGER` alone is not a warning.
- **Channel name and brand:** catalog fetch, channel product Excel and manual linking from unmatched also write `urunAdi` (300) and `marka` (100) to `KanalVerisi` (product data; no personal data). No migration.
  - For old listings without a name, it is read from a **linked** (`BAGLANDI`) unmatched record on the same channel matching by barcode/channel product code. If neither exists: "channel name unknown".
  - Side effect: because a field was added, existing listings are counted as "updated" once on the next catalog fetch (stock/matching unchanged).
- **Panel:** tabs in the Stock List: "Defter (tüm kanallar)" (ledger, all channels; previous view, unchanged) + one per channel (`?kanal=KOD`). The channel tab has summary boxes (to check / deviation filter on click), search, "Yalnızca kontrol gerekenler" (only those to check), "Yalnızca stok sapmaları" (only stock deviations); rows to check are yellow, deviating rows red; links from the linked SKU to the detail screen and from the unmatched count to the Matching screen.
- **Out of scope / next step:** permanently approving a warning as "correct match" (needs a new table) and removing/changing a match directly from the channel tab. Today corrections are made on the Matching screen.

**Verification:** unit (ListingMatchCheckTests 14), integration (ChannelStockListTests 3: side-by-side view + warnings + old listing name; filters + unmatched count + authorisation + 404; manual linking writes name/brand and keeps the match), Playwright (channel tabs scenario: duplicated Trendyol listing "Barkod farklı", deviation on Hepsiburada, navigating to SKU detail, ledger tab unchanged).

## ADR-036: Permanently approving a wrong-match warning as "correct match"
**Date:** 2026-11-19 (product owner request; the "next step" item of ADR-035)
**Context:** ADR-035 warnings were recomputed on every load. A match known to be correct (e.g. a duplicated listing with a different barcode) stayed in the "Kontrol et" (to check) list every time, hiding real problems.

**Decision:**
- **Table `ListingMatchApproval` (migration 0015):** listing, SKU at the time of approval, signature, warning codes, approver and time.
  - **Records are never deleted:** an undo (`GERI_ALINDI`) or re-approval (`YENILENDI`) closes it with `GeriAlan` / `GeriAlmaTarihi` / `KapanisNedeni`.
  - At most one open approval per listing (filtered unique index). If the listing is deleted, its history is deleted too (`ON DELETE CASCADE`; does not block listing deletion).
- **Approval is tied to a signature:** pure `ListingMatchCheck.Signature` (SHA-256). The signature is computed from:
  - SKU Id;
  - barcode, code, stock code, name, colour and size on both sides;
  - warning codes (unordered).

  Texts go through `CatalogText.Normalize`, codes are trimmed; mere formatting differences do not break the approval.
  - The signature is computed **on the server** from the listing's current data; it is not taken from the client.
  - If the data changes later the approval is considered **invalid**: the listing is linked to another SKU, the channel name changes, a new warning appears, etc. The warning returns with a "previous approval invalid" note. An approval never silently covers a different match.
- **Effect:** `NeedsReview = has warnings AND no valid approval`. The "Kontrol et" count and filter exclude approved ones; an "approved as correct match" count was added to the summary.
  - Warnings are not deleted; in an approved row they are shown faded, next to "✓ Doğru eşleşme · user · time".
  - **The matching (`ChannelListing.SkuId`) does not change.**
- **Endpoints:** `POST` / `DELETE /api/listings/{id}/match-approval`, permission `CatalogWrite` (Admin; same as the matching permission). Other roles see the approval.
  - A listing without warnings cannot be approved (409). If the same data is already approved no new record is opened. Two concurrent approvals leave a single record (`UPDLOCK` + unique index → 409).
  - Undo without an open approval → 404. Approvals and undos are logged to Serilog.
- **Panel:** "Doğru eşleşme, onayla" (approve as correct match) and "Onayı geri al" (undo approval) on the channel tab (with a confirmation dialog). An invalidated approval is marked separately on the row.

**Verification:** unit (ListingMatchSignatureTests 6; EmbeddedScriptsTests includes 0015), integration (ListingMatchApprovalTests 3: approval removes from list, warnings remain, re-approval single record, no warnings 409, matching unchanged; invalid when data changes, re-approval and undo keep history, second undo 404; roles 403, Support sees it, history deleted with listing), Playwright (approve → leaves "Kontrol et" → approver shown → undo → returns; Support cannot approve).

## ADR-037: Hepsiburada test environment (SIT) verification tool
**Date:** 2026-11-19 (product owner decision: one-off tool, write permission for the test environment only)
**Context:** Hepsiburada issues live API credentials once these steps are completed in the test environment: (1) product submission and trackingId, (2) stock and price push with the products in the inventory, (3) creating a test order and listing and packaging it via the API. The application had no product creation (out of scope), and writing to channels is locked in trial mode.

**Decision:**
- **No feature was added to the application.** A one-off command-line tool `tools/PazaryeriHub.Tools.HbSit` was written (`kontrol | katalog | listeleme | siparis | hepsi`, `--evet`, `--hbsku`).
  - Credentials are read from those entered in the panel: the `PazaryeriHub_Test` database, the same `IDataProtector` keys. Nothing is written to the database.
  - Each write step shows what it will send and asks for confirmation.
  - The report is written to the `hb-sit-rapor/<time>-<step>/` folder (`rapor.md` + raw `cagrilar.json`; no Authorization). The folder is in `.gitignore`.
- **New test endpoints:** `HepsiburadaSitClient` (in the adapter project). Endpoints and field names from the official docs; details in `docs/kanal-api-notlari.md`.
  - **Cannot be constructed with Prod credentials.** Every request address must be `https://*-sit.hepsiburada.com`.
  - Because the response schemas are not in the docs, it returns the response without interpreting it (`SitCall`).
- **The existing adapter is reused:** stock/price push + result, listing query, order fetch and packaging are done with the existing `HepsiburadaAdapter`; this is the code Hepsiburada will review.
  - The tool's `SitRecorder` handler records all requests and rejects non-SIT addresses before sending. The adapter cannot reach production in this tool.
- **Customer data:** the test order sends explicit "PazaryeriHub Test" values; no phone or e-mail is sent.
- **Verified in SIT** (adapter comments updated): the stock and price POSTs return `{"id"}`, the query goes `Ready → Done`. The listing response has no `productName`; this is why no channel product name comes from Hepsiburada.
- **For the test order, based on the service's own error message:**
  - `OrderNumber` can be given; a 10-digit numeric number was accepted.
  - A single attempt was made for "ShippingMethodId" (DeliveryOptionId = 1). It had no effect and was removed from the tool.
  - No field guessing was done (CLAUDE.md §10).

**Result (2026-11-19):**
- ✅ Catalog: trackingId received. But the docs' test barcodes give "HB product not found by barcode" in fastlisting.
- ✅ Stock and price push (Done), activate/deactivate, listing query.
- ⚠️ Bulk unlock works as an endpoint (1163 for an unlocked product).
- ❌ Inventory update 400 (deserialize).
- ❌ Test order: "ShippingMethodId cannot be empty".
- These two open questions will be sent to Hepsiburada with their traceIds.

**Verification:** unit (HepsiburadaSitClientContractTests 14: addresses, body fields, Basic Auth/User-Agent, Prod rejection, optional fields sent only when given, error body returned to the report), real run reports in SIT.

## ADR-038: Screens explain why when channel data is not real or there is no match
**Date:** 2026-11-20 (user feedback: products fetched from Hepsiburada do not appear in Channel stock → ledger)
**Context:**
- The Hepsiburada channel was connected to the test (SIT) environment. The 30 trial listings fetched did not match the ledger (no barcode, different seller stock code) and 0 listings were created on the channel.
- Channel stock → ledger said "First run reconciliation with 'Kanaldan şimdi çek'" on an empty table. The user ran reconciliation many times; on a channel with 0 listings this changes nothing.
- The catalog fetch report only said "0 matched" without saying why.

**Decision** (panel only; server and matching rules unchanged):
- `ChannelDataSourceNote`: warns if the channel is in mock mode ("no request goes to the real channel") or the API credentials point to the test environment ("incoming products are trial listings and should not be taken into the ledger").
  - Source: `/api/channels/status` (mode, environment).
  - Shown on the Matching → "Kanaldan ürün çek" and Channel stock → ledger screens.
- Channel stock → ledger: if the channel has no matched listings (`/api/stock-overview/channels/{id}` → totalListings = 0) it gives a clear warning: how many products are waiting for matching, with a link to Matching.
  - The empty-table message now depends on the reason: no listings / no difference or not fetched / reconciliation needed.
- Catalog report (`CatalogNoMatchHelp`): if no matches and no SKUs were created, it lists the reasons (number with non-matching stock codes, number without barcode and that no SKU is created from rows without barcode) and states the next step.

**Verification:** Playwright (new scenario; server responses made deterministic with `page.route`: Hepsiburada test environment, 0 listings, 3 unmatched) and the full set 17/17.

## ADR-039: The VAT rule for price pushes is also applied at push time
**Date:** 2026-11-20 (go-live audit; `docs/canliya-gecis-denetimi.md` item 2)
**Context:**
- Enabling the price capability depends on the adapter rule `PriceUpdateRule.CanEnable` (VAT-included must be verified in the official docs; ADR-028).
- This rule was only checked when the capability was changed, against the adapter registered at that moment. While the channel was in mock mode the capability could be enabled because the mock adapter allows it.
- When the channel switched to real mode the capability stayed ACIK. Hepsiburada FIYAT = ACIK was found in the trial database. Had the lock been lifted, prices with an unclear VAT status could have gone to the live channel.

**Decision:**
- `GuardedChannelAdapter.PushPriceAsync` also checks the real adapter's `DescribePriceUpdate()` rule after the capability gate.
- If `CanEnable` is false, `ChannelWriteBlockedException` is thrown and the request does not leave.
- The price pipeline (FiyatGonder) already treats this exception as "blocked": records wait without counting an attempt and a warning is logged. Stock and other writes are not affected.
- The capability record is not changed automatically (the user's decision). The report recommended setting it to KAPALI.

**Verification:** unit test (real Hepsiburada adapter + open gate → no price request leaves, stock does), unit 368/368, integration 149/149.

## ADR-040: A listing not found on the channel in the last reconciliation is recorded as "not on channel"
**Date:** 2026-11-20 (go-live audit; `docs/canliya-gecis-denetimi.md` item 5)
**Context:**
- Reconciliation wrote a `ChannelStockSnapshot` row for listings found on the channel; nothing was written for listings not found.
- Because screens read a listing's LATEST snapshot, a listing not found showed old (e.g. two-day-old) channel stock as if it were current, and the deviation was computed from that old value. In the trial database, 75 listings were not found in the 2026-11-20 Trendyol reconciliation; 19 showed a value dated 18.11 (e.g. `AxelH50100000` → 100 on the channel).

**Decision:**
- Migration `0016_kanalda_yok.sql`: `ChannelStockSnapshot.KanalStok` can be NULL. NULL = "not found on the channel in this fetch".
- Reconciliation also writes a `KanalStok = NULL` row for every ACTIVE listing not returned by the channel stock query. That way the latest snapshot is always the result of the latest fetch; old rows do not change (append-only, history kept).
- Meanings: no snapshot → "never fetched"; latest snapshot NULL → "not found on the channel in the last fetch"; latest snapshot with a value → channel stock.
- `MissingInChannel` (= `ChannelStock is null && FetchedAtUtc is not null`) was added to the contracts: `ChannelStockCell` (Stock List ledger tab, SKU detail), `ChannelStockListRow` (channel tab), `ReconciliationRow` (Sync Center), `IntakeChannelValue` (Channel stock → ledger). `HasDeviation`/`Deviation` were already computed only from snapshots with a value; a listing not found on the channel is not counted as a deviation.
- Channel tab: the "never fetched" count only counts listings without a fetch; new "not found on the channel in the last fetch" count (`MissingCount`).
- Channel stock → ledger: a listing not found is treated as having no value and does not take part in the "stale fetch" time; consistent with the existing `ILAN_DEGERI_YOK` / `KANALDA_DEGER_YOK` markers (an old value is no longer suggested with `ESKI_CEKIM`).

**Alternatives:** A separate `KanaldaYok BIT` column + KanalStok=0: a zero value could be misread and would produce deviations. A separate table: every read query would have to change. NULL overlaps with the existing "no value" meaning; read queries did not change.

**Out of scope:** No writes to channels; matching rules unchanged. The Sync Center "deviations" list shows listings without a value (as before); "not on channel (not found in the last fetch)" is now distinguished from "not fetched".

**Verification:** unit 372/372, integration 150/150, Playwright 17/17.

## ADR-041: Trendyol sale price accepted as VAT-included (user approval)
**Date:** 2026-11-20
**Context:**
- With ADR-039, price push was tied to `PriceUpdateRule.CanEnable = Supported && VatIncluded == true`. The official Trendyol docs only say for `salePrice` that it is the product's sale price (TSF); there is no statement about VAT included/excluded (re-read on 2026-11-20). Therefore the Trendyol FIYAT capability could not be enabled.
- In a seller panel screenshot shared by the user, "Trendyol Satış Fiyatı" (Trendyol sale price) and "Müşterinin Gördüğü Fiyat" (price the customer sees) have the same value.

**Decision:**
- With user approval (option: "accept as VAT-included based on panel evidence") `TrendyolAdapter.DescribePriceUpdate()` → `VatIncluded: true`. The note and source fields state clearly that this is a user-approved decision and that the official docs contain no such statement.
- Beymen is already VAT-included (from the official docs, ADR-028). Hepsiburada unchanged: `CanEnable` false, FIYAT stays off.
- Enabling the capability is separate from this decision: in trial mode, while the write lock (`Kanallar__YazmaKapali`) is on, no price goes to any channel. At go-live, once the lock is lifted, prices go to channels with FIYAT=ACIK.

**Risk:** If Trendyol later documents that it expects VAT-excluded prices, prices will be sent wrong. After the first push in production, the "Müşterinin Gördüğü Fiyat" of a few products should be checked in the seller panel (`docs/canliya-gecis-denetimi.md`).

**Verification:** `PriceContractTests` and `TrendyolAdapterContractTests` (Trendyol `CanEnable` true).

## ADR-042: Per-listing stock rule, channel product images and editing stock + price in one place
**Date:** 2026-11-20
**Context:** The user wanted (1) to send different stock per platform, (2) to see the channels' thumbnails to catch wrong matches visually, (3) to edit stock and price in one place as in the marketplace panels. The matching and single-ledger principles are kept.

**Decision:**
- **Stock rule (user choice: "per-listing upper limit / fixed, never exceeds the ledger"):** `ChannelListing.StokKuralTip` (`UST_LIMIT` | `SABIT` | NULL) + `StokKuralDeger`, `StokKuralDegistiren`, `StokKuralTarih` (migration `0017_ilan_stok_kurali_ve_gorsel.sql`; CHECK that type and value are both set or both empty).
  - Pure calculation `StockAllocator.Allocate(..., ListingStockRule? rule)`: low-stock threshold first; `UST_LIMIT` (upper limit) → MIN(value computed with share and channel limit, X); `SABIT` (fixed) → MIN(X, sellable, channel upper limit) (replaces the channel share). The result never exceeds the sellable stock in the ledger; oversell protection is unchanged.
  - `SyncStore.ComputeTargetsAsync` applies the rule; so stock push, panel, reconciliation and Channel stock → ledger see the same target.
  - API: `GET/PUT /api/stock/listings/{id}/rule` (write: Admin). A change writes an `EslestirmeDegisti` outbox event in the same transaction → existing OutboxIsle → STOK queue → StokGonder. The endpoint makes no channel call.
  - A column instead of a separate table: the same approach as the per-listing price (`FiyatOverride`); no join is added to the target query.
- **Images:** `ChannelCatalogEntry/ChannelCatalogItem.ImageUrl`; only absolute https and ≤1000 characters (`ListingChannelData.HttpsOrNull`).
  - Beymen: product list `images[].thumbnailPath` (otherwise `originalPath`), from the official sample response.
  - Trendyol: `images[].url` of the `filterApprovedProducts` content. The docs' sample is a relative path; the real response is absolute https (`cdn.dsmcdn.com`; 2026-11-20 trial-mode catalog read, images on 200/200 listings). Relative addresses are still not taken.
  - The Hepsiburada listing response has no image; none is shown.
  - `KanalVerisi.gorsel` on a matched listing, `UnmatchedChannelItem.GorselUrl` on an unmatched product. The image is loaded in the browser from the channel's CDN (no referrer sent); the server does not download/store images.
- **Panel:** Stock List → channel tab shows on each row the channel image, the price shown on the channel, the stock rule (Ortak havuz / Üst limit / Sabit = shared pool / upper limit / fixed) and the per-listing price; changes are written with a single "Değişiklikleri kaydet" (save changes) (price via the existing `PUT /api/prices/listings/{id}/override`). The channel's FIYAT capability state is shown above the rows. "Eşleşmemiş kanal ürünlerini de göster" (also show unmatched channel products) lists the channel's unlinked products (with image, read-only) in the same tab. In SKU detail the images of linked listings side by side; thumbnails in the Stock List ledger tab and in Matching.

**Out of scope:** No "send now" button that writes directly to the channel was added; pushes go through the existing pipeline, subject to the capability state and write lock (user choice: "in the live installation, once the lock is lifted"). Stock/price is not edited for unmatched products (the ledger is authoritative; link to a SKU first).

**Verification:** unit 392/392 (new: ListingStockRuleTests 13, catalog image contract tests, `gorsel` reading), integration 151/151 (new: rule API → outbox → mock channel, never exceeds ledger, invalid rule 400), Playwright 18/18 (new: stock rule + price save/undo in the channel tab).

## ADR-043: Product status on the channel is shown and filterable; it does not make the listing passive

**Date:** 2026-11-21 · **Status:** Accepted

**Context:** Trendyol (`filterApprovedProducts`) and Beymen (`GET /products`) catalog fetches apply no status filter; products not for sale are returned too. In the trial-mode database 412 of 584 Trendyol listings are "Satışta" (on sale) (79 blacklisted, 68 not on sale, 24 archived, 1 locked), and 50 of 194 Beymen listings are "Satışta" (72 not on sale, 36 out of stock, 25 not selected, 11 awaiting revision). The channel status was stored in `KanalVerisi.kanalDurumu` but not visible in the channel tab; only Trendyol "Arşivlendi" (archived) made a listing PASIF.

**Decision:**
- `ChannelSaleState.Classify` (pure function): raw text → `SATISTA | STOK_YOK | SATIS_DISI | BILINMIYOR` (on sale | out of stock | not for sale | unknown). Only texts seen in real responses are recognised (Turkish characters/case/whitespace differences don't matter); unrecognised text is BILINMIYOR (no guessing).
- The channel stock list row carries `ChannelStatus` (raw) + `SaleState`; the list carries `SaleStateCounts` for all listings of the channel. Filtered with `GET /api/stock-overview/channels/{id}?saleState=…`; invalid value 400.
- Panel: a "Kanaldaki durum" (status on channel) column (badge + channel text) and a "Kanaldaki durum" filter with counts in the channel tab.
- **Listing status (AKTIF/PASIF) and stock push do not change.** Making a not-for-sale listing passive automatically would delay stock/price updates when the product is put back on sale; in the full shared pool, stock sent to a not-for-sale listing does not reduce other channels.

**Verification:** unit 410/410 (new: ChannelSaleStateTests), integration 152/152 (new: status fields, 4 filters, counts, invalid value 400), Playwright: status column + filter steps added to the ADR-035 scenario (18/18; the selector in the new step was fixed on the first run).

## ADR-044: Channel product ↔ linked SKU side by side in the matching list

**Date:** 2026-11-21 · **Status:** Accepted

**Context:** The "Eşleştirmeler" (matchings) table on the Matching page only showed codes (SKU, channel product code, barcode); to see which channel product was linked to which product you had to go to the Stock List channel tab.

**Decision:**
- A `GET /api/listings` row (`ListingDto`) carries the name, image and status reported by the channel, plus the linked SKU's product name, barcode, colour/size; the match basis (`MatchBasis`) and warning count are computed with ADR-035's `ListingMatchCheck` (a single rule).
- Search also looks at the product name and the channel name. Because the channel name may be stored with Turkish characters escaped in the `KanalVerisi` JSON, `JSON_VALUE(KanalVerisi,'$.urunAdi')` is used instead of a plain LIKE.
- Panel: the table is laid out as "Channel product (image, name, codes, variant, channel status, link) → Linked SKU (product name, colour/size, barcode) · Match". On a row with warnings, an "N warnings, check" link goes to the Stock List channel tab; approval and detailed warnings stay there (one place).
- For old listings (no name in the channel data) this list does not read a fallback name from the unmatched record; the channel tab does. Deliberate: the list is a paged EF query and should not need an extra join.

**Verification:** unit 410/410, integration 152/152 (matching API test: comparison fields + search by channel name), Playwright 19/19 (new: both sides of the Matching list + jump from warning to channel tab).

## ADR-045: Installing on your own computer — Windows service, local network access, user management and audit log

**Context:** The user will install the application on their own computer (a device separate from the development machine). Requirements:
- The application should run by itself.
- Other devices on the same local network should be able to reach the panel.
- An admin should be able to add and remove users and inspect all records (who did what).

docker-compose was not suitable for production (Developer SQL, sa account, non-persistent keys and logs; go-live audit items 3 and 9).

**Decision — runtime:**
- **Windows service** (`Microsoft.Extensions.Hosting.WindowsServices`), not an exe.
  - Delayed automatic start, runs without a logged-in session, restarts on crash (sc failure).
  - The panel is served from the same process; a single port.
- **Account:** the service runs under a virtual account (`NT SERVICE\PazaryeriHub`). No admin rights, no stored password.
- **SQL:** default is SQL Server Express on the same computer. Connects with Windows authentication; the service account gets `db_owner` only on this database. If SQL Server is on another computer, a SQL user is used.
- **Folders:** program `C:\Program Files\PazaryeriHub`. Settings, encryption keys and logs under `C:\ProgramData\PazaryeriHub`; only SYSTEM, Administrators and the service can access this folder. Updates replace the program folder; data is kept.
- **Encryption keys:** kept in the persistent folder and additionally protected with **DPAPI (machine level)**. Even if the file is copied, it cannot be opened on another computer. Therefore channel API credentials must be re-entered in a moved database.
- **Settings file:** `ayarlar.json` is only read in an installed run (service, `--kurulum`, `--kurulu`). Development and trial mode do not read this file; if an installed copy exists on this machine, trial mode does not connect to it. In an installed run the content root and working directory are the program folder (services start in System32).
- **Setup step:** `PazaryeriHub.Api.exe --kurulum` is one-off: creates the database, updates the schema, adds the first admin and exits. On error the exit code is 1. The first admin's password only exists in that process's environment variable.
- **Network:** Kestrel listens on `http://*:<port>` (default 5090). The firewall rule is opened only for the **Private and Domain** profiles; on a Public network the installer warns.
  - HTTP is used on the local network; the cookie is still HttpOnly and SameSite=Strict.
  - No HTTPS certificate for now since it would show a warning on every device on the local network; the guide states that it must not be exposed to the internet.
- **Safe start:** after installation, writing to channels is LOCKED and all channels are Mock. `kanal-ayari.ps1` changes channel mode and the write lock and restarts the service (step-by-step go-live; KURULUM.md §5). softcotton cannot be switched to real mode.
- **Package:** `kurulum/paket-olustur.ps1` publishes self-contained win-x64 (no .NET needed on the target), and bundles the panel, install/uninstall/channel-setting scripts and KURULUM.md into a single zip. The package contains no passwords, connection details or keys.
  - Scripts are UTF-8 with BOM: Windows PowerShell 5.1 misreads Turkish characters in files without a BOM.

**Decision — user management:**
- User **deletion** was added: `DELETE /api/users/{id}`. History is not broken because user names in records are text.
- **The session is validated on every request** (cookie `OnValidatePrincipal`):
  - An open session of a deleted or deactivated user becomes invalid immediately.
  - Role changes apply without waiting.
  - Cost: one primary-key read per request. Negligible for a local installation with few users.
- **An admin cannot lock themselves out:**
  - An admin cannot delete themselves, deactivate themselves or remove their own admin role.
  - The **last active admin** cannot be removed (serializable transaction + UPDLOCK).

**Decision — audit log:**
- New table `dbo.AuditLog` (migration 0018). Recorded:
  - Every write request under /api (non-GET): user, role, method, path, HTTP result, IP, duration.
  - Successful and failed logins (with the attempted user name), logouts.
- **Not recorded:** request body and query string (may contain passwords, API keys, customer data).
- If the record cannot be written, the actual operation is not affected; only a log entry is made.
- `GET /api/audit` Admin only; filters for user, type, date, path and "errors only".
- The "İşlem Geçmişi" (audit log) menu in the panel is only visible to admins. Paths are translated into readable operation names (e.g. "Kullanıcılar · silme" = users · delete).

**Known gaps:**
- No HTTPS (local network HTTP).
- No automatic database backup; SQL Express has no Agent, so the guide recommends manual backups or Task Scheduler.
- Unlimited retention for the audit log (small rows).
- `kur.ps1` and `kaldir.ps1` were **not installed and tried as a service** on the development machine: the service and firewall were not changed on this machine. The published package was tried on this machine in console mode with a temporary settings file and a temporary database.

**Verification:**
- Automated tests: unit 414/414, integration 156/156 (4 new tests). Playwright: the previous 19 scenarios passed in a full run; the new scenario (add/delete user, open session closed, audit log) was run separately after a fix and passed.
- Package trial (`--kurulum` + `--kurulu`), all verified:
  - The setup step created a temporary database, installed the schema, added the first admin; exit code 0.
  - `/health` returned 200 on localhost and on the machine's network IP.
  - The panel opened, login 200, the audit log showed the login record.
  - The key file is encrypted with DPAPI (no plain key); logs were written to the configured folder.
  - The temporary database and folder were deleted afterwards.

## ADR-046: Moving data from the old computer (backup → kur.ps1 -VeriYedegi)

**Date:** 2026-11-22
**Context:** The user wants to move all data entered in trial mode (products, matchings, stock ledger, orders, users) to the computer they will install. This data is in the `PazaryeriHub_Test` database on the development computer (SQL Server 2025 Express, version 17), accessed with a SQL user. On the target the service connects with Windows identity (ADR-045). Channel API credentials are encrypted with this computer's Data Protection key.

**Decision:**
- The unit of transfer is a **full database backup** (.bak, COPY_ONLY + CHECKSUM, verified with RESTORE VERIFYONLY). Chosen over table-by-table export: schema, indexes, stored procedures, database settings (READ_COMMITTED_SNAPSHOT), Hangfire tables and the DbUp version table come over as-is; IDENTITY values and relations are preserved.
- `kurulum/veri-yedekle.ps1` (old computer): takes the backup into the server's backup folder, copies it to `dagitim/`, writes the source version. Does not write to the source.
- `kurulum/veri-geri-yukle.ps1` (in the package) is called by `kur.ps1 -VeriYedegi` only on **first install**, before the `--kurulum` step (without creating an empty database):
  - Stops if a database with the same name exists; does not overwrite.
  - Gives a clear error if the backup is from a newer server version (SQL Server cannot restore to an older version).
  - Moves the files to the target server's default data/log folders.
  - Cleanup (only in the new copy): old SQL users without a matching login are removed; `Channel.KimlikSifreli` is set to NULL (cannot be decrypted here; re-entered in the panel); old `HangFire.Server` records are deleted; the database owner is set to `sa`.
- **Seed user in setup mode:** because the moved database has users, the old rule ("in production only if there are no users at all") skipped the admin entered in `kur.ps1`; the user would have been stuck with trial mode's `demo-yonetici` with a random password. Now in `--kurulum` mode a missing seed user is **added** and an existing one's password is **not touched**. Normal production start is unchanged.
- SQL user/password are not moved: the target uses Windows identity (`NT SERVICE\PazaryeriHub`), permissions are granted by `kur.ps1`.

**Consequences / known limits:**
- The target must have at least the source version installed (currently SQL Server 2025 Express); the guide was updated.
- Restore works when SQL Server is on the same computer as the target.
- Trial records in the trial database (e.g. HB SIT orders, `demo-yonetici`) are moved too; they can be cleaned up from the panel.

**Verification:** integration tests `SetupSeedUserTests` (2 tests: normal production start does not add; setup mode adds and does not change an existing password). On this computer: `PazaryeriHub_Test` was backed up (39 MB) → restored as `PazaryeriHub_AktarimDeneme` (184 products, 740 SKUs, 6 orders, API credentials of 3 channels cleared); a second restore was refused; the new package's `--kurulum` updated the schema, added `yonetici`, login 200, order list 200. The trial database was deleted. Removing an unmatched SQL user could not be tried here (the same server has that login).

## ADR-047: Forgotten admin password (kur.ps1 -YoneticiParolaSifirla)

**Date:** 2026-11-23
**Context:** On an installed system, if the admin password is forgotten (or `yonetici` was never created in a moved database) there was no way out from the panel: in production the seed user is only added if missing, an existing password is not touched (ADR-046). On this computer's installation, kur.ps1 re-run without deleting the settings folder was treated as an "update" and `yonetici` was never added.

**Decision:**
- `kur.ps1 -YoneticiParolaSifirla [-YoneticiKullanici <name>]`: asks for the new password twice (nothing changes if they don't match) and passes the seed user with `Kimlik:SeedPasswordReset=true` to the setup step (`--kurulum`).
- `UserService.SeedAsync`: the reset flag is ONLY valid in setup mode; add-or-update is applied (password, Aktif=1, lockout and failed-login counter reset, role = the seed role, i.e. Admin). The flag is ignored on normal service start.
- Authorisation model: a reset can only be done by the machine's Windows administrator (the script requires admin, the password is passed only to the setup process via an environment variable and removed immediately). There is no "forgot my password" in the panel; a local network application has no channel like e-mail verification.

**Verification:** integration: `SetupSeedUserTests` 4/4 (reset changes the password, reopens a passive/locked/Support account and makes it Admin; flag ignored on normal start). With the published package (on a copy of the moved database): reset created `yonetici` when missing (login 200); setup without the flag did not change the password; after another reset the old password 401, the new one 200. `kur.ps1` itself requires admin rights, so it could not be run in this session.

## ADR-048: Per-channel approval for stock pushes

**Date:** 2026-11-23
**Context:** In live use, a "Channel stock → ledger" transfer lowered the ledger for 14 SKUs and these values were sent to Trendyol immediately; the user had not wanted this change. The STOK capability was ACIK by default; the "Deneme (tek tek onay)" (trial, approve one by one) option in the panel did NOT require approval for stock (it only applied to channel commands). User request: when stock is about to change, show in detail which product will change to what on which channel and ask for approval; each marketplace's push should be selectable separately with a checkbox.

**Decision:**
- STOK capability `DENEME` now really means **"Onaylı"** (approval required): StokGonder only claims records with `SyncQueue.OnaylananDeger` set and sends the **approved value**. If the value computed at push time differs from the approved one, the approval is dropped and the record goes back to approval (not counted as an attempt).
- `KAPALI`: the record is not claimed, not counted as an attempt and does not fall into HATA (previously it counted as an error at the write gate and became HATA after 5 attempts). A write gate block (global lock) also waits without counting an attempt (same as the price job).
- Default STOK = `DENEME`; migration 0019 changes existing `ACIK` records to `DENEME` (user request). Can be set back to `ACIK` per channel.
- Approval screen (Sync Center): channel checkboxes + counts, product image, SKU/barcode, currently on channel (last reconciliation), last sent, to be sent, difference; row selection; "Yalnızca azalanlar" (only decreases); a per-channel summary before send/reject (decrease/increase/first push/dropping to 0). Approval is made with the value seen on screen; if it changed meanwhile the record is skipped.
- A rejected record becomes `IPTAL` (new status); a new record is opened when stock changes again.
- The "Channel stock → ledger" confirmation dialog now shows how many SKUs will decrease or increase, those dropping to 0, and examples.
- Endpoints: `GET /api/sync/stock-approvals`, `POST .../approve` and `.../reject` (Admin). `AwaitingApproval` added to the summary row.

**Consequences / trade-off:** On an approval-required channel, after a sale the other channels' stock also stays old until approval (overselling risk). This is a deliberate consequence of the user's "approve every stock change" request; the per-channel "Açık" option remains.

**Verification:** integration: 5 new tests in `SyncPipelineTests` (not sent without approval, the approved value goes; re-approval after change; rejection; no attempt counted when KAPALI; Admin only) + default capability test updated; integration 165/165, unit 416/416. Playwright: new scenario (channel checkbox, row selection, approval with summary) passed; the "failed sync" scenario was updated with a channel filter because of a new record in the demo data. The ADR-036 scenario (logout → Support login) failed in two runs (also on the previous commit); in the next full run (ADR-049) 22/22 passed → flaky, to be watched.

## ADR-049: Per-product channel prices (same SKU, separate price per channel)

**Date:** 2026-11-23
**Context:** The price screen only showed a per-channel preview; to see the prices of the same SKU on different marketplaces and update them separately per channel you had to open each channel and enter them one by one via the "Elle fiyat" (manual price) prompt. User: "let me update the prices of the product matched to the same SKU differently on different platforms", "small notes and details".

**Decision:**
- No new model: the per-channel price is kept in the existing **listing manual price** (`ChannelListing.FiyatOverride`, ADR-028); calculation/push/approval/threshold/VAT rules apply unchanged.
- `GET /api/prices/skus?search=` → per SKU: image, SKU price (sale/list) and a preview row for each channel listing (shown on channel, to be sent, last sent, manual/floor, status, problem), the channel's FIYAT capability and listing status. Only SKUs with matchings; page size 25.
- `PUT /api/prices/listings/overrides` (Admin): several listing prices in a single transaction; if one row is invalid none is written. Each change with PriceHistory (ILAN_FIYATI) + a FiyatDegisti outbox event (same as the single endpoint).
- Panel: a "Ürün bazında kanal fiyatları" (per-product channel prices) table (channel columns, in-cell editing, changed cell yellow, invalid red, "Değişiklikleri kaydet (N)" + per SKU/channel "old → new" summary, warning for channels with price push disabled); "Nasıl çalışır?" (how it works) notes and cell hints; product image in the channel preview table.
- The preview row calculation was moved into a single helper (`BuildRow`); the channel preview and product view use the same logic.

**Note:** On the installed system the Trendyol and Beymen FIYAT capability is "Açık" (carried over from the trial database); a manual price within the threshold goes to these channels without approval. The user was advised to use Approval-required/Off.

**Verification:** integration (`PricePipelineTests`): separate prices on two channels, removing one channel's manual price, history records; nothing written on an invalid row; Warehouse 403. Integration 167/167. Playwright: new scenario + price/all-screens scenarios passed. Visual check in the browser in trial mode.

## ADR-050: Edit Price & Stock: price and stock of a matched product in one row

**Date:** 2026-11-25 · **Status:** Accepted

**Context:** The user wanted to see every product in one row as in the Trendyol seller panel (image, name, code, barcode, colour, status, price, stock) and edit the price and stock of all matched products in one place. Their choices: "one row per product" (channels side by side) and stock box = "ledger stock" (not channel-specific stock; the single-ledger principle is kept).

**Decision:**
- The per-product table from ADR-049 was extended; a new menu page **Fiyat & Stok Düzenle** (Edit Price & Stock, `/urun-duzenle`) shows the same component full page; the section on the Price page is the same.
- A `GET /api/prices/skus` row additionally has: colour/size, ledger stock (Physical, Reserved, Safety, Sellable; total of all warehouses), read time (`ReadAtUtc`, database clock); for each channel listing the status reported by the channel (`kanalDurumu`), the channel stock at the last reconciliation, the stock to be sent (`SyncStore.ComputeTargetsAsync`: share, channel limit, listing rule), the last sent stock and the STOK capability state.
- `POST /api/stock/available` (Admin): rows (SkuId, target sellable, physical as seen). Reuses the safe write of Channel stock → ledger (`usp_KanalStokAl`), source `ELLE_STOK` (manual stock): Physical = Reserved + Safety + target; a row is rejected if Physical changed after the read; later reservations are subtracted from the target; each row in its own transaction (SAYIM movement + outbox). Active listings of the applied SKUs are queued; the push is subject to the channel's STOK capability (approval-required → Sync Center approval). The shared loop was moved into `ChannelIntakeService.ApplyRowsAsync`.
- Panel: a "Stok (defter)" (ledger stock) column (sellable box, preview of new physical), status and "on channel · to be sent" stock in the channel cell (orange if different); a single "Değişiklikleri kaydet (N)" shows an "old → new" summary with STOK/FİYAT sections for price + stock.

**Out of scope:** Commission, buybox, "lowest price of the last 10 days" and similar marketplace panel fields: no verified endpoint that fetches this data is used (no invention). Channel-specific stock is not on this screen; if needed use the ADR-042 listing stock rule (Stock List → channel tab).

**Verification:** integration (`SyncPipelineTests`): row stock/channel fields; manual stock → ledger (SAYIM, ELLE_STOK) → mock channel, row with changed physical rejected, Warehouse 403. Unit 416/416, integration 169/169. Playwright: new scenario; 22/23 in a full run (race in the "Order list" scenario: an old row was clicked after filtering; the test was fixed to wait for the right row and passed on repeated runs). Visual check with real catalog data in trial mode.

## ADR-051: Per-channel stock in Edit Price & Stock; the Price tab simplified to "Price Rules"

**Date:** 2026-11-25 · **Status:** Accepted

**Context:** Besides the shared (ledger) stock, the user wanted to change per-channel stock on the same screen. Also, since the product table on the Price tab was the same as Edit Price & Stock, they wanted the menu simplified for end users.

**Decision:**
- Per-channel stock is done with the **SABIT** (fixed) type of the ADR-042 listing stock rule (no new table/endpoint): a "kanal stoğu" (channel stock) box in the channel cell; empty = shared stock (rule removed), a number = fixed quantity for that listing. The sent value is `MIN(quantity, sellable, channel upper limit)`: never exceeds the ledger, oversell protection unchanged. The ledger does not change.
- The `GET /api/prices/skus` channel row carries `StockRuleType`/`StockRuleValue`. If there is an UST_LIMIT rule the cell says "at most N"; typing a number replaces it with SABIT (shown in the summary).
- Saving is done per listing with the existing `PUT /api/stock/listings/{id}/rule` (each in its own transaction + EslestirmeDegisti outbox). The summary's "KANAL STOĞU" section shows old → new and warns for quantities exceeding the ledger.
- Menu: "Fiyat & Stok Düzenle" under the Stock List; "Fiyat" → **Fiyat Kuralları** (price rules: pending price approvals, channel rules/preview, SKU base price, settings, history). The per-product table was removed from the Price page (the component only lives in Edit Price & Stock); a redirect note at the top of the page. On-screen notes were shortened to brief bullet lists.

**Out of scope:** Rule/price editing in Stock List → channel tab was left in place (not deleted); a candidate for later simplification.

**Verification:** integration: rule fields in the row and the to-be-sent value after SABIT; unit 416/416, integration 169/169. Playwright: channel stock added to the ADR-050 scenario (Trendyol 0 → other channel shared, ledger unchanged → undo); menu names updated in tests. A full run on a slow machine gave 19/23; "All screens" (caused by the menu name) was fixed, Order list and ADR-035 passed on retry; ADR-036 (Matching, unrelated to this change) is still flaky. Visual check in trial mode.

## ADR-052: Stock List channel tab read-only for stock and price

**Date:** 2026-11-25 · **Status:** Accepted

**Context:** Stock/price editing existed both in Stock List → channel tab (ADR-042) and in Edit Price & Stock (ADR-050/051). The user wanted the channel tab to be view-only.

**Decision:**
- The "Stok ve fiyat" column in the channel tab became a read-only summary (`ListingSummary`): stock setting (shared stock / channel-specific N / at most N), to be sent and last sent stock, price (manual badge, shown on channel, last sent). Rule/price fields, the save bar and draft logic were removed.
- A "Düzenle →" (edit) link on the row opens `/urun-duzenle?ara=<SKU>`; Edit Price & Stock starts pre-searched with the `ara` parameter.
- "Doğru eşleşme, onayla" / "Onayı geri al" stayed in place: they are match checks, not stock/price (ADR-036), and exist on no other screen.
- The API is unchanged (`PUT /api/stock/listings/{id}/rule`, `PUT /api/prices/listings/{id}/override` remain for Edit Price & Stock and other clients).

**Verification:** TypeScript build clean. Playwright: the ADR-042 scenario was rewritten as read-only + "Düzenle" redirect and passed; ADR-035, ADR-050 passed; "All screens" timed out on the first run because Reports loaded slowly, passed on retry. Backend unchanged, so unit/integration were not re-run.

## ADR-053: Surfacing suspicious matches: size comparison, "Matches to review" filter, re-review when the variant changes

**Date:** 2026-11-25 · **Status:** Accepted

**Context:** On the Matching screen the channel product and the internal SKU were side by side (ADR-044), but spotting the difference was left to the operator. The product owner's requests:
- A filter for matches to review.
- If the internal SKU is 70×140 Anthracite and the channel variant is 50×90 Anthracite, the row should say "Ebat farklı" (size differs).
- If the field is empty it should say "Ebat bilgisi eksik" (size information missing).
- If the barcode or variant of a previously approved listing changes later, the listing should go back to review.

Previous state: sizes were compared as text, so "70x140" and "70 x 140 cm" counted as different. No warning when a field was empty. The channel variant text was not part of the approval signature.

**Decision:**
- **Size parsing: pure `SizeDimensions.Parse`.** Reads "70x140", "70 × 140 cm", "140*70", "200x220x30" and "1,5x2".
  - Numbers are sorted ascending, so "140x70" = "70x140".
  - If the text contains more than one different size (e.g. a set product) no size is read; returns null.
- **Where the size is read from, in order:**
  - Channel side: size field, then channel variant text ("Ebat: 50x90"), then channel product name.
  - SKU side: size field, then product name.
- **Warnings (`ListingMatchCheck`):**
  - `EBAT_FARKLI` "Size differs": both sides have a size and the numbers differ.
  - `BEDEN_FARKLI`: sizes without dimensions (S/M/L…) are compared as text as before.
  - `EBAT_EKSIK` "Size information missing": one side has a size, the other has none at all.
  - If the channel's product information was never read (no name, variant or size; e.g. a manually entered listing), the channel side counts as "unknown" and is not called missing. That way listings whose catalog was not fetched do not flood the list.
- **Approval signature v2:** the channel variant text is also part of the signature (`CatalogText.Normalize`; mere formatting differences do not break it). The barcode was already in it.
  - If the barcode or variant changes after approval, the approval becomes invalid and the listing goes back to review.
  - **Side effect:** approvals from before this version have a v1 signature. Previously approved listings that still have warnings show up once as "previous approval invalid" and need re-approval. This is deliberate: an old approval did not cover the variant, so it is not silently treated as valid.
- **`GET /api/listings?onlyReview=true`:** row warnings, approval and `NeedsReview` come from the same reader as the channel tab. The channel name fallback and approval signature are consistent across the two screens.
  - `warnings`, `approval` and `needsReview` were added to the rows.
  - With the filter on, all listings matching the search are read, filtered in memory and then paged, because warnings are not computed in SQL.
  - With the filter off, only the listings on the page are read.
- **Panel (Matching):**
  - An "İncelenecek eşleşmeler" (matches to review) checkbox and an "N matches need review" note.
  - Warning tags on the row: size differs, size information missing, barcode differs, etc.
  - A "✓ Doğru eşleşme" (correct match) badge and an "Önceki onay geçersiz" (previous approval invalid) note.
  - An "İncele / onayla →" (review / approve) link opens the Stock List channel tab with the SKU searched and "only those to check" on (`?ara=`). Approval and undo stay there (ADR-036).
- **The matching (`ChannelListing.SkuId`) does not change;** warnings are informational only.

**Verification:**
- **Unit:** `ListingSizeCheckTests` 22 tests: size parsing, different/same size, reading from variant and name, missing, unknown channel, text size, signature with variant. `ListingMatchCheckTests` were also updated (70×140 ↔ 50×90 is now `EBAT_FARKLI`). Unit tests 438/438.
- **Integration:** `ListingReviewFilterTests` 2 tests: the filter returns listings with different and missing sizes; an approved one disappears; returns when variant or barcode changes. A channel size was added to the `ListingMatchApprovalTests` test data, otherwise the "clean" listing got "size information missing" under the new rule. Integration 171/171.
- **Playwright:** the ADR-044 scenario was updated with the filter and the "İncele / onayla" flow; passed together with ADR-035 and ADR-036.
- **Trial database (real catalog, read-only count):** Trendyol 584 listings, Beymen 194 listings. The new size rules produced no additional warnings; listings with warnings: 2 on Trendyol, 1 on Beymen (previous rules).

## ADR-054: Hepsiburada API credential fields clarified (user name = Merchant ID, User-Agent = integrator name)

**Date:** 2026-11-26 · **Status:** Accepted

**Context:**
- After live Hepsiburada credentials were entered, order fetching got 401 every minute.
- The integrator showed as "Aktif" in the seller panel. The user had entered the integrator user name (`…_dev`) in the user name field.
- The official docs (developers.hepsiburada.com: Order Integration Important Information, Adding a Service Key to an Integrator) only say "Basic Auth, user name and password" and where the service key comes from; they do not say what the user name corresponds to.
- The login format that worked in SIT was compared, without printing the values:
  - user name = Merchant ID (GUID);
  - password = service key;
  - User-Agent set and different from the user name (integrator name).

**Decision:**
- Panel form (Settings → Channels → Hepsiburada):
  - Fields "Mağaza ID (Merchant ID)", "Kullanıcı adı" (user name; same as the Merchant ID), "Servis anahtarı (şifre)" (service key / password) and "User-Agent (entegratör kullanıcı adı)" (integrator user name).
  - Under each field a short note says where to find it in the seller panel.
  - User-Agent is now required in the form. The server side is unchanged: if empty, the default "PazaryeriHub" is sent.
- If the user name differs from the Merchant ID, the form shows a warning. The warning does not block saving, since the docs do not state the rule.
- The 401 message says what to put in which field and to check the environment selection. The "API bilgileri hatalı" (API credentials wrong) prefix was kept; the channel status classification (`ChannelStatus`) is unchanged.
- The `HepsiburadaCredentials` TODO was updated: the format is based on the login that worked in SIT and must be verified with the first successful call in production.

**Verification:**
- Unit test: `Yetkisiz_hatasi_hangi_alana_ne_yazilacagini_soyler` (red first). Unit 439/439.
- Playwright (ADR-054 scenario): labels and notes visible; with user name `firmaadi_dev` a warning appears, it disappears when the Merchant ID is entered. The form is not saved. Passed together with the ADR-033 scenario.

## ADR-055: A stock code that matches only up to letter case becomes a suggestion only (Hepsiburada matching)

**Date:** 2026-11-26 · **Status:** Accepted

**Context:**
- 314 products were fetched from live Hepsiburada; none matched. The installed database was only read.
- The Hepsiburada listing query only returns `hepsiburadaSku`, `merchantSku`, `price` and `isSalable`. No barcode, name, colour or size (ADR-037). The only field usable for matching is the seller stock code.
- Some seller stock codes are the same as ours but written in upper case and sometimes with Turkish İ (`MİCROBORNOZ21` ↔ `Microbornoz21`). Because codes are compared binary (BIN2), these did not match. This way 25 products fit a single SKU.
- For the remaining 289 products the code on Hepsiburada is really different from ours (e.g. `AXELBORNOZ6` ↔ `AxelBornoz006`). These cannot be matched by code.
- Ignoring letter case in automatic linking is not safe. A model-level stock code (`Chain75150`) can fit another SKU code (`CHAIN75150`) up to letter case; the existing `VariantGroupingTests` catch this.

**Decision:**
- Matching steps and binary code comparison are unchanged.
- If an unmatched row's seller stock code fits a SkuKodu or SKU barcode only up to upper/lower case and I/İ/ı differences, and it is a single SKU, a **suggestion** is produced:
  - Score 1.
  - Description: "only matches up to letter case; approve if correct".
  - Linking is done with the user's approval through the existing unmatched flow.
- Code suggestions come before name-similarity suggestions.
- Ambiguous and conflict rows are not affected; their descriptions are kept.
- Key `CatalogText.FoldCode`: trim; i, ı, İ → I; the rest culture-invariant upper case. Hyphens, spaces and digits are kept.

**Open issue:**
- The official Hepsiburada docs have "Mağaza Bazlı Ürün Bilgisi Listeleme" (store-based product information listing): `GET mpop…/product/api/products/all-products-of-merchant/{merchantId}?barcode&merchantSku&hbSku&page&size`.
- The docs say this service returns products "with their attribute values", but the response schema is not in the docs.
- This service should be used for barcode, name, colour and size. Field names must not be invented: first get a sample response from the test environment (SIT) and write a contract test.

**Verification:**
- Unit tests: 6 new tests in `ChannelCatalogMatcherTests`. Three samples: `MİCROBORNOZ21`, `MARINE85150LACIVERT`, `STRIPEBORNOZ0`.
- Existing tests kept: the Turkish i distinction is preserved in automatic linking; model codes are not linked up to letter case. Unit 445/445.
- On installed data the same folding gives a single suggestion for 25 of 314 pending products, and no product has more than one candidate.

## ADR-056: The Hepsiburada catalog is enriched with the product information service

**Date:** 2026-11-26 · **Status:** Accepted

**Context:**
- The Hepsiburada listing query only gives HBSKU, seller stock code, price and sale status (ADR-037, ADR-055).
- In production, 289 of 314 products have a seller stock code different from ours. Without barcode, name, colour and size, matching and suggestions are impossible.
- The official docs have "Mağaza Bazlı Ürün Bilgisi Listeleme" (`GET mpop…/product/api/products/all-products-of-merchant/{merchantId}?page&size`). Per the docs it returns products with their attribute values, but the response schema is not documented.
- The schema was read in the test environment (SIT) (2026-11-26, GET only). Details in `docs/kanal-api-notlari.md`.

**Decision:**
- On the first page `FetchCatalogAsync` reads all pages of the product information service (pages of 100) and keeps the result by hbSku for the duration of the catalog fetch. These fields are added to the listing row:
  - barcode, name, brand, category, first https image;
  - colour (`renk_variant_property`) and size (`beden_variant_property`); variant text "Renk: …; Beden: …".
- If the same hbSku appears in several rows, the row matching the listing's merchantSku is chosen, otherwise the first.
- No model code is given (`variantGroupId` is HB's group code). ADR-031 unchanged: each HBSKU is a separate variant.
- If the product information service fails, the catalog comes with listing fields as before and a warning is logged. That way an unverified live address does not stop the catalog fetch.
- The live address `https://mpop.hepsiburada.com/product` was derived with the docs' "remove -sit" rule. `// TODO: doğrulanmalı`.
- Because the unmatched key is "barcode, otherwise channel product code", products would have been opened a second time once barcodes arrived. To prevent this:
  - An old record keyed by channel product code is found by that code and moved to the barcode key.
  - A matched item's channel product code also counts as "resolved"; the old record becomes BAGLANDI.

**Verification:**
- Contract tests:
  - Field mapping with a shortened sample from the SIT response, and same-hbSku selection.
  - Paging and one-time read.
  - Continuing on service error.
  - Live/SIT address.
- Integration test: when the barcode arrives later, the old record is moved and the matched one closed.
- Unit 449/449, integration 172/172.
- Run end-to-end in SIT with the real adapter (read only). 30 of 30 listings came with barcode, name and image. Colour and size did not come because SIT products have no variant attributes.
- Not verified in production.

## ADR-057: Seller stock code instead of the barcode generated by Hepsiburada

**Date:** 2026-11-26 · **Status:** Accepted

**Context:**
- ADR-056 worked in production. The product information service returned 200, which verified the live address `mpop.hepsiburada.com`.
- Result: 81 of 314 products matched by barcode, SKUs were created from 38, 195 did not match.
- For products without a barcode Hepsiburada generates its own value: a fixed store-specific prefix + a GUID fragment (e.g. `…090cad47-469`, 37 characters).
  - 187 values in the database fit this pattern: 141 in unmatched records, 23 in SKU barcodes, 23 in listings.
  - None of the real barcodes fit this pattern.
- These values had been written to SKU barcodes (21 in newly created SKUs, 2 in older SKUs). The user asked for the Hepsiburada stock code to be used instead.

**Decision:**
- `HepsiburadaAdapter.IsGeneratedBarcode`: a value is treated as a generated barcode if it is at least 13 characters, does not start with a digit and ends with `[0-9a-f]{8}-[0-9a-f]{3,4}`.
- Instead of a generated barcode, the catalog item's barcode becomes the seller stock code. The stock code is taken from the listing first, otherwise from the product information. So:
  - when a SKU is created, barcode = stock code;
  - the channel barcode of an existing listing is updated on the next fetch (the listing is recognised by its channel product code).
- Unmatched: when the channel barcode changes the key changes too. ADR-056's move rule was extended:
  - If the channel product code appears in a single record, that record is moved to the new key whatever its key.
  - If the code appears in more than one record, it is not moved.
- Data fix (with user approval, 2026-11-26): in the installed database the barcode of the 23 SKUs carrying a generated barcode was replaced with the HB stock code. In all 23 this value equals the SKU code.
  - A dry run first: no conflicts. Then applied in a single transaction.
  - Because it was direct SQL it did not appear in the audit log (`AuditLog`, HTTP request record).
- No new SKUs were created for the 195 unmatched products. The user will review suggestions one by one in the panel. Because suggestions are based on name similarity, colour and size may not fit.

**Verification:**
- Unit tests: generated barcode recognition (5 samples), stock code instead of barcode (from product information if the listing has no stock code). Unit 455/455.
- Integration test: when the barcode changes the unmatched record is moved by product code and the listing barcode updated. Integration 173/173.

## ADR-058: Trendyol product colour is read from the live response format

**Date:** 2026-11-26 · **Status:** Accepted

**Context:**
- When trying to match the warehouse Excel with the channels, none of the Trendyol listings had a colour (584 variants).
- The live approved-product response was read (GET only, 2026-11-26). Content attributes come in flat form: `{attributeId, attributeName, attributeValueId?, attributeValue}`.
- The `attributeValues[]` list in the docs' example is not in the live response. Because the adapter expected the list, colour was always empty.
- Each content has two "Renk" (colour) attributes:
  - 47: the colour written by the seller, e.g. "Açık Pembe" (light pink);
  - 348: the platform colour, e.g. "Pembe" (pink).
- There is also a product-level "Boyut/Ebat" (92), but its values are like "2'li" (2-pack) or "Standart"; not a real size.

**Decision:**
- `ContentAttribute` reads both the flat `attributeValue` and the `attributeValues[]` list (`FirstValue`).
- Colour priority: 47 (seller), then an id-less "Renk" (the docs' format), then others (348).
- The product-level "Boyut/Ebat" is not taken as size. Otherwise the suspicious-match check (ADR-053) would have produced spurious "size differs" warnings.
- Result: Trendyol colour is filled in the channel catalog. This affects the colour step in matching and the colour comparison in listing details. Existing matches with a colour difference may now appear in the "suspicious" list; this is expected.

**Verification:**
- Contract test: shortened sample from the live response; 47 priority, 348 when it is the only one, product-level size not counted as size.
- The old docs-format test was kept. Unit 456/456.
- The whole catalog was read in production with the fixed adapter (read only): colour on 584/584 variants.

## ADR-059: Warehouse Excel → shared SKU migration (command-line tool)

**Date:** 2026-11-26 · **Status:** Accepted (applying it depends on user approval)

**Context:**
- The user's warehouse Excel (columns: Model, Variant, Product type, Size, Free quantity) is the stock source for all channels.
  - 872 rows, 127 models, no codes or barcodes.
  - The file had been saved half-way; the sheet data was recovered.
- Channel products are currently linked to SKUs derived from channel codes. The same goods sit in different SKUs on different channels.
- User decisions (2026-11-26):
  - The warehouse Excel is authoritative for stock.
  - Each warehouse row becomes a shared SKU.
  - Channel products that match exactly are linked to these SKUs; the rest are moved later via an approval file.
  - Channel stock must not change for now. The Trendyol and Hepsiburada STOK capability is off, Beymen is mock; the tool does not touch capabilities.
- Matching (model + colour + size) was done outside the panel, via an approval file (kept out of the repo).
  - Trendyol colour came with ADR-058.
  - 468 of 1,098 channel items fit a single warehouse row.

**Decision:**
- Planning is a pure function (`DepotMigrationPlanner`):
  - Each warehouse row → a SKU. If the code already exists that SKU is used and its stock is not changed.
  - Assigned listings are moved; a listing already in place is not moved.
  - Pending unmatched records are linked.
  - An old SKU all of whose listings are moved is counted to 0; if it has reservations they are not reset and a warning is given.
  - A negative warehouse quantity counts as 0 (the ledger holds no negatives) with a warning.
  - Error cases: duplicate code, unknown listing/row, double assignment, field limit. If there is any error nothing is applied.
- Application (`DepotMigrationService`) only uses existing services, so transaction, movement and outbox rules are preserved:
  - `CreateProductAsync`: one product per model; colour = the Turkish part of the variant; barcode empty.
  - `AdjustToCountAsync`: SAYIM movement, source `DEPO_GECIS`.
  - `UpsertListingAsync`: listing move.
  - `LinkUnmatchedAsync`: linking unmatched.
- Each step runs in its own transaction. Re-running is safe.
- Prices are not copied: new SKUs have no price, so no price goes to channels. Prices are entered later.
- Tool `tools/PazaryeriHub.Tools.DepoGecis`: `deneme` (dry run, default; report only) and `uygula` (apply); target `--test` or `--kurulu`.
  - On the installed system a backup is taken before applying (`kurulum/veri-yedekle.ps1`).
- Consequence: when the channel stock capability is enabled, stock computed from the warehouse Excel goes to the channels. Channel and warehouse stock must be compared before enabling it.

**Verification:**
- Unit: `DepotMigrationPlannerTests` 11.
- Integration: `DepotMigrationServiceTests`. The dry run does not write; apply creates SKUs, counts, outbox, moves, links and resets; re-running changes nothing.
- Unit 467/467, integration 174/174.
- Dry run on the installed system (2026-11-26):
  - 872 new SKUs (stock 19,434);
  - 409 listings to move, 59 unmatched to link;
  - 235 old SKUs to reset (15,470 units);
  - warnings: 1 negative warehouse row, 1 SKU with reservations; no errors.
  - A backup was taken before the migration.

## ADR-060: "Export to Excel" on every list screen (shared component + shared endpoint)

**Context:**
- The user wants to export the list on every tab to Excel. Existing exports were screen-specific: the template/export on Matching (in import format, unfiltered) and the per-line order Excel on Orders/Reports (`/api/orders/export`).
- The export must follow the filter currently on screen; for paged lists all records matching the filter must be exported, not only the visible page.
- Customer data is masked for the Support role; exports must follow role permissions and masking.

**Decision:**
- A single server endpoint: `POST /api/export/xlsx` (`Policies.Read`). Body: file name, sheet name, columns (header + type: text/number/money/date/datetime/bool) and rows. `TableExportWriter` (ClosedXML) produces the workbook. The endpoint reads nothing from the database.
- Data always comes from the screen's own list endpoint (the panel fetches all pages with `fetchAllPages`, keeping the filter). So role permissions and Support masking are the same in Excel as in the list endpoint; there is no separate permission/masking path for export, and it cannot be bypassed.
- A single panel component `ExportButton`, with two modes:
  - Data mode (paged or limited lists): `load` + `columns`. Stock List (ledger and channel tabs), Stock Movements, Returns/Cancellations, return requests, Matching, unmatched products, push queue, reconciliation deviations, stock approvals, channel notifications and operations, price approvals and history, Edit Price & Stock, Q&A, Audit log.
  - Screen mode (tables whose rows are all on screen already): the table in the button's card is read. Buttons, checkboxes, images and `aria-hidden` decorations are skipped; input/select values are taken. Fully numeric (tr-TR formatted) or ₺ columns go as numbers; long integers like barcodes and values with leading zeros stay text. Overview tables, Reports, Settings (capability summary, users, reference data), channel write capabilities, price preview, Channel stock → ledger preview/result, catalog/import reports, SKU detail tables.
- The existing per-line Excel on the Orders screen (server side, filtered, all records, no customer data) stays as is.
- Security and limits: text cells are always written as text (values starting with `=` or `+` do not become formulas); at most 100,000 rows and 100 columns, 32,000 characters per cell; file and sheet names are sanitised (path parts removed). Dates arrive in UTC and are converted to Turkey time.

**Rationale:** Writing a separate server endpoint per screen would mean copying the list queries a second time and repeating the masking rule in every endpoint. A shared endpoint + the list endpoints keep authorisation and masking in one place.

**Verification:**
- Unit: `TableExportWriterTests` (types, formula injection, limits, sheet/file name).
- Integration: `TableExportApiTests` (401 without session, all four roles get it, invalid request 400).
- Playwright (`e2e/export-variant.spec.ts`): on Stock Movements the number of rows sent = the filter total (not the visible 50) and only matching rows once a filter is applied; an Overview table in screen mode; the Support role exports the channel tab.

## ADR-061: Bulk price for the variants of the same product (Stock List → channel tab)

**Context:**
- After the warehouse migration (ADR-059) the new SKUs have no price. The size/colour variants of the same product are usually sold at the same price; entering them one by one is tedious.
- The "stock fetched from channels" screen: Stock List → channel tab (`ChannelStockTab`, ADR-035).
- No new path for writing to channels may be opened; price approval, the FIYAT capability (KAPALI/DENEME/ACIK) and the FIYAT queue must apply unchanged.

**Decision:**
- A product filter (`productId`) was added to the channel stock list and `ProductId` to its rows: even if a search shows a single row, the panel gets all variants of the product on that channel from the server.
- New endpoint `PUT /api/prices/products/{productId}/channels/{channelId}/variant-price` (Admin): all selected listings must belong to that product and that channel, otherwise none is written (400). Writing is done with the existing `SetListingOverridesAsync`: listing price + PriceHistory (`ILAN_FIYATI`) + `FiyatDegisti` outbox in the same transaction. Pushing to the channel is done as always by OutboxIsle → FIYAT queue → FiyatGonder:
  - KAPALI: the price is saved, nothing goes to the queue/channel.
  - DENEME: an approval is opened for each listing; nothing goes without approval.
  - ACIK: it goes; changes exceeding the threshold still fall into approval.
- The price is a listing price (that channel only); the SKU base price and other channels do not change. "Elle fiyatı kaldır" (remove manual price) removes the listing price (SKU price + channel rule apply).
- Panel: "Varyantlara toplu fiyat" (bulk price for variants; Admin only) on a row opens a panel; non-passive variants are pre-selected and the selection can be changed. Before and after saving, what will happen depending on the capability state is shown.

**Verification:**
- Integration (`PricePipelineTests`): filtering by product; with ACIK three variants go to the mock channel at one price and are written to history; the same price again does not count as a change; with KAPALI queue/approval/channel are empty; with DENEME each variant falls into approval and does not go to the channel; a listing of another product/channel, empty selection, invalid price → 400 and nothing written; Warehouse 403.
- Playwright: four sizes listed, one removed, invalid price blocked, written to three variants; the other size and the other channel unchanged; cleanup.

## ADR-062: Sticky left menu

**Decision:** `.sidebar` `position: sticky; top: 0; height: 100vh; overflow-y: auto`. When the page (content) scrolls, the menu stays in place; if the menu is taller than the screen it scrolls on its own. The page scrollbar stays on the document (no separate scroll container): browser back/forward position, `scrollIntoView` and in-page search are not broken. Below 900 px the menu is horizontal at the top as before and not sticky (so it does not cover the content on narrow screens).

**Verification:** Playwright: on a wide screen, after scrolling to the end of the page the menu is at the top and the "Ayarlar" (settings) link is visible; at 375 px the menu is `static` and there is no horizontal scroll.

## ADR-063: Unmatched channel products are stored with channel price, link and variant

**Context:** During a catalog fetch an unmatched product was written to `UnmatchedChannelItem`; the sale/list price, product link and variant information reported by the channel were not in this record. A listing linked from the panel (or during the warehouse migration, ADR-059) was opened with these fields empty in `KanalVerisi` and showed "no price on channel" until the next catalog fetch (production, 2026-11-27: all 50 linked Hepsiburada listings; all 178 listings matched by the fetch had a price).

**Decision:** Columns `KanalSatisFiyati`, `KanalListeFiyati` (DECIMAL(18,2), > 0), `UrunLinki`, `Varyant` are added to `UnmatchedChannelItem` (migration 0020). They are updated on every fetch; when linked they are written as-is to the listing's `KanalVerisi` (the image is now carried over too). The values are read-only: read from the channel, nothing is sent to the channel; price push rules (ADR-028) do not change.

**Existing records:** previously linked listings without a price are filled on the next catalog fetch (the fetch rewrites the `KanalVerisi` of existing listings); no data fix script is needed.

**Verification:** integration test: when an unmatched product with price/link/variant is linked from the panel, the listing is opened with these values (failed before).

## ADR-064: Suggestions and requests (user notes)

**Context:** Users of the application should be able to write suggestions/requests from inside the panel; who wrote a note must be clear.

**Decision:**
- "Öneri ve İstekler" (suggestions and requests, `/oneriler`) in the left menu, visible to all roles. Every role can write notes and read all notes (notes contain no business data/customer information; no extra field in KVKK scope).
- Table `dbo.Oneri` (migration 0021): `Metin` (at most 2000), `KullaniciAdi`, `AdSoyad`, `Durum` (YENI / TAMAMLANDI / REDDEDILDI = new / done / rejected), `Olusma`, `DurumDegistiren`, `DurumTarihi`.
- The author is **not taken from the client**: the current user name and full name are read from `AppUser` by the session's user id (an old name in the cookie or a name sent in the body is not used). No FK to the user: even if the user is deleted, the note keeps the author's name (same approach as AuditLog).
- Only Admin changes the status (Done / Reject / Back to new); the changer and time are recorded. No deleting or editing notes (out of scope; later if needed).

**Verification:**
- Integration (`FeedbackTests`): a Support note is saved under their own name despite a fake name in the body, Accounting sees it in the list; empty and 2000+ characters 400; Support cannot change status (403); invalid status 400, non-existent note 404; Admin sets TAMAMLANDI, the changer is recorded, it does not appear in the YENI filter.
- Playwright (`feedback.spec.ts`): Support writes a note from the menu, it is listed with full name and user name, no status button; Admin sets "Tamamlandı".

## ADR-065: Hepsiburada sale price accepted as VAT-included (user approval)
**Date:** 2026-11-27
**Context:**
- ADR-039: price push depends on `CanEnable = Supported && VatIncluded == true`. The Hepsiburada "Listing price update" docs only give the `price` field, with no statement about VAT included/excluded (re-read on 2026-11-27). Therefore the Hepsiburada FIYAT capability could not be enabled.
- Evidence (2026-11-27, read only): the `price` read from the Hepsiburada listing API and the price the customer sees on hepsiburada.com are identical for two products (3920 = 3,920 TRY; 8680 = 8,680 TRY). The price shown to consumers on the site includes VAT; the push writes the same field.

**Decision:**
- With user approval (option: "Yes, accept as VAT-included") `HepsiburadaAdapter.DescribePriceUpdate()` → `VatIncluded: true`. The note and source fields say that this is a user-approved decision and that the official docs contain no such statement. The price screen shows "dahil (kullanıcı onayı)" (included, user approval) for these channels (previously it said "verified in the docs" for every VAT-included channel).
- Enabling the capability is a separate step (Settings; DENEME recommended first). Only the sale price is sent (no list price field). A price outside the category threshold locks the listing (MinLock/MaxLock); the first push should be done with a small number of products.
- The test for the protection of channels with unverified VAT continues with a mock channel rule instead of Hepsiburada (`OrderNotificationContractTests`).

**Risk:** If Hepsiburada later documents that it expects VAT-excluded prices, prices will be sent wrong. After the first push, the site price of a few products should be checked.

**Verification:** `PriceContractTests`, `HepsiburadaAdapterContractTests` (Hepsiburada `CanEnable` true; failed before); all .NET tests.

## ADR-066: The warehouse barcode is written to the shared SKU; listings that match the barcode exactly are moved
**Date:** 2026-11-27 · **Status:** Accepted, applied on the installed system

**Context:**
- The user provided a version of the warehouse list with barcodes (columns: Model, Variant, Size, Barcode). The shared SKUs (ADR-059) had no barcodes; 167 barcodes sat on old channel-derived Beymen SKUs.
- Beymen listings carry the real product barcode; on Trendyol and Hepsiburada the barcode field is the seller's own code. So exact barcode matches come mostly from Beymen.
- Existing model + colour + size matches were checked for size; only spelling differences ("40/42" ↔ "40-42"), no real errors.

**Decision:**
- `DepotRow.Barcode` (optional). An optional "Barkod" column on the "Depo satırları" (warehouse rows) sheet of the approval file.
- `DepotMigrationPlanner` builds a barcode plan (`PlannedBarcode`):
  - The barcode is written to the shared SKU. Because barcodes are unique, if it sits on another (old) SKU it is first removed from there.
  - Cases where nothing is changed (with a warning): the same barcode on more than one warehouse row; the shared SKU already has another barcode; the barcode is on another warehouse row's SKU.
  - A barcode longer than 50 characters is an error (nothing is applied).
- `DepotMigrationService`: removal and write in the same transaction. Re-running changes nothing.
- Assignments: only listings whose channel barcode (barcode, stock code or product code) is exactly the warehouse barcode and which are currently linked to another SKU, plus pending unmatched records. Listings previously fixed by hand (set/single check) are not assigned.
- New channel products whose barcode is on a shared SKU are automatically linked to the right SKU during a catalog fetch through the `ChannelCatalogMatcher` order (existing listing, then barcode = `Sku.Barkod`).

**Result (installed system, 2026-11-27; a backup was taken first):**
- 857 barcodes written (167 taken from old SKUs).
- 101 listings moved (96 Beymen, 5 Trendyol), 3 Beymen unmatched linked.
- 64 old SKUs all of whose listings were moved were counted to 0 (736 units; the warehouse list is authoritative). Because channel stock capabilities are off, no stock went to the channels.
- Re-run: nothing to do.
- Things to fix in the warehouse list (reported to the user):
  - Two barcodes repeat on two rows each. No barcode was written to these rows.
  - 3 rows have no counterpart in the warehouse list.

**Verification:**
- `DepotMigrationPlannerTests`: 4 new tests, did not compile first.
- `DepotMigrationServiceTests`: the barcode moves from the old SKU to the shared SKU, the listing moves, re-running changes nothing.

## ADR-067: Automatic stock push off; stock goes to channels only with Admin approval

**Context:** User request: "Even if I enable stock push, it should not push automatically." Some matchings were deliberately linked to a close colour and await checking (e.g. Ecru → Grey). If the stock capability were set to "Açık", those rows' stock would go to these listings on its own. The "Onaylı" (DENEME) mode of ADR-048 already prevented pushes without approval, but the "Açık" option could enable automatic pushes with one click.

**Decision:**
- New setting: `Senkron:AutoStockPush`, default `false`.
- While the setting is off:
  - The STOK capability cannot be set to "Açık" (ACIK); the API returns 400. In the panel the option is disabled and an "Otomatik stok gönderimi kapalı" (automatic stock push is off) note is shown. Selectable states come via `ChannelCapabilityDto.AllowedStates`.
  - A channel previously set to "Açık" also behaves like "Onaylı". StokGonder only sends approved records. These records appear in the Sync Center approval list and in the "awaiting approval" count in the summary. The SKU price screen also says "approval-required push".
- The rule is for stock only. Price and other capabilities are unchanged.
- Automatic push can only be enabled by deliberately setting `true` in the settings file; it cannot be enabled from the panel.
- The tests' `ApiFactory` sets `true` for pipeline tests. The default behaviour is verified by two separate tests.

**Verification:**
- `SyncPipelineTests.Otomatik_stok_gonderimi_kapaliyken_Acik_kanalda_da_stok_yalnizca_onayla_gider`: an unapproved record is not sent, appears in the approval list and summary, goes once approved.
- `SyncPipelineTests.Otomatik_stok_gonderimi_kapaliyken_stok_yetenegi_Acik_yapilamaz_Onayli_yapilabilir`: ACIK → 400 and the state does not change; `AllowedStates` = KAPALI, DENEME; ACIK can be chosen for FIYAT.

## ADR-068: No automatic stock records; stock pushes only on manual request

**Context:** User request: "Cancel and delete the automatic stock pushes; they are confusing. I want to make stock changes manually; we may consider automating later." After ADR-067 stock no longer went out on its own. But every stock movement, matching and channel setting change still opened a record awaiting approval in the Sync Center: 732 records had piled up after the matching work.

**Decision:**
- This rule applies as long as `Senkron:AutoStockPush=false` (default).
- Nothing opens a stock push record on its own:
  - OutboxIsle does not open STOK records from stock/matching/channel events. The events are marked processed. Price evaluation continues unchanged.
  - The "re-queue if the value changed" step after a push completes is not performed (StokGonder and BatchSorgula).
- A record is only opened at the user's explicit request, directly into the queue (debounce kept):
  - Sending selected listings to the channel in the Sync Center (`POST /api/sync/reconciliation/push`).
  - Writing sellable stock from a product row and taking channel stock into the ledger (both via `PushListingsAsync`).
  - A channel refresh request (`POST /api/sync/channels/{id}/refresh`).
- A manually opened record also does not go without Admin approval, per ADR-067. If the global write lock is on, it never goes.
- Accumulated records are not deleted but set to `IPTAL`; they stay in history with a reason:
  - The 732 records in production were cancelled immediately at the user's request.
  - For records opened by the old service until installation, `0022_otomatik_stok_kayitlari_iptal.sql` runs once: it cancels BEKLIYOR STOK records without a BatchId. Price records and records being sent to the channel are not affected.
- To automate later, setting `Senkron:AutoStockPush=true` brings back the old pipeline (pre-ADR-067 behaviour).

**Verification:**
- `SyncPipelineTests.Otomatik_stok_gonderimi_kapaliyken_Acik_kanalda_da_stok_yalnizca_onayla_gider` was extended:
  - Creating a matching and running OutboxIsle opens no record.
  - A manual push from the Sync Center opens a record that waits for approval; it goes once approved.
  - Even if stock changes after the push and OutboxIsle and BatchSorgula run, no new record is opened.

## ADR-069: "On sale" filter, price changes per user and a protected admin account

**Context:** Three requests from the user:
1. See only products on sale on the Edit Price & Stock screen.
2. Stock Movements shows who changed stock; the same for price changes.
3. `admin` must not be deletable and must keep full rights; other users (including Admins) must not be able to delete it, lower its role, deactivate it or change its password.

**Decision 1: "On sale" filter**
- "On sale" = the product status reported by the marketplace (`KanalVerisi.kanalDurumu` from the last catalog fetch) is `SATISTA` in the `ChannelSaleState` classification. Same definition as the "Kanaldaki durum" filter on the channel stock screen (ADR-043). "Stoğu Tükendi" (out of stock), closed for sale, archived etc. and listings with unknown status do not count as on sale.
- Both readings of the definition are supported; no need to ask the user:
  - `GET /api/prices/skus?onSale=true`: on sale on at least one channel.
  - `...&saleChannelId={id}`: on sale only on the selected channel. Without `onSale` or with an invalid channel → 400.
- The filter selects rows and does not trim columns: the product's listings on other channels are also visible and editable in the row.
- Classification stays in C# (Turkish text normalisation in one place). Stored raw status texts that map to `SATISTA` are passed to SQL as a JSON list.
- In the panel, a single select box next to the search box: "Tüm ürünler / Satışta olanlar (herhangi bir kanalda) / Satışta olanlar: {channel}" (all products / on sale (any channel) / on sale: {channel}). Excel export uses the same filter.

**Decision 2: Price changes**
- The data already existed: `dbo.PriceHistory` records every price change in the same transaction with user name, old/new sale and list price, SKU/listing/channel and date (ADR-028). Paths checked: SKU price (panel/Excel), channel rule, listing manual price (single, bulk, variant), approval decision. Channel push records have no user (automatic job) and are shown as "sistem" (system). So no migration was needed.
- `GET /api/prices/history` filters were extended: `user`, `channelId`, `sku` (SKU code prefix, like Stock Movements), `type`, `from`/`to` (end exclusive, like Stock Movements). Product name added to the response. `GET /api/prices/history/users` lists users for the filter selection. Read is open to all roles (same as Stock Movements).
- The view is **not a separate screen but a "Fiyat değişiklikleri" (price changes) tab in Stock Movements** (`/hareketler?sekme=fiyat`). Rationale: the user already asks "who changed it" on this screen; the menu does not grow; the filter layout (SKU prefix, date) is the same. The "last 50" card on the Price Rules screen stays.

**Decision 3: Protected admin account (instead of a new role)**
- The Admin role already has all permissions. A "Super Admin" role would therefore bring no new permission. It would also require touching every policy, the panel's `can('admin')` checks, the seed and the kur.ps1 password reset path, with the risk of narrowing existing Admin permissions. Instead, a single account is protected.
- `Kimlik:ProtectedUserName` (default `admin`; case-insensitive; empty = no protection):
  - No other user (including Admins) can delete or edit this account (role, active flag, name) or change its password. The API returns 409 with the reason.
  - The account itself cannot be deleted, have its role lowered from Admin or be deactivated: admin cannot lock itself out. It can change its own name and password.
  - Other Admins manage each other as before. The "last active admin" and "cannot delete yourself" rules (ADR-045) still apply.
  - Forgotten admin password: `kur.ps1 -YoneticiParolaSifirla` (ADR-047), an installation path independent of the API.
- `UserDto.Protected` shows a "korumalı" (protected) badge in the panel. Role/active boxes and the Delete button are disabled; the Password button is only enabled for admin itself.

**Verification:**
- `OnSaleFilterAndPriceHistoryTests`:
  - On sale on any channel / on the selected channel; out-of-stock and status-less listings excluded; other channel columns kept; invalid parameter 400.
  - Price history filters by user / channel / SKU / type / date; old→new price, user name and product name; Support can read.
- `UserAdminAndAuditTests`:
  - Another admin cannot delete, demote or deactivate admin, nor change its name or password.
  - Admin cannot lock itself out; changes its name and password; manages other admins.
  - Unprotected admins are managed as before.
  - An `admin` seed user was added to the test environment.
- Playwright (ADR-049 scenario extended): the "Satışta olanlar" filter; a saved channel price appears in Stock Movements → price changes tab with user and channel filter.

## ADR-070: Simplified Edit Price & Stock view

**Context:** On the Edit Price & Stock screen each channel cell showed about 8 lines of information and two boxes. With 3–4 channels side by side, product rows became very tall and hard to check. The user wanted the screen simplified, and to be able to revert it if they did not like it. Design note: `docs/superpowers/specs/2026-12-01-fiyat-stok-duzenle-sadelestirme-design.md`.

**Decision:** Only the panel UI changes. Server, save logic, approval flows, Excel and permissions stay the same.
- A channel cell has two lines: `Stok [box] kanalda X` and `Fiyat [box] kanalda Y` (stock/price [box] on channel X/Y).
  - The boxes keep their meaning: channel-specific stock and manual price; empty = shared stock / channel rule.
  - Grey placeholder text in an empty box shows the value to be sent.
  - An orange dot appears if the stock on the channel differs from the value to be sent.
  - "taban" (floor), "onay gerekir" (needs approval), "gönderilemez" (cannot be sent), "reddedildi" (rejected) and the problem text are shown with a small marker; the explanation appears on hover.
- The channel's stock/price push setting is not repeated in every cell; it is written in the channel column header.
- Details (rule, last sent stock/price, change %, status, reconciliation time, problem, link to the product on the channel, physical/reserved/safety breakdown):
  - The details button is just an arrow (▸ / ▾); the name "Ayrıntıyı göster/gizle" (show/hide details) remains as a tooltip and for screen readers.
  - The ▸ arrow under the product opens details **under each cell**; there is also a "Tüm ayrıntıları aç" (open all details) button.
  - This was chosen over a full-width detail row: the DataTable does not change and information stays in its own channel column. No information is lost.
- "Nasıl çalışır?" is a collapsible box, closed by default.
- Save/Cancel appear in a sticky bar at the bottom when there are changes. The invalid value warning is also in this bar.
- The save summary is an in-page dialog instead of the browser's plain confirm:
  - Stock / Channel stock / Price sections show a Product · Channel · Current · New table.
  - The previous 20-row limit was removed; the dialog scrolls.
  - Esc or Cancel closes without saving.

**Revert:** the change is a single commit; `git revert` restores the previous view. The installed version does not change until a new package is installed.

**Verification:** Playwright ADR-049/050 scenarios updated to the new layout:
- Opening details, in-page summary, Cancel not saving, bottom bar, push setting in the channel header.
- Focus is kept when typing repeatedly in the boxes (existing test).

## ADR-071: No "cannot be sent" warning when the SKU base price is missing

**Context:** In production none of the 875 SKUs has a base sale price. Because the channel rule cannot compute a price, almost every listing on Edit Price & Stock showed "gönderilemez" (cannot be sent). The user already changes prices per listing manually and wants to work without base prices. This is not an error: the price on the channel stays as it is.

**Decision:** Only the panel changes; the server's price decision (`GONDERILEMEZ`) stays, push behaviour does not change.
- If the SKU price is empty and the listing has no manual price, Edit Price & Stock does not show "gönderilemez" or the "SKU sale price not defined" warning. The condition is determined from the data (`salePrice == null && override == null`), not by looking at the text.
- The price box placeholder becomes "elle fiyat" (manual price). A plain note appears in the details: "No SKU price: the price on the channel does not change. If you enter a manual price, that price is sent."
- In the save summary the old value is written as "price on channel ₺…". If the manual price is removed, a "price on channel does not change" note is added.
- Other "cannot be sent" reasons (no channel product code, invalid rule, variant price difference) remain as warnings.

**Verification:** Playwright: the SKU price is temporarily removed. "gönderilemez" and the marker do not appear, the note shows in the details, the manual price box can be saved.

## ADR-072: Rule prices are not pushed; the SKU price is for comparison only

**Context:** The user wants the PSF price values from the warehouse Excel written as SKU prices. The goal is only to compare these prices with the prices on the channels; they do not want prices sent to channels. They already push prices per listing via manual prices (ADR-049).

Risk: on Trendyol, Hepsiburada and Beymen the FIYAT capability is ACIK and the write lock is off. Because no price has ever been sent to these listings from the panel, the 30% threshold does not kick in (no last sent value). If SKU prices were written, rule prices would be sent to about 700 listings without approval. PSF is mostly more than 30% lower than Trendyol/Hepsiburada prices.

**Decision:**
- `Senkron:AutoRulePricePush` works like `AutoStockPush` in ADR-067, default false.
  - While off, if a listing has no manual price, the price computed from SKU price × channel rule is not sent to the channel and does not fall into approval either.
  - In that case `PriceSyncPolicy` returns `ReferenceOnly`; the preview status is `REFERANS` ("comparison only").
  - Manual prices go as before: the price push setting, threshold approval and DENEME apply unchanged.
- The decision is made in one place, in a pure function: `PriceSyncPolicy.Decide(..., rulePriceSendable)`. Evaluation (outbox), the push job and the preview use the `PriceStore.ComputeAsync` target; so all three paths apply the same rule. Pending rule-price approvals are closed on the first evaluation.
- `ChannelPriceInfo.RulePricePush` reports the setting to the panel.
- Edit Price & Stock:
  - No warning on a listing without a manual price. The details show: "The SKU price is for comparison only (rule price ₺…); it is not sent to the channel".
  - Next to "on channel ₺…" the difference (%) between the channel price and the SKU price is shown.
- To enable it, deliberately set `"Senkron": { "AutoRulePricePush": true }` in the settings file.

**Verification:**
- Unit (`PriceSyncPolicyRuleTests`): while off, the rule price becomes ReferenceOnly in ACIK and DENEME; manual price Send/NoChange; behaviour unchanged when on.
- Integration:
  - On an ACIK channel the SKU price changes, no queue or approval is created, nothing goes to the mock channel; the preview shows REFERANS and computes the price.
  - When a manual price is entered only that goes.
  - The test factory and Playwright set the setting to true for existing rule-price scenarios.

