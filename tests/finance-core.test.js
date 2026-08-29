'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {calculateTotals,slabTax,taxCalculation,retirementProjection,decisionResult,parseCsv,xirr,portfolioMetrics,canEditRole,canEditRecordForUser,formatFinancialResponse} = require('../finance-core.js');

const closeTo = (actual, expected, tolerance = .01) => assert.ok(Math.abs(actual-expected)<=tolerance, `expected ${actual} to be within ${tolerance} of ${expected}`);
const taxProfile = overrides => ({ageGroup:'Under 60',salary:0,otherIncome:0,basicDA:0,hraReceived:0,rentPaid:0,metro:false,homeLoanInterest:0,deduction80C:0,nps80CCD1B:0,healthSelf:0,healthParents:0,parentSenior:false,employerNps:0,otherDeductions:0,tds:0,...overrides});

test('totals combine assets, debt, cost and contributions', () => {
  const result=calculateTotals({investments:[{value:100,cost:80,monthly:10},{value:'50',cost:'70',monthly:'5'}],liabilities:[{balance:40}],expenses:[],members:[]},new Date('2026-08-02'));
  assert.deepEqual({assets:result.assets,debt:result.debt,netWorth:result.netWorth,cost:result.cost,gain:result.gain,contributions:result.contributions},{assets:150,debt:40,netWorth:110,cost:150,gain:0,contributions:15});
});

test('totals include monthly and current-month one-time expenses only', () => {
  const data={investments:[],liabilities:[],members:[],expenses:[{amount:100,recurring:'Monthly'},{amount:25,recurring:'One-time',date:'2026-08-01'},{amount:99,recurring:'One-time',date:'2026-07-31'}]};
  assert.equal(calculateTotals(data,new Date('2026-08-15')).expenses,125);
});

test('totals ignore invalid expense dates', () => assert.equal(calculateTotals({expenses:[{amount:100,recurring:'One-time',date:'not-a-date'}]},new Date('2026-08-15')).expenses,0));

test('savings never become negative', () => {
  const result=calculateTotals({members:[{income:100}],expenses:[{amount:150,recurring:'Monthly'}]},new Date('2026-08-15'));
  assert.equal(result.savings,0);assert.equal(result.savingsRate,0);
});

test('empty data produces finite zero totals', () => {
  const result=calculateTotals({});Object.values(result).forEach(value=>assert.ok(Number.isFinite(value)));assert.equal(result.netWorth,0);
});

test('slab tax respects progressive band boundaries', () => {
  const bands=[[100,0],[200,.1],[Infinity,.2]];assert.equal(slabTax(100,bands),0);assert.equal(slabTax(200,bands),10);assert.equal(slabTax(250,bands),20);
});

test('slab tax floors negative income at zero', () => assert.equal(slabTax(-100,[[Infinity,.3]]),0));

test('old-regime 87A rebate removes tax at ₹5 lakh taxable income', () => {
  const result=taxCalculation(taxProfile({salary:550000}));assert.equal(result.oldTaxable,500000);assert.equal(result.oldTax,0);
});

test('new-regime 87A rebate removes tax at ₹12 lakh taxable income', () => {
  const result=taxCalculation(taxProfile({salary:1275000}));assert.equal(result.newTaxable,1200000);assert.equal(result.newTax,0);
});

test('new-regime marginal relief applies immediately above ₹12 lakh', () => {
  const result=taxCalculation(taxProfile({salary:1275010}));assert.equal(result.newTaxable,1200010);assert.equal(result.newTax,10);
});

test('new-regime ₹24 lakh taxable calculation includes cess', () => {
  const result=taxCalculation(taxProfile({salary:2475000}));assert.equal(result.newTaxable,2400000);assert.equal(result.newTax,312000);
});

test('HRA exemption uses the least eligible metro amount', () => {
  assert.equal(taxCalculation(taxProfile({salary:1200000,basicDA:600000,hraReceived:300000,rentPaid:360000,metro:true})).hra,300000);
});

test('HRA is zero when rent does not exceed 10% of basic salary', () => {
  assert.equal(taxCalculation(taxProfile({basicDA:600000,hraReceived:300000,rentPaid:50000,metro:true})).hra,0);
});

test('old-regime deductions apply statutory caps', () => {
  const result=taxCalculation(taxProfile({deduction80C:300000,nps80CCD1B:90000,healthSelf:60000,healthParents:60000,parentSenior:false}));assert.equal(result.oldDeductions,250000);
});

test('senior health-insurance limits allow ₹50,000', () => {
  const result=taxCalculation(taxProfile({ageGroup:'60–79',healthSelf:50000,healthParents:50000,parentSenior:true}));assert.equal(result.oldDeductions,100000);
});

test('self-occupied home-loan interest is capped at ₹2 lakh', () => {
  assert.equal(taxCalculation(taxProfile({salary:1000000,homeLoanInterest:400000})).oldTaxable,750000);
});

test('TDS settlement represents refund or tax payable', () => {
  assert.equal(taxCalculation(taxProfile({salary:550000,tds:25000})).settlement,25000);assert.ok(taxCalculation(taxProfile({salary:2475000,tds:100000})).settlement<0);
});

test('negative tax inputs are safely floored', () => {
  const result=taxCalculation(taxProfile({salary:-1,deduction80C:-1,tds:-1}));assert.equal(result.oldTaxable,0);assert.equal(result.oldDeductions,0);assert.equal(result.tds,0);
});

