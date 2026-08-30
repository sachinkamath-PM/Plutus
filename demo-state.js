window.PlutusDemo = {
  createState(uid) {
    const a = uid(), m = uid(), c = uid();
    const today = new Date();
    const iso = (offset = 0) => new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset).toISOString().slice(0, 10);
    return {
      version: 1,
      members: [
        { id: a, name: 'Aarav', role: 'Primary', income: 165000, color: '#0071e3' },
        { id: m, name: 'Mira', role: 'Partner', income: 120000, color: '#ff9f0a' },
        { id: c, name: 'Ishaan', role: 'Dependent', income: 0, color: '#af52de' }
      ],
      investments: [
        { id: uid(), memberId: a, name: 'Index equity funds', type: 'Mutual funds', value: 2850000, cost: 2180000, monthly: 35000 },
        { id: uid(), memberId: m, name: 'Employee provident fund', type: 'Retirement', value: 1780000, cost: 1520000, monthly: 18000 },
        { id: uid(), memberId: a, name: 'Fixed deposits', type: 'Fixed income', value: 900000, cost: 850000, monthly: 0 },
        { id: uid(), memberId: m, name: 'Direct equities', type: 'Stocks', value: 1220000, cost: 1080000, monthly: 12000 },
        { id: uid(), memberId: c, name: 'Education fund', type: 'Goal fund', value: 650000, cost: 570000, monthly: 15000 }
      ],
      expenses: [
        { id: uid(), memberId: a, description: 'Home rent', category: 'Housing', amount: 42000, date: iso(2), recurring: 'Monthly' },
        { id: uid(), memberId: m, description: 'Groceries', category: 'Food', amount: 12500, date: iso(4), recurring: 'Monthly' },
        { id: uid(), memberId: c, description: 'School fees', category: 'Education', amount: 18000, date: iso(6), recurring: 'Monthly' },
        { id: uid(), memberId: a, description: 'Utilities', category: 'Utilities', amount: 6800, date: iso(8), recurring: 'Monthly' },
        { id: uid(), memberId: m, description: 'Family dinner', category: 'Dining', amount: 3200, date: iso(1), recurring: 'One-time' },
        { id: uid(), memberId: a, description: 'Health insurance', category: 'Insurance', amount: 4200, date: iso(12), recurring: 'Monthly' }
      ],
      goals: [
        { id: uid(), name: 'Emergency reserve', type:'Emergency', target:600000, current:390000, targetDate:`${today.getFullYear()+1}-03-31`, monthly:20000, priority:'Essential', ownerId:a },
        { id: uid(), name: 'Family retirement', type:'Retirement', target:45000000, current:4630000, targetDate:`${today.getFullYear()+20}-03-31`, monthly:53000, priority:'Essential', ownerId:a },
        { id: uid(), name: 'Ishaan education', type:'Education', target:8000000, current:650000, targetDate:`${today.getFullYear()+12}-06-01`, monthly:15000, priority:'Important', ownerId:c }
      ],
      liabilities: [
        { id:uid(), memberId:a, name:'Home loan', type:'Home loan', balance:3200000, rate:8.4, emi:31800, endDate:`${today.getFullYear()+14}-08-01` },
        { id:uid(), memberId:m, name:'Credit card', type:'Credit card', balance:28400, rate:36, emi:28400, endDate:iso(0) }
      ],
      budgets: [{category:'Food',limit:25000},{category:'Dining',limit:10000},{category:'Transport',limit:12000}],
      taxProfiles: {
        [a]: {assessmentYear:'2026-27',ageGroup:'Under 60',salary:1980000,otherIncome:45000,basicDA:960000,hraReceived:360000,rentPaid:504000,metro:true,homeLoanInterest:0,deduction80C:150000,nps80CCD1B:50000,healthSelf:25000,healthParents:0,parentSenior:false,employerNps:0,otherDeductions:0,tds:210000,documents:{form16:true,ais:false,form26as:false,bankInterest:false,rentProof:true,deductions:true,capitalGains:true}},
        [m]: {assessmentYear:'2026-27',ageGroup:'Under 60',salary:1440000,otherIncome:28000,basicDA:780000,hraReceived:300000,rentPaid:0,metro:true,homeLoanInterest:0,deduction80C:120000,nps80CCD1B:0,healthSelf:25000,healthParents:0,parentSenior:false,employerNps:0,otherDeductions:0,tds:115000,documents:{form16:true,ais:false,form26as:false,bankInterest:false,rentProof:false,deductions:true,capitalGains:true}}
      },
      reviewQueue: [
        {id:uid(),date:iso(0),description:'UPI · SWIGGY',amount:780,category:'Dining',memberId:m,confidence:72,status:'Review'},
        {id:uid(),date:iso(1),description:'ACH · MUTUAL FUND SIP',amount:35000,category:'Investment transfer',memberId:a,confidence:91,status:'Review'}
      ],
      connections: [
        {id:'aa',name:'Account Aggregator',description:'Banks, deposits and supported investments',status:'Available',kind:'regulated'},
        {id:'cas',name:'Mutual fund CAS',description:'CAMS and KFintech consolidated statements',status:'Import file',kind:'file'},
        {id:'gmail',name:'Gmail statements',description:'Read-only fallback for supported statements',status:'Planned',kind:'oauth'}
      ],
      consents: [],
      decisions: [],
      planner: { currentAge: 38, retirementAge: 58, monthlyNeed: 120000, inflation: 6, returnRate: 10, retirementReturn: 7 },
      settings: { currency: 'INR', familyName: 'Mehta family', demo: true, assistantMode:'Explain' },
      users: [{ id: uid(), memberId: a, name: 'Aarav', role: 'Owner' }],
      chat: []
    };
  },
  createPersonalState(uid, profile = {}) {
    const state = this.createState(uid);
    const memberId = uid();
    const name = String(profile.name || 'Portfolio owner').trim();
    const familyName = String(profile.familyName || `${name}'s household`).trim();
    const income = Math.max(0, Number(profile.income) || 0);
    state.members = [{ id:memberId, name, role:'Primary', income, color:'#0071e3' }];
    state.users = [{ id:uid(), memberId, name, role:'Owner' }];
    state.investments = [];
    state.expenses = [];
    state.goals = [];
    state.liabilities = [];
    state.budgets = [];
    state.reviewQueue = [];
    state.consents = [];
    state.decisions = [];
    state.chat = [];
    state.importBatches = [];
    state.planner = { currentAge:0, retirementAge:60, monthlyNeed:0, inflation:6, returnRate:8, retirementReturn:6 };
    state.decisionDraft = { homePrice:0, downPayment:0, monthlyRent:0, loanRate:0, tenureYears:0, prepayAmount:0, remainingYears:0, expectedReturn:0 };
    state.taxProfiles = {
      [memberId]: {
        assessmentYear:'2026-27', ageGroup:'Under 60', salary:income*12, otherIncome:0,
        basicDA:income*6, hraReceived:0, rentPaid:0, metro:false, homeLoanInterest:0,
        deduction80C:0, nps80CCD1B:0, healthSelf:0, healthParents:0, parentSenior:false,
        employerNps:0, otherDeductions:0, tds:0,
        documents:{form16:false,ais:false,form26as:false,bankInterest:false,rentProof:false,deductions:false,capitalGains:false}
      }
    };
    state.settings = {
      ...state.settings,
      familyName,
      demo:false,
      onboardingComplete:true,
      taxMemberId:memberId,
      createdAt:new Date().toISOString(),
      lastBackupAt:null
    };
    return state;
  }
};
