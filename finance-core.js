(function initPlutusCore(root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PlutusCore = api;
}(typeof globalThis !== 'undefined' ? globalThis : this, () => {
  'use strict';

  const number = value => Number.isFinite(Number(value)) ? Number(value) : 0;
  const nonNegative = value => Math.max(0, number(value));

  function calculateTotals(data, asOf = new Date()) {
    const investments = Array.isArray(data?.investments) ? data.investments : [];
    const liabilities = Array.isArray(data?.liabilities) ? data.liabilities : [];
    const expensesList = Array.isArray(data?.expenses) ? data.expenses : [];
    const members = Array.isArray(data?.members) ? data.members : [];
    const now = asOf instanceof Date ? asOf : new Date(asOf);
    const assets = investments.reduce((sum, item) => sum + number(item.value), 0);
    const debt = liabilities.reduce((sum, item) => sum + number(item.balance), 0);
    const cost = investments.reduce((sum, item) => sum + number(item.cost), 0);
    const recurring = expensesList.filter(item => item.recurring === 'Monthly').reduce((sum, item) => sum + number(item.amount), 0);
    const oneTimeThisMonth = expensesList.filter(item => {
      if (item.recurring !== 'One-time' || !item.date) return false;
      const date = new Date(`${item.date}T00:00:00`);
      return !Number.isNaN(date.getTime()) && date.getMonth() === now.getMonth() && date.getFullYear() === now.getFullYear();
    }).reduce((sum, item) => sum + number(item.amount), 0);
    const expenses = recurring + oneTimeThisMonth;
    const income = members.reduce((sum, item) => sum + number(item.income), 0);
    const contributions = investments.reduce((sum, item) => sum + number(item.monthly), 0);
    const savings = Math.max(0, income - expenses);
    return {assets, debt, netWorth:assets-debt, cost, gain:assets-cost, expenses, income, contributions, savings, savingsRate:income ? savings/income*100 : 0};
  }

  function slabTax(income, bands) {
    let tax = 0;
    let lower = 0;
    const taxable = nonNegative(income);
    for (const [upper, rate] of bands) {
      if (taxable <= lower) break;
      tax += (Math.min(taxable, upper) - lower) * rate;
      lower = upper;
    }
    return Math.max(0, tax);
  }

  function taxCalculation(profile = {}) {
    const salary = nonNegative(profile.salary);
    const other = nonNegative(profile.otherIncome);
    const basic = nonNegative(profile.basicDA);
    const hra = Math.max(0, Math.min(nonNegative(profile.hraReceived), Math.max(0, nonNegative(profile.rentPaid)-basic*.1), basic*(profile.metro ? .5 : .4)));
    const healthSelfLimit = profile.ageGroup === '60–79' || profile.ageGroup === '80+' ? 50000 : 25000;
    const oldDeductions = Math.min(150000,nonNegative(profile.deduction80C))+Math.min(50000,nonNegative(profile.nps80CCD1B))+Math.min(healthSelfLimit,nonNegative(profile.healthSelf))+Math.min(profile.parentSenior?50000:25000,nonNegative(profile.healthParents))+nonNegative(profile.employerNps)+nonNegative(profile.otherDeductions);
    const oldTaxable = Math.max(0,salary+other-Math.min(50000,salary)-hra-Math.min(200000,nonNegative(profile.homeLoanInterest))-oldDeductions);
    const newTaxable = Math.max(0,salary+other-Math.min(75000,salary)-nonNegative(profile.employerNps));
    const oldBands = profile.ageGroup === '80+' ? [[500000,0],[1000000,.2],[Infinity,.3]] : profile.ageGroup === '60–79' ? [[300000,0],[500000,.05],[1000000,.2],[Infinity,.3]] : [[250000,0],[500000,.05],[1000000,.2],[Infinity,.3]];
    const newBands = [[400000,0],[800000,.05],[1200000,.1],[1600000,.15],[2000000,.2],[2400000,.25],[Infinity,.3]];
    const oldBase = slabTax(oldTaxable,oldBands);
    const newBase = slabTax(newTaxable,newBands);
    const oldRebate = oldTaxable<=500000 ? Math.min(12500,oldBase) : 0;
    const newRebate = newTaxable<=1200000 ? Math.min(60000,newBase) : 0;
    const newAfterRelief = newTaxable<=1200000 ? Math.max(0,newBase-newRebate) : Math.min(newBase,Math.max(0,newTaxable-1200000));
    const oldTax = Math.round(Math.max(0,oldBase-oldRebate)*1.04/10)*10;
    const newTax = Math.round(newAfterRelief*1.04/10)*10;
    const recommended = oldTax<=newTax ? 'Old regime' : 'New regime';
    const bestTax = Math.min(oldTax,newTax);
    const tds = nonNegative(profile.tds);
    return {hra,oldDeductions,oldTaxable,newTaxable,oldTax,newTax,recommended,bestTax,saving:Math.abs(oldTax-newTax),settlement:tds-bestTax,tds};
  }

  function retirementProjection(planner, finances) {
    const currentAge = number(planner?.currentAge);
    const retirementAge = number(planner?.retirementAge);
    const years = Math.max(1,retirementAge-currentAge);
    const months = years*12;
    const monthlyRate = nonNegative(planner?.returnRate)/100/12;
    const growth = Math.pow(1+monthlyRate,months);
    const annuityFactor = monthlyRate ? (growth-1)/monthlyRate : months;
    const corpus = nonNegative(finances?.assets)*growth+nonNegative(finances?.contributions)*annuityFactor;
    const needAtRetirement = nonNegative(planner?.monthlyNeed)*Math.pow(1+nonNegative(planner?.inflation)/100,years);
    const target = needAtRetirement*12/.04;
    const gap = Math.max(0,target-corpus);
    const required = gap ? gap/annuityFactor : 0;
    const coverage = target ? Math.min(100,corpus/target*100) : 100;
    return {years,corpus,target,needAtRetirement,required,coverage};
  }

  function decisionResult(draft = {}, mode = 'Home purchase') {
    if (mode === 'Loan prepayment') {
      const years=nonNegative(draft.remainingYears),prepay=nonNegative(draft.prepayAmount),loan=prepay*Math.pow(1+nonNegative(draft.loanRate)/100,years),invest=prepay*Math.pow(1+nonNegative(draft.expectedReturn)/100,years);
      return {left:'Estimated loan cost avoided',leftValue:loan,right:'Value if invested',rightValue:invest,verdict:invest>loan?'Investing has the higher expected value':'Prepayment has the higher guaranteed value',difference:Math.abs(invest-loan)};
    }
    const price=nonNegative(draft.homePrice),down=nonNegative(draft.downPayment),principal=Math.max(0,price-down),rate=nonNegative(draft.loanRate)/1200,months=Math.max(1,nonNegative(draft.tenureYears)*12),factor=Math.pow(1+rate,months),emi=rate?principal*rate*factor/(factor-1):principal/months,years=10,homeEquity=price*Math.pow(1.05,years)-Math.max(0,principal-(emi*120)),rentFuture=down*Math.pow(1+nonNegative(draft.expectedReturn)/100,years)+Math.max(0,emi-nonNegative(draft.monthlyRent))*12*years;
    return {left:'Estimated home equity in 10y',leftValue:homeEquity,right:'Invest-and-rent value in 10y',rightValue:rentFuture,verdict:homeEquity>rentFuture?'Buying leads in this simplified scenario':'Renting and investing leads in this simplified scenario',difference:Math.abs(homeEquity-rentFuture),emi};
  }

  function parseCsv(text = '') {
    const rows=[]; let row=[],field='',quoted=false;
    for(let i=0;i<String(text).length;i++) {
      const char=String(text)[i],next=String(text)[i+1];
      if(char==='"'&&quoted&&next==='"'){field+='"';i++;}
      else if(char==='"')quoted=!quoted;
      else if(char===','&&!quoted){row.push(field.trim());field='';}
      else if((char==='\n'||char==='\r')&&!quoted){if(char==='\r'&&next==='\n')i++;row.push(field.trim());if(row.some(Boolean))rows.push(row);row=[];field='';}
      else field+=char;
    }
    row.push(field.trim());if(row.some(Boolean))rows.push(row);
    return rows;
  }

  function canEditRole(role) {
    return ['Owner','Partner','Member','Contributor'].includes(role);
  }

  function canEditRecordForUser(user, memberId) {
    return user?.role==='Owner'||user?.role==='Partner'||(['Member','Contributor'].includes(user?.role)&&user?.memberId===memberId);
  }

  function formatFinancialResponse({recorded='Not available in the authorised vault.',calculated='No calculation was required.',assumptions='No additional assumptions.',guidance='Review the underlying records before making a decision.'}={}) {
    return `Recorded facts\n${recorded}\n\nCalculated projection\n${calculated}\n\nAssumptions\n${assumptions}\n\nGeneral guidance\n${guidance}`;
  }

  return Object.freeze({calculateTotals,slabTax,taxCalculation,retirementProjection,decisionResult,parseCsv,canEditRole,canEditRecordForUser,formatFinancialResponse});
}));
