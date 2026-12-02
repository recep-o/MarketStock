# Security Policy

## Reporting a vulnerability

**Please do not report security vulnerabilities through public GitHub issues, discussions or pull requests.**

Use GitHub's **private vulnerability reporting**:

1. Go to the repository's [Security tab → Report a vulnerability](https://github.com/recep-ui/MarketStock/security/advisories/new).
2. Describe the issue, the affected component and version/commit, and steps to reproduce.
3. Do **not** include real credentials, customer data or order data — use made-up values.

You should receive an acknowledgement within a few days. This is a small, volunteer-maintained project, so there is no guaranteed fix timeline; we will keep you informed and credit you in the advisory unless you prefer otherwise.

## Supported versions

| Version | Supported |
|---|---|
| `main` / latest release | ✅ |
| older releases | ❌ |

## Scope

Especially relevant for this project:

- Leaks of marketplace API credentials (stored encrypted in `Channel.KimlikSifreli` with ASP.NET Core Data Protection) through API responses, logs or exports.
- Bypassing role checks (Admin / Warehouse / Accounting / Support) or the customer-data masking for the Support role.
- Bypassing the channel write gate (`Kanallar:YazmaKapali`, channel capabilities) so that the hub writes to a real marketplace without approval.
- Authentication issues in the panel (cookie session, lockout).
- SQL injection or unsafe file handling in Excel import/export.

Out of scope: vulnerabilities in the marketplaces' own APIs (report them to the marketplace), and findings that need an already compromised host or database administrator access.

## For operators

- Keep the Data Protection key ring (`DataProtection:KeysPath`) backed up and private; without it stored channel credentials cannot be decrypted.
- Never commit `.env`, `ayarlar.json`, user-secrets, database backups or business Excel files.
- The Docker setup in this repository is a **demo**; it is not hardened for production.
