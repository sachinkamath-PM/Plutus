'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const html=read('index.html');
const app=read('app.js');
const bootstrap=read('bootstrap.js');
const demoState=read('demo-state.js');
const manifest=JSON.parse(read('manifest.webmanifest'));

test('demo data and finance core load before the application', () => {
  assert.ok(html.indexOf('demo-state.js')<html.indexOf('app.js'));
  assert.ok(html.indexOf('finance-core.js')<html.indexOf('app.js'));
  assert.match(demoState,/createState\(uid\)/);
});

test('asset cache versions match the current release', () => {
  assert.match(html,/styles\.css\?v=12/);assert.match(html,/demo-state\.js\?v=3/);assert.match(html,/finance-core\.js\?v=1/);assert.match(html,/app\.js\?v=16/);
});

test('startup fallback keeps the product from rendering blank', () => {
  assert.match(html,/JavaScript is required/);
  assert.match(bootstrap,/Plutus could not finish loading/);
  assert.match(bootstrap,/unhandledrejection/);
});

test('desktop packaging uses a restricted Tauri capability and bundled assets', () => {
  const tauri=JSON.parse(read('src-tauri/tauri.conf.json'));
  const capability=JSON.parse(read('src-tauri/capabilities/default.json'));
  assert.equal(tauri.identifier,'in.co.buildquick.plutus');
  assert.equal(tauri.build.frontendDist,'../dist');
  assert.deepEqual(tauri.app.security.capabilities,['main-window']);
  assert.deepEqual(capability.permissions,['core:default']);
  assert.match(tauri.app.security.csp,/object-src 'none'/);
  assert.equal(tauri.app.withGlobalTauri,true);
});

test('desktop release versions stay in sync', () => {
  const packageJson=JSON.parse(read('package.json'));
  const tauri=JSON.parse(read('src-tauri/tauri.conf.json'));
  const cargo=read('src-tauri/Cargo.toml');
  assert.equal(packageJson.version,'0.4.1');
  assert.equal(tauri.version,packageJson.version);
  assert.match(cargo,new RegExp(`version = "${packageJson.version.replace(/\./g,'\\.')}`));
});

test('CI prepares desktop assets before compiling the Tauri application', () => {
  for(const workflow of ['.github/workflows/checks.yml','.github/workflows/desktop-build.yml']){
    const source=read(workflow);
    const assets=source.indexOf('pnpm desktop:assets');
    const cargo=source.indexOf('cargo test --manifest-path src-tauri/Cargo.toml');
    assert.ok(assets>=0,`${workflow} must prepare the desktop asset directory`);
    assert.ok(assets<cargo,`${workflow} must prepare desktop assets before cargo test`);
  }
});

test('desktop vaults use SQLite persistence and operating-system key protection', () => {
  const rust=read('src-tauri/src/lib.rs');
  assert.match(rust,/plutus-vault\.sqlite3/);
  assert.match(rust,/journal_mode/);
  assert.match(rust,/KEYRING_SERVICE/);
  assert.match(rust,/vault_restore_previous/);
  assert.match(app,/vault_get_or_create_key/);
  assert.match(app,/vault_integrity/);
  assert.match(app,/AUTO_LOCK_MS/);
  assert.match(app,/lockWorkspace/);
});

test('web first run offers a personal workspace or an isolated demo', () => {
  assert.match(html,/Use Plutus with my own data/);assert.match(html,/Open demo workspace/);assert.doesNotMatch(html,/Sign in|Google sign-in/);assert.match(app,/startPlutus\(\)/);
  assert.doesNotMatch(app,/Google sign-in|data-save-login|showPinPrompt|showOwnerPrompt|showRecoveryCode/);
});

test('workspace choice stays clear and recoverable in the desktop app', () => {
  assert.match(app,/Create a new local account/);
  assert.match(app,/No cloud account is required/);
  assert.match(app,/Switch local account/);
  assert.match(app,/setFirstRunBusy\(true,busyLabel\)/);
  assert.match(app,/Windows Credential Manager is available/);
});

