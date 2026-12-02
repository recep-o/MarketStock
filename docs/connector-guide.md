# Adding a marketplace connector

This guide explains how a new marketplace (or shop platform) is connected to PazaryeriHub, step by step, with a template adapter you can copy.

> **Two rules that override everything else** (see [CLAUDE.md](../CLAUDE.md) §10):
> 1. **Never invent an API.** Endpoints, authentication, field names, limits and status values come only from the marketplace's official documentation (or documents the marketplace gave you). If something is not confirmed, keep it mocked or unsupported and mark it `// TODO: doğrulanmalı`.
> 2. **No writes to a real seller account during development.** Verify with recorded-response contract tests and the marketplace's sandbox if one exists. Writes in production always pass through the write gate.

## 1. How channels plug in

```
                      ┌────────────────────────────── Api (composition root) ──────────────────────────────┐
                      │ ChannelAdapterRegistration: "Kanallar:{CODE}:Mod" = Mock | Gercek                   │
                      │   Mock    → MockChannelAdapter(code)          (in-memory, default)                  │
                      │   Gercek  → HttpClient + logging + rate limit + retry → YourAdapter                 │
                      │             wrapped in GuardedChannelAdapter (write gate)                           │
                      └──────────────────────────────────────┬─────────────────────────────────────────────┘
                                                             │ IEnumerable<IChannelAdapter>
   Hangfire jobs (Infrastructure): order fetch, return fetch, stock push, batch check, price push, reconciliation,
   catalog fetch, reference fetch, question fetch, channel command sender  ──► pick the adapter by ChannelCode
```

- The core (`Domain`, `Application`, `Infrastructure`) **never references an adapter project**. Adapters reference only `PazaryeriHub.Application`. This is enforced by `tests/PazaryeriHub.Tests.Unit/Architecture/ProjectReferenceRulesTests.cs`.
- Every adapter implements [`IChannelAdapter`](../src/PazaryeriHub.Application/Channels/IChannelAdapter.cs). Adapters are only called from Hangfire jobs, never from HTTP requests directly.
- **Writes** (`PushStockAsync`, `PushPriceAsync`, `UpdateOrderStatusAsync`, `DecideReturnAsync`, `AnswerQuestionAsync`) go through `GuardedChannelAdapter` → `ChannelWriteGate`: blocked when `Kanallar:YazmaKapali=true`, when the channel is inactive, or when the capability (`STOK`, `FIYAT`, `SIPARIS_DURUM`, `IADE_KARAR`, `SORU_CEVAP`) is `KAPALI`. In `DENEME` an admin approves each record.
- Credentials are stored as JSON, encrypted with ASP.NET Core Data Protection in `Channel.KimlikSifreli`. The adapter reads them through `IChannelCredentialStore` and defines/validates its own JSON shape.

## 2. The `IChannelAdapter` contract

| Member | Kind | What it must do |
|---|---|---|
| `ChannelCode` | — | Upper-case code, e.g. `TRENDYOL`. Must match `Channel.Kod`. |
| `FetchOrdersAsync(sinceUtc)` | read | Orders created **or updated** since `sinceUtc` (the job already applies an overlapping window). Return `NormalizedOrder` with a stable `ChannelOrderNo` (idempotency key, case-sensitive) and lines identified by channel product code / barcode / seller SKU. Customer data: only name, city, district (KVKK). |
| `FetchReturnsAsync(sinceUtc)` | read | Returns/claims as `NormalizedReturn` with a stable `ReturnNo`. |
| `FetchStockAsync(skus)` | read | Stock the channel currently shows, for reconciliation. |
| `FetchCatalogAsync(cursor)` | read | Paged catalog; `NextCursor == null` on the last page. Fill only fields the channel really returns. |
| `FetchReferenceAsync(type)` | read | Cargo providers / claim reject reasons, or `NotSupportedException`. |
| `FetchQuestionsAsync(sinceUtc)` | read | Customer questions without customer identity, or `NotSupportedException`. |
| `PushStockAsync(updates)` | **write** | Batched stock update. Return `BatchResult(batchId, accepted)`; respect the documented batch size and value limits. |
| `CheckBatchAsync(batchId)` | read | `Pending` / `Completed` / `PartiallyFailed` / `Failed` with per-item errors. |
| `PushPriceAsync(updates)` | **write** | Batched price update (list + sale price, VAT included). |
| `DescribePriceUpdate()` | static | `PriceUpdateRule`. `VatIncluded` must be `null` unless the docs say it; then the price capability cannot be enabled. |
| `UpdateOrderStatusAsync(update)` | **write** | Picking / shipped notification. |
| `DescribeOrderNotification(target, ownCargo)` | static | Which statuses can be notified and which fields are required. |
| `DecideReturnAsync(request)` / `DescribeReturnDecision(kind)` | **write** / static | Approve / reject / received. |
| `AnswerQuestionAsync(request)` / `DescribeQuestionAnswer()` | **write** / static | Answer and length rule. |

