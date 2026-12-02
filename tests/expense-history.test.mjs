import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import * as history from '../expense-history.mjs';
import * as ledger from '../ledger.mjs';

const { statementMonths, expenseStatement, statementFilename, readExpenseHistory } = history;
const now = new Date(2026,11,2,12);
const sample = (date, title='Lunch') => ({date,title,amount:12345,category:'Dining',payer:'a',participants:['a','b']});

test('statements use full calendar months, including a previous year rollover',()=>{
  assert.deepEqual(statementMonths(1,now),['2026-11']);
  assert.deepEqual(statementMonths(6,now),['2026-06','2026-07','2026-08','2026-09','2026-10','2026-11']);
  assert.deepEqual(statementMonths(12,now),['2025-12','2026-01','2026-02','2026-03','2026-04','2026-05','2026-06','2026-07','2026-08','2026-09','2026-10','2026-11']);
  assert.deepEqual(statementMonths(1,new Date(2027,0,1)),['2026-12']);
  assert.throws(()=>statementMonths(100,now));
});

test('history sorts by date and retains same-day order; failed periods do not return partial results',async()=>{
  const a=sample('2026-10-01','Older'), b=sample('2026-11-02','First'), c=sample('2026-11-02','Second');
  assert.deepEqual(await readExpenseHistory(['2026-10','2026-11'],async month=>month==='2026-10'?[a]:[b,c]),[c,b,a]);
  await assert.rejects(readExpenseHistory(['2026-10','2026-11'],async month=>{
    if(month==='2026-11')throw new Error('Network failure');
    return [a];
  }),/Network failure/);
});

test('CSV quotes multiline text, neutralizes formulas, and preserves exact decimal amounts',()=>{
  const row=sample('2026-11-02','  =SUM(1,2)');
  const csv=expenseStatement([row,sample('2026-11-01','Tea, "milk"\nplus sugar')],'@Group',id=>({a:'Ali',b:'Noor'}[id]));
  assert.ok(csv.startsWith('\uFEFF"Group","Date"'));
  assert.ok(csv.includes(`"'@Group","2026-11-02","'  =SUM(1,2)","Dining","Ali","Ali; Noor",123.45\r\n`));
  assert.ok(csv.includes('"Tea, ""milk""\nplus sugar"'));
  assert.equal(statementFilename('Flat / Home',statementMonths(6,now)),'splitgrove-flat-home-expenses-2026-06_to_2026-11.csv');
});

const appSource = (await readFile(new URL('../app.mjs',import.meta.url),'utf8'))
  .replace(/^import \{[^\n]+\} from '[^']+';\n/gm,'').replace('export async function activateLedger','async function activateLedger');

function node(tag) {
  return {
    tag, children:[], listeners:{}, dataset:{}, hidden:false, value:'',
    append(...children) { this.children.push(...children.flatMap(x=>x?.tag==='fragment'?x.children:[x])); },
    replaceChildren(...children) { this.children=[]; this.append(...children); },
    addEventListener(type,cb) { this.listeners[type]=cb; },
    setAttribute(){},removeAttribute(){},focus(){},remove(){},click(){}
  };
}

async function load(initialView = '#overview') {
  const nodes=new Map(), calls=[], listeners={}, downloads=[];
  const $=id=>{if(!nodes.has(id))nodes.set(id,node(id));return nodes.get(id);};
  $('history-period').value='month';
  const location={hash:initialView};
  const DateMock=class extends Date { constructor(...args){super(...(args.length?args:[now.valueOf()]));} };
  const body=node('body');
  body.append=link=>{link.click=()=>downloads.push({href:link.href,name:link.download});};
  const globals={...history,...ledger,window:{addEventListener:(name,cb)=>listeners[name]=cb},location,
    document:{body,getElementById:$,querySelector:$,querySelectorAll:()=>[],createElement:node,
      createDocumentFragment:()=>node('fragment'),createElementNS:(_ns,tag)=>node(tag)},
    Date:DateMock,Intl,Option:class{},setTimeout:()=>0,clearTimeout:()=>{},Blob,
    URL:{createObjectURL:blob=>blob,revokeObjectURL:()=>{}}
  };
  const activate=runInNewContext(appSource+'\nactivateLedger',globals);
  const expenses = Array.from({length:10},(_,i)=>sample('2026-12-'+String(i+1).padStart(2,'0'),'December '+(i+1)));
  const older = Array.from({length:30},(_,i)=>sample('2026-11-'+String(i+1).padStart(2,'0'),'November '+(i+1)));
  const people=[{id:'a',name:'Ali',initials:'AL'},{id:'b',name:'Noor',initials:'NO'}];
  const rpc=async (_,input)=>{
    const {p_action,p_data}=input;
    calls.push(input);
    if (p_action==='groups') return {data:{viewer:'a',username:'Ali',groups:[{id:'group-a',name:'Shared home',owner:true},{id:'group-b',name:'Other home',owner:true}]}};
    if (p_data.group_id==='group-b') return {data:{members:people,expenses:[],settlements:[]}};
    if (p_data.month==='2026-10') return {error:{code:'test_network_failure'}};
    return {data:{members:people,expenses:p_data.month==='2026-12'?expenses:p_data.month==='2026-11'?older:[],settlements:[]}};
  };
  await activate({rpc});
  return {$,calls,downloads,go(hash){location.hash=hash;listeners.hashchange({});},
    change(id,value){$(id).value=value;$(id).listeners.change({target:$(id)});},
    click(id){$(id).listeners.click();}};
}

test('Overview caps the selected month at eight; Expenses shows the full month and downloads all selected rows',async()=>{
  const app=await load();
  assert.equal(app.$('expense-list').children.length,8);
  assert.equal(app.$('activity-count').textContent,'8 of 10');
  assert.equal(app.$('expenses').hidden,true);
  app.go('#expenses');
  assert.equal(app.$('ledger-details').hidden,true);
  assert.equal(app.$('history-list').children.length,10);
  app.change('history-period','1');
  assert.equal(app.$('download-statement').disabled,true);
  await setImmediate();
  assert.equal(app.$('history-list').children.length,25);
  assert.match(app.$('history-summary').textContent,/Showing 25 of 30 expenses/);
  app.click('download-statement');
  const download=app.downloads[0];
  assert.equal(download.name,'splitgrove-shared-home-expenses-2026-11.csv');
  const csv=await download.href.text();
  assert.match(csv,/November 30[\s\S]*November 1"/);
  assert.equal(csv.trim().split('\r\n').length,31);
  app.click('more-expenses');
  assert.equal(app.$('history-list').children.length,30);
  app.go('#overview');
  assert.equal(app.$('ledger-details').hidden,false);
});

test('a download is not offered for an incomplete period or when switching groups',async()=>{
  const app=await load('#expenses');
  app.change('history-period','6');
  await setImmediate();
  assert.equal(app.$('download-statement').disabled,true);
  assert.equal(app.$('retry-history').hidden,false);
  app.change('history-period','1');
  await setImmediate();
  assert.equal(app.$('download-statement').disabled,false);
  app.change('group','group-b');
  app.click('download-statement');
  await setImmediate();
  assert.equal(app.downloads.length,0);
  assert.equal(app.$('download-statement').disabled,true);
  assert.match(app.$('history-summary').textContent,/No expenses/);
});