test('desktop accounts are local-only, selectable and independently encrypted', () => {
  assert.match(app,/vault_list/);assert.match(app,/vault_create/);assert.match(app,/data-open-workspace/);
  assert.match(app,/classList\.toggle\('hidden',isDesktop\(\)\)/);
  assert.match(app,/vault_get_key',\{workspaceId:activeWorkspaceId\}/);
  assert.match(app,/vault_delete',\{workspaceId:activeWorkspaceId\}/);
  assert.match(html,/Saved local accounts/);
});

test('personal workspaces start without seeded financial records', () => {
  assert.match(demoState,/createPersonalState\(uid, profile/);
  for(const collection of ['investments','expenses','goals','liabilities','reviewQueue'])assert.match(demoState,new RegExp(`state\\.${collection} = \\[\\]`));
  assert.match(demoState,/demo:false/);
  assert.match(demoState,/state\.planner = \{ currentAge:0/);
  assert.match(demoState,/state\.decisionDraft = \{ homePrice:0/);
});

test('an incomplete personal workspace does not claim a health score', () => {
  assert.match(app,/Complete your financial picture/);
  assert.match(app,/Add expenses to calculate cash flow/);
  assert.match(app,/healthReady\?score:'—'/);
});

test('portfolio imports are reviewed and reversible', () => {
  assert.match(app,/openInvestmentImportReview/);
  assert.match(app,/data-confirm-investment-import/);
  assert.match(app,/data-undo-investment-import/);
  assert.match(app,/importBatches/);
  assert.match(app,/open_portfolio_file/);
  assert.match(app,/purchase_date/);
  assert.match(app,/existingId/);
});

test('portable backups use passphrase-derived AES-GCM encryption', () => {
  assert.match(app,/plutus-encrypted-backup/);
  assert.match(app,/iterations:310000/);
  assert.match(app,/deriveBackupKey/);
  assert.match(app,/data-confirm-restore/);
  assert.match(app,/save_backup_file/);
  assert.match(app,/open_backup_file/);
});

test('dialogs expose close controls and backdrop dismissal', () => {
  assert.match(html,/data-close-modal aria-label="Close"/);assert.match(app,/e\.target===\$\('#modal'\)/);
});

test('modal labels are programmatically associated with their controls', () => {
  assert.match(app,/label\.htmlFor = control\.id/);
  assert.match(app,/modal-field-\$\{type\}-\$\{index\}/);
});

test('browser reset removes the encrypted vault and non-exportable device key', () => {
  const handler=app.match(/\[data-delete-vault\][\s\S]{0,800}/)?.[0]||'';assert.match(handler,/removeItem\(VAULT_KEY\)/);assert.match(handler,/deleteDeviceKey\(\)/);
});

test('obsolete passphrase wrappers are no longer accepted', () => {
  assert.doesNotMatch(app,/vault\.passphrase/);
  assert.match(app,/obsolete demo vault format must be reset/);
});

test('financial records are encrypted before local persistence', () => {
  assert.match(app,/crypto\.subtle\.encrypt/);assert.match(app,/generateKey\(\{name:'AES-GCM',length:256\},false/);assert.doesNotMatch(app,/localStorage\.setItem\([^,]+,\s*JSON\.stringify\(state\)/);
});

test('privacy controls cover local access, backup and workspace reset', () => {
  assert.match(app,/Owners control workspace settings/);assert.match(app,/Encrypted backup/);assert.match(app,/Delete this workspace/);
});

test('manifest uses the current Plutus theme', () => {
  assert.equal(manifest.short_name,'Plutus');assert.equal(manifest.background_color,'#f5f5f7');assert.equal(manifest.theme_color,'#f5f5f7');
});

test('document declares the Plutus favicon', () => {
  assert.match(html,/<link rel="icon" href="favicon\.svg" type="image\/svg\+xml" \/>/);
  assert.match(read('favicon.svg'),/plutus-blue/);
});

test('sample expense CSV follows the documented contract', () => assert.equal(read('sample-expenses.csv').split(/\r?\n/)[0],'date,description,amount,category,member,frequency'));

test('sample investment CSV follows the documented contract', () => assert.equal(read('sample-investments.csv').split(/\r?\n/)[0],'owner,name,type,value,cost,monthly,institution,folio,quantity,price,purchase_date,asof,goal'));

test('assistant mutations remain guarded and passwordless', () => {
  assert.match(app,/data-cancel-proposal/);
  assert.match(app,/data-apply-proposal/);
  assert.match(app,/This demo profile has view-only access/);
  assert.match(app,/if\(!owner\)return notify\('Add a family member/);
  assert.match(app,/target<=0/);
  assert.match(app,/No change occurs until Apply/);
  assert.doesNotMatch(app,/Create your encrypted vault|Vault passphrase|Google sign-in/);
});

test('assistant refuses to create a zero-target emergency goal', () => {
  assert.match(app,/if\(t\.expenses<=0\)/);
  assert.match(app,/Add at least one current expense/);
  assert.match(app,/formatFinancialResponse/);
});