"Not supported" is a valid answer: return `PriceUpdateRule.NotSupported(...)`, `OrderNotificationRule.NotSupportedBecause(...)`, `ReturnDecisionRule.NotSupportedBecause(...)`, `QuestionAnswerRule.NotSupported(...)`, empty lists for reads you have not implemented yet, or throw `NotSupportedException`. The panel shows these reasons to the user.

Errors: throw `ChannelApiException(code, simplifiedTurkishMessage, statusCode, transient)`. The raw marketplace response may go to the log (without secrets) but never to the user. `transient: true` (429, 5xx, timeouts) lets the sync pipeline retry with back-off.

## 3. Step by step

Use `MARKETX` / `MarketX` as the placeholder name below.

### Step 1 — Read and record the documentation

Add a section to [docs/kanal-api-notlari.md](kanal-api-notlari.md): base URLs per environment, auth, rate limits, batch limits, each endpoint you will use with the doc page it comes from, and everything that is **not** clear (`⚠️ doğrulanmalı`). Open a "New marketplace connector" issue linking the docs.

### Step 2 — Create the adapter project

```
src/PazaryeriHub.Adapters.MarketX/
  PazaryeriHub.Adapters.MarketX.csproj
  MarketXAdapter.cs
  MarketXCredentials.cs
```

```xml
<Project Sdk="Microsoft.NET.Sdk">
  <!-- MarketX kanal adaptörü. Yalnızca Application (sözleşmeler) katmanına bağımlıdır; Infrastructure/Api'ye bağımlı olamaz. -->
  <ItemGroup>
    <ProjectReference Include="..\PazaryeriHub.Application\PazaryeriHub.Application.csproj" />
  </ItemGroup>
  <ItemGroup>
    <PackageReference Include="Microsoft.Extensions.Logging.Abstractions" />
  </ItemGroup>
  <ItemGroup>
    <InternalsVisibleTo Include="PazaryeriHub.Tests.Unit" />
  </ItemGroup>
</Project>
```

Add it to `PazaryeriHub.slnx` (under `/src/`), reference it from `PazaryeriHub.Api.csproj` and `PazaryeriHub.Tests.Unit.csproj`, and add its `.csproj` `COPY` line to `src/PazaryeriHub.Api/Dockerfile`. Package versions are central (`Directory.Packages.props`).

### Step 3 — Credentials

Copy the pattern of [`BeymenCredentials`](../src/PazaryeriHub.Adapters.Beymen/BeymenCredentials.cs): a record with `Parse(json)` (validates with `Validator`, returns field-level errors), `ToJson()`, a `BaseUrl` per environment, and a `ToString()` that **does not print secrets**. See the template in §4.

### Step 4 — Implement the adapter

Start with the smallest useful slice — usually **stock push + batch check** — and return "not supported" for the rest. Recommended order (from the spec): stock/price push → order fetch → returns. See the template in §4 and the real adapters (`TrendyolAdapter`, `HepsiburadaAdapter`, `BeymenAdapter`) for paging, date windows and status mapping.

Status mapping to `OrderStatus`: `Yeni`, `Onaylandi`, `Hazirlaniyor`, `Kargoda`, `TeslimEdildi`, `Iptal`, `Iade`. Unknown statuses: skip and log, do not guess.

