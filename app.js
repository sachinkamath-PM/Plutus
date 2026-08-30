const VAULT_KEY = 'plutus_demo_vault_v1';
const LEGACY_DEVICE_KEY = 'plutus_demo_device_key_v1';
const KEY_DATABASE = 'plutus_demo_keys_v1';
const KEY_STORE = 'keys';
const WRAPPING_KEY_ID = 'vault-wrapping-key';
const {calculateTotals,taxCalculation,retirementProjection:projectRetirement,decisionResult:evaluateDecision,parseCsv,portfolioMetrics,canEditRole,canEditRecordForUser,formatFinancialResponse} = PlutusCore;
const enc = new TextEncoder();
const dec = new TextDecoder();

let state = null;
let sessionKey = null;
let sessionMasterBytes = null;
let currentView = 'dashboard';
let toastTimer;
let activeUserId = null;
let saveQueue = Promise.resolve();
let firstRunDeviceKey = null;
let pendingInvestmentImport = null;
let pendingRestoreFile = null;
let lastVaultUpdatedAt = null;
let inactivityTimer = null;
let activeWorkspaceId = null;
let workspaceDirectory = [];
const AUTO_LOCK_MS = 15*60*1000;

const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const moneyFormatters = new Map();
const money = (n, compact = false) => {
  const currency = state?.settings?.currency || 'INR';
  const key = `${currency}:${compact}`;
  if (!moneyFormatters.has(key)) {
    moneyFormatters.set(key, new Intl.NumberFormat('en-IN', {
      style: 'currency', currency, maximumFractionDigits: 0,
      notation: compact ? 'compact' : 'standard'
    }));
  }
  return moneyFormatters.get(key).format(Number(n) || 0);
};
const uid = () => crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
const esc = (value) => String(value ?? '').replace(/[&<>'"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;',"'":'&#39;','"':'&quot;'}[c]));
const isDesktop = () => document.documentElement.dataset.runtime === 'desktop';
const nativeInvoke = (command, args = {}) => window.__TAURI__.core.invoke(command, args);

function openKeyDatabase() {
  return new Promise((resolve, reject) => {
    const request=indexedDB.open(KEY_DATABASE,1);
    request.onupgradeneeded=()=>request.result.createObjectStore(KEY_STORE);
    request.onsuccess=()=>resolve(request.result);
    request.onerror=()=>reject(request.error);
  });
}
async function readDeviceKey() {
  const db=await openKeyDatabase();
  return new Promise((resolve,reject)=>{const request=db.transaction(KEY_STORE).objectStore(KEY_STORE).get(WRAPPING_KEY_ID);request.onsuccess=()=>{db.close();resolve(request.result||null);};request.onerror=()=>{db.close();reject(request.error);};});
}
async function saveDeviceKey(key) {
  const db=await openKeyDatabase();
  return new Promise((resolve,reject)=>{const request=db.transaction(KEY_STORE,'readwrite').objectStore(KEY_STORE).put(key,WRAPPING_KEY_ID);request.onsuccess=()=>{db.close();resolve();};request.onerror=()=>{db.close();reject(request.error);};});
}
async function deleteDeviceKey() {
  const db=await openKeyDatabase();
  return new Promise((resolve,reject)=>{const request=db.transaction(KEY_STORE,'readwrite').objectStore(KEY_STORE).delete(WRAPPING_KEY_ID);request.onsuccess=()=>{db.close();resolve();};request.onerror=()=>{db.close();reject(request.error);};});
}
async function createDeviceKey() {
  return crypto.subtle.generateKey({name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function deviceKey() {
  const stored=await readDeviceKey();
  if(stored){localStorage.removeItem(LEGACY_DEVICE_KEY);return stored;}
  const legacyValue=localStorage.getItem(LEGACY_DEVICE_KEY);
  const vault=JSON.parse(localStorage.getItem(VAULT_KEY)||'null');
  const key=await createDeviceKey();
  if(legacyValue&&vault?.version>=3&&vault.device?.salt){
    const legacyKey=await deriveLegacyKey(legacyValue,b64ToBytes(vault.device.salt));
    const masterBytes=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:b64ToBytes(vault.device.iv)},legacyKey,b64ToBytes(vault.device.wrappedKey)));
    vault.device=await wrapMasterKey(key,masterBytes);
    localStorage.setItem(VAULT_KEY,JSON.stringify(vault));
  }
  await saveDeviceKey(key);
  localStorage.removeItem(LEGACY_DEVICE_KEY);
  return key;
}

const demoState = () => PlutusDemo.createState(uid);
const personalState = profile => PlutusDemo.createPersonalState(uid,profile);

function bytesToB64(bytes) {
  let str = '';
  bytes.forEach(b => str += String.fromCharCode(b));
  return btoa(str);
}
function b64ToBytes(str) {
  const raw = atob(str); return Uint8Array.from(raw, c => c.charCodeAt(0));
}
async function deriveLegacyKey(legacyValue, salt) {
  const material = await crypto.subtle.importKey('raw', enc.encode(legacyValue), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name:'PBKDF2', salt, iterations:250000, hash:'SHA-256' }, material, { name:'AES-GCM', length:256 }, false, ['encrypt','decrypt']);
}
async function importMasterKey(bytes) {
  return crypto.subtle.importKey('raw', bytes, {name:'AES-GCM'}, false, ['encrypt','decrypt']);
}
async function wrapMasterKey(key, masterBytes) {
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const wrapped=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,masterBytes);
  return {iv:bytesToB64(iv),wrappedKey:bytesToB64(new Uint8Array(wrapped))};
}
async function unwrapMasterKey(key, wrapper) {
  const raw=await crypto.subtle.decrypt({name:'AES-GCM',iv:b64ToBytes(wrapper.iv)},key,b64ToBytes(wrapper.wrappedKey));
  return new Uint8Array(raw);
}
function setSaveStatus(text, mode = '') {
  const el = $('#save-status');
  if (!el) return;
  el.className = `save-status ${mode}`.trim();
  $('span', el).textContent = text;
}
function workspaceMetadata(candidateState = state) {
  const owner=candidateState?.users?.find(user=>user.role==='Owner')||candidateState?.users?.[0];
  return {name:candidateState?.settings?.familyName||'Plutus workspace',ownerName:owner?.name||candidateState?.members?.[0]?.name||'Local account'};
}
function newWorkspaceId(){return `workspace-${uid()}`;}
function encryptState(createMetadata = null) {
  if (!sessionKey || !state) return Promise.resolve();
  const snapshot = JSON.stringify(state);
  const key = sessionKey;
  setSaveStatus('Saving…', 'saving');
  saveQueue = saveQueue.catch(() => {}).then(async () => {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt({ name:'AES-GCM', iv }, key, enc.encode(snapshot));
    lastVaultUpdatedAt=new Date().toISOString();
    if(isDesktop()) {
      const envelope={version:4,dataIv:bytesToB64(iv),data:bytesToB64(new Uint8Array(encrypted)),updatedAt:lastVaultUpdatedAt};
      const payload=JSON.stringify(envelope);
      if(createMetadata)await nativeInvoke('vault_create',{workspaceId:activeWorkspaceId,name:createMetadata.name,ownerName:createMetadata.ownerName,payload});
      else await nativeInvoke('vault_save',{workspaceId:activeWorkspaceId,payload});
    } else {
      const prior = JSON.parse(localStorage.getItem(VAULT_KEY) || '{}');
      if(prior.version>=2) localStorage.setItem(VAULT_KEY, JSON.stringify({...prior,dataIv:bytesToB64(iv),data:bytesToB64(new Uint8Array(encrypted)),updatedAt:lastVaultUpdatedAt}));
      else localStorage.setItem(VAULT_KEY, JSON.stringify({version:1,salt:prior.salt,iv:bytesToB64(iv),data:bytesToB64(new Uint8Array(encrypted)),updatedAt:lastVaultUpdatedAt}));
    }
    setSaveStatus('Saved');
  }).catch(error => {
    setSaveStatus('Save failed', 'error');
    throw error;
  });
  return saveQueue;
}
async function createVault(deviceSecret, initialState = demoState(), metadata = null) {
  if(isDesktop()&&!activeWorkspaceId)activeWorkspaceId=newWorkspaceId();
  sessionMasterBytes=isDesktop()?b64ToBytes(await nativeInvoke('vault_get_or_create_key',{workspaceId:activeWorkspaceId})):crypto.getRandomValues(new Uint8Array(32));
  sessionKey=await importMasterKey(sessionMasterBytes);
  state = initialState;
  if(!isDesktop())localStorage.setItem(VAULT_KEY,JSON.stringify({version:3,device:await wrapMasterKey(deviceSecret,sessionMasterBytes)}));
  await encryptState(isDesktop()?(metadata||workspaceMetadata(initialState)):null);
}
async function openVault(deviceSecret, serializedVault = null, persistSchema = true) {
  const vault = JSON.parse(serializedVault || localStorage.getItem(VAULT_KEY));
  lastVaultUpdatedAt=vault.updatedAt||null;
  if(isDesktop()&&vault.version>=4){
    const storedKey=await nativeInvoke('vault_get_key',{workspaceId:activeWorkspaceId});
    if(!storedKey)throw new Error('The operating system no longer has the key for this workspace. Restore an encrypted backup to continue.');
    sessionMasterBytes=b64ToBytes(storedKey);
    sessionKey=await importMasterKey(sessionMasterBytes);
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:b64ToBytes(vault.dataIv)},sessionKey,b64ToBytes(vault.data));
    state=JSON.parse(dec.decode(plain));
    if(ensureSchema()&&persistSchema)await encryptState();
    return;
  }
  if(vault.version>=3 && vault.device) {
    sessionMasterBytes=await unwrapMasterKey(deviceSecret,vault.device);
    sessionKey=await importMasterKey(sessionMasterBytes);
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:b64ToBytes(vault.dataIv)},sessionKey,b64ToBytes(vault.data));
    state=JSON.parse(dec.decode(plain));
    if(ensureSchema()&&persistSchema) await encryptState();
    return;
  }
  if(vault.version>=2) throw new Error('This obsolete demo vault format must be reset.');
  const legacyValue=localStorage.getItem(LEGACY_DEVICE_KEY);
  if(!legacyValue)throw new Error('This obsolete demo vault format must be reset.');
  const key = await deriveLegacyKey(legacyValue, b64ToBytes(vault.salt));
  const plain = await crypto.subtle.decrypt({ name:'AES-GCM', iv:b64ToBytes(vault.iv) }, key, b64ToBytes(vault.data));
  state = JSON.parse(dec.decode(plain));
  ensureSchema();
  sessionMasterBytes=crypto.getRandomValues(new Uint8Array(32));
  sessionKey=await importMasterKey(sessionMasterBytes);
  localStorage.setItem(VAULT_KEY,JSON.stringify({version:3,device:await wrapMasterKey(deviceSecret,sessionMasterBytes)}));
  await encryptState();
}

async function migrateBrowserVaultToDesktop(serializedVault){
  const browserKey=await deviceKey();
  await openVault(browserKey,serializedVault,false);
  activeWorkspaceId=newWorkspaceId();
  await nativeInvoke('vault_store_key',{workspaceId:activeWorkspaceId,key:bytesToB64(sessionMasterBytes)});
  await encryptState(workspaceMetadata());
  localStorage.removeItem(VAULT_KEY);localStorage.removeItem(LEGACY_DEVICE_KEY);await deleteDeviceKey();
}

