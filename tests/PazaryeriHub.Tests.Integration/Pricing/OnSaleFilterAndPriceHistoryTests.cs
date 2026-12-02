using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using PazaryeriHub.Application.Auth;
using PazaryeriHub.Application.Channels;
using PazaryeriHub.Application.Common;
using PazaryeriHub.Application.Pricing;
using PazaryeriHub.Tests.Integration.Excel;
using PazaryeriHub.Tests.Integration.Infrastructure;

namespace PazaryeriHub.Tests.Integration.Pricing;

/// <summary>
/// ADR-069: Fiyat &amp; Stok Düzenle ekranında "satışta olan ürünler" filtresi ve kullanıcı bazında filtrelenebilir fiyat geçmişi.
/// Kanala çağrı yapılmaz; ilanların kanal durumu doğrudan KanalVerisi'ne yazılır (katalog çekiminin bıraktığı biçimde).
/// </summary>
[Collection(DatabaseCollection.Name)]
public sealed class OnSaleFilterAndPriceHistoryTests(TestDatabase db)
{
    private static readonly JsonSerializerOptions Json = ExcelImportApiTests.Json;
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private static string NewToken() => "SF" + Guid.NewGuid().ToString("N")[..10];

    /// <summary>Adı <paramref name="token"/> içeren ürün + SKU; SKU kodunu döndürür.</summary>
    private async Task<(int SkuId, string SkuCode)> SkuAsync(string token, string suffix)
    {
        await using var c = db.Open();
        var code = $"{token}-{suffix}";
        var id = await c.ExecuteScalarAsync<int>("""
            DECLARE @p INT;
            INSERT dbo.Product (Ad, Marka) VALUES (CONCAT(N'Satış filtresi ', @code), N'Test');
            SET @p = SCOPE_IDENTITY();
            INSERT dbo.Sku (ProductId, SkuKodu) VALUES (@p, @code);
            SELECT CAST(SCOPE_IDENTITY() AS INT);
            """, new { code });
        return (id, code);
    }

    private async Task<int> ChannelIdAsync(string code)
    {
        await using var c = db.Open();
        return await c.ExecuteScalarAsync<int>("SELECT Id FROM dbo.Channel WHERE Kod = @code", new { code });
    }

    /// <summary>Eşleştirme açar ve kanalın bildirdiği durumu (kanalDurumu) yazar; null = durum bilinmiyor.</summary>
    private async Task<int> ListingAsync(int skuId, int channelId, string? channelStatus)
    {
        var response = await db.Api.PutAsJsonAsync("/api/listings",
            new ListingInput(skuId, channelId, "SF-" + Guid.NewGuid().ToString("N")[..12], null, null), Json, Ct);
        response.StatusCode.Should().Be(HttpStatusCode.OK, await response.Content.ReadAsStringAsync(Ct));
        var listingId = (await response.Content.ReadFromJsonAsync<ListingDto>(Json, Ct))!.Id;
        if (channelStatus is not null)
        {
            await using var c = db.Open();
            await c.ExecuteAsync("UPDATE dbo.ChannelListing SET KanalVerisi = @data WHERE Id = @listingId",
                new { listingId, data = JsonSerializer.Serialize(new { kanalDurumu = channelStatus }) });
        }
        return listingId;
    }

    private async Task<List<string>> SkuCodesAsync(string query)
    {
        var response = await db.Api.GetAsync($"/api/prices/skus?{query}", Ct);
        var body = await response.Content.ReadAsStringAsync(Ct);
        response.StatusCode.Should().Be(HttpStatusCode.OK, body);
        return JsonSerializer.Deserialize<PagedResult<SkuPriceOverview>>(body, Json)!.Items.Select(i => i.SkuCode).Order().ToList();
    }

    [Fact]
    public async Task Satista_filtresi_en_az_bir_kanalda_ya_da_secili_kanalda_satista_olan_urunleri_getirir()
    {
        db.SkipIfUnavailable();
        var token = NewToken();
        var trendyol = await ChannelIdAsync("TRENDYOL");
        var hb = await ChannelIdAsync("HEPSIBURADA");

        var a = await SkuAsync(token, "A"); // Trendyol'da satışta, HB'de satışta değil
        await ListingAsync(a.SkuId, trendyol, "Satışta");
        await ListingAsync(a.SkuId, hb, "Satışta değil");
        var b = await SkuAsync(token, "B"); // yalnız HB'de satışta
        await ListingAsync(b.SkuId, hb, "Satışta");
        var c = await SkuAsync(token, "C"); // stoğu tükenmiş: satışta sayılmaz
        await ListingAsync(c.SkuId, trendyol, "Stoğu Tükendi");
        var d = await SkuAsync(token, "D"); // kanal durum bildirmemiş
        await ListingAsync(d.SkuId, trendyol, null);

        (await SkuCodesAsync($"search={token}")).Should().Equal(a.SkuCode, b.SkuCode, c.SkuCode, d.SkuCode);
        (await SkuCodesAsync($"search={token}&onSale=true")).Should().Equal(a.SkuCode, b.SkuCode);
        (await SkuCodesAsync($"search={token}&onSale=true&saleChannelId={trendyol}")).Should().Equal(a.SkuCode);
        (await SkuCodesAsync($"search={token}&onSale=true&saleChannelId={hb}")).Should().Equal(b.SkuCode);
        (await SkuCodesAsync($"search={token}&onSale=false")).Should().HaveCount(4, "onSale=false filtre uygulamaz");

        // Satışta ürünün diğer kanallardaki ilanı da satırda görünür (filtre satırı seçer, sütunları kırpmaz)
        var row = (await db.Api.GetFromJsonAsync<PagedResult<SkuPriceOverview>>($"/api/prices/skus?search={token}-A&onSale=true&saleChannelId={trendyol}", Json, Ct))!
            .Items.Single();
        row.Channels.Select(x => x.ChannelId).Should().BeEquivalentTo([trendyol, hb]);
    }