### Step 5 — Contract tests (required)

Add `tests/PazaryeriHub.Tests.Unit/Channels/MarketXAdapterContractTests.cs`. Use a fake `HttpMessageHandler` that records requests and returns sample bodies **taken from the official docs** (or recorded from a sandbox, with all identifiers replaced by fake values). Assert the URL, method, headers (auth scheme, User-Agent), request body, response mapping, paging and error translation. Follow [`BeymenAdapterContractTests`](../tests/PazaryeriHub.Tests.Unit/Channels/BeymenAdapterContractTests.cs) — skeleton:

```csharp
public sealed class MarketXAdapterContractTests
{
    private const string Creds = """{"apiKey":"test-key","apiSecret":"test-secret","environment":"Sandbox"}""";

    private sealed class FakeHandler : HttpMessageHandler
    {
        public List<(HttpMethod Method, Uri Uri, string? Body)> Requests { get; } = [];
        public Func<Uri, (HttpStatusCode, string)> Respond { get; set; } = _ => (HttpStatusCode.OK, "{}");

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken ct)
        {
            Requests.Add((request.Method, request.RequestUri!, request.Content is null ? null : await request.Content.ReadAsStringAsync(ct)));
            var (status, body) = Respond(request.RequestUri!);
            return new HttpResponseMessage(status) { Content = new StringContent(body, Encoding.UTF8, "application/json") };
        }
    }

    private sealed class FakeCredentials(string? json) : IChannelCredentialStore
    {
        public Task<string?> GetJsonAsync(string channelCode, CancellationToken ct) => Task.FromResult(json);
        public Task SaveJsonAsync(string channelCode, string json, CancellationToken ct) => Task.CompletedTask;
        public Task ClearAsync(string channelCode, CancellationToken ct) => Task.CompletedTask;
    }

    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    [Fact]
    public async Task Stok_toplu_gonderilir_ve_batch_id_doner()
    {
        var http = new FakeHandler { Respond = _ => (HttpStatusCode.OK, """{"batchId":"b-1"}""") };
        var adapter = new MarketXAdapter(new HttpClient(http), new FakeCredentials(Creds), NullLogger<MarketXAdapter>.Instance);

        var result = await adapter.PushStockAsync([new StockUpdate("P-1", null, 5)], Ct);

        result.Should().Be(new BatchResult("b-1", true));
        http.Requests.Should().ContainSingle().Which.Body.Should().Contain("\"quantity\":5");
    }

    [Fact]
    public void Kimlik_gizli_degeri_yazdirmaz() =>
        MarketXCredentials.Parse(Creds).ToString().Should().NotContain("test-secret");
}
```

### Step 6 — Register the channel in the core

Today a new channel touches a few shared places (see the proposal in §5 to reduce this):

| # | File | Change |
|---|---|---|
| 1 | `src/PazaryeriHub.Application/Orders/OrderOptions.cs` | Add `MarketX = "MARKETX"` to `ChannelCodes` and to `ChannelCodes.All`. |
| 2 | `src/PazaryeriHub.Infrastructure/Database/Migrations/NNNN_marketx_kanali.sql` | **New** migration (never edit old ones): drop/re-add `CK_Channel_Kod` with the new code and insert the `Channel` row (`Aktif = 0`, `PayYuzde = 100`). Example below. |
| 3 | `src/PazaryeriHub.Api/Channels/ChannelAdapterRegistration.cs` | Add an `AddMarketX` branch: `AddHttpClient<MarketXAdapter>` + `ChannelCallLoggingHandler` + resilience handler (rate limiter from the documented limits, `RetryOptions()`, 30 s timeout) + `Guard(...)`. |
| 4 | `src/PazaryeriHub.Api/Endpoints/ChannelEndpoints.cs` | Add `MarketXAdapter.Code => MarketXCredentials.Parse(...).ToJson()` to the credentials switch. |
| 5 | `src/PazaryeriHub.Api/Channels/ChannelStatusQuery.cs` | Add the code to `RealAdapters`. |
| 6 | `src/PazaryeriHub.Api/appsettings.json` | `"Kanallar": { "MARKETX": { "Mod": "Mock" } }` — the default must stay `Mock`. |
| 7 | `panel/src/format.ts`, `panel/src/pages/SettingsPage.tsx` | Display name in `channelNames`; credential form in `credentialSpecs` (same field names as `Parse`). |
| 8 | `src/PazaryeriHub.Application/Excel/ExcelContracts.cs` | Add the code to the "Kanal" column help text. |
| 9 | `src/PazaryeriHub.Application/Sync/SyncContracts.cs` | Only if the docs define a "same request cannot be repeated for N minutes" window: add to `ChannelsWithWindow`. |
| 10 | `docker-compose.yml`, `scripts/deneme-modu.*` | Add `Kanallar__MARKETX__Mod: "Mock"` so demo mode stays mock. |