function ensureUsers() {
  if (Array.isArray(state.users) && state.users.length) return false;
  const first = state.members[0];
  state.users = [{ id:uid(), memberId:first?.id || null, name:first?.name || 'Workspace owner', role:'Owner' }];
  return true;
}
function defaultTaxProfile(person={}) {
  return {assessmentYear:'2026-27',ageGroup:'Under 60',salary:Number(person.income||0)*12,otherIncome:0,basicDA:Number(person.income||0)*.5*12,hraReceived:0,rentPaid:0,metro:false,homeLoanInterest:0,deduction80C:0,nps80CCD1B:0,healthSelf:0,healthParents:0,parentSenior:false,employerNps:0,otherDeductions:0,tds:0,documents:{form16:false,ais:false,form26as:false,bankInterest:false,rentProof:false,deductions:false,capitalGains:false}};
}
function ensureSchema() {
  let changed=ensureUsers();
  const defaults={liabilities:[],budgets:[],reviewQueue:[],consents:[],decisions:[],chat:[],importBatches:[],transactions:[]};
  Object.entries(defaults).forEach(([key,value])=>{if(!Array.isArray(state[key])){state[key]=value;changed=true;}});
  if(!Array.isArray(state.connections)){state.connections=[{id:'aa',name:'Account Aggregator',description:'Banks, deposits and supported investments',status:'Available',kind:'regulated'},{id:'cas',name:'Mutual fund CAS',description:'CAMS and KFintech consolidated statements',status:'Import file',kind:'file'},{id:'gmail',name:'Gmail statements',description:'Read-only fallback for supported statements',status:'Planned',kind:'oauth'}];changed=true;}
  state.goals=(state.goals||[]).map((g,i)=>{if(g.type)return g;changed=true;return {...g,type:i?'Custom':'Emergency',targetDate:`${new Date().getFullYear()+5}-03-31`,monthly:0,priority:'Important',ownerId:state.members[0]?.id};});
  state.settings=state.settings||{};
  if(!state.settings.assistantMode){state.settings.assistantMode='Explain';changed=true;}
  if(!state.settings.decisionMode){state.settings.decisionMode='Home purchase';changed=true;}
  if(!state.decisionDraft){state.decisionDraft={homePrice:15000000,downPayment:3000000,monthlyRent:42000,loanRate:8.4,tenureYears:20,prepayAmount:500000,remainingYears:12,expectedReturn:10};changed=true;}
  if(!state.taxProfiles||typeof state.taxProfiles!=='object'){state.taxProfiles={};changed=true;}
  state.members.forEach(m=>{if(!state.taxProfiles[m.id]){state.taxProfiles[m.id]=defaultTaxProfile(m);changed=true;}});
  if(!state.settings.taxMemberId||!state.members.some(m=>m.id===state.settings.taxMemberId)){state.settings.taxMemberId=state.members.find(m=>Number(m.income)>0)?.id||state.members[0]?.id;changed=true;}
  return changed;
}
function currentUser() { return state?.users?.find(x => x.id === activeUserId) || null; }
function isOwner() { return currentUser()?.role === 'Owner'; }
function canEdit() { return canEditRole(currentUser()?.role); }
function canEditRecord(memberId) {
  return canEditRecordForUser(currentUser(),memberId);
}
function updateSessionUI() {
  const user = currentUser();
  const avatar = $('#account-switcher');
  if (avatar && user) { avatar.textContent = (user.name || 'U')[0].toUpperCase(); avatar.title = `${user.name} · ${user.role}`; avatar.setAttribute('aria-label',`${user.name} profile`); }
  if ($('#quick-add')) {
    const showQuick=(canEdit()&&['investments','expenses','goals'].includes(currentView))||(isOwner()&&currentView==='family');
    $('#quick-add').classList.toggle('hidden',!showQuick);
  }
}
function notify(message) {
  const el = $('#toast'); el.textContent = message; el.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}
function armAutoLock(){
  clearTimeout(inactivityTimer);
  if(sessionKey)inactivityTimer=setTimeout(lockWorkspace,AUTO_LOCK_MS);
}
async function lockWorkspace(){
  if(!sessionKey)return;
  await saveQueue.catch(()=>{});
  sessionKey=null;sessionMasterBytes=null;state=null;activeUserId=null;
  $('#app').classList.add('hidden');$('#lock-screen').classList.remove('hidden');$('#workspace-choice').classList.add('hidden');$('#personal-setup').classList.add('hidden');$('#unlock-actions').classList.remove('hidden');
  $('#lock-title').textContent='Workspace locked';$('#lock-copy').textContent='Plutus cleared decrypted financial data from this session after inactivity.';$('#lock-error').textContent='';$('#lock-footnote').textContent='Unlocking reads the protected key from this operating system.';
}
function member(id) { return state.members.find(x => x.id === id) || { name:'Shared', color:'#88938d' }; }
function totals() { return calculateTotals(state); }
function healthScore() {
  const t = totals();
  const emergency = state.goals.find(g=>g.type==='Emergency')?.current || 0;
  const runway = t.expenses ? emergency/t.expenses : 0;
  return Math.round(Math.min(100, Math.max(0, t.savingsRate * 1.25 + Math.min(runway,6)/6*35 + (t.assets > t.expenses*24 ? 20 : t.assets/(t.expenses*24)*20))));
}
function allocation() {
  const map = {};
  state.investments.forEach(x => map[x.type] = (map[x.type] || 0) + Number(x.value));
  return Object.entries(map).sort((a,b) => b[1]-a[1]);
}

const pageMeta = {
  dashboard:['YOUR FINANCIAL DAY','Today'], investments:['PORTFOLIO','Investments'], expenses:['CASH FLOW','Expenses'], taxes:['INDIAN INCOME TAX','Taxes'],
  family:['PEOPLE & OWNERSHIP','Family members'], goals:['LIFE PLANS','Goals'], planner:['SCENARIO LAB','Retirement planner'], decisions:['WHAT-IF STUDIO','Decisions'], assistant:['PRIVATE ANALYSIS','Financial assistant'], imports:['DATA INBOX','Import centre'], security:['VAULT CONTROLS','Privacy & data']
};
const renderers = { dashboard:renderDashboard, investments:renderInvestments, expenses:renderExpenses, taxes:renderTaxes, family:renderFamily, goals:renderGoals, planner:renderPlanner, decisions:renderDecisions, assistant:renderAssistant, imports:renderImports, security:renderSecurity };
function setView(view) {
  if (!renderers[view]) return;
  currentView = view;
  updateSessionUI();
  $$('.nav-item').forEach(x => x.classList.toggle('active', x.dataset.view === view));
  $('#page-kicker').textContent = pageMeta[view][0]; $('#page-title').textContent = pageMeta[view][1];
  renderers[view]();
}

function renderDashboard() {
  const t = totals(), score = healthScore(), reserve = state.goals.find(g=>g.type==='Emergency') || {current:0,target:1};
  const inv = allocation(), colors = ['#0071e3','#34c759','#ff9f0a','#ff453a','#af52de','#64d2ff'];
  const reviewCount=(state.reviewQueue||[]).length, underfunded=(state.goals||[]).filter(g=>g.current/g.target<.25).length;
  const healthReady=state.expenses.length>0&&state.goals.some(g=>g.type==='Emergency');
  const savingsReady=state.expenses.length>0;
  const goalPrompt=state.goals.length?`${underfunded} goals need attention`:'Add your first goal';
  const goalCopy=state.goals.length?'Review contributions and timelines':'Turn a priority into a funding plan';
  $('#content').innerHTML = `
    <section class="hero">
      <div class="hero-main"><p class="eyebrow">FAMILY NET WORTH</p><div class="net-worth">${money(t.netWorth)}</div><div class="delta">${money(t.assets)} assets · ${money(t.debt)} liabilities</div></div>
      <div class="hero-side"><div class="health-row"><div class="score-ring" style="--score:${healthReady?score:0}"><span>${healthReady?score:'—'}</span></div><div><h3>${healthReady?(score >= 75 ? 'Strong foundation' : score >= 50 ? 'Building momentum' : 'Needs attention'):'Complete your financial picture'}</h3><p>${healthReady?'Based on savings, emergency funds<br>and invested assets.':'Add expenses and an emergency goal<br>to calculate your health score.'}</p></div></div><div><div class="range-line"><span>Emergency reserve</span><b>${Math.round(reserve.current/reserve.target*100)}%</b></div><div class="progress"><span style="width:${Math.min(100,reserve.current/reserve.target*100)}%"></span></div></div></div>
    </section>
    <section class="today-strip"><button data-go="imports"><span class="today-icon blue">↓</span><span><b>${reviewCount} items to review</b><small>Confirm imported transactions</small></span><strong>›</strong></button><button data-go="goals"><span class="today-icon orange">◎</span><span><b>${goalPrompt}</b><small>${goalCopy}</small></span><strong>›</strong></button><button data-go="decisions"><span class="today-icon purple">↗</span><span><b>Run a decision check</b><small>Compare a purchase, loan or investment</small></span><strong>›</strong></button></section>
    <section class="stat-grid">
      <div class="card stat"><div class="stat-label">Monthly income</div><div class="stat-value">${money(t.income,true)}</div><div class="stat-note">Across ${state.members.length} family members</div></div>
      <div class="card stat"><div class="stat-label">Monthly outflow</div><div class="stat-value">${money(t.expenses,true)}</div><div class="stat-note">Recurring + this month's one-time</div></div>
      <div class="card stat"><div class="stat-label">Savings rate</div><div class="stat-value ${savingsReady&&t.savingsRate >= 20 ? 'positive':''}">${savingsReady?`${t.savingsRate.toFixed(1)}%`:'—'}</div><div class="stat-note">${savingsReady?`${money(t.savings)} remaining this month`:'Add expenses to calculate cash flow'}</div></div>
      <div class="card stat"><div class="stat-label">Monthly investing</div><div class="stat-value">${money(t.contributions,true)}</div><div class="stat-note">Scheduled contributions</div></div>
    </section>
    <section class="grid-wide">
      <div class="card"><div class="card-head"><div><h3>Portfolio allocation</h3><p class="card-sub">Where your family wealth is invested</p></div><button class="link-button" data-go="investments">View portfolio →</button></div><div class="allocation"><div class="donut-wrap"><canvas id="allocation-chart" width="300" height="300"></canvas></div><div class="legend">${inv.map(([name,val],i)=>`<div class="legend-row"><i class="dot" style="background:${colors[i%colors.length]}"></i><span>${esc(name)}</span><b>${t.assets ? (val/t.assets*100).toFixed(0):0}%</b></div>`).join('')}</div></div></div>
      <div class="card"><div class="card-head"><div><h3>Upcoming commitments</h3><p class="card-sub">Your recurring monthly expenses</p></div></div>${state.expenses.filter(x=>x.recurring==='Monthly').slice(0,5).map(x=>`<div class="security-row"><div><h4>${esc(x.description)}</h4><p>${esc(member(x.memberId).name)} · ${esc(x.category)}</p></div><b>${money(x.amount)}</b></div>`).join('') || '<div class="empty">No recurring expenses</div>'}</div>
    </section>`;
  drawDonut($('#allocation-chart'), inv.map(x=>x[1]), colors);
}

