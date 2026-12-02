using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Dapper;
using PazaryeriHub.Application.Audit;
using PazaryeriHub.Application.Auth;
using PazaryeriHub.Tests.Integration.Excel;
using PazaryeriHub.Tests.Integration.Infrastructure;

namespace PazaryeriHub.Tests.Integration.Panel;

/// <summary>Yönetici: kullanıcı silme / pasife alma (açık oturum kapanır) ve işlem geçmişi (ADR-045).</summary>
[Collection(DatabaseCollection.Name)]
public sealed class UserAdminAndAuditTests(TestDatabase db)
{
    private static readonly JsonSerializerOptions Json = ExcelImportApiTests.Json;
    private const string Password = "Yeterince-Uzun-1";
    private static CancellationToken Ct => TestContext.Current.CancellationToken;

    private async Task<(UserDto User, HttpClient Client)> CreateAndLoginAsync(string role)
    {
        var userName = "yonet-" + Guid.NewGuid().ToString("N")[..8];
        var created = await (await db.Api.PostAsJsonAsync("/api/users", new CreateUserRequest(userName, "Yönetim Test", role, Password), Json, Ct))
            .Content.ReadFromJsonAsync<UserDto>(Json, Ct);
        var client = db.ApiHost.CreateClient();
        (await client.PostAsJsonAsync("/api/auth/login", new { userName, password = Password }, Ct)).EnsureSuccessStatusCode();
        (await client.GetAsync("/api/auth/me", Ct)).StatusCode.Should().Be(HttpStatusCode.OK);
        return (created!, client);
    }

    [Fact]
    public async Task Silinen_kullanicinin_acik_oturumu_kapanir_ve_listeden_cikar()
    {
        db.SkipIfUnavailable();
        var (user, client) = await CreateAndLoginAsync(Roles.Warehouse);
        using var _ = client;

        (await db.Api.DeleteAsync($"/api/users/{user.Id}", Ct)).StatusCode.Should().Be(HttpStatusCode.NoContent);

        (await client.GetAsync("/api/auth/me", Ct)).StatusCode.Should().Be(HttpStatusCode.Unauthorized, "silinen kullanıcının çerezi artık geçersiz");
        var users = await db.Api.GetFromJsonAsync<List<UserDto>>("/api/users", Json, Ct);
        users!.Should().NotContain(u => u.Id == user.Id);
        (await db.Api.DeleteAsync($"/api/users/{user.Id}", Ct)).StatusCode.Should().Be(HttpStatusCode.NotFound);
    }

    [Fact]
    public async Task Pasife_alinan_kullanicinin_oturumu_kapanir_rol_degisikligi_hemen_uygulanir()
    {
        db.SkipIfUnavailable();
        var (user, client) = await CreateAndLoginAsync(Roles.Admin);
        using var _ = client;
        (await client.GetAsync("/api/users", Ct)).StatusCode.Should().Be(HttpStatusCode.OK);

        await db.Api.PutAsJsonAsync($"/api/users/{user.Id}", new UpdateUserRequest(user.FullName, Roles.Support, true), Json, Ct);
        (await client.GetAsync("/api/users", Ct)).StatusCode.Should().Be(HttpStatusCode.Forbidden, "yönetici yetkisi alınınca açık oturumda da geçersiz");
        (await client.GetFromJsonAsync<JsonElement>("/api/auth/me", Ct)).GetProperty("role").GetString().Should().Be(Roles.Support);

        await db.Api.PutAsJsonAsync($"/api/users/{user.Id}", new UpdateUserRequest(user.FullName, Roles.Support, false), Json, Ct);
        (await client.GetAsync("/api/auth/me", Ct)).StatusCode.Should().Be(HttpStatusCode.Unauthorized, "pasif kullanıcının oturumu kapanır");
    }