Migration example (DbUp runs embedded `*.sql` files in name order; each script runs once):

```sql
/*
    NNNN: MarketX kanalı. Kimlik bilgileri girilip adaptör doğrulanana kadar Aktif = 0.
*/
ALTER TABLE dbo.Channel DROP CONSTRAINT CK_Channel_Kod;
ALTER TABLE dbo.Channel ADD CONSTRAINT CK_Channel_Kod
    CHECK (Kod IN ('TRENDYOL', 'HEPSIBURADA', 'BEYMEN', 'SOFTCOTTON', 'MARKETX'));

IF NOT EXISTS (SELECT 1 FROM dbo.Channel WHERE Kod = 'MARKETX')
    INSERT dbo.Channel (Kod, Ad, PayYuzde, Aktif) VALUES ('MARKETX', N'MarketX', 100, 0);
```

Check other `CHECK` constraints or seed data that enumerate channel codes before you finish (`grep -rn "SOFTCOTTON" src panel/src`).

### Step 7 — Document and decide

- Append an ADR to [docs/decisions.md](decisions.md): source documents, matching key (barcode? channel product id? seller SKU?), order number format, status mapping, limits, and the list of `// TODO: doğrulanmalı` points.
- Update the "Supported marketplaces" table in the README.

### Step 8 — Verify

```bash
dotnet build PazaryeriHub.slnx
dotnet test tests/PazaryeriHub.Tests.Unit        # includes architecture rules + your contract tests
dotnet test tests/PazaryeriHub.Tests.Integration # with PAZARYERIHUB_TEST_DB
cd panel && npm run build
```

Then run demo mode: the new channel must appear, run as `Mock`, and accept credentials in Settings without calling anything.

## 4. Template connector

A minimal adapter that implements **stock push + batch check** and declares everything else unsupported. It compiles against the current `PazaryeriHub.Application` contracts (checked with `TreatWarningsAsErrors`). Every URL, header and field below is a placeholder (`*.example.invalid`) — replace them only with values from the official documentation.

<details>
<summary><code>ExampleCredentials.cs</code></summary>

```csharp
using System.Text.Json;
using PazaryeriHub.Application.Common;

namespace PazaryeriHub.Adapters.Example;

/// <summary>
/// Example pazaryeri API bilgileri. Alan adları ve ortam adresleri YALNIZCA resmi dokümandan alınır.
/// // TODO: doğrulanmalı — bu şablondaki alanlar ve adresler örnektir, gerçek bir pazaryerine ait değildir.
/// </summary>
public sealed record ExampleCredentials(string ApiKey, string ApiSecret, string Environment)
{
    public const string Production = "Prod";
    public const string Sandbox = "Sandbox";

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    /// <summary>// TODO: doğrulanmalı — gerçek adresler resmi dokümandan.</summary>
    public string BaseUrl => Environment == Sandbox ? "https://sandbox.api.example.invalid" : "https://api.example.invalid";

    public string ToJson() => JsonSerializer.Serialize(this, Json);

    public static ExampleCredentials Parse(string json)
    {
        ExampleCredentials? value = null;
        try
        {
            value = JsonSerializer.Deserialize<ExampleCredentials>(json, Json);
        }
        catch (JsonException)
        {
            // aşağıda doğrulama hatası
        }

        var v = new Validator();
        v.Must(!string.IsNullOrWhiteSpace(value?.ApiKey), "apiKey", "API Key zorunlu.")
         .Must(!string.IsNullOrWhiteSpace(value?.ApiSecret), "apiSecret", "API Secret zorunlu.")
         .Must(value?.Environment is Production or Sandbox, "environment", "Ortam 'Prod' veya 'Sandbox' olmalı.");
        v.ThrowIfInvalid();

        return value! with { ApiKey = value.ApiKey.Trim(), ApiSecret = value.ApiSecret.Trim() };
    }

    /// <summary>Gizli değerler loga/hata mesajına düşmesin.</summary>
    public override string ToString() => $"ExampleCredentials {{ Environment = {Environment} }}";
}
```