function renderInvestments() {
  const t=totals();
  const metrics=portfolioMetrics(state.investments,state.transactions);
  const alloc=allocation(),top=alloc[0],topPct=t.assets&&top?top[1]/t.assets*100:0,equity=alloc.filter(([k])=>['Stocks','Mutual funds'].includes(k)).reduce((s,x)=>s+x[1],0);
  const taxReview=state.investments.filter(item=>!item.taxTreatment||item.taxTreatment==='Needs review').length,mappedValue=state.investments.filter(item=>item.goalId).reduce((sum,item)=>sum+Number(item.value||0),0);
  const portfolioChecks=[...metrics.warnings,taxReview?`${taxReview} holdings need tax-treatment review.`:'',t.assets&&mappedValue<t.assets*.5?`Only ${(mappedValue/t.assets*100).toFixed(0)}% of assets are mapped to financial goals.`:''].filter(Boolean);
  $('#content').innerHTML = `<div class="page-intro"><div><h3>${money(t.netWorth)} net worth</h3><p>Indian household assets, liabilities and portfolio health in one place.</p></div>${canEdit()?'<div class="row"><button class="secondary" data-add="liability">＋ Liability</button><button class="primary" data-add="investment">＋ Investment</button></div>':'<span class="tag">View only</span>'}</div>
    <section class="stat-grid"><div class="card stat"><div class="stat-label">Gross assets</div><div class="stat-value">${money(t.assets,true)}</div></div><div class="card stat"><div class="stat-label">Absolute return</div><div class="stat-value ${metrics.gain>=0?'positive':'negative'}">${metrics.cost?`${metrics.absoluteReturn.toFixed(1)}%`:'—'}</div><div class="stat-note">${money(metrics.gain)} gain on recorded cost</div></div><div class="card stat"><div class="stat-label">XIRR</div><div class="stat-value ${metrics.moneyWeightedReturn===null?'':metrics.moneyWeightedReturn>=0?'positive':'negative'}">${metrics.moneyWeightedReturn===null?'—':`${metrics.moneyWeightedReturn.toFixed(1)}%`}</div><div class="stat-note">${metrics.moneyWeightedReturn===null?'Add dated transactions to calculate':'Money-weighted annual return'}</div></div><div class="card stat"><div class="stat-label">Monthly investing</div><div class="stat-value">${money(t.contributions,true)}</div></div></section>
    <section class="insight-grid"><div class="card insight"><span class="insight-icon">◫</span><div><small>LARGEST EXPOSURE</small><h3>${esc(top?.[0]||'None')} · ${topPct.toFixed(0)}%</h3><p>${!t.assets?'Add or import holdings to analyse portfolio concentration.':topPct>40?'Consider whether this concentration matches your risk plan.':'Allocation is reasonably distributed across tracked asset types.'}</p></div></div><div class="card insight"><span class="insight-icon">↗</span><div><small>EQUITY EXPOSURE</small><h3>${t.assets?(equity/t.assets*100).toFixed(0):0}% of assets</h3><p>${t.assets?'Includes tracked stocks and mutual funds; add look-through analysis after CAS import.':'Equity exposure will appear after you add portfolio holdings.'}</p></div></div><div class="card insight"><span class="insight-icon">₹</span><div><small>DEBT LOAD</small><h3>${t.assets?(t.debt/t.assets*100).toFixed(0):0}% of assets</h3><p>${!t.assets&&!t.debt?'Add assets and liabilities to calculate household leverage.':t.debt>t.assets*.4?'Debt is material relative to gross assets.':'Debt remains below 40% of tracked assets.'}</p></div></div></section>
    ${portfolioChecks.length?`<section class="callout"><b>Portfolio checks</b><br>${portfolioChecks.slice(0,4).map(esc).join('<br>')}</section>`:''}
    <section class="card table-card"><div class="card-head"><div><h3>All investments</h3><p class="card-sub">EPF, PPF, NPS, deposits, gold, property and market investments.</p></div></div>${investmentTable()}</section>
    <section class="card table-card" style="margin-top:18px"><div class="card-head"><div><h3>Liabilities</h3><p class="card-sub">Loans, credit cards and repayment commitments.</p></div></div>${liabilityTable()}</section>`;
}
function investmentTable() {
  if(!state.investments.length) return '<div class="empty">No investments yet.</div>';
  return `<table><thead><tr><th>Investment</th><th>Owner</th><th>Type / goal</th><th>Current value</th><th>Gain</th><th></th></tr></thead><tbody>${state.investments.map(x=>{const m=member(x.memberId),goal=state.goals.find(item=>item.id===x.goalId);return `<tr><td><b>${esc(x.name)}</b><br><span class="card-sub">${esc([x.institution,x.folio].filter(Boolean).join(' · ')||'Institution not recorded')}</span></td><td><span class="member-chip"><i style="background:${m.color}"></i>${esc(m.name)}</span></td><td><span class="tag">${esc(x.type)}</span><br><span class="card-sub">${goal?`Goal: ${esc(goal.name)}`:'Not mapped'}</span></td><td><b>${money(x.value)}</b></td><td class="${x.value-x.cost>=0?'positive':'negative'}">${money(x.value-x.cost)}</td><td>${canEditRecord(x.memberId)?`<button class="link-button" data-delete-investment="${x.id}">Delete</button>`:''}</td></tr>`}).join('')}</tbody></table>`;
}
function liabilityTable(){if(!state.liabilities.length)return'<div class="empty">No liabilities recorded.</div>';return `<table><thead><tr><th>Liability</th><th>Borrower</th><th>Balance</th><th>Rate</th><th>Monthly payment</th><th></th></tr></thead><tbody>${state.liabilities.map(x=>{const m=member(x.memberId);return`<tr><td><b>${esc(x.name)}</b><br><span class="card-sub">${esc(x.type)}</span></td><td><span class="member-chip"><i style="background:${m.color}"></i>${esc(m.name)}</span></td><td><b>${money(x.balance)}</b></td><td>${Number(x.rate).toFixed(1)}%</td><td>${money(x.emi)}</td><td>${canEditRecord(x.memberId)?`<button class="link-button" data-delete-liability="${x.id}">Delete</button>`:''}</td></tr>`}).join('')}</tbody></table>`;}

function renderExpenses() {
  const t=totals();
  const recurring=state.expenses.filter(x=>x.recurring==='Monthly').reduce((s,x)=>s+Number(x.amount),0);
  const byCategory={}; state.expenses.forEach(x=>byCategory[x.category]=(byCategory[x.category]||0)+Number(x.amount));
  $('#content').innerHTML=`<div class="page-intro"><div><h3>${money(t.expenses)} this month</h3><p>Review spending by family member and commitment type.</p></div>${canEdit()?'<div class="row"><button class="secondary" data-import-csv>Import CSV</button><button class="primary" data-add="expense">＋ Add expense</button></div>':'<span class="tag">View only</span>'}</div>
    <section class="stat-grid"><div class="card stat"><div class="stat-label">Total outflow</div><div class="stat-value">${money(t.expenses,true)}</div></div><div class="card stat"><div class="stat-label">Recurring</div><div class="stat-value">${money(recurring,true)}</div></div><div class="card stat"><div class="stat-label">One-time this month</div><div class="stat-value">${money(t.expenses-recurring,true)}</div></div><div class="card stat"><div class="stat-label">Income remaining</div><div class="stat-value positive">${money(Math.max(0,t.income-t.expenses),true)}</div></div></section>
    <section class="card budget-card"><div class="card-head"><div><h3>Monthly budgets</h3><p class="card-sub">Category guardrails based on your tracked outflow.</p></div></div><div class="budget-grid">${(state.budgets||[]).map(b=>{const spent=byCategory[b.category]||0,pct=Math.min(100,spent/Number(b.limit)*100||0);return`<div class="budget-item"><div class="range-line"><span>${esc(b.category)}</span><b>${money(spent)} / ${money(b.limit)}</b></div><div class="progress ${spent>Number(b.limit)?'over':''}"><span style="width:${pct}%"></span></div><small>${spent>Number(b.limit)?`${money(spent-b.limit)} over budget`:`${money(b.limit-spent)} remaining`}</small></div>`}).join('')||'<div class="empty">No category budgets yet.</div>'}</div></section>
    <section class="card table-card"><div class="card-head"><div><h3>Expense ledger</h3><p class="card-sub">Bank statement import will always use a review queue.</p></div><span class="tag">Gmail connection planned</span></div>${expenseTable()}</section>`;
}
function expenseTable() {
  if(!state.expenses.length) return '<div class="empty">No expenses yet.</div>';
  return `<table><thead><tr><th>Description</th><th>Member</th><th>Category</th><th>Frequency</th><th>Date</th><th>Amount</th><th></th></tr></thead><tbody>${[...state.expenses].sort((a,b)=>b.date.localeCompare(a.date)).map(x=>{const m=member(x.memberId);return `<tr><td><b>${esc(x.description)}</b></td><td><span class="member-chip"><i style="background:${m.color}"></i>${esc(m.name)}</span></td><td>${esc(x.category)}</td><td><span class="tag">${esc(x.recurring)}</span></td><td>${esc(x.date)}</td><td><b>${money(x.amount)}</b></td><td>${canEditRecord(x.memberId)?`<button class="link-button" data-delete-expense="${x.id}">Delete</button>`:''}</td></tr>`}).join('')}</tbody></table>`;
}

function renderTaxes(){
  const memberId=state.settings.taxMemberId,person=member(memberId),p=state.taxProfiles[memberId]||defaultTaxProfile(person),r=taxCalculation(p),docs=p.documents||{},docItems=[['form16','Form 16','From every employer'],['ais','AIS','Annual Information Statement'],['form26as','Form 26AS','TDS and tax payments'],['bankInterest','Interest certificates','Banks and deposits'],['rentProof','Rent / HRA proof','Receipts and landlord PAN where applicable'],['deductions','Deduction proofs','80C, NPS and health insurance'],['capitalGains','Investment tax statement','Capital gains and dividends reviewed']],doneCount=docItems.filter(([key])=>docs[key]).length;
  const settlementLabel=r.settlement>=0?'Expected refund':'Estimated tax payable', highIncome=Number(p.salary)+Number(p.otherIncome)>5000000,editable=canEditRecord(memberId);
  const field=(label,key,help='')=>`<div class="field"><label for="tax-${key}">${label}</label><input id="tax-${key}" type="number" min="0" value="${Number(p[key])||0}" data-tax-key="${key}" ${editable?'':'disabled'}>${help?`<small>${help}</small>`:''}</div>`;
  $('#content').innerHTML=`<div class="page-intro tax-intro"><div><h3>Salary tax workspace</h3><p>Calculate, compare, plan and prepare to file for FY 2025–26.</p></div><div class="tax-context"><label>Taxpayer<select data-tax-member>${state.members.map(m=>`<option value="${m.id}" ${m.id===memberId?'selected':''}>${esc(m.name)}</option>`).join('')}</select></label><span class="tag">AY ${esc(p.assessmentYear)}</span></div></div>
  <section class="tax-hero"><div><p class="eyebrow">PLUTUS ESTIMATE</p><h3>${esc(r.recommended)} looks better</h3><p>Estimated saving of ${money(r.saving)} compared with the other regime.</p><div class="tax-settlement"><span>${settlementLabel}</span><b>${money(Math.abs(r.settlement))}</b><small>After ${money(r.tds)} TDS entered</small></div></div><div class="regime-compare"><div class="regime-card ${r.recommended==='New regime'?'recommended':''}"><span>NEW REGIME</span><b>${money(r.newTax)}</b><small>Taxable income ${money(r.newTaxable)}</small>${r.recommended==='New regime'?'<i>Lower estimate</i>':''}</div><div class="regime-card ${r.recommended==='Old regime'?'recommended':''}"><span>OLD REGIME</span><b>${money(r.oldTax)}</b><small>Taxable income ${money(r.oldTaxable)}</small>${r.recommended==='Old regime'?'<i>Lower estimate</i>':''}</div></div></section>
  <section class="tax-layout"><div class="card tax-form"><div class="card-head"><div><h3>Income and salary structure</h3><p class="card-sub">Annual values from Form 16 and other sources</p></div><span class="tag">${editable?'Auto-saved':'View only'}</span></div><div class="form-grid">${field('Gross salary','salary')}${field('Other income','otherIncome','Interest and other slab-rate income')}${field('Basic salary + DA','basicDA','Used for HRA estimation')}${field('HRA received','hraReceived')}${field('Annual rent paid','rentPaid')}<div class="field"><label for="tax-metro">HRA city</label><select id="tax-metro" data-tax-key="metro" ${editable?'':'disabled'}><option value="false" ${!p.metro?'selected':''}>Non-metro · 40%</option><option value="true" ${p.metro?'selected':''}>Metro · 50%</option></select><small>Delhi, Mumbai, Kolkata or Chennai qualify as metro for this estimate</small></div>${field('Self-occupied home-loan interest','homeLoanInterest','Old regime; capped at ₹2 lakh in this estimate')}${field('TDS / advance tax paid','tds')}<div class="field wide"><label for="tax-ageGroup">Age at year end</label><select id="tax-ageGroup" data-tax-key="ageGroup" ${editable?'':'disabled'}><option ${p.ageGroup==='Under 60'?'selected':''}>Under 60</option><option ${p.ageGroup==='60–79'?'selected':''}>60–79</option><option ${p.ageGroup==='80+'?'selected':''}>80+</option></select></div></div><div class="tax-derived"><span>Estimated HRA exemption <b>${money(r.hra)}</b></span><span>Old-regime deductions <b>${money(r.oldDeductions)}</b></span></div></div>
  <div class="card tax-form"><div class="card-head"><div><h3>Deduction planner</h3><p class="card-sub">Primarily useful when comparing the old regime</p></div></div><div class="form-grid">${field('80C investments and payments','deduction80C','Maximum ₹1.5 lakh')}${field('Additional NPS · 80CCD(1B)','nps80CCD1B','Maximum ₹50,000')}${field('Health insurance · self/family','healthSelf')}${field('Health insurance · parents','healthParents')}<div class="field"><label for="tax-parentSenior">Parents include a senior citizen?</label><select id="tax-parentSenior" data-tax-key="parentSenior" ${editable?'':'disabled'}><option value="false" ${!p.parentSenior?'selected':''}>No · ₹25,000 limit</option><option value="true" ${p.parentSenior?'selected':''}>Yes · ₹50,000 limit</option></select></div>${field('Employer NPS · 80CCD(2)','employerNps','May be allowed in both regimes; employer limits apply')}${field('Other eligible deductions','otherDeductions','Enter only after confirming eligibility')}</div><div class="deduction-opportunity"><span><b>${money(Math.max(0,150000-(Number(p.deduction80C)||0)))}</b> unused 80C capacity</span><p>Do not buy a product only for tax saving. Check liquidity, costs and goal fit first.</p></div></div></section>
  <section class="card filing-card"><div class="card-head"><div><h3>Filing readiness</h3><p class="card-sub">${doneCount} of ${docItems.length} document checks complete</p></div><span class="tag">Likely ITR-1 only if eligibility conditions are met</span></div><div class="filing-progress"><div class="progress"><span style="width:${doneCount/docItems.length*100}%"></span></div><b>${Math.round(doneCount/docItems.length*100)}%</b></div><div class="document-grid">${docItems.map(([key,title,copy])=>`<button class="tax-document ${docs[key]?'done':''}" data-tax-document="${key}"><span>${docs[key]?'✓':'○'}</span><span><b>${title}</b><small>${copy}</small></span></button>`).join('')}</div><div class="filing-steps"><span class="done"><i>1</i>Collect</span><span class="${doneCount>=5?'done':''}"><i>2</i>Reconcile</span><span><i>3</i>Choose regime</span><span><i>4</i>File & e-verify</span></div></section>
  ${highIncome?'<div class="callout tax-warning">Income exceeds ₹50 lakh. This Plutus estimate does not calculate surcharge or surcharge marginal relief—use the official calculator or a tax professional.</div>':''}<div class="callout tax-disclaimer">Estimate for a resident salaried individual under AY 2026–27 rules. It includes slab tax, applicable 87A rebate or marginal relief and 4% cess. It excludes surcharge, surcharge marginal relief, special-rate income, capital-gain rules, loss set-off, agricultural income integration and several deduction-specific conditions. Verify against <a href="https://www.incometax.gov.in/iec/foportal/" target="_blank" rel="noreferrer">the Income Tax portal</a> before filing.</div>`;
}

