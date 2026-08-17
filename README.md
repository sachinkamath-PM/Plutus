# Plutus

Plutus is a private, local-first family finance application for Indian households. It brings investments, liabilities, expenses, taxes, goals, retirement planning, and major financial decisions into one explainable browser workspace.

This repository contains a self-contained product MVP. It opens with realistic demo records, works without a backend or external API, and encrypts the workspace before saving it in the browser.

## Who it is for

- Families that want a consolidated view of household finances.
- Product teams exploring privacy-first personal-finance workflows.
- Engineers validating deterministic finance rules before adding regulated integrations.

Plutus is a planning and education tool. It is not a bank, broker, tax-filing product, investment adviser, or replacement for a qualified financial or tax professional.

## What the MVP includes

- Household dashboard with assets, debt, net worth, cash flow, and savings.
- Investment, liability, expense, budget, and recurring-payment records.
- Family-member profiles and role-aware editing rules.
- Financial goals and contribution tracking.
- Retirement corpus projections with visible assumptions.
- Home purchase and loan-prepayment comparisons.
- FY 2025–26 / AY 2026–27 salaried income-tax estimates.
- Expense and investment CSV imports.
- A review queue for imported expense transactions.
- A rule-based financial assistant that separates facts, calculations, assumptions, and general guidance.
- Explicit review before assistant-proposed workspace changes.
- A consent centre showing planned or integration-ready data sources.
- AES-GCM-encrypted browser persistence.

## Typical user workflows

### Review the household position

1. Open the app; a local demo workspace is created automatically on first use.
2. Use **Overview** to review net worth, income, expenses, debt, and goal progress.
3. Move between investments, expenses, taxes, goals, and planning from the sidebar.
4. Use the profile switcher to see how role permissions affect the experience.

### Import records

1. Open **Import centre**.
2. Choose the expense or investment CSV workflow.
3. Select a file following the documented format.
4. Review imported expenses before posting them to the workspace.

Expense columns:

```csv
date,description,amount,category,member,frequency
```

Investment columns:

```csv
owner,name,type,value,cost,monthly
```

Examples are available in `sample-expenses.csv` and `sample-investments.csv`.

### Compare tax regimes

1. Open **Taxes** and select the family member.
2. Enter salary, HRA, rent, deductions, home-loan interest, and TDS.
3. Compare the saved old- and new-regime estimates.
4. Review the filing-document checklist.

The calculator covers resident salaried individuals for FY 2025–26 / AY 2026–27. It estimates common deductions, HRA exemption, slab tax, section 87A relief, marginal relief immediately above the new-regime rebate threshold, 4% cess, and the TDS settlement.

It does not fully model surcharge, all marginal-relief cases, special-rate income, detailed capital gains, loss set-off, agricultural-income integration, or every deduction condition.

### Ask the assistant

Use **Assistant** to ask about net worth, spending, savings, taxes, investments, emergency reserves, retirement readiness, or affordability. Responses use only the current local workspace. Any suggested record change remains a proposal until the user selects **Apply**.

The assistant is deterministic and does not call a cloud model.

## Privacy and security model

- Financial state is encrypted with AES-GCM before it is written to `localStorage`.
- A non-exportable device wrapping key is stored separately in IndexedDB.
- The app makes no network request for financial records.
- Each browser profile has an independent demo workspace.
- There is no login, PIN, recovery key, identity linking, or cross-device sync.
- Resetting the demo removes both the encrypted vault and its local device key.

Encryption reduces exposure of data at rest in browser storage, but it does not make the MVP audited financial software. Anyone who can use the unlocked browser profile can open the demo. Clearing browser data destroys the workspace, and there is currently no backup or export.

## Integration boundaries

Account Aggregator, CAS parsing, Gmail statement access, live prices, payments, investment execution, and regulated advice appear only as product concepts or integration-ready flows. They are not connected.

Production versions would require explicit user consent, appropriately regulated partners, secure identity, server-side controls, auditability, revocation, retention policies, and independent security and compliance review.

## Technology and architecture

Plutus deliberately has no framework or third-party runtime dependency.

- Semantic HTML, CSS, and browser JavaScript
- Web Crypto API for AES-GCM encryption
- IndexedDB for the non-exportable wrapping key
- `localStorage` for the encrypted vault
- Deterministic finance functions shared by the UI and tests
- Node's built-in test runner
- Installable web-app metadata through `manifest.webmanifest`

```text
index.html              Application shell and accessible navigation
styles.css              Responsive visual system
app.js                  UI, encrypted persistence, imports, and workflows
demo-state.js           Seeded household demo records
finance-core.js         Testable calculations and permission rules
sample-expenses.csv     Expense import example
sample-investments.csv  Investment import example
tests/                  Finance and application-contract tests
start.ps1               Windows local launcher
run-evals.ps1           Windows test launcher
```

## Run locally

The app must be served over HTTP so browser security features work consistently.

### Windows

Requirements: Python 3.

```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

The script opens <http://localhost:4173> and keeps a local server running.

### macOS or Linux

```bash
python3 -m http.server 4173 --bind 127.0.0.1
```

Then open <http://localhost:4173>.

## Run the checks

Requirements: a current Node.js release. There are no npm dependencies to install.

```bash
npm test
```

On Windows:

```powershell
powershell -ExecutionPolicy Bypass -File .\run-evals.ps1
```

The suite covers financial totals, FY 2025–26 tax rules, retirement projections, decision comparisons, CSV parsing, role permissions, encrypted-storage contracts, and guarded assistant mutations. Add a regression case whenever a calculation, permission, import, or storage rule changes.

## Deploy

Plutus is a static application and can be served from any HTTPS-capable static host. No build step is required. Deploy the HTML, CSS, JavaScript, manifest, favicon, and sample CSV files together.

Before a public production launch, add a Content Security Policy, automated deployment checks, browser compatibility testing, accessibility testing, versioned data migrations, backup/export controls, and a documented incident and recovery process.

## Current status

Plutus is a functional local product prototype with deterministic finance logic and a browser-encrypted demo vault. It is suitable for product evaluation and engineering development, not for storing the only copy of real financial records or making unreviewed financial decisions.
