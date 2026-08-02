# Plutus

Plutus is a local-first family finance MVP. It includes a daily financial briefing, an encrypted browser vault, shared-device profiles, Indian investment types, liabilities, budgets, recurring expenses, salaried income-tax planning, goals, retirement planning, decision comparisons, reviewed CSV imports, encrypted export, and an explainable rule-based assistant.

## Taxes

The Taxes workspace supports resident salaried individuals for FY 2025–26 / AY 2026–27. It compares the old and new regimes, estimates HRA exemption and common deductions, applies the relevant slab rates, section 87A relief and 4% cess, reconciles TDS, and tracks filing documents.

It is a planning estimate—not a filing engine. Surcharge, marginal surcharge relief, special-rate income, detailed capital-gain rules, loss set-off, agricultural-income integration and many deduction-specific conditions require the official Income Tax portal or a qualified tax professional.

## Family logins

The vault owner signs in with the vault passphrase. From **Privacy & data**, the owner can add PIN-protected logins linked to other family members:

- **Owner** can manage all records, logins, backups and vault controls.
- **Partner** can manage household financial records.
- **Contributor** can add and delete records assigned to their own family profile.
- **View only**, **Financial adviser**, and **Emergency access** profiles can explore records without making changes.

These are shared-device application profiles stored inside the encrypted vault. They are not separate operating-system accounts or remote identities.

## Google sign-in

Plutus can use Google Identity Services to verify and link a Google account to a Plutus profile. Google identity does not replace the vault passphrase: the passphrase or recovery key is still required to decrypt financial records on the device. Plutus requests basic identity only and does not request Gmail, Drive or financial-data access.

To enable it:

1. In Google Cloud Console, create or select a project and configure the OAuth consent screen.
2. Create an OAuth 2.0 Client ID with application type **Web application**.
3. Add `http://localhost:4173` and `http://127.0.0.1:4173` under **Authorized JavaScript origins**.
4. Do not create or paste a client secret into Plutus.
5. In Plutus, open **Privacy & data → Google sign-in → Configure** and paste the client ID ending in `.apps.googleusercontent.com`.
6. Link the desired Google account from the same card.

For a hosted production version, add its HTTPS origin in Google Cloud and verify Google ID tokens on a trusted backend. The current local prototype deliberately does not allow Google identity alone to decrypt or grant access to a vault.

## Passphrase recovery

New vaults generate a one-time-display recovery key. Existing vaults are upgraded after the next successful sign-in and will then show a recovery key. Store it offline and separate from the encrypted backup.

If the passphrase is forgotten, choose **Forgot passphrase?**, enter the recovery key and set a new passphrase. A successful recovery invalidates the old recovery key and issues a replacement. The Owner can also replace the recovery key from **Privacy & data**.

## Run it

On Windows, right-click `start.ps1` and choose **Run with PowerShell**, or open PowerShell in this folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

The app opens at `http://localhost:4173`. Keep the small server window open while using it. Python 3 is required by the lightweight local launcher.

## Run the evals

The repository includes deterministic checks for financial totals, FY 2025–26 salaried tax calculations, retirement projections, decision comparisons, CSV parsing, profile permissions, encryption contracts and critical sign-in controls.

With Node.js installed, open PowerShell in this folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\run-evals.ps1
```

You can also run `npm test`. The suite uses Node's built-in test runner and has no third-party dependencies. Add a regression case whenever a calculation rule or security-sensitive workflow changes.

## Expense CSV format

Use the columns `date,description,amount,category,member,frequency`. Dates should be `YYYY-MM-DD`, and frequency can be `Monthly` or `One-time`. A ready-to-edit example is included as `sample-expenses.csv`.

For investments, use `owner,name,type,value,cost,monthly`. See `sample-investments.csv`. Account Aggregator, CAS parsing, Gmail OAuth, live prices, tax calculations and regulated advice are represented as integration-ready product flows, but require production partners, credentials and compliance work.

## Privacy notes

- The vault is encrypted with AES-GCM using a key derived from the passphrase with PBKDF2.
- Data is stored only in the browser profile on this device unless an encrypted export is downloaded.
- Gmail and cloud AI are intentionally not enabled in this MVP.
- This is a prototype, not audited financial software. Do not use it as the only copy of important financial records.