function renderFamily() {
  $('#content').innerHTML=`<div class="page-intro"><div><h3>${state.settings.familyName}</h3><p>Keep individual finances clear while understanding the whole household.</p></div>${isOwner()?'<button class="primary" data-add="member">＋ Add member</button>':''}</div><section class="members-grid">${state.members.map(m=>{const inv=state.investments.filter(x=>x.memberId===m.id).reduce((s,x)=>s+Number(x.value),0); const exp=state.expenses.filter(x=>x.memberId===m.id&&x.recurring==='Monthly').reduce((s,x)=>s+Number(x.amount),0);return `<div class="card member-card"><div class="member-top"><div class="member-avatar" style="background:${m.color}">${esc(m.name[0])}</div><div><h3>${esc(m.name)}</h3><span class="tag">${esc(m.role)}</span></div></div><div class="amount">${money(inv)}</div><div class="card-sub">Personal invested assets</div><div class="split"><span>Monthly income <b>${money(m.income,true)}</b></span><span>Expenses <b>${money(exp,true)}</b></span></div></div>`}).join('')}</section>`;
}

function renderGoals(){
  const goals=state.goals||[],totalTarget=goals.reduce((s,g)=>s+Number(g.target),0),totalCurrent=goals.reduce((s,g)=>s+Number(g.current),0);
  $('#content').innerHTML=`<div class="page-intro"><div><h3>${goals.length} family goals</h3><p>Connect every major life plan to an owner, timeline and monthly contribution.</p></div>${canEdit()?'<button class="primary" data-add="goal">＋ Add goal</button>':''}</div><section class="stat-grid"><div class="card stat"><div class="stat-label">Combined targets</div><div class="stat-value">${money(totalTarget,true)}</div></div><div class="card stat"><div class="stat-label">Allocated today</div><div class="stat-value">${money(totalCurrent,true)}</div></div><div class="card stat"><div class="stat-label">Overall funded</div><div class="stat-value">${totalTarget?(totalCurrent/totalTarget*100).toFixed(0):0}%</div></div><div class="card stat"><div class="stat-label">Monthly contributions</div><div class="stat-value">${money(goals.reduce((s,g)=>s+Number(g.monthly||0),0),true)}</div></div></section><section class="goal-grid">${goals.map(g=>goalCard(g)).join('')||'<div class="card empty">No goals yet.</div>'}</section>`;
}
function goalCard(g){const pct=Math.min(100,Number(g.current)/Number(g.target)*100||0),months=Math.max(1,Math.ceil((new Date(`${g.targetDate}T00:00:00`)-new Date())/2629800000)),required=Math.max(0,(Number(g.target)-Number(g.current))/months),m=member(g.ownerId);return`<article class="card goal-card"><div class="card-head"><div><span class="tag">${esc(g.type)}</span><h3 style="margin-top:10px">${esc(g.name)}</h3><p class="card-sub">${esc(m.name)} · ${esc(g.priority)} · ${esc(g.targetDate)}</p></div>${isOwner()?`<button class="link-button" data-delete-goal="${g.id}">Delete</button>`:''}</div><div class="goal-amount"><b>${money(g.current)}</b><span>of ${money(g.target)}</span></div><div class="progress"><span style="width:${pct}%"></span></div><div class="goal-footer"><span>${pct.toFixed(0)}% funded</span><span>${money(required,true)}/mo estimated gap</span></div></article>`;}

function decisionResult(){
  return evaluateDecision(state.decisionDraft,state.settings.decisionMode||'Home purchase');
}
function renderDecisions(){const d=state.decisionDraft,r=decisionResult(),mode=state.settings.decisionMode||'Home purchase';$('#content').innerHTML=`<div class="page-intro"><div><h3>Decision studio</h3><p>Compare major choices without changing your real financial records.</p></div><span class="tag">Illustrative · before tax</span></div><div class="segmented"><button class="${mode==='Home purchase'?'active':''}" data-decision-mode="Home purchase">Buy vs rent</button><button class="${mode==='Loan prepayment'?'active':''}" data-decision-mode="Loan prepayment">Prepay vs invest</button></div><section class="decision-layout"><div class="card"><div class="form-grid">${mode==='Home purchase'?`<div class="field wide"><label>Home price</label><input type="number" data-decision="homePrice" value="${d.homePrice}"></div><div class="field"><label>Down payment</label><input type="number" data-decision="downPayment" value="${d.downPayment}"></div><div class="field"><label>Current monthly rent</label><input type="number" data-decision="monthlyRent" value="${d.monthlyRent}"></div><div class="field"><label>Loan rate (%)</label><input type="number" step=".1" data-decision="loanRate" value="${d.loanRate}"></div><div class="field"><label>Loan tenure (years)</label><input type="number" data-decision="tenureYears" value="${d.tenureYears}"></div>`:`<div class="field wide"><label>Amount available to prepay</label><input type="number" data-decision="prepayAmount" value="${d.prepayAmount}"></div><div class="field"><label>Loan rate (%)</label><input type="number" step=".1" data-decision="loanRate" value="${d.loanRate}"></div><div class="field"><label>Remaining years</label><input type="number" data-decision="remainingYears" value="${d.remainingYears}"></div>`}<div class="field wide"><label>Expected investment return (%)</label><input type="number" step=".1" data-decision="expectedReturn" value="${d.expectedReturn}"></div></div></div><div class="decision-result"><p class="eyebrow">CURRENT SCENARIO</p><h3>${esc(r.verdict)}</h3>${r.emi?`<p class="decision-emi">Estimated EMI ${money(r.emi)}/month</p>`:''}<div class="scenario-compare"><div><small>${r.left}</small><b>${money(r.leftValue,true)}</b></div><div><small>${r.right}</small><b>${money(r.rightValue,true)}</b></div></div><p>The estimated difference is ${money(r.difference)}. Adjust assumptions to test the downside before deciding.</p><button class="secondary" data-save-decision>Save snapshot</button></div></section><div class="callout" style="margin-top:18px">This comparison omits taxes, maintenance, transaction costs, rent inflation and market sequence risk. Treat it as a discussion aid, not a recommendation.</div>`;}

function renderImports(){const review=state.reviewQueue||[],latest=[...(state.importBatches||[])].reverse().find(x=>x.type==='investments'&&x.status==='committed');const recent=latest?`<div class="permission-note" style="margin-top:18px"><div class="row" style="justify-content:space-between"><span><b>${latest.count} holdings imported</b> from ${esc(latest.fileName)} · ${new Date(latest.createdAt).toLocaleString()}</span><button class="secondary" data-undo-investment-import="${latest.id}">Undo import</button></div></div>`:'';$('#content').innerHTML=`<div class="page-intro"><div><h3>Bring your financial life together</h3><p>Connected data always enters a review queue before changing the family ledger.</p></div><button class="secondary" data-import-csv>Import expense CSV</button></div><section class="connection-grid">${state.connections.map(c=>`<div class="card connection-card"><div class="connection-logo">${c.id==='aa'?'AA':c.id==='cas'?'MF':'G'}</div><div><h3>${esc(c.name)}</h3><p>${esc(c.description)}</p></div>${c.id==='aa'?'<button class="secondary" data-connect-aa>Explore connection</button>':c.id==='cas'?'<button class="secondary" data-import-investments>Choose file</button>':'<span class="tag">Planned fallback</span>'}</div>`).join('')}</section>${recent}<section class="card table-card" style="margin-top:18px"><div class="card-head"><div><h3>Review queue</h3><p class="card-sub">Confirm category and member before posting imported activity.</p></div><span class="tag">${review.length} pending</span></div>${review.length?`<table><thead><tr><th>Date</th><th>Description</th><th>Member</th><th>Suggested category</th><th>Confidence</th><th></th></tr></thead><tbody>${review.map(x=>`<tr><td>${esc(x.date)}</td><td><b>${esc(x.description)}</b><br><span class="card-sub">${money(x.amount)}</span></td><td>${esc(member(x.memberId).name)}</td><td><span class="tag">${esc(x.category)}</span></td><td>${x.confidence}%</td><td><div class="row"><button class="link-button" data-approve-import="${x.id}">Approve</button><button class="link-button" data-dismiss-import="${x.id}">Dismiss</button></div></td></tr>`).join('')}</tbody></table>`:'<div class="empty">Everything is reconciled.</div>'}</section>`;}

function retirementProjection() {
  const t=totals();
  return projectRetirement(state.planner,{assets:t.assets,contributions:t.contributions});
}
function renderPlanner() {
  const p=state.planner, r=retirementProjection();
  $('#content').innerHTML=`<div class="page-intro"><div><h3>Retirement readiness</h3><p>Adjust assumptions and see the effect immediately. Values are illustrative, before tax.</p></div></div><section class="planner-layout"><div class="card"><div class="field"><div class="range-line"><label>Current age</label><b>${p.currentAge}</b></div><input type="range" min="20" max="65" value="${p.currentAge}" data-plan="currentAge"></div><br><div class="field"><div class="range-line"><label>Retirement age</label><b>${p.retirementAge}</b></div><input type="range" min="40" max="75" value="${p.retirementAge}" data-plan="retirementAge"></div><br><div class="field"><label>Desired monthly spending today</label><input type="number" min="0" value="${p.monthlyNeed}" data-plan="monthlyNeed"></div><br><div class="field"><div class="range-line"><label>Expected annual return</label><b>${p.returnRate}%</b></div><input type="range" min="3" max="15" step="0.5" value="${p.returnRate}" data-plan="returnRate"></div><br><div class="field"><div class="range-line"><label>Inflation</label><b>${p.inflation}%</b></div><input type="range" min="2" max="10" step="0.5" value="${p.inflation}" data-plan="inflation"></div></div>
  <div class="planner-output"><p class="eyebrow">PROJECTED CORPUS IN ${r.years} YEARS</p><div class="planner-number">${money(r.corpus,true)}</div><p style="color:#bed1c5;margin:0">${r.coverage.toFixed(0)}% of the estimated retirement target</p><div class="progress" style="margin-top:18px;background:rgba(255,255,255,.15)"><span style="width:${r.coverage}%;background:#e0b65f"></span></div><div class="planner-metrics"><div><small>Target corpus</small><b>${money(r.target,true)}</b></div><div><small>Monthly need then</small><b>${money(r.needAtRetirement,true)}</b></div><div><small>Additional investing</small><b>${money(r.required,true)}/mo</b></div></div><div class="callout" style="margin-top:24px">This is a deterministic scenario using a 4% withdrawal assumption. It does not model taxes, market sequence risk, pensions or insurance yet.</div></div></section>`;
}

