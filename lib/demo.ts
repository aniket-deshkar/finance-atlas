import {importLedger, monthShift, today, type Ledger} from "./ledger.ts";

/** Fictional records only. Values are in rupees in the import format. */
export function demoLedger(): Ledger {
  const day = today(), month = day.slice(0,7);
  const transactions = Array.from({length:6}, (_, index) => {
    const date = monthShift(month,index-5) + "-01";
    return [
      {id:`salary-${index}`,type:"income",date,accountId:"bank",amount:95000,category:"Paycheck",note:"Monthly salary"},
      {id:`living-${index}`,type:"expense",date,accountId:"bank",amount:38000 + index * 650,category:"Food",note:"Living expenses"},
      {id:`travel-${index}`,type:"expense",date,accountId:"card",amount:4200,category:"Other Expenses",note:"Trip planning",collection:"travel"}
    ];
  }).flat();
  return importLedger({state:{app:"Finance Atlas",version:1,
    accounts:[{id:"bank",name:"Everyday account",type:"bank",opening:85000,openingDate:"2020-01-01"},
      {id:"card",name:"Travel card",type:"credit",opening:0,openingDate:"2020-01-01",limit:200000}],
    transactions,loans:[],categories:{expense:["Food","Utilities","Debt","Money Given","Subscriptions","Insurance","Clothing","Other Expenses"],income:["Paycheck","Other"]},
    settings:{emiBudget:0},budgets:{},goals:[{id:"travel",name:"International trip",saved:60000,target:180000}]}});
}
