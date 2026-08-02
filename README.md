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

## Passphrase recovery

New vaults generate a one-time-display recovery key. Existing vaults are upgraded after the next successful sign-in and will then show a recovery key. Store it offline and separate from the encrypted backup.

If the passphrase is forgotten, choose **Forgot passphrase?**, enter the recovery key and set a new passphrase. A successful recovery invalidates the old recovery key and issues a replacement. The Owner can also replace the recovery key from **Privacy & data**.

## Run it

On Windows, right-click `start.ps1` and choose **Run with PowerShell**, or open PowerShell in this folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

The app opens at `http://localhost:4173`. Keep the small server window open while using it. Python 3 is required by the lightweight local launcher.

## Expense CSV format

Use the columns `date,description,amount,category,member,frequency`. Dates should be `YYYY-MM-DD`, and frequency can be `Monthly` or `One-time`. A ready-to-edit example is included as `sample-expenses.csv`.

For investments, use `owner,name,type,value,cost,monthly`. See `sample-investments.csv`. Account Aggregator, CAS parsing, Gmail OAuth, live prices, tax calculations and regulated advice are represented as integration-ready product flows, but require production partners, credentials and compliance work.

## Privacy notes

- The vault is encrypted with AES-GCM using a key derived from the passphrase with PBKDF2.
- Data is stored only in the browser profile on this device unless an encrypted export is downloaded.
- Gmail and cloud AI are intentionally not enabled in this MVP.
- This is a prototype, not audited financial software. Do not use it as the only copy of important financial records.