function renderAssistant() {
  const mode=state.settings.assistantMode||'Explain';
  const starter = state.chat.length ? '' : `<div class="message bot">Hello — I can explain the numbers currently stored in this vault. Ask about net worth, spending, savings, investments, emergency reserves, or retirement readiness.<div class="source">Uses only your local Plutus records</div></div>`;
  $('#content').innerHTML=`<div class="page-intro"><div><h3>Ask about your family finances</h3><p>Every answer separates records, calculations, assumptions and guidance.</p></div><span class="tag">Local · read-only first</span></div><div class="context-strip"><span>Financial assistant</span><span>${esc(state.settings.familyName)}</span><span>${state.investments.length} investments</span><span>${state.goals.length} goals</span></div><div class="segmented assistant-modes">${['Explain','Calculate','Plan','Simulate','Prepare'].map(x=>`<button class="${x===mode?'active':''}" data-assistant-mode="${x}">${x}</button>`).join('')}</div><section class="assistant-shell"><div class="card chat"><div id="chat-log" class="chat-log">${starter}${state.chat.map((x,i)=>`<div class="message ${x.role}">${esc(x.text)}${x.source?`<div class="source">${esc(x.source)}</div>`:''}${x.proposal&&x.proposal.status==='proposed'?`<article class="assistant-proposal"><b>${esc(x.proposal.title)}</b><p>${esc(x.proposal.summary)}</p><div class="row"><button class="secondary" data-cancel-proposal="${i}">Cancel</button><button class="primary" data-apply-proposal="${i}" ${canEdit()&&state.members.length?'':'disabled'}>Apply</button></div></article>`:''}</div>`).join('')}</div><form id="chat-form" class="chat-form"><input id="chat-input" autocomplete="off" placeholder="${mode==='Simulate'?'e.g. What if we invest ₹20,000 more?':mode==='Prepare'?'e.g. Summarise our finances for an adviser':'e.g. Can we increase our monthly investments?'}" required><button class="primary">Send</button></form></div><aside class="suggestions"><p class="eyebrow">${esc(mode.toUpperCase())} MODE</p>${['What is our net worth?','Which tax regime looks better?','Are we ready for retirement?','How large is our emergency fund?','Create an emergency goal'].map(q=>`<button class="suggestion" data-question="${q}">${q}</button>`).join('')}<div class="callout">Plutus never executes investments or payments. Workspace changes require explicit confirmation.</div></aside></section>`;
  const log=$('#chat-log'); log.scrollTop=log.scrollHeight;
}
function answerQuestion(q) {
  const t=totals(), lower=q.toLowerCase(), r=retirementProjection();
  const byCat={}; state.expenses.forEach(x=>byCat[x.category]=(byCat[x.category]||0)+Number(x.amount));
  const top=Object.entries(byCat).sort((a,b)=>b[1]-a[1])[0];
  if(/create|add/.test(lower)&&/goal|obligation/.test(lower)) {
    if(t.expenses<=0) return {text:'Add at least one current expense before creating an emergency reserve target.',source:'Expense ledger has no current outflow'};
    const target=t.expenses*6;
    return {text:'I prepared a reviewable goal proposal.',source:'Expense ledger',proposal:{title:'Create emergency reserve goal',summary:`Target ${money(target)}; current amount ₹0. No change occurs until Apply.`,status:'proposed',payload:{name:'Emergency reserve',type:'Emergency',target}}};
  }
  if(/net worth|assets|wealth/.test(lower)) return {text:`Your tracked family net worth is ${money(t.netWorth)}: ${money(t.assets)} in assets less ${money(t.debt)} in liabilities. The investments have a recorded cost of ${money(t.cost)}, giving a ${t.gain>=0?'gain':'difference'} of ${money(Math.abs(t.gain))}.`,source:`${state.investments.length} investments and ${state.liabilities.length} liabilities`};
  if(/spend|expense|outflow|cost/.test(lower)) return {text:`Your estimated outflow this month is ${money(t.expenses)}. ${top?`${top[0]} is the largest recorded category at ${money(top[1])}.`:''}`,source:`${state.expenses.length} expense records; recurring items normalized monthly`};
  if(/retire|retirement/.test(lower)) return {text:`At the current assumptions, your projected retirement corpus is ${money(r.corpus)} versus a target of ${money(r.target)} — about ${r.coverage.toFixed(0)}% funded. The model estimates an additional ${money(r.required)} per month may be needed.`,source:`Planner assumptions: retirement at ${state.planner.retirementAge}, ${state.planner.returnRate}% return, ${state.planner.inflation}% inflation`};
  if(/emergency|reserve|runway/.test(lower)) { const g=state.goals.find(x=>x.type==='Emergency')||{current:0,target:0}; const months=t.expenses?g.current/t.expenses:0; return {text:`Your emergency reserve is ${money(g.current)}, equal to about ${months.toFixed(1)} months of current outflow. Your recorded target is ${money(g.target)}.`,source:'Emergency reserve goal and current monthly outflow'}; }
  if(/saving|save|invest more|increase/.test(lower)) return {text:`Your current savings rate is ${t.savingsRate.toFixed(1)}%, leaving approximately ${money(t.savings)} after this month's estimated expenses. ${money(t.contributions)} is already scheduled for monthly investments.`,source:'Member income, recurring expenses and investment contributions'};
  if(/tax|regime|deduction|refund|tds/.test(lower)) { const taxMemberId=state.settings.taxMemberId,taxPerson=member(taxMemberId),tax=taxCalculation(state.taxProfiles[taxMemberId]); return {text:`For ${taxPerson.name}, the AY 2026–27 estimate is ${money(tax.newTax)} under the new regime and ${money(tax.oldTax)} under the old regime. ${tax.recommended} is lower by about ${money(tax.saving)} based on the saved salary and deduction inputs.`,source:'Local salaried tax profile; slab tax, 87A relief and 4% cess'}; }
  if(/investment|portfolio|allocation/.test(lower)) { const topInv=allocation()[0]; return {text:`You have ${money(t.assets)} across ${state.investments.length} investments. ${topInv?`${topInv[0]} is the largest allocation at ${(topInv[1]/t.assets*100).toFixed(0)}%.`:''}`,source:'Investment ledger grouped by asset type'}; }
  if(/afford|purchase|buy|home|car/.test(lower)) return {text:`Your current monthly surplus is about ${money(t.savings)} before irregular costs, with ${money(t.debt)} of tracked debt. Use Decisions to compare the purchase with its alternative and preserve your emergency reserve.`,source:'Income, expenses, liabilities and goal records'};
  return {text:`I can calculate from the records in this vault, but I don't yet understand that question. Try asking about net worth, expenses, savings rate, portfolio allocation, emergency funds or retirement.`,source:'Local Plutus assistant'};
}

function renderSecurity() {
  const demo=state.settings.demo!==false;
  const accounts = state.users.map(u=>{const m=member(u.memberId);return `<div class="account-row"><div class="account-identity"><div class="member-avatar" style="background:${m.color}">${esc((u.name||'U')[0])}</div><div><h4>${esc(u.name)}</h4><p>${esc(u.role)} ${demo?'demo profile':'access'}</p></div></div><span class="tag">${u.id===activeUserId?'Current':'Available'}</span></div>`}).join('');
  const runtime=isDesktop()?'<div class="security-row"><div><h4>Plutus Desktop</h4><p>This workspace runs in the installed application on this computer.</p></div><span class="tag">Installed</span></div>':'';
  $('#content').innerHTML=`<div class="page-intro"><div><h3>Your data stays under your control</h3><p>This MVP has no analytics, advertising, Gmail connection or cloud AI.</p></div></div>
  <section class="card owner-only"><div class="card-head"><div><h3>${demo?'Demo profiles':'Workspace access'}</h3><p class="card-sub">${demo?'Switch roles instantly while testing shared-family workflows':'People who can use this private workspace'}</p></div></div><div class="permission-note">Owners control workspace settings. Partners can manage household records. Contributors manage only their own data.</div><div class="account-list">${accounts}</div></section>
  <section class="card consent-card" style="margin-top:18px"><div class="card-head"><div><h3>Consent centre</h3><p class="card-sub">Review every institution connection and what it may access</p></div><button class="secondary" data-go="imports">Manage connections</button></div>${state.consents.length?state.consents.map(c=>`<div class="security-row"><div><h4>${esc(c.provider)}</h4><p>${esc(c.scope)} · Expires ${esc(c.expires)}</p></div><span class="tag">${esc(c.status)}</span></div>`).join(''):'<div class="permission-note">No active data-sharing consents. Account Aggregator and statement imports remain disconnected until you explicitly connect them.</div>'}</section>
  <section class="grid-2" style="margin-top:18px"><div class="card"><div class="card-head"><div><h3>Local data protection</h3><p class="card-sub">Controls active on this device</p></div></div><div class="security-list">${runtime}<div class="security-row"><div><h4>AES-GCM encryption</h4><p>Financial records are stored as one encrypted local workspace.</p></div><span class="tag">Active</span></div>${isDesktop()?'<div class="security-row"><div><h4>Operating-system key protection</h4><p>The vault key is held by Keychain on macOS or Credential Manager on Windows.</p></div><span class="tag">Active</span></div><div class="security-row"><div><h4>SQLite integrity</h4><p>The local database is checked when this screen opens.</p></div><span id="integrity-status" class="tag">Checking</span></div>':''}<div class="security-row"><div><h4>Network access</h4><p>Financial records remain in ${isDesktop()?'this desktop application':'this browser'}.</p></div><span class="tag">Local</span></div><div class="security-row"><div><h4>Last saved</h4><p>${lastVaultUpdatedAt?new Date(lastVaultUpdatedAt).toLocaleString():'Not available'}</p></div></div></div></div>
  <div class="card"><div class="card-head"><div><h3>${demo?'Demo controls':'Workspace controls'}</h3><p class="card-sub">Manage this device's encrypted workspace</p></div></div><div class="security-list"><div class="security-row"><div><h4>Workspace mode</h4><p>${isDesktop()?'A local account stored only on this computer.':demo?'Sample household data for exploring Plutus.':'Your private financial workspace on this device.'}</p></div><span class="tag">${isDesktop()?'Local account':demo?'Demo':'Private'}</span></div><div class="security-row"><div><h4>Lock now</h4><p>Clear decrypted data from this session immediately.</p></div><button class="secondary" data-lock-vault>Lock</button></div>${demo&&!isDesktop()?'<div class="security-row"><div><h4>Switch profile</h4><p>Explore another available demo role.</p></div><button class="secondary" data-switch-user>Switch</button></div>':''}${isDesktop()?'<div class="security-row"><div><h4>Switch local account</h4><p>Return to the accounts saved on this computer.</p></div><button class="secondary" data-switch-workspace>Switch</button></div>':''}${isOwner()?`<div class="security-row"><div><h4>Delete this workspace</h4><p>Create an encrypted backup first if you need these records later.</p></div><button class="danger" data-delete-vault>Delete</button></div>`:''}</div></div></section>
  <section class="card" style="margin-top:18px"><div class="card-head"><div><h3>Encrypted backup</h3><p class="card-sub">Create a portable backup that can be restored on another device</p></div><div class="row"><button class="secondary" data-restore-vault>Restore backup</button><button class="primary" data-export-vault>Create backup</button></div></div><div class="permission-note">Backups are encrypted with a separate passphrase. Last backup: ${state.settings.lastBackupAt?new Date(state.settings.lastBackupAt).toLocaleString():'Never'}.</div></section>`;
  if(isDesktop())nativeInvoke('vault_integrity').then(result=>{$('#integrity-status').textContent=result==='ok'?'Healthy':'Needs attention';}).catch(()=>{$('#integrity-status').textContent='Check failed';});
}

function drawDonut(canvas, values, colors) {
  if(!canvas) return; const ctx=canvas.getContext('2d'), total=values.reduce((a,b)=>a+b,0)||1; let angle=-Math.PI/2;
  ctx.clearRect(0,0,canvas.width,canvas.height); ctx.lineWidth=42; ctx.lineCap='butt';
  values.forEach((v,i)=>{const next=angle+Math.PI*2*v/total; ctx.beginPath();ctx.arc(150,150,102,angle,next);ctx.strokeStyle=colors[i%colors.length];ctx.stroke();angle=next;});
  ctx.fillStyle='#17221d';ctx.font='700 25px system-ui';ctx.textAlign='center';ctx.fillText(values.length,150,148);ctx.fillStyle='#7a857f';ctx.font='12px system-ui';ctx.fillText('asset types',150,169);
}