</details>

<details>
<summary><code>ExampleAdapter.cs</code></summary>

```csharp
using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.Extensions.Logging;
using PazaryeriHub.Application.Channels;
using PazaryeriHub.Application.Questions;
using PazaryeriHub.Domain.Orders;

namespace PazaryeriHub.Adapters.Example;

/// <summary>
/// ŞABLON kanal adaptörü. Yalnızca stok gönderimi ve sonucu uygulanmıştır; diğer yetenekler açıkça
/// "desteklenmiyor" döner. Uç noktalar ve alanlar örnektir. // TODO: doğrulanmalı — resmi dokümandan doldurulmalı.
/// </summary>
public sealed class ExampleAdapter(HttpClient http, IChannelCredentialStore credentials, ILogger<ExampleAdapter> logger)
    : IChannelAdapter
{
    public const string Code = "EXAMPLE";

    /// <summary>Dokümandaki istek başına kalem sınırı. // TODO: doğrulanmalı</summary>
    public const int MaxItemsPerRequest = 100;

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);

    public string ChannelCode => Code;

    // ------------------------------------------------------------------ Stok

    public async Task<BatchResult> PushStockAsync(IReadOnlyList<StockUpdate> updates, CancellationToken ct)
    {
        ArgumentNullException.ThrowIfNull(updates);
        if (updates.Count > MaxItemsPerRequest)
        {
            throw new ArgumentException($"En fazla {MaxItemsPerRequest} kalem gönderilebilir.", nameof(updates));
        }

        var creds = await GetCredentialsAsync(ct);
        // TODO: doğrulanmalı — uç ve gövde resmi dokümandan.
        using var request = new HttpRequestMessage(HttpMethod.Post, $"{creds.BaseUrl}/stock/batch")
        {
            Content = JsonContent.Create(
                new { items = updates.Select(u => new { sku = u.ChannelProductCode ?? u.Barcode, quantity = Math.Max(0, u.Quantity) }) },
                options: Json)
        };
        request.Headers.Add("X-Api-Key", creds.ApiKey);

        using var response = await http.SendAsync(request, ct);
        await EnsureSuccessAsync(response, "stok gönderimi", ct);
        var body = await response.Content.ReadFromJsonAsync<BatchResponse>(Json, ct);
        return new BatchResult(body?.BatchId, Accepted: true);
    }

    public async Task<BatchStatus> CheckBatchAsync(string batchId, CancellationToken ct)
    {
        var creds = await GetCredentialsAsync(ct);
        using var request = new HttpRequestMessage(HttpMethod.Get, $"{creds.BaseUrl}/stock/batch/{Uri.EscapeDataString(batchId)}");
        request.Headers.Add("X-Api-Key", creds.ApiKey);

        using var response = await http.SendAsync(request, ct);
        await EnsureSuccessAsync(response, "toplu işlem sonucu", ct);
        var body = await response.Content.ReadFromJsonAsync<BatchStatusResponse>(Json, ct);
        var errors = (body?.Errors ?? []).Select(e => new BatchItemError(e.Sku, null, e.Message ?? "Bilinmeyen hata")).ToList();
        var state = body?.Status switch
        {
            "DONE" when errors.Count == 0 => BatchState.Completed,
            "DONE" => BatchState.PartiallyFailed,
            "FAILED" => BatchState.Failed,
            _ => BatchState.Pending
        };
        return new BatchStatus(batchId, state, errors);
    }

    public Task<IReadOnlyList<ChannelStock>> FetchStockAsync(IEnumerable<string>? skus, CancellationToken ct) =>
        throw new NotSupportedException("Example: kanal stoğu okuma henüz uygulanmadı.");

    // ------------------------------------------------------------------ Sipariş / iade (henüz yok)

    public Task<IReadOnlyList<NormalizedOrder>> FetchOrdersAsync(DateTime sinceUtc, CancellationToken ct) =>
        Task.FromResult<IReadOnlyList<NormalizedOrder>>([]);

    public Task UpdateOrderStatusAsync(OrderStatusUpdate update, CancellationToken ct) =>
        throw new NotSupportedException("Example: sipariş durumu bildirimi uygulanmadı.");

    public OrderNotificationRule DescribeOrderNotification(OrderStatus target, bool ownCargo) =>
        OrderNotificationRule.NotSupportedBecause("Example: sipariş durumu bildirimi uygulanmadı.");

    public Task<IReadOnlyList<NormalizedReturn>> FetchReturnsAsync(DateTime sinceUtc, CancellationToken ct) =>
        Task.FromResult<IReadOnlyList<NormalizedReturn>>([]);

    public Task DecideReturnAsync(ReturnDecisionRequest request, CancellationToken ct) =>
        throw new NotSupportedException("Example: iade kararı uygulanmadı.");

    public ReturnDecisionRule DescribeReturnDecision(ReturnDecisionKind kind) =>
        ReturnDecisionRule.NotSupportedBecause("Example: iade kararı uygulanmadı.");

    // ------------------------------------------------------------------ Fiyat, katalog, referans, soru (henüz yok)

    public PriceUpdateRule DescribePriceUpdate() =>
        PriceUpdateRule.NotSupported("Example: fiyat gönderimi uygulanmadı.");

    public Task<BatchResult> PushPriceAsync(IReadOnlyList<PriceUpdate> updates, CancellationToken ct) =>
        throw new NotSupportedException("Example: fiyat gönderimi uygulanmadı.");

    public Task<ChannelCatalogPage> FetchCatalogAsync(string? cursor, CancellationToken ct) =>
        Task.FromResult(new ChannelCatalogPage([], null));

    public Task<ChannelReferenceList> FetchReferenceAsync(ChannelReferenceType type, CancellationToken ct) =>
        throw new NotSupportedException($"Example: {type} listesi doğrulanmadı.");

    public Task<IReadOnlyList<NormalizedQuestion>> FetchQuestionsAsync(DateTime sinceUtc, CancellationToken ct) =>
        throw new NotSupportedException("Example: soru API'si doğrulanmadı.");

    public Task AnswerQuestionAsync(QuestionAnswerRequest request, CancellationToken ct) =>
        throw new NotSupportedException("Example: soru cevabı uygulanmadı.");

    public QuestionAnswerRule DescribeQuestionAnswer() => QuestionAnswerRule.NotSupported("Example: soru cevabı uygulanmadı.");

    // ------------------------------------------------------------------ Yardımcılar

    private async Task<ExampleCredentials> GetCredentialsAsync(CancellationToken ct)
    {
        var json = await credentials.GetJsonAsync(Code, ct)
            ?? throw new ChannelApiException(Code, "Example API bilgileri girilmemiş (Ayarlar → Kanallar).");
        return ExampleCredentials.Parse(json);
    }

    /// <summary>Ham kanal hatası kullanıcıya gösterilmez: sade mesaja çevrilir, ayrıntı (gizli veri olmadan) loga yazılır.</summary>
    private async Task EnsureSuccessAsync(HttpResponseMessage response, string operation, CancellationToken ct)
    {
        if (response.IsSuccessStatusCode)
        {
            return;
        }

        var status = (int)response.StatusCode;
        var raw = await response.Content.ReadAsStringAsync(ct);
        logger.LogWarning("Example {Islem} başarısız: {Durum} {Govde}", operation, status, raw.Length > 500 ? raw[..500] : raw);
        var transient = response.StatusCode == HttpStatusCode.TooManyRequests || status >= 500;
        var message = response.StatusCode switch
        {
            HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden => "Example API bilgileri reddedildi; Ayarlar'dan kontrol edin.",
            HttpStatusCode.TooManyRequests => "Example istek sınırı aşıldı; daha sonra yeniden denenecek.",
            _ when status >= 500 => "Example servisi şu an yanıt vermiyor; daha sonra yeniden denenecek.",
            _ => $"Example {operation} reddedildi (HTTP {status})."
        };
        throw new ChannelApiException(Code, message, status, transient);
    }

    private sealed record BatchResponse(string? BatchId);

    private sealed record BatchStatusResponse(string? Status, IReadOnlyList<BatchErrorResponse>? Errors);

    private sealed record BatchErrorResponse(string? Sku, string? Message);
}
```

