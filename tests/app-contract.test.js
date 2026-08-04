'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const html=read('index.html');
const app=read('app.js');
const manifest=JSON.parse(read('manifest.webmanifest'));

test('finance core loads before the application', () => assert.ok(html.indexOf('finance-core.js')<html.indexOf('app.js')));

test('asset cache versions match the current release', () => {
  assert.match(html,/styles\.css\?v=9/);assert.match(html,/finance-core\.js\?v=1/);assert.match(html,/app\.js\?v=10/);
});

test('startup fallback keeps the product from rendering blank', () => {
  assert.match(html,/JavaScript is required/);
  assert.match(html,/Plutus could not finish loading/);
  assert.match(html,/unhandledrejection/);
});

test('sign-in exposes passphrase recovery', () => {
  assert.match(html,/id="forgot-passphrase"/);assert.match(html,/id="recovery-form"/);assert.match(app,/recoverVault/);
});

test('dialogs expose close controls and clean up close state', () => {
  assert.match(html,/data-close-modal aria-label="Close"/);assert.match(app,/addEventListener\('close'/);
});

test('vault deletion removes current and legacy vault keys', () => {
  const handler=app.match(/\[data-delete-vault\][\s\S]{0,300}/)?.[0]||'';assert.match(handler,/removeItem\(VAULT_KEY\)/);assert.match(handler,/removeItem\(LEGACY_VAULT_KEY\)/);
});

test('financial records are encrypted before local persistence', () => {
  assert.match(app,/crypto\.subtle\.encrypt/);assert.doesNotMatch(app,/localStorage\.setItem\([^,]+,\s*JSON\.stringify\(state\)/);
});

test('Google setup rejects secrets and describes identity-only access', () => {
  assert.match(app,/Never paste a Google client secret/);assert.match(app,/does not grant access to Gmail, Drive or financial data/);
});

test('manifest uses the current Plutus theme', () => {
  assert.equal(manifest.short_name,'Plutus');assert.equal(manifest.background_color,'#f5f5f7');assert.equal(manifest.theme_color,'#f5f5f7');
});

test('sample expense CSV follows the documented contract', () => assert.equal(read('sample-expenses.csv').split(/\r?\n/)[0],'date,description,amount,category,member,frequency'));

test('sample investment CSV follows the documented contract', () => assert.equal(read('sample-investments.csv').split(/\r?\n/)[0],'owner,name,type,value,cost,monthly'));