function memberOptions(){const allowed=isOwner()?state.members:state.members.filter(m=>m.id===currentUser()?.memberId);return allowed.map(m=>`<option value="${m.id}">${esc(m.name)}</option>`).join('')}
function goalOptions(){return `<option value="">Not mapped to a goal</option>${state.goals.map(goal=>`<option value="${goal.id}">${esc(goal.name)}</option>`).join('')}`;}
function openModal(type) {
  if (['investment','expense','liability','goal'].includes(type) && !canEdit()) return;
  if (type==='member' && !isOwner()) return;
  const modal=$('#modal'), body=$('#modal-body');
  $('#modal-kicker').textContent='NEW RECORD';
  if(type==='investment') { $('#modal-title').textContent='Add an investment'; body.innerHTML=`<div class="form-grid"><div class="field wide"><label>Investment name</label><input id="f-name" required placeholder="e.g. Nifty 50 index fund"></div><div class="field"><label>Owner</label><select id="f-member">${memberOptions()}</select></div><div class="field"><label>Type</label><select id="f-type"><option>Mutual funds</option><option>Stocks</option><option>EPF</option><option>PPF</option><option>NPS</option><option>Fixed deposit</option><option>Bonds</option><option>SGB / Gold</option><option>Property</option><option>ESOP / RSU</option><option>Cash</option><option>Other</option></select></div><div class="field"><label>Current value</label><input id="f-value" type="number" min="0" required></div><div class="field"><label>Amount invested</label><input id="f-cost" type="number" min="0" required></div><div class="field"><label>Monthly contribution</label><input id="f-monthly" type="number" min="0" value="0"></div><div class="field"><label>Quantity / units</label><input id="f-quantity" type="number" min="0" step="any"></div><div class="field"><label>Current unit price</label><input id="f-price" type="number" min="0" step="any"></div><div class="field"><label>Purchase date</label><input id="f-purchase-date" type="date"></div><div class="field"><label>Institution</label><input id="f-institution" placeholder="e.g. CAMS or broker"></div><div class="field"><label>Folio / account</label><input id="f-folio" autocomplete="off"></div><div class="field"><label>Goal mapping</label><select id="f-goal">${goalOptions()}</select></div><div class="field"><label>Liquidity</label><select id="f-liquidity"><option>Anytime</option><option>Within a week</option><option>Locked / restricted</option><option>Illiquid</option></select></div><div class="field wide"><label>Tax treatment</label><select id="f-tax"><option>Taxable</option><option>Tax deferred</option><option>Tax exempt</option><option>Needs review</option></select></div></div><div class="modal-actions"><button class="ghost" type="button" data-close-modal>Cancel</button><button class="primary" type="button" data-save-investment>Save investment</button></div>`; }
  if(type==='expense') { $('#modal-title').textContent='Add an expense'; body.innerHTML=`<div class="form-grid"><div class="field wide"><label>Description</label><input id="f-description" required placeholder="e.g. Home internet"></div><div class="field"><label>Family member</label><select id="f-member">${memberOptions()}</select></div><div class="field"><label>Category</label><select id="f-category"><option>Housing</option><option>Food</option><option>Dining</option><option>Transport</option><option>Education</option><option>Healthcare</option><option>Insurance</option><option>Utilities</option><option>Entertainment</option><option>Other</option></select></div><div class="field"><label>Amount</label><input id="f-amount" type="number" min="0" required></div><div class="field"><label>Date</label><input id="f-date" type="date" value="${new Date().toISOString().slice(0,10)}" required></div><div class="field wide"><label>Frequency</label><select id="f-recurring"><option>One-time</option><option>Monthly</option></select></div></div><div class="modal-actions"><button class="ghost" type="button" data-close-modal>Cancel</button><button class="primary" type="button" data-save-expense>Save expense</button></div>`; }
  if(type==='member') { $('#modal-title').textContent='Add a family member'; body.innerHTML=`<div class="form-grid"><div class="field wide"><label>Name</label><input id="f-name" required></div><div class="field"><label>Role</label><select id="f-role"><option>Partner</option><option>Dependent</option><option>Parent</option><option>Other</option></select></div><div class="field"><label>Monthly income</label><input id="f-income" type="number" min="0" value="0"></div></div><div class="modal-actions"><button class="ghost" type="button" data-close-modal>Cancel</button><button class="primary" type="button" data-save-member>Save member</button></div>`; }
  if(type==='liability'){ $('#modal-title').textContent='Add a liability'; body.innerHTML=`<div class="form-grid"><div class="field wide"><label>Name</label><input id="f-liability-name" required placeholder="e.g. Home loan"></div><div class="field"><label>Borrower</label><select id="f-member">${memberOptions()}</select></div><div class="field"><label>Type</label><select id="f-liability-type"><option>Home loan</option><option>Vehicle loan</option><option>Education loan</option><option>Personal loan</option><option>Credit card</option><option>Other</option></select></div><div class="field"><label>Outstanding balance</label><input id="f-liability-balance" type="number" min="0" required></div><div class="field"><label>Interest rate (%)</label><input id="f-liability-rate" type="number" min="0" step=".1" required></div><div class="field"><label>Monthly payment</label><input id="f-liability-emi" type="number" min="0" required></div><div class="field"><label>Expected end date</label><input id="f-liability-end" type="date"></div></div><div class="modal-actions"><button class="ghost" type="button" data-close-modal>Cancel</button><button class="primary" type="button" data-save-liability>Save liability</button></div>`; }
  if(type==='goal'){ $('#modal-title').textContent='Add a financial goal'; body.innerHTML=`<div class="form-grid"><div class="field wide"><label>Goal name</label><input id="f-goal-name" required placeholder="e.g. Education abroad"></div><div class="field"><label>Type</label><select id="f-goal-type"><option>Retirement</option><option>Education</option><option>Home</option><option>Emergency</option><option>Wedding</option><option>Travel</option><option>Parent care</option><option>Custom</option></select></div><div class="field"><label>Owner</label><select id="f-member">${memberOptions()}</select></div><div class="field"><label>Target amount</label><input id="f-goal-target" type="number" min="1" required></div><div class="field"><label>Already allocated</label><input id="f-goal-current" type="number" min="0" value="0"></div><div class="field"><label>Monthly contribution</label><input id="f-goal-monthly" type="number" min="0" value="0"></div><div class="field"><label>Target date</label><input id="f-goal-date" type="date" required></div><div class="field wide"><label>Priority</label><select id="f-goal-priority"><option>Essential</option><option>Important</option><option>Flexible</option></select></div></div><div class="modal-actions"><button class="ghost" type="button" data-close-modal>Cancel</button><button class="primary" type="button" data-save-goal>Save goal</button></div>`; }
  $$('label', body).forEach((label, index) => {
    const control = $('input, select, textarea', label.parentElement);
    if (!control) return;
    if (!control.id) control.id = `modal-field-${type}-${index}`;
    label.htmlFor = control.id;
  });
  modal.showModal();
}

function openAccountSwitcher() {
  const modal=$('#modal');
  $('#modal-kicker').textContent='DEMO PROFILES'; $('#modal-title').textContent='Choose a profile';
  $('#modal-body').innerHTML=`<div class="permission-note">Switch instantly to explore how each demo role sees and manages family records.</div><div class="account-list">${state.users.map(u=>{const m=member(u.memberId);return `<button class="account-choice" type="button" data-account-id="${u.id}"><span class="account-identity"><span class="member-avatar" style="background:${m.color}">${esc((u.name||'U')[0])}</span><span><h4>${esc(u.name)}</h4><p>${esc(u.role)} access${u.id===activeUserId?' · Current':''}</p></span></span></button>`}).join('')}</div>`;
  if(!modal.open) modal.showModal();
}
function showConnectionInfo(){ $('#modal-kicker').textContent='CONSENTED DATA';$('#modal-title').textContent='Account Aggregator connection';$('#modal-body').innerHTML=`<div class="permission-note">Production access requires an RBI-regulated Account Aggregator or certified FIU partner. Plutus will request only the accounts, purpose and duration you approve.</div><div class="security-list"><div class="security-row"><div><h4>Explicit purpose</h4><p>Family net worth and cash-flow analysis only.</p></div><span class="tag">Required</span></div><div class="security-row"><div><h4>Revocable consent</h4><p>Connections can be stopped from the consent centre.</p></div><span class="tag">Required</span></div><div class="security-row"><div><h4>No bank credentials</h4><p>Plutus never asks for internet-banking passwords.</p></div><span class="tag">Required</span></div></div><div class="modal-actions"><button class="primary" type="button" data-close-modal>Understood</button></div>`;$('#modal').showModal();}

async function saveAndRender(message) { await encryptState(); setView(currentView); notify(message); }
function valid(ids) { const fields=ids.map(id=>$(`#${id}`)); fields.forEach(x=>x.reportValidity()); return fields.every(x=>x.checkValidity()); }