</details>

Registration branch for `ChannelAdapterRegistration` (limits are placeholders — use the documented ones):

```csharp
else if (mode == ChannelMode.Gercek && code == ExampleAdapter.Code)
{
    AddExample(services);
}

// ...

/// <summary>Example HTTP istemcisi. Hız limiti dokümandan. // TODO: doğrulanmalı</summary>
private static void AddExample(IServiceCollection services)
{
    services.AddHttpClient<ExampleAdapter>(client => client.Timeout = TimeSpan.FromMinutes(2))
        .AddHttpMessageHandler(sp => new ChannelCallLoggingHandler(ExampleAdapter.Code, sp.GetRequiredService<ILogger<ChannelCallLoggingHandler>>()))
        .AddResilienceHandler("example", builder =>
        {
            builder.AddRateLimiter(new SlidingWindowRateLimiter(new SlidingWindowRateLimiterOptions
            {
                PermitLimit = 5,
                Window = TimeSpan.FromSeconds(1),
                SegmentsPerWindow = 4,
                QueueLimit = 500,
                QueueProcessingOrder = QueueProcessingOrder.OldestFirst
            }));
            builder.AddRetry(RetryOptions());
            builder.AddTimeout(TimeSpan.FromSeconds(30));
        });
    services.AddTransient<IChannelAdapter>(sp => Guard(sp, sp.GetRequiredService<ExampleAdapter>()));
}
```

