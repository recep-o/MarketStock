# GitHub "About" settings

Suggested values for the repository's About box (Settings → General, or the ⚙ next to "About" on the repo page).

**Description** (≤ 350 characters):

> Open-source unified stock and order sync for Turkish marketplaces (Trendyol, Hepsiburada, Beymen). One append-only stock ledger, idempotent order import, batched stock/price push, reconciliation and a web panel. .NET 10 + SQL Server + React.

**Website:** leave empty (or link the README).

**Topics:**

`dotnet` `csharp` `aspnet-core` `react` `typescript` `sql-server` `hangfire` `marketplace` `e-commerce` `inventory-management` `order-management` `stock-management` `multichannel` `trendyol` `hepsiburada` `beymen` `turkey` `self-hosted`

## Ready-made command

Requires the [GitHub CLI](https://cli.github.com/) and write access to the repository:

```bash
gh repo edit recep-ui/MarketStock \
  --description "Open-source unified stock and order sync for Turkish marketplaces (Trendyol, Hepsiburada, Beymen). One append-only stock ledger, idempotent order import, batched stock/price push, reconciliation and a web panel. .NET 10 + SQL Server + React." \
  --add-topic dotnet,csharp,aspnet-core,react,typescript,sql-server,hangfire,marketplace,e-commerce,inventory-management,order-management,stock-management,multichannel,trendyol,hepsiburada,beymen,turkey,self-hosted \
  --enable-issues \
  --enable-discussions
```

Also recommended (web UI only): Settings → Code security → enable **Private vulnerability reporting** (used by [SECURITY.md](../SECURITY.md)), **Secret scanning** and **Dependabot alerts**.

## Release v0.1.0

```bash
git tag -a v0.1.0 2694e93 -m "PazaryeriHub v0.1.0"
git push origin v0.1.0
gh release create v0.1.0 --title "PazaryeriHub v0.1.0" --notes-file docs/release-notes/v0.1.0.md
```