document.addEventListener('click', async e => {
  if(e.target.closest('[data-close-modal]')) { $('#modal').close(); return; }
  const go=e.target.closest('[data-go]'); if(go) return setView(go.dataset.go);
  const add=e.target.closest('[data-add]'); if(add) return openModal(add.dataset.add);
  if(e.target.closest('[data-save-investment]')) { if(!canEdit()||!valid(['f-name','f-value','f-cost']))return; const ownerId=$('#f-member').value;if(!canEditRecord(ownerId))return notify('You can add records only for your own profile'); const investment={id:uid(),memberId:ownerId,name:$('#f-name').value.trim(),type:$('#f-type').value,value:+$('#f-value').value,cost:+$('#f-cost').value,monthly:+$('#f-monthly').value,quantity:+$('#f-quantity').value||0,price:+$('#f-price').value||0,purchaseDate:$('#f-purchase-date').value,institution:$('#f-institution').value.trim(),folio:$('#f-folio').value.trim(),goalId:$('#f-goal').value,liquidity:$('#f-liquidity').value,taxTreatment:$('#f-tax').value};state.investments.push(investment);if(investment.cost>0&&investment.purchaseDate)state.transactions.push({id:uid(),investmentId:investment.id,date:investment.purchaseDate,kind:'buy',amount:investment.cost,quantity:investment.quantity,price:investment.price,source:'Manual entry'}); $('#modal').close(); return saveAndRender('Investment saved'); }
  if(e.target.closest('[data-save-expense]')) { if(!canEdit()||!valid(['f-description','f-amount','f-date']))return; const ownerId=$('#f-member').value;if(!canEditRecord(ownerId))return notify('You can add records only for your own profile'); state.expenses.push({id:uid(),memberId:ownerId,description:$('#f-description').value.trim(),category:$('#f-category').value,amount:+$('#f-amount').value,date:$('#f-date').value,recurring:$('#f-recurring').value}); $('#modal').close(); return saveAndRender('Expense saved'); }
  if(e.target.closest('[data-save-member]')) { if(!isOwner()||!valid(['f-name','f-income']))return; const colors=['#0071e3','#34c759','#ff9f0a','#af52de','#ff453a','#64d2ff']; state.members.push({id:uid(),name:$('#f-name').value.trim(),role:$('#f-role').value,income:+$('#f-income').value,color:colors[state.members.length%colors.length]}); $('#modal').close(); return saveAndRender('Family member saved'); }
  if(e.target.closest('[data-save-liability]')){if(!canEdit()||!valid(['f-liability-name','f-liability-balance','f-liability-rate','f-liability-emi']))return;const memberId=$('#f-member').value;if(!canEditRecord(memberId))return;state.liabilities.push({id:uid(),memberId,name:$('#f-liability-name').value.trim(),type:$('#f-liability-type').value,balance:+$('#f-liability-balance').value,rate:+$('#f-liability-rate').value,emi:+$('#f-liability-emi').value,endDate:$('#f-liability-end').value});$('#modal').close();return saveAndRender('Liability saved');}
  if(e.target.closest('[data-save-goal]')){if(!canEdit()||!valid(['f-goal-name','f-goal-target','f-goal-date']))return;const ownerId=$('#f-member').value;if(!canEditRecord(ownerId))return;state.goals.push({id:uid(),ownerId,name:$('#f-goal-name').value.trim(),type:$('#f-goal-type').value,target:+$('#f-goal-target').value,current:+$('#f-goal-current').value,monthly:+$('#f-goal-monthly').value,targetDate:$('#f-goal-date').value,priority:$('#f-goal-priority').value});$('#modal').close();return saveAndRender('Goal saved');}
  const account=e.target.closest('[data-account-id]'); if(account) { const user=state.users.find(x=>x.id===account.dataset.accountId); if(!user)return; activeUserId=user.id; $('#modal').close(); setView('dashboard'); return notify(`Switched to ${user.name}`); }
  const di=e.target.closest('[data-delete-investment]'); if(di) { const record=state.investments.find(x=>x.id===di.dataset.deleteInvestment); if(!record||!canEditRecord(record.memberId))return; if(confirm('Delete this investment?')) { state.investments=state.investments.filter(x=>x.id!==di.dataset.deleteInvestment); return saveAndRender('Investment deleted'); } }
  const de=e.target.closest('[data-delete-expense]'); if(de) { const record=state.expenses.find(x=>x.id===de.dataset.deleteExpense); if(!record||!canEditRecord(record.memberId))return; if(confirm('Delete this expense?')) { state.expenses=state.expenses.filter(x=>x.id!==de.dataset.deleteExpense); return saveAndRender('Expense deleted'); } }
  const dl=e.target.closest('[data-delete-liability]');if(dl){const record=state.liabilities.find(x=>x.id===dl.dataset.deleteLiability);if(!record||!canEditRecord(record.memberId))return;if(confirm('Delete this liability?')){state.liabilities=state.liabilities.filter(x=>x.id!==dl.dataset.deleteLiability);return saveAndRender('Liability deleted');}}
  const dg=e.target.closest('[data-delete-goal]');if(dg&&isOwner()&&confirm('Delete this goal?')){state.goals=state.goals.filter(x=>x.id!==dg.dataset.deleteGoal);return saveAndRender('Goal deleted');}
  const dm=e.target.closest('[data-decision-mode]');if(dm){state.settings.decisionMode=dm.dataset.decisionMode;await encryptState();return renderDecisions();}
  if(e.target.closest('[data-save-decision]')){const r=decisionResult();state.decisions.push({id:uid(),date:new Date().toISOString(),mode:state.settings.decisionMode,summary:r.verdict,difference:r.difference});return saveAndRender('Decision snapshot saved');}
  const approve=e.target.closest('[data-approve-import]');if(approve){const item=state.reviewQueue.find(x=>x.id===approve.dataset.approveImport);if(!item)return;if(item.category!=='Investment transfer')state.expenses.push({id:uid(),memberId:item.memberId,description:item.description,category:item.category,amount:item.amount,date:item.date,recurring:item.recurring||'One-time'});state.reviewQueue=state.reviewQueue.filter(x=>x.id!==item.id);return saveAndRender(item.category==='Investment transfer'?'Investment transfer reconciled':'Transaction posted');}
  const dismiss=e.target.closest('[data-dismiss-import]');if(dismiss){state.reviewQueue=state.reviewQueue.filter(x=>x.id!==dismiss.dataset.dismissImport);return saveAndRender('Import item dismissed');}
  const taxDocument=e.target.closest('[data-tax-document]');if(taxDocument){const memberId=state.settings.taxMemberId;if(!canEditRecord(memberId))return notify('This tax profile is view only');const p=state.taxProfiles[memberId];p.documents=p.documents||{};p.documents[taxDocument.dataset.taxDocument]=!p.documents[taxDocument.dataset.taxDocument];return saveAndRender('Filing checklist updated');}
  const q=e.target.closest('[data-question]'); if(q) sendQuestion(q.dataset.question);
  const cancelProposal=e.target.closest('[data-cancel-proposal]');if(cancelProposal){const item=state.chat[Number(cancelProposal.dataset.cancelProposal)];if(item?.proposal)item.proposal.status='cancelled';return encryptState().then(renderAssistant);}
  const applyProposal=e.target.closest('[data-apply-proposal]');if(applyProposal){
    const item=state.chat[Number(applyProposal.dataset.applyProposal)];
    if(!item?.proposal||item.proposal.status!=='proposed')return;
    if(!canEdit())return notify('This demo profile has view-only access.');
    const owner=state.members.find(x=>x.id===currentUser()?.memberId)||state.members[0];
    const p=item.proposal.payload,target=Number(p?.target);
    if(!owner)return notify('Add a family member before applying this proposal.');
    if(!Number.isFinite(target)||target<=0)return notify('This proposal needs a positive target before it can be applied.');
    state.goals.push({id:uid(),name:p.name,type:p.type,target,current:0,monthly:0,targetDate:new Date(new Date().setFullYear(new Date().getFullYear()+1)).toISOString().slice(0,10),ownerId:owner.id,priority:'High'});
    item.proposal.status='applied';
    return saveAndRender('Goal applied after confirmation');
  }
  if(e.target.closest('[data-import-csv]')) importCsv();
  if(e.target.closest('[data-import-investments]')) importInvestmentCsv();
  if(e.target.closest('[data-confirm-investment-import]')){
    const batch=pendingInvestmentImport;if(!batch||!batch.records.length)return;
    const recordIds=[],updates=[];
    batch.records.forEach(record=>{if(record.existingId){const existing=state.investments.find(x=>x.id===record.existingId);if(existing){updates.push({id:existing.id,before:{...existing}});Object.assign(existing,{...record,id:existing.id,existingId:undefined,importBatchId:batch.id});}}else{state.investments.push({...record,importBatchId:batch.id});recordIds.push(record.id);}});
    batch.records.forEach(record=>{if(record.cost>0&&record.purchaseDate&&!state.transactions.some(item=>item.investmentId===(record.existingId||record.id)&&item.date===record.purchaseDate&&item.kind==='buy'))state.transactions.push({id:uid(),investmentId:record.existingId||record.id,date:record.purchaseDate,kind:'buy',amount:record.cost,quantity:record.quantity,price:record.price,source:'Portfolio import',importBatchId:batch.id});});
    state.importBatches.push({id:batch.id,type:'investments',fileName:batch.fileName,count:batch.records.length,recordIds,updates,createdAt:batch.createdAt,status:'committed'});
    pendingInvestmentImport=null;$('#modal').close();currentView='investments';return saveAndRender(`${batch.records.length} holdings imported`);
  }
  const undoImport=e.target.closest('[data-undo-investment-import]');
  if(undoImport){const batch=state.importBatches.find(x=>x.id===undoImport.dataset.undoInvestmentImport&&x.status==='committed');if(!batch)return;if(confirm(`Undo the ${batch.count} holdings reconciled from ${batch.fileName}?`)){const ids=new Set(batch.recordIds||[]);state.investments=state.investments.filter(x=>!ids.has(x.id));(batch.updates||[]).forEach(update=>{const index=state.investments.findIndex(x=>x.id===update.id);if(index>=0)state.investments[index]=update.before;});state.transactions=state.transactions.filter(item=>item.importBatchId!==batch.id);batch.status='undone';batch.undoneAt=new Date().toISOString();return saveAndRender('Portfolio import undone');}}
  if(e.target.closest('[data-connect-aa]')) showConnectionInfo();
  if(e.target.closest('[data-export-vault]'))openBackupExportModal();
  if(e.target.closest('[data-create-backup]'))return createPortableBackup();
  if(e.target.closest('[data-restore-vault]'))chooseBackupForRestore();
  if(e.target.closest('[data-confirm-restore]'))return restorePortableBackup();
  const assistantMode=e.target.closest('[data-assistant-mode]'); if(assistantMode){state.settings.assistantMode=assistantMode.dataset.assistantMode;await encryptState();return renderAssistant();}
  if(e.target.closest('[data-switch-user]')) openAccountSwitcher();
  if(e.target.closest('[data-lock-vault]'))return lockWorkspace();
  if(e.target.closest('[data-switch-workspace]')){
    await saveQueue.catch(()=>{});sessionKey=null;sessionMasterBytes=null;state=null;activeUserId=null;activeWorkspaceId=null;return startPlutus();
  }
  if(e.target.closest('[data-delete-vault]')) {
    const demo=state.settings.demo!==false;
    const warning=demo&&!isDesktop()?'Delete the demo workspace and return to the workspace chooser?':'Permanently delete this local workspace? Create an encrypted backup first if you need these records.';
    if(confirm(warning)) { if(isDesktop())await nativeInvoke('vault_delete',{workspaceId:activeWorkspaceId});else{localStorage.removeItem(VAULT_KEY);localStorage.removeItem(LEGACY_DEVICE_KEY);await deleteDeviceKey();}activeWorkspaceId=null;sessionKey=null;sessionMasterBytes=null;state=null;activeUserId=null;await startPlutus(); }
  }
});
document.addEventListener('input', async e=>{
  if(e.target.dataset.plan) { state.planner[e.target.dataset.plan]=+e.target.value; await encryptState(); renderPlanner(); }
});
document.addEventListener('change',async e=>{
  if(e.target.dataset.decision){state.decisionDraft[e.target.dataset.decision]=+e.target.value;await encryptState();return renderDecisions();}
  if(e.target.matches('[data-tax-member]')){state.settings.taxMemberId=e.target.value;if(!state.taxProfiles[e.target.value])state.taxProfiles[e.target.value]=defaultTaxProfile(member(e.target.value));await encryptState();return renderTaxes();}
  if(e.target.dataset.taxKey){const memberId=state.settings.taxMemberId;if(!canEditRecord(memberId))return;const key=e.target.dataset.taxKey,value=e.target.value;state.taxProfiles[memberId][key]=['metro','parentSenior'].includes(key)?value==='true':key==='ageGroup'?value:Number(value)||0;await encryptState();return renderTaxes();}
});
document.addEventListener('submit', e=>{
  if(e.target.id==='chat-form') { e.preventDefault(); const input=$('#chat-input'); sendQuestion(input.value); }
});
function sendQuestion(text) { if(!text.trim())return; state.chat.push({role:'user',text:text.trim()}); const a=answerQuestion(text); a.text=formatFinancialResponse({recorded:a.source||'Authorised local records.',calculated:a.text,assumptions:a.proposal?'Emergency target uses six months of current estimated outflow.':'Only the current vault and saved planner inputs are included.',guidance:a.proposal?'Review the proposal, then choose Apply or Cancel.':'Verify the linked records before making a consequential decision.'}); state.chat.push({role:'bot',...a}); encryptState().then(renderAssistant); }

function selectMember(memberName) {
  if(!isOwner()) return member(currentUser().memberId);
  return state.members.find(x=>x.name.toLowerCase()===String(memberName).toLowerCase())||state.members[0];
}
function importCsv() { if(!canEdit())return; const input=document.createElement('input'); input.type='file';input.accept='.csv';input.onchange=async()=>{const rows=parseCsv(await input.files[0].text());let added=0;for(const [date,description,amount,category,memberName,frequency] of rows.slice(1)){const mem=selectMember(memberName);if(date&&description&&!isNaN(+amount)){state.reviewQueue.push({id:uid(),memberId:mem.id,description,category:category||'Other',amount:Math.abs(+amount),date,recurring:frequency==='Monthly'?'Monthly':'One-time',confidence:100,status:'Review'});added++;}}await saveAndRender(`${added} expenses added to the review queue`);};input.click(); }
async function importInvestmentCsv(){
  if(!canEdit())return;
  if(isDesktop()){
    const selected=await nativeInvoke('open_portfolio_file');
    if(selected)await processInvestmentFile({name:selected.name,text:async()=>selected.contents});
    return;
  }
  const input=document.createElement('input');input.type='file';input.accept='.csv,text/csv';
  input.onchange=async()=>{const file=input.files?.[0];if(file)await processInvestmentFile(file);};
  input.click();
}

async function processInvestmentFile(file){
    const rows=parseCsv(await file.text());
    if(rows.length<2)return notify('The portfolio file has no holdings to import');
    const headers=rows[0].map(x=>String(x).trim().toLowerCase());
    const column=name=>headers.indexOf(name);
    const read=(row,name)=>column(name)>=0?String(row[column(name)]??'').trim():'';
    const records=[],errors=[];
    rows.slice(1).forEach((row,index)=>{
      const line=index+2,ownerName=read(row,'owner'),name=read(row,'name'),type=read(row,'type')||'Other';
      const value=Number(read(row,'value')),costText=read(row,'cost'),monthlyText=read(row,'monthly');
      const matchedOwner=ownerName?state.members.find(x=>x.name.toLowerCase()===ownerName.toLowerCase()):null;
      if(ownerName&&!matchedOwner)return errors.push(`Row ${line}: owner ${ownerName} is not in this workspace.`);
      const mem=matchedOwner||selectMember(ownerName),institution=read(row,'institution'),folio=read(row,'folio');
      if(!name)return errors.push(`Row ${line}: investment name is required.`);
      if(!Number.isFinite(value)||value<0)return errors.push(`Row ${line}: current value must be a positive number.`);
      const existing=state.investments.find(x=>x.memberId===mem.id&&((folio&&x.folio===folio&&x.institution===institution)||(x.name.toLowerCase()===name.toLowerCase()&&String(x.institution||'').toLowerCase()===institution.toLowerCase())));
      records.push({id:existing?.id||uid(),existingId:existing?.id||null,memberId:mem.id,name,type,value,cost:costText===''?value:Math.max(0,Number(costText)||0),monthly:Math.max(0,Number(monthlyText)||0),institution,folio,quantity:Math.max(0,Number(read(row,'quantity'))||0),price:Math.max(0,Number(read(row,'price'))||0),purchaseDate:read(row,'purchase_date'),goalId:state.goals.find(goal=>goal.name.toLowerCase()===read(row,'goal').toLowerCase())?.id||existing?.goalId||'',asOfDate:read(row,'asof')||new Date().toISOString().slice(0,10),source:'CSV import'});
    });
    pendingInvestmentImport={id:uid(),fileName:file.name,records,errors,createdAt:new Date().toISOString()};
    openInvestmentImportReview();
}

function openInvestmentImportReview(){
  const batch=pendingInvestmentImport;if(!batch)return;
  $('#modal-kicker').textContent='REVIEW IMPORT';$('#modal-title').textContent='Confirm portfolio holdings';
  const rows=batch.records.slice(0,10).map(x=>`<tr><td><b>${esc(x.name)}</b><br><span class="card-sub">${esc(member(x.memberId).name)}</span></td><td><span class="tag">${x.existingId?'Update':'New'}</span> ${esc(x.type)}</td><td>${money(x.value)}</td></tr>`).join('');
  const errors=batch.errors.length?`<div class="permission-note"><b>${batch.errors.length} rows need attention and will not be imported.</b><ul>${batch.errors.slice(0,6).map(x=>`<li>${esc(x)}</li>`).join('')}</ul></div>`:'';
  $('#modal-body').innerHTML=`<p class="card-sub">${esc(batch.fileName)} · ${batch.records.length} valid holdings · ${batch.records.filter(x=>x.existingId).length} updates</p>${errors}<div class="import-preview"><table><thead><tr><th>Holding</th><th>Reconciliation</th><th>Current value</th></tr></thead><tbody>${rows}</tbody></table>${batch.records.length>10?`<p class="fine-print">And ${batch.records.length-10} more holdings.</p>`:''}</div><div class="modal-actions"><button class="ghost" type="button" data-close-modal>Cancel</button><button class="primary" type="button" data-confirm-investment-import ${batch.records.length?'':'disabled'}>Reconcile ${batch.records.length} holdings</button></div>`;
  $('#modal').showModal();
}