    [Fact]
    public async Task Yonetici_kendini_silemez_pasife_alamaz_ve_yetkisini_dusuremez()
    {
        db.SkipIfUnavailable();
        var (user, client) = await CreateAndLoginAsync(Roles.Admin);
        using var _ = client;

        (await client.DeleteAsync($"/api/users/{user.Id}", Ct)).StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await client.PutAsJsonAsync($"/api/users/{user.Id}", new UpdateUserRequest(user.FullName, Roles.Admin, false), Json, Ct))
            .StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await client.PutAsJsonAsync($"/api/users/{user.Id}", new UpdateUserRequest(user.FullName, Roles.Warehouse, true), Json, Ct))
            .StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await client.PutAsJsonAsync($"/api/users/{user.Id}", new UpdateUserRequest("Yeni Ad", Roles.Admin, true), Json, Ct))
            .StatusCode.Should().Be(HttpStatusCode.OK, "kendi adını değiştirebilir");

        await db.Api.DeleteAsync($"/api/users/{user.Id}", Ct);
    }

    private async Task<UserDto> ProtectedAdminAsync() =>
        (await db.Api.GetFromJsonAsync<List<UserDto>>("/api/users", Json, Ct))!.Single(u => u.UserName == ApiFactory.ProtectedAdmin);

    [Fact]
    public async Task Admin_hesabi_korumali_diger_yoneticiler_silemez_dusuremez_pasiflestiremez_parolasini_degistiremez()
    {
        db.SkipIfUnavailable();
        var admin = await ProtectedAdminAsync();
        admin.Protected.Should().BeTrue();
        admin.Role.Should().Be(Roles.Admin);
        (await db.Api.GetFromJsonAsync<List<UserDto>>("/api/users", Json, Ct))!.Where(u => u.Id != admin.Id)
            .Should().OnlyContain(u => !u.Protected, "yalnızca admin korumalı");

        // Başka bir yönetici (tohum test-yonetici) hiçbir değişiklik yapamaz
        (await db.Api.DeleteAsync($"/api/users/{admin.Id}", Ct)).StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await db.Api.PutAsJsonAsync($"/api/users/{admin.Id}", new UpdateUserRequest(admin.FullName, Roles.Warehouse, true), Json, Ct))
            .StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await db.Api.PutAsJsonAsync($"/api/users/{admin.Id}", new UpdateUserRequest(admin.FullName, Roles.Admin, false), Json, Ct))
            .StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await db.Api.PutAsJsonAsync($"/api/users/{admin.Id}", new UpdateUserRequest("Başka Ad", Roles.Admin, true), Json, Ct))
            .StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await db.Api.PostAsJsonAsync($"/api/users/{admin.Id}/password", new { password = "Baskasinin-Parolasi-1" }, Json, Ct))
            .StatusCode.Should().Be(HttpStatusCode.Conflict);

        var after = await ProtectedAdminAsync();
        (after.Role, after.Active, after.FullName).Should().Be((Roles.Admin, true, admin.FullName));
        using var check = await db.ApiHost.CreateClientAsProtectedAdminAsync(); // parola değişmedi: giriş hâlâ çalışır
        (await check.GetAsync("/api/users", Ct)).StatusCode.Should().Be(HttpStatusCode.OK);
    }

    [Fact]
    public async Task Admin_kendini_kilitleyemez_ama_adini_ve_parolasini_degistirebilir_ve_diger_kullanicilari_yonetir()
    {
        db.SkipIfUnavailable();
        var admin = await ProtectedAdminAsync();
        using var client = await db.ApiHost.CreateClientAsProtectedAdminAsync();

        (await client.DeleteAsync($"/api/users/{admin.Id}", Ct)).StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await client.PutAsJsonAsync($"/api/users/{admin.Id}", new UpdateUserRequest(admin.FullName, Roles.Warehouse, true), Json, Ct))
            .StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await client.PutAsJsonAsync($"/api/users/{admin.Id}", new UpdateUserRequest(admin.FullName, Roles.Admin, false), Json, Ct))
            .StatusCode.Should().Be(HttpStatusCode.Conflict);
        (await client.PutAsJsonAsync($"/api/users/{admin.Id}", new UpdateUserRequest("Admin Yeni Ad", Roles.Admin, true), Json, Ct))
            .StatusCode.Should().Be(HttpStatusCode.OK);
        (await client.PostAsJsonAsync($"/api/users/{admin.Id}/password", new { password = db.ApiHost.Password }, Json, Ct))
            .StatusCode.Should().Be(HttpStatusCode.NoContent, "kendi parolasını değiştirebilir");

        // Tam yetkili: diğer yöneticiler dahil herkesi yönetir
        var other = "yonet-" + Guid.NewGuid().ToString("N")[..8];
        var created = await (await client.PostAsJsonAsync("/api/users", new CreateUserRequest(other, "Diğer Yönetici", Roles.Admin, Password), Json, Ct))
            .Content.ReadFromJsonAsync<UserDto>(Json, Ct);
        created!.Protected.Should().BeFalse();
        (await client.PostAsJsonAsync($"/api/users/{created.Id}/password", new { password = "Yeni-Parola-123" }, Json, Ct))
            .StatusCode.Should().Be(HttpStatusCode.NoContent);
        (await client.PutAsJsonAsync($"/api/users/{created.Id}", new UpdateUserRequest(created.FullName, Roles.Support, true), Json, Ct))
            .StatusCode.Should().Be(HttpStatusCode.OK);
        (await client.DeleteAsync($"/api/users/{created.Id}", Ct)).StatusCode.Should().Be(HttpStatusCode.NoContent);

        await client.PutAsJsonAsync($"/api/users/{admin.Id}", new UpdateUserRequest(admin.FullName, Roles.Admin, true), Json, Ct);
    }

    [Fact]
    public async Task Yonetici_korumasiz_diger_yoneticileri_yonetmeye_devam_eder()
    {
        db.SkipIfUnavailable();
        var (target, client) = await CreateAndLoginAsync(Roles.Admin);
        using var _ = client;
        // Mevcut Yönetici yetkileri daralmaz: tohum yönetici başka bir yöneticinin parolasını değiştirir, rolünü düşürür, siler
        (await db.Api.PostAsJsonAsync($"/api/users/{target.Id}/password", new { password = "Yeni-Parola-456" }, Json, Ct))
            .StatusCode.Should().Be(HttpStatusCode.NoContent);
        (await db.Api.PutAsJsonAsync($"/api/users/{target.Id}", new UpdateUserRequest(target.FullName, Roles.Accounting, true), Json, Ct))
            .StatusCode.Should().Be(HttpStatusCode.OK);
        (await db.Api.DeleteAsync($"/api/users/{target.Id}", Ct)).StatusCode.Should().Be(HttpStatusCode.NoContent);
    }

    [Fact]
    public async Task Islem_gecmisi_yazma_islemlerini_ve_girisleri_kaydeder_yalnizca_yonetici_gorur()
    {
        db.SkipIfUnavailable();
        var (user, client) = await CreateAndLoginAsync(Roles.Admin);
        using var _ = client;
        var newName = "gecmis-" + Guid.NewGuid().ToString("N")[..8];
        var created = await (await client.PostAsJsonAsync("/api/users", new CreateUserRequest(newName, "Geçmiş Test", Roles.Support, Password), Json, Ct))
            .Content.ReadFromJsonAsync<UserDto>(Json, Ct);
        using var anonymous = db.ApiHost.CreateClient();
        (await anonymous.PostAsJsonAsync("/api/auth/login", new { userName = newName, password = "Yanlis-Parola-123" }, Ct))
            .StatusCode.Should().Be(HttpStatusCode.Unauthorized);

        var mine = await client.GetFromJsonAsync<AuditPage>($"/api/audit?user={user.UserName}", Json, Ct);
        mine!.Items.Should().Contain(e => e.Type == AuditTypes.Login && e.Status == 200);
        mine.Items.Should().Contain(e => e.Type == AuditTypes.Request && e.Method == "POST" && e.Path == "/api/users" && e.Status == 201);
        mine.Items.Should().OnlyContain(e => e.UserName == user.UserName);
        mine.Items.Should().BeInDescendingOrder(e => e.AtUtc);

        var failed = await client.GetFromJsonAsync<AuditPage>($"/api/audit?user={newName}&type={AuditTypes.LoginFailed}", Json, Ct);
        failed!.Items.Should().ContainSingle().Which.Status.Should().Be(401);

        await using (var c = db.Open())
        {
            (await c.ExecuteScalarAsync<int>("SELECT COUNT(*) FROM dbo.AuditLog WHERE CONCAT(Yol, Kullanici) LIKE '%Yanlis-Parola%' OR CONCAT(Yol, Kullanici) LIKE '%Yeterince-Uzun%'"))
                .Should().Be(0, "parola ve istek gövdesi kaydedilmez");
        }

        using var support = await db.ApiHost.CreateClientAsAsync(Roles.Support);
        (await support.GetAsync("/api/audit", Ct)).StatusCode.Should().Be(HttpStatusCode.Forbidden);

        await db.Api.DeleteAsync($"/api/users/{created!.Id}", Ct);
        await db.Api.DeleteAsync($"/api/users/{user.Id}", Ct);
    }
}