    [Fact]
    public async Task Satis_kanali_filtresi_onSale_olmadan_ya_da_gecersiz_kanalla_reddedilir()
    {
        db.SkipIfUnavailable();
        (await db.Api.GetAsync("/api/prices/skus?saleChannelId=1", Ct)).StatusCode.Should().Be(HttpStatusCode.BadRequest);
        (await db.Api.GetAsync("/api/prices/skus?onSale=true&saleChannelId=999999", Ct)).StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }

    [Fact]
    public async Task Fiyat_gecmisi_kullanici_kanal_sku_ve_tarihe_gore_filtrelenir_eski_yeni_fiyat_ve_kullanici_kaydedilir()
    {
        db.SkipIfUnavailable();
        var token = NewToken();
        var trendyol = await ChannelIdAsync("TRENDYOL");
        var hb = await ChannelIdAsync("HEPSIBURADA");
        var sku = await SkuAsync(token, "P");
        var ty = await ListingAsync(sku.SkuId, trendyol, "Satışta");
        var hbListing = await ListingAsync(sku.SkuId, hb, "Satışta");
        var admin = ApiFactory.UsersByRole[Roles.Admin];

        var put = await db.Api.PutAsJsonAsync("/api/prices/listings/overrides", new ListingOverridesRequest(
            [new ListingOverrideChange(ty, 199.90m), new ListingOverrideChange(hbListing, 210m)]), Json, Ct);
        put.StatusCode.Should().Be(HttpStatusCode.OK, await put.Content.ReadAsStringAsync(Ct));
        put = await db.Api.PutAsJsonAsync("/api/prices/listings/overrides", new ListingOverridesRequest(
            [new ListingOverrideChange(ty, 189.90m)]), Json, Ct);
        put.StatusCode.Should().Be(HttpStatusCode.OK);

        async Task<PagedResult<PriceHistoryDto>> HistoryAsync(string query)
        {
            var r = await db.Api.GetAsync($"/api/prices/history?{query}", Ct);
            var body = await r.Content.ReadAsStringAsync(Ct);
            r.StatusCode.Should().Be(HttpStatusCode.OK, body);
            return JsonSerializer.Deserialize<PagedResult<PriceHistoryDto>>(body, Json)!;
        }

        var bySku = await HistoryAsync($"sku={Uri.EscapeDataString(sku.SkuCode)}");
        bySku.Items.Should().HaveCount(3);
        bySku.Items.Should().OnlyContain(h => h.User == admin && h.Type == "ILAN_FIYATI" && h.SkuCode == sku.SkuCode);
        var latest = bySku.Items.First();
        latest.ListingId.Should().Be(ty);
        latest.ChannelCode.Should().Be("TRENDYOL");
        (latest.OldSale, latest.NewSale).Should().Be((199.90m, 189.90m));
        latest.ProductName.Should().Contain(token);

        (await HistoryAsync($"sku={Uri.EscapeDataString(sku.SkuCode)}&channelId={hb}")).Items.Should().ContainSingle()
            .Which.NewSale.Should().Be(210m);
        (await HistoryAsync($"sku={Uri.EscapeDataString(sku.SkuCode)}&user={admin}")).Total.Should().Be(3);
        (await HistoryAsync($"sku={Uri.EscapeDataString(sku.SkuCode)}&user=baska-kullanici")).Total.Should().Be(0);
        (await HistoryAsync($"sku={Uri.EscapeDataString(sku.SkuCode)}&type=ILAN_FIYATI")).Total.Should().Be(3);
        (await HistoryAsync($"sku={Uri.EscapeDataString(token)}")).Total.Should().Be(3, "SKU ön ekiyle de bulunur");

        var future = DateTime.UtcNow.AddDays(1).ToString("o");
        var past = DateTime.UtcNow.AddDays(-1).ToString("o");
        (await HistoryAsync($"sku={Uri.EscapeDataString(sku.SkuCode)}&from={Uri.EscapeDataString(future)}")).Total.Should().Be(0);
        (await HistoryAsync($"sku={Uri.EscapeDataString(sku.SkuCode)}&from={Uri.EscapeDataString(past)}&to={Uri.EscapeDataString(future)}")).Total.Should().Be(3);

        // Kullanıcı listesi (filtre seçimi için): fiyat değiştirmiş kullanıcılar
        var users = await db.Api.GetFromJsonAsync<List<string>>("/api/prices/history/users", Json, Ct);
        users.Should().Contain(admin);

        // Okuma tüm rollere açık (Stok Hareketleri gibi)
        using var support = await db.ApiHost.CreateClientAsAsync(Roles.Support);
        (await support.GetAsync($"/api/prices/history?user={admin}", Ct)).StatusCode.Should().Be(HttpStatusCode.OK);
        (await db.Api.GetAsync("/api/prices/history?type=YOK", Ct)).StatusCode.Should().Be(HttpStatusCode.BadRequest);
    }
}