async function deriveBackupKey(passphrase,salt){
  const material=await crypto.subtle.importKey('raw',enc.encode(passphrase),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:310000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}

function openBackupExportModal(){
  $('#modal-kicker').textContent='PORTABLE BACKUP';$('#modal-title').textContent='Create an encrypted backup';
  $('#modal-body').innerHTML=`<div class="permission-note">Choose a separate backup passphrase. Plutus cannot recover it, and the backup cannot be opened without it.</div><div class="form-grid" style="margin-top:18px"><div class="field wide"><label for="backup-passphrase">Backup passphrase</label><input id="backup-passphrase" type="password" minlength="10" autocomplete="new-password" required></div><div class="field wide"><label for="backup-confirm">Confirm passphrase</label><input id="backup-confirm" type="password" minlength="10" autocomplete="new-password" required></div></div><p id="backup-error" class="error" role="alert"></p><div class="modal-actions"><button class="ghost" type="button" data-close-modal>Cancel</button><button class="primary" type="button" data-create-backup>Save encrypted backup</button></div>`;
  $('#modal').showModal();$('#backup-passphrase').focus();
}

async function createPortableBackup(){
  const pass=$('#backup-passphrase').value,confirmPass=$('#backup-confirm').value,error=$('#backup-error');
  if(pass.length<10){error.textContent='Use at least 10 characters for the backup passphrase.';return;}
  if(pass!==confirmPass){error.textContent='The passphrases do not match.';return;}
  const createdAt=new Date().toISOString(),previousBackupAt=state.settings.lastBackupAt;state.settings.lastBackupAt=createdAt;
  const salt=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(12)),key=await deriveBackupKey(pass,salt);
  const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,enc.encode(JSON.stringify(state)));
  const backup={format:'plutus-encrypted-backup',version:1,kdf:{name:'PBKDF2',hash:'SHA-256',iterations:310000,salt:bytesToB64(salt)},cipher:{name:'AES-GCM',iv:bytesToB64(iv)},createdAt,data:bytesToB64(new Uint8Array(encrypted))};
  const safe=(state.settings.familyName||'plutus').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||'plutus';
  const fileName=`${safe}-${createdAt.slice(0,10)}.plutusvault`,contents=JSON.stringify(backup,null,2);
  if(isDesktop()){
    let saved=false;try{saved=await nativeInvoke('save_backup_file',{fileName,contents});}catch(problem){state.settings.lastBackupAt=previousBackupAt;error.textContent=`Backup could not be saved: ${problem}`;return;}
    if(!saved){state.settings.lastBackupAt=previousBackupAt;return;}
  }else{
    const blob=new Blob([contents],{type:'application/json'}),url=URL.createObjectURL(blob),link=document.createElement('a');
    link.href=url;link.download=fileName;document.body.appendChild(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  await encryptState();
  $('#modal').close();notify('Encrypted backup created');if(currentView==='security')renderSecurity();
}

async function chooseBackupForRestore(){
  if(isDesktop()){
    let selected;try{selected=await nativeInvoke('open_backup_file');}catch(problem){notify(`Backup could not be opened: ${problem}`);return;}
    if(!selected)return;
    pendingRestoreFile={name:selected.name,text:async()=>selected.contents};
    return openBackupRestoreModal();
  }
  const input=document.createElement('input');input.type='file';input.accept='.plutusvault,application/json';
  input.onchange=()=>{pendingRestoreFile=input.files?.[0]||null;if(pendingRestoreFile)openBackupRestoreModal();};
  input.click();
}

function openBackupRestoreModal(){
  $('#modal-kicker').textContent='RESTORE BACKUP';$('#modal-title').textContent='Unlock encrypted backup';$('#modal-body').innerHTML=`<div class="permission-note">Restoring ${esc(pendingRestoreFile.name)} will replace the workspace currently open on this device after the backup is verified.</div><div class="field" style="margin-top:18px"><label for="restore-passphrase">Backup passphrase</label><input id="restore-passphrase" type="password" autocomplete="current-password" required></div><p id="backup-error" class="error" role="alert"></p><div class="modal-actions"><button class="ghost" type="button" data-close-modal>Cancel</button><button class="primary" type="button" data-confirm-restore>Verify and restore</button></div>`;$('#modal').showModal();$('#restore-passphrase').focus();
}

async function restorePortableBackup(){
  const error=$('#backup-error');
  try{
    if(!pendingRestoreFile)throw new Error('Choose a backup file first.');
    const backup=JSON.parse(await pendingRestoreFile.text());
    if(backup.format!=='plutus-encrypted-backup'||backup.version!==1||!backup.data)throw new Error('This is not a supported Plutus backup.');
    const pass=$('#restore-passphrase').value;if(!pass)throw new Error('Enter the backup passphrase.');
    const key=await deriveBackupKey(pass,b64ToBytes(backup.kdf.salt));
    const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:b64ToBytes(backup.cipher.iv)},key,b64ToBytes(backup.data));
    const restored=JSON.parse(dec.decode(plain));
    if(!restored||!Array.isArray(restored.members)||!Array.isArray(restored.investments)||!restored.settings)throw new Error('The backup does not contain a valid Plutus workspace.');
    if(sessionKey){state=restored;ensureSchema();await encryptState();}else{activeWorkspaceId=isDesktop()?newWorkspaceId():null;await createVault(firstRunDeviceKey,restored,workspaceMetadata(restored));ensureSchema();}
    activeUserId=(state.users.find(x=>x.role==='Owner')||state.users[0]).id;pendingRestoreFile=null;$('#modal').close();$('#lock-screen').classList.add('hidden');$('#app').classList.remove('hidden');setView('dashboard');notify('Encrypted backup restored');
  }catch(problem){error.textContent=problem.name==='OperationError'?'The passphrase is incorrect or this backup is damaged.':problem.message;}
}
function showLoading(){ $('#app').classList.add('hidden');$('#lock-screen').classList.remove('hidden');$('#workspace-choice').classList.add('hidden');$('#personal-setup').classList.add('hidden');$('#unlock-actions').classList.add('hidden');$('#lock-title').textContent=isDesktop()?'Opening Plutus Desktop':'Opening Plutus';$('#lock-copy').textContent='Opening the encrypted workspace stored on this device.';$('#lock-error').textContent=''; }
function showFirstRun(){
  $('#lock-title').textContent=isDesktop()?'Welcome to Plutus Desktop':'Choose a workspace';
  $('#lock-copy').textContent=isDesktop()?'Create a local account or continue with an encrypted workspace saved on this computer.':'Use your own financial data or open a separate sample workspace.';
  $('#create-personal').textContent=isDesktop()?'Create a new local account':'Use Plutus with my own data';
  $('#open-demo').classList.toggle('hidden',isDesktop());
  const directory=$('#existing-workspaces');
  directory.innerHTML=isDesktop()?workspaceDirectory.map(workspace=>`<button class="workspace-account" type="button" data-open-workspace="${esc(workspace.id)}"><span class="workspace-account-mark">${esc((workspace.name||'P')[0].toUpperCase())}</span><span class="workspace-account-copy"><strong>${esc(workspace.name)}</strong><small>${esc(workspace.ownerName)} · Saved on this computer</small></span></button>`).join(''):'';
  directory.classList.toggle('hidden',!isDesktop()||!workspaceDirectory.length);
  $('#workspace-choice').classList.remove('hidden');
  $('#lock-footnote').textContent=isDesktop()?'No cloud account is required. Each account is encrypted and remains on this computer.':'No account is required. Both choices stay on this device, and you can choose again from Privacy & data.';
}
function setFirstRunBusy(busy,label='Opening workspace…'){
  $$('#workspace-choice button, #personal-setup button').forEach(button=>button.disabled=busy);
  $('#workspace-choice').setAttribute('aria-busy',String(busy));
  if(busy)$('#lock-error').textContent=label;
  else if($('#lock-error').textContent===label)$('#lock-error').textContent='';
}
async function finishFirstRun(initialState,message,metadata=null){
  const busyLabel=initialState.settings.demo?'Opening demo workspace…':'Creating private workspace…';
  setFirstRunBusy(true,busyLabel);
  try{
    await createVault(firstRunDeviceKey,initialState,metadata);ensureSchema();
    activeUserId=(state.users.find(x=>x.role==='Owner')||state.users[0]).id;
    $('#lock-screen').classList.add('hidden');$('#app').classList.remove('hidden');setView(state.settings.demo?'dashboard':'investments');notify(message);
    armAutoLock();
  }catch(error){setFirstRunBusy(false,busyLabel);$('#lock-error').textContent=isDesktop()?'Plutus Desktop could not create this local workspace. Check that Windows Credential Manager is available, then try again.':'Plutus could not create this encrypted workspace. Please try again.';console.error(error);}
}
$('#nav').addEventListener('click',e=>{const item=e.target.closest('[data-view]');if(item)setView(item.dataset.view);});
$('.side-bottom').addEventListener('click',e=>{const item=e.target.closest('[data-view]');if(item)setView(item.dataset.view);});
$('#quick-add').addEventListener('click',()=>openModal(({expenses:'expense',family:'member',goals:'goal',investments:'investment'})[currentView]||'investment'));
$('#account-switcher').addEventListener('click',openAccountSwitcher);
$('#modal').addEventListener('click',e=>{if(e.target===$('#modal'))$('#modal').close();});
async function startPlutus(){
  showLoading();
  try{
    if(!window.crypto?.subtle)throw new Error('Secure browser features are unavailable.');
    if(isDesktop())workspaceDirectory=await nativeInvoke('vault_list');
    if(isDesktop()&&!activeWorkspaceId&&localStorage.getItem(VAULT_KEY)){
      await migrateBrowserVaultToDesktop(localStorage.getItem(VAULT_KEY));
      workspaceDirectory=await nativeInvoke('vault_list');
    }
    if(isDesktop()&&!activeWorkspaceId){firstRunDeviceKey=null;showFirstRun();return;}
    let serializedVault=isDesktop()?await nativeInvoke('vault_load',{workspaceId:activeWorkspaceId}):localStorage.getItem(VAULT_KEY);
    if(!serializedVault){firstRunDeviceKey=isDesktop()?null:await deviceKey();showFirstRun();return;}
    try{await openVault(isDesktop()?null:await deviceKey(),serializedVault);}
    catch(error){
      if(!isDesktop()||!['OperationError','SyntaxError'].includes(error.name))throw error;
      const previous=await nativeInvoke('vault_restore_previous',{workspaceId:activeWorkspaceId});
      if(!previous)throw error;
      await openVault(null,previous);notify('Recovered the last healthy workspace revision');
    }
    ensureSchema();
    activeUserId=(state.users.find(x=>x.role==='Owner')||state.users[0]).id;
    $('#lock-screen').classList.add('hidden');$('#app').classList.remove('hidden');setView('dashboard');
    armAutoLock();
  }catch(error){$('#lock-error').textContent='Plutus could not open this encrypted workspace. Restore a backup or reset this device data to start fresh.';console.error(error);}
}

$('#create-personal').addEventListener('click',()=>{$('#workspace-choice').classList.add('hidden');$('#personal-setup').classList.remove('hidden');$('#lock-title').textContent='Create your private workspace';$('#lock-copy').textContent='Start empty, then add holdings manually or import your portfolio.';$('#setup-name').focus();});
$('#cancel-personal').addEventListener('click',()=>{$('#personal-setup').classList.add('hidden');showFirstRun();});
$('#workspace-choice').addEventListener('click',event=>{const target=event.target.closest('[data-open-workspace]');if(target){activeWorkspaceId=target.dataset.openWorkspace;startPlutus();}});
$('#open-demo').addEventListener('click',()=>{if(!isDesktop())finishFirstRun(demoState(),'Demo workspace ready');});
$('#restore-first-run').addEventListener('click',chooseBackupForRestore);
$('#restore-locked').addEventListener('click',chooseBackupForRestore);
$('#unlock-workspace').addEventListener('click',startPlutus);
$('#personal-setup').addEventListener('submit',e=>{e.preventDefault();const name=$('#setup-name').value.trim(),familyName=$('#setup-household').value.trim();if(!name||!familyName)return;activeWorkspaceId=isDesktop()?newWorkspaceId():null;finishFirstRun(personalState({name,familyName,income:+$('#setup-income').value}),isDesktop()?'Local account created':'Private workspace created',{name:familyName,ownerName:name});});

startPlutus();

['pointerdown','keydown','touchstart'].forEach(event=>document.addEventListener(event,()=>{if(sessionKey)armAutoLock();},{passive:true}));
window.addEventListener('beforeunload',()=>{clearTimeout(inactivityTimer);sessionKey=null;sessionMasterBytes=null;});