test('retirement projection supports a zero return without NaN', () => {
  const result=retirementProjection({currentAge:40,retirementAge:50,monthlyNeed:0,inflation:0,returnRate:0},{assets:100000,contributions:1000});assert.equal(result.corpus,220000);assert.equal(result.coverage,100);assert.ok(Number.isFinite(result.required));
});

test('retirement projection compounds current assets', () => {
  const result=retirementProjection({currentAge:40,retirementAge:41,monthlyNeed:0,inflation:0,returnRate:12},{assets:100000,contributions:0});closeTo(result.corpus,100000*Math.pow(1.01,12));
});

test('retirement need grows with inflation and uses a 4% target', () => {
  const result=retirementProjection({currentAge:40,retirementAge:50,monthlyNeed:100000,inflation:6,returnRate:0},{assets:0,contributions:0});closeTo(result.needAtRetirement,100000*Math.pow(1.06,10));closeTo(result.target,result.needAtRetirement*300);
});

test('retirement horizon floors at one year', () => assert.equal(retirementProjection({currentAge:60,retirementAge:55,monthlyNeed:0,returnRate:0,inflation:0},{assets:0,contributions:0}).years,1));

test('fully funded retirement needs no additional contribution', () => {
  const result=retirementProjection({currentAge:40,retirementAge:50,monthlyNeed:1000,inflation:0,returnRate:0},{assets:4000000,contributions:0});assert.equal(result.required,0);assert.equal(result.coverage,100);
});

test('zero-interest home decision calculates a finite EMI', () => {
  const result=decisionResult({homePrice:1200000,downPayment:0,loanRate:0,tenureYears:10,monthlyRent:0,expectedReturn:0},'Home purchase');assert.equal(result.emi,10000);assert.ok(Number.isFinite(result.difference));
});

test('down payment above price never creates negative principal', () => assert.equal(decisionResult({homePrice:1000000,downPayment:1500000,loanRate:8,tenureYears:10,monthlyRent:0,expectedReturn:0},'Home purchase').emi,0));

test('loan-prepayment comparison favors the higher rate', () => {
  assert.match(decisionResult({remainingYears:10,prepayAmount:100000,loanRate:8,expectedReturn:12},'Loan prepayment').verdict,/Investing/);assert.match(decisionResult({remainingYears:10,prepayAmount:100000,loanRate:12,expectedReturn:8},'Loan prepayment').verdict,/Prepayment/);
});

test('CSV parser handles ordinary rows', () => assert.deepEqual(parseCsv('a,b\n1,2'),[['a','b'],['1','2']]));

test('CSV parser preserves quoted commas and escaped quotes', () => assert.deepEqual(parseCsv('name,note\r\n"Fund, Growth","A ""quoted"" value"'),[['name','note'],['Fund, Growth','A "quoted" value']]));

test('CSV parser ignores blank lines and supports a final newline', () => assert.deepEqual(parseCsv('a,b\r\n\r\n1,2\r\n'),[['a','b'],['1','2']]));

test('CSV parser returns no rows for empty input', () => assert.deepEqual(parseCsv(''),[]));

test('XIRR calculates a money-weighted annual return from dated cash flows', () => {
  closeTo(xirr([{date:'2025-01-01',amount:-100000},{date:'2026-01-01',amount:110000}]),10,.05);
});

test('XIRR requires both invested and returned cash flows', () => {
  assert.equal(xirr([{date:'2025-01-01',amount:-100},{date:'2026-01-01',amount:-50}]),null);
});

test('portfolio metrics calculate returns and concentration warnings', () => {
  const result=portfolioMetrics([{name:'Index fund',type:'Mutual funds',institution:'Fund house',value:120,cost:100},{name:'Gold',type:'Gold',value:20,cost:20}],[],new Date('2026-01-01'));
  closeTo(result.absoluteReturn,16.666,.01);assert.equal(result.gain,20);assert.ok(result.warnings.some(x=>/Mutual funds/.test(x)));
});

test('only editing roles can mutate records', () => {
  ['Owner','Partner','Member','Contributor'].forEach(role=>assert.equal(canEditRole(role),true));['View only','Financial adviser','Emergency access',undefined].forEach(role=>assert.equal(canEditRole(role),false));
});

test('owners and partners can edit any member record', () => {
  assert.equal(canEditRecordForUser({role:'Owner',memberId:'a'},'b'),true);assert.equal(canEditRecordForUser({role:'Partner',memberId:'a'},'b'),true);
});

test('contributors and members can edit only their own records', () => {
  assert.equal(canEditRecordForUser({role:'Contributor',memberId:'a'},'a'),true);assert.equal(canEditRecordForUser({role:'Contributor',memberId:'a'},'b'),false);assert.equal(canEditRecordForUser({role:'Member',memberId:'a'},'a'),true);
});

test('read-only roles cannot edit even their own records', () => {
  assert.equal(canEditRecordForUser({role:'View only',memberId:'a'},'a'),false);assert.equal(canEditRecordForUser(null,'a'),false);
});

test('assistant responses preserve the four financial evidence sections', () => {
  const answer=formatFinancialResponse({recorded:'Ledger value',calculated:'Projection',assumptions:'Six months',guidance:'Review it'});
  ['Recorded facts','Calculated projection','Assumptions','General guidance'].forEach(label=>assert.match(answer,new RegExp(label)));
});
