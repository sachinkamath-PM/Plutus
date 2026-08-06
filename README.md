# Plutus

Plutus is a local-first family finance MVP. It includes a daily financial briefing, an encrypted browser demo workspace, instant demo profiles, Indian investment types, liabilities, budgets, recurring expenses, salaried income-tax planning, goals, retirement planning, decision comparisons, reviewed CSV imports, and an explainable rule-based assistant.

The hosted demo opens directly. A random device key keeps its local browser data encrypted, and each browser receives its own independent demo workspace. There is currently no login, identity-linking, PIN, recovery, or account setup flow.

## Taxes

The Taxes workspace supports resident salaried individuals for FY 2025–26 / AY 2026–27. It compares the old and new regimes, estimates HRA exemption and common deductions, applies the relevant slab rates, section 87A relief and 4% cess, reconciles TDS, and tracks filing documents.

It is a planning estimate—not a filing engine. Surcharge, marginal surcharge relief, special-rate income, detailed capital-gain rules, loss set-off, agricultural-income integration and many deduction-specific conditions require the official Income Tax portal or a qualified tax professional.

## Demo profiles

The current workspace opens with an Owner demo profile. If additional seeded profiles are present, the profile switcher changes roles instantly without verification. These profiles are local product-demo roles, not personal accounts or remote identities.

## Run it

On Windows, right-click `start.ps1` and choose **Run with PowerShell**, or open PowerShell in this folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

The app opens at `http://localhost:4173`. Keep the small server window open while using it. Python 3 is required by the lightweight local launcher.

## Run the evals

The repository includes deterministic checks for financial totals, FY 2025–26 salaried tax calculations, retirement projections, decision comparisons, CSV parsing, profile permissions, local encryption contracts, and direct demo entry.

With Node.js installed, open PowerShell in this folder and run:

```powershell
powershell -ExecutionPolicy Bypass -File .\run-evals.ps1
```

You can also run `npm test`. The suite uses Node's built-in test runner and has no third-party dependencies. Add a regression case whenever a calculation rule or security-sensitive workflow changes.

## Expense CSV format

Use the columns `date,description,amount,category,member,frequency`. Dates should be `YYYY-MM-DD`, and frequency can be `Monthly` or `One-time`. A ready-to-edit example is included as `sample-expenses.csv`.

For investments, use `owner,name,type,value,cost,monthly`. See `sample-investments.csv`. Account Aggregator, CAS parsing, Gmail OAuth, live prices, tax calculations and regulated advice are represented as integration-ready product flows, but require production partners, credentials and compliance work.

## Privacy notes

- The workspace is encrypted with AES-GCM using a random device key wrapped with PBKDF2.
- Data is stored only in the browser profile on this device.
- Gmail and cloud AI are intentionally not enabled in this MVP.
- This is a prototype, not audited financial software. Do not use it as the only copy of important financial records.
