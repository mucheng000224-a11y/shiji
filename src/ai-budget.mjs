export function parseAIBudget(value=5){
 if(typeof value==='string'&&value.trim()==='unlimited')return 'unlimited';
 const budget=typeof value==='number'?value:typeof value==='string'&&value.trim()?Number(value):NaN;
 if(!Number.isFinite(budget)||budget<=0)throw new Error('Invalid AI_BUDGET_CNY: use a positive finite number or "unlimited"');
 return budget;
}