## 5. Proposal: a single registration point

**Status: proposal only — not implemented.** The interface itself is in good shape (one contract, mock by default, write gate, capability rules). The friction is that a new channel touches ~10 shared files (table in step 6), several of which hard-code the channel list (`ChannelCodes.All`, the credentials `switch` in `ChannelEndpoints`, `RealAdapters` in `ChannelStatusQuery`, the panel's `credentialSpecs`, the `CK_Channel_Kod` constraint).

A low-risk way to reduce this, in small steps that each keep the existing tests green:

1. **`IChannelModule` in `Application`:**
   ```csharp
   public interface IChannelModule
   {
       string Code { get; }                         // "MARKETX"
       string DisplayName { get; }                  // "MarketX"
       string NormalizeCredentials(string json);    // Parse + ToJson, throws RequestValidationException
       void AddRealAdapter(IServiceCollection services); // HttpClient + resilience + Guard
   }
   ```
   Each adapter project ships one module class. `ChannelAdapterRegistration`, the credentials endpoint and `ChannelStatusQuery` iterate over the registered modules instead of switching on codes. (`AddRealAdapter` needs `Microsoft.Extensions.DependencyInjection.Abstractions` in the adapter, and the shared `ChannelCallLoggingHandler`/`Guard` helpers would move behind a small factory passed in from `Api`.)
2. **Credential form metadata from the server:** expose `GET /api/channels/{id}/credential-spec` (field name, label, secret, required) from the module, so the panel no longer keeps its own `credentialSpecs` copy.
3. **Channel codes from data:** replace the `CK_Channel_Kod` list with a check against the registered modules at startup (or keep the constraint and generate the migration from a template), and build `ChannelCodes.All` from the `Channel` table.

Why not done now: it touches the composition root, an API endpoint, the panel settings page and a DB constraint at once, while the current structure works and is covered by tests. It fits better as a dedicated, reviewed PR (tracked in [good-first-issues.md](good-first-issues.md) as a "help wanted" item).
