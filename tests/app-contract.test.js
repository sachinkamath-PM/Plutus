'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root=path.resolve(__dirname,'..');
const read=name=>fs.readFileSync(path.join(root,name),'utf8');
const html=read('index.html');
const app=read('app.js');
const demoState=read('demo-state.js');
const manifest=JSON.parse(read('manifest.webmanifest'));

test('demo data and finance core load before the application', () => {
  assert.ok(html.indexOf('demo-state.js')<html.indexOf('app.js'));
  assert.ok(html.indexOf('finance-core.js')<html.indexOf('app.js'));
  assert.match(demoState,/createState\(uid\)/);
});

test('asset cache versions match the current release', () => {
  assert.match(html,/styles\.css\?v=10/);assert.match(html,/demo-state\.js\?v=2/);assert.match(html,/finance-core\.js\?v=1/);assert.match(html,/app\.js\?v=13/);
});

test('startup fallback keeps the product from rendering blank', () => {
  assert.match(html,/JavaScript is required/);
  assert.match(html,/Plutus could not finish loading/);
  assert.match(html,/unhandledrejection/);
});

test('demo opens directly without an identity or verification screen', () => {
  assert.match(html,/Opening your demo workspace/);assert.doesNotMatch(html,/type="password"|Sign in|Create private vault|Google sign-in/);assert.match(app,/startDemo\(\)/);
  assert.doesNotMatch(app,/Google sign-in|data-save-login|showPinPrompt|showOwnerPrompt|showRecoveryCode/);
});

test('dialogs expose close controls and backdrop dismissal', () => {
  assert.match(html,/data-close-modal aria-label="Close"/);assert.match(app,/e\.target===\$\('#modal'\)/);
});

test('modal labels are programmatically associated with their controls', () => {
  assert.match(app,/label\.htmlFor = control\.id/);
  assert.match(app,/modal-field-\$\{type\}-\$\{index\}/);
});

test('demo reset removes the encrypted vault and non-exportable device key', () => {
  const handler=app.match(/\[data-delete-vault\][\s\S]{0,400}/)?.[0]||'';assert.match(handler,/removeItem\(VAULT_KEY\)/);assert.match(handler,/deleteDeviceKey\(\)/);
});

test('obsolete passphrase wrappers are no longer accepted', () => {
  assert.doesNotMatch(app,/vault\.passphrase/);
  assert.match(app,/obsolete demo vault format must be reset/);
});

test('financial records are encrypted before local persistence', () => {
  assert.match(app,/crypto\.subtle\.encrypt/);assert.match(app,/generateKey\(\{name:'AES-GCM',length:256\},false/);assert.doesNotMatch(app,/localStorage\.setItem\([^,]+,\s*JSON\.stringify\(state\)/);
});

test('privacy controls describe local demo data without account setup', () => {
  assert.match(app,/Profiles are available immediately in this browser/);assert.match(app,/Reset demo data/);
});

test('demo provides owner, partner, and contributor profiles', () => {
  assert.match(demoState,/role: 'Owner'/);
  assert.match(demoState,/role: 'Partner'/);
  assert.match(demoState,/role: 'Contributor'/);
  assert.match(app,/state\.members\.forEach/);
});

test('generated workspace fields receive programmatic labels', () => {
  assert.match(app,/function connectFieldLabels/);
  assert.match(app,/label\.htmlFor = control\.id/);
  assert.match(app,/connectFieldLabels\(\)/);
});

test('manifest uses the current Plutus theme', () => {
  assert.equal(manifest.short_name,'Plutus');assert.equal(manifest.background_color,'#f5f5f7');assert.equal(manifest.theme_color,'#f5f5f7');
});

test('document declares the Plutus favicon', () => {
  assert.match(html,/<link rel="icon" href="favicon\.svg" type="image\/svg\+xml" \/>/);
  assert.match(read('favicon.svg'),/plutus-blue/);
});

test('sample expense CSV follows the documented contract', () => assert.equal(read('sample-expenses.csv').split(/\r?\n/)[0],'date,description,amount,category,member,frequency'));

test('sample investment CSV follows the documented contract', () => assert.equal(read('sample-investments.csv').split(/\r?\n/)[0],'owner,name,type,value,cost,monthly'));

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
