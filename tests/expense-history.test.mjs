import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setImmediate } from 'node:timers/promises';
import { runInNewContext } from 'node:vm';
import * as history from '../expense-history.mjs';
import * as ledger from '../ledger.mjs';
import { expenseStatementPdf } from '../expense-statement-pdf.mjs';
import * as displayNames from '../display-name.mjs';
import * as platform from '../platform.mjs';

const { statementMonths, expenseStatement, statementFilename, readExpenseHistory } = history;
const now = new Date(2026,11,2,12);
const sample = (date, title='Lunch', payer='a') => ({id:title,date,title,amount:12345,category:'Dining',payer,participants:['a','b']});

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

function pdfFixtureCanvas() {
  return {
    getContext:()=>({scale(){},fillRect(){},fillText(){},measureText:s=>({width:s.length*5})}),
    toBlob:callback=>callback(new Blob([Uint8Array.of(255,216,255,217)],{type:'image/jpeg'}))
  };
}

test('PDF packaging repeats the page structure for long statements',async()=>{
  const rows=Array.from({length:75},(_,i)=>sample('2026-11-01','Expense '+i));
  const pdf=await expenseStatementPdf({rows,groupName:'Shared home',dates:['2026-11'],memberLabel:id=>id},pdfFixtureCanvas);
  assert.equal(pdf.type,'application/pdf');
  const text=await pdf.text();
  assert.ok(text.startsWith('%PDF-1.4'));
  const count=Number(text.match(/\/Type \/Pages \/Count (\d+)/)[1]);
  assert.ok(count>=3);
  assert.equal([...text.matchAll(/\/Filter \/DCTDecode/g)].length,count);
  assert.match(text,/startxref\n\d+\n%%EOF/);
});

const appSource = (await readFile(new URL('../app.mjs',import.meta.url),'utf8'))
  .replace(/^import \{[^\n]+\} from '[^']+';\n/gm,'').replace('export async function activateLedger','async function activateLedger');

function node(tag) {
  return {
    tag, children:[], listeners:{}, dataset:{}, hidden:false, value:'',
    append(...children) { this.children.push(...children.flatMap(x=>x?.tag==='fragment'?x.children:[x])); },
    replaceChildren(...children) { this.children=[]; this.append(...children); },
    addEventListener(type,cb) { this.listeners[type]=cb; },
    setAttribute(){},removeAttribute(){},focus(){},remove(){},click(){},reset(){},showModal(){this.open=true;},close(){this.open=false;}
  };
}

async function load(initialView = '#overview', noGroups = false, feedbackFailure = false, membership = {}) {
  const nodes=new Map(), calls=[], listeners={}, downloads=[], exported=[];
  const $=id=>{if(!nodes.has(id))nodes.set(id,node(id));return nodes.get(id);};
  const buttons=Object.entries({'leave-group':'leave','mobile-leave':'leave','join-group-test':'join','add-expense-test':'expense','edit-display-name':'profile','mobile-display-name':'profile'}).map(([id,action])=>{
    const button=$(id);button.dataset.open=action;return button;
  });
  $('history-period').value='month';
  const location={hash:initialView};
  const DateMock=class extends Date { constructor(...args){super(...(args.length?args:[now.valueOf()]));} };
  const body=node('body');
  body.append=link=>{link.click=()=>downloads.push({href:link.href,name:link.download});};
  const globals={...history,...ledger,...displayNames,...platform,window:{addEventListener:(name,cb)=>listeners[name]=cb},location,
    document:{body,getElementById:$,querySelector:$,querySelectorAll:selector=>selector==='[data-open]'?buttons:[],createElement:node,createTextNode:text=>text,
      createDocumentFragment:()=>node('fragment'),createElementNS:(_ns,tag)=>node(tag)},
    Date:DateMock,Intl,Option:class{constructor(label,value){Object.assign(this,{label,value});}},setTimeout:()=>0,clearTimeout:()=>{},Blob,
    sessionStorage:{removeItem(){}},
    URL:{createObjectURL:blob=>blob,revokeObjectURL:()=>{}}
  };
  globals.expenseStatementPdf=args=>{
    exported.push(args);
    return expenseStatementPdf(args,pdfFixtureCanvas);
  };
  const activate=runInNewContext(appSource+'\nactivateLedger',globals);
  let expenses = Array.from({length:10},(_,i)=>sample('2026-12-'+String(i+1).padStart(2,'0'),'December '+(i+1),i===9?'b':'a'));
  const older = Array.from({length:30},(_,i)=>sample('2026-11-'+String(i+1).padStart(2,'0'),'November '+(i+1)));
  const people=membership.people??[{id:'a',name:'Ali',initials:'AL'},{id:'b',name:'Noor',initials:'NO'}];
  let displayName=membership.needsName?null:'Ali';
  let availableGroups=noGroups?[]:[{id:'group-a',name:'Shared home',owner:true},{id:'group-b',name:'Other home',owner:false}];
  if (membership.member) availableGroups[0].owner=false;
  const rpc=async (endpoint,input)=>{
    const {p_action,p_data}=input;
    calls.push({...input,endpoint});
    if(endpoint==='splitgrove_submit_feedback') return feedbackFailure
      ? {error:{code:'P0001',message:'Feedback rate limit reached.'}}
      : {data:{reference:'SG-0123456789ABCDEF'}};
    if (endpoint==='splitgrove_expense_change') {
      expenses=p_action==='remove' ? expenses.filter(row=>row.id!==p_data.id)
        : expenses.map(row=>row.id===p_data.id ? {...row,...p_data} : row);
      return {data:{id:p_data.id}};
    }
    if (p_action==='groups') return {data:{viewer:'a',display_name:displayName,groups:[...availableGroups]}};
    if (p_action==='set_display_name') {
      displayName=p_data.display_name;
      return {data:{display_name:displayName,initials:'AS'}};
    }
    if (p_action==='leave') {availableGroups=availableGroups.filter(g=>g.id!==p_data.group_id);return {data:{group_id:p_data.group_id}};}
    if (p_action==='join') {availableGroups.push({id:'group-a',name:'Shared home',owner:false});return {data:{group_id:'group-a',rejoined:true}};}
    if (p_data.group_id==='group-b') return {data:{members:people,expenses:[],settlements:[]}};
    if (p_data.month==='2026-10') return {error:{code:'test_network_failure'}};
    return {data:{members:people,history_start:membership.earliest,expenses:p_data.month==='2026-12'?expenses:p_data.month==='2026-11'?older:p_data.month===membership.earliest?[sample(membership.earliest+'-01','Early rent')]:[],settlements:[]}};
  };
  globals.FormData=class {constructor(target){return target.data;}};
  await activate({rpc});
  return {$,calls,downloads,exported,go(hash){location.hash=hash;listeners.hashchange({});},
    change(id,value){$(id).value=value;$(id).listeners.change({target:$(id)});},
    click(id){return $(id).listeners.click();},
    submit(data,id='entry-form'){return $(id).listeners.submit({preventDefault(){},target:{data:{get:id=>data[id],getAll:id=>data[id]??[]}}});}};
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
  await app.click('download-statement');
  const download=app.downloads[0];
  assert.equal(download.name,'splitgrove-shared-home-expenses-2026-11.pdf');
  assert.equal(download.href.type,'application/pdf');
  assert.equal(app.exported[0].rows.length,30);
  assert.equal(app.exported[0].rows[0].title,'November 30');
  assert.equal(app.exported[0].rows.at(-1).title,'November 1');
  app.click('more-expenses');
  assert.equal(app.$('history-list').children.length,30);
  app.go('#overview');
  assert.equal(app.$('ledger-details').hidden,false);
});

test('Settlements has its own route and does not show on Overview or Expenses',async()=>{
  const app=await load();
  assert.equal(app.$('settlements').hidden,true);
  app.go('#settlements');
  assert.equal(app.$('settlements').hidden,false);
  assert.equal(app.$('expenses').hidden,true);
  assert.equal(app.$('month-summary').hidden,true);
  assert.equal(app.$('ledger-details').hidden,true);
  app.change('settlement-month','2026-11');
  await setImmediate();
  assert.equal(app.calls.at(-1).p_data.month,'2026-11');
  app.go('#expenses');
  assert.equal(app.$('settlements').hidden,true);
});

test('Balances shows only member balances; Overview still shows all three summary areas',async()=>{
  const app=await load('#balances');
  assert.equal(app.$('balances').hidden,false);
  for(const id of ['expenses','settlements','month-summary','ledger-details']) assert.equal(app.$(id).hidden,true,id);
  const values = id => app.$(id).children.map(row=>row.children[2].textContent);
  assert.deepEqual(values('balances-page-list'),values('balance-list'));
  const december=values('balances-page-list');
  app.change('balances-month','2026-11');
  await setImmediate();
  assert.equal(app.calls.at(-1).p_data.month,'2026-11');
  assert.notDeepEqual(values('balances-page-list'),december);
  app.go('#overview');
  assert.equal(app.$('month-summary').hidden,false);
  assert.equal(app.$('ledger-details').hidden,false);
  assert.equal(app.$('balances').hidden,true);
  assert.deepEqual(values('balances-page-list'),values('balance-list'));
  assert.equal(app.$('expense-list').children.length,8);
  const empty=await load('#balances',true);
  assert.equal(empty.$('balances').hidden,true);
  assert.equal(empty.$('workspace-notice').hidden,false);
});

test('phone quick actions respect group state and open the workspace menu',async()=>{
  const app=await load();
  assert.equal(app.$('mobile-add-expense').hidden,false);
  assert.equal(app.$('mobile-dock').dataset.quickAdd,'true');
  assert.equal(app.$('mobile-empty-actions').hidden,true);
  app.click('mobile-menu-open');
  assert.equal(app.$('mobile-menu').open,true);
  assert.equal(app.$('mobile-invite').hidden,false);
  app.change('mobile-group','group-b');
  await setImmediate();
  assert.equal(app.$('mobile-invite').hidden,true);
  app.click('mobile-menu-close');
  assert.equal(app.$('mobile-menu').open,false);
  const empty=await load('#overview',true);
  assert.equal(empty.$('mobile-add-expense').hidden,true);
  assert.equal(empty.$('mobile-workspace-picker').hidden,true);
  assert.equal(empty.$('mobile-empty-actions').hidden,false);
});

test('feedback works with no group, validates the message and displays a reference after saving',async()=>{
  const app=await load('#feedback',true);
  assert.equal(app.$('feedback').hidden,false);
  assert.equal(app.$('workspace-intro').hidden,true);
  assert.equal(app.$('workspace-notice').hidden,true);
  await app.submit({kind:'complaint',subject:'Hi',details:'Too short'},'feedback-form');
  assert.match(app.$('feedback-error').textContent,/5 to 120/);
  assert.equal(app.calls.some(c=>c.endpoint==='splitgrove_submit_feedback'),false);
  await app.submit({kind:'suggestion',subject:'  Add a text label  ',details:'  An explanation of my idea.  '},'feedback-form');
  const call=app.calls.at(-1);
  assert.equal(call.endpoint,'splitgrove_submit_feedback');
  assert.equal(call.p_subject,'Add a text label');
  assert.equal(call.p_details,'An explanation of my idea.');
  assert.equal(app.$('feedback-reference').textContent,'SG-0123456789ABCDEF');
  assert.equal(app.$('feedback-form').hidden,true);
  app.click('feedback-again');
  assert.equal(app.$('feedback-form').hidden,false);
  app.go('#overview');
  assert.equal(app.$('feedback').hidden,true);
  assert.equal(app.$('workspace-notice').hidden,false);
});

test('feedback errors do not clear the message and the form can be used again',async()=>{
  const app=await load('#feedback',false,true);
  app.$('feedback-details').value='A valid complaint to review.';
  await app.submit({kind:'complaint',subject:'A valid title',details:app.$('feedback-details').value},'feedback-form');
  assert.equal(app.$('feedback-details').value,'A valid complaint to review.');
  assert.equal(app.$('feedback-submit').disabled,false);
  assert.match(app.$('feedback-error').textContent,/try again in an hour/);
});

test('the creator gets a prefilled edit form and a separate remove confirmation',async()=>{
  const app=await load('#expenses');
  const [other,own]=app.$('history-list').children;
  assert.equal(other.children.some(el=>el.className==='expense-actions'),false);
  const controls=own.children.find(el=>el.className==='expense-actions');
  controls.children[0].listeners.click();
  assert.equal(app.$('dialog-title').textContent,'Edit expense');
  assert.equal(app.$('fields').children[0].children[0].value,'December 9');
  await app.submit({title:'Updated title',amount:'125.25',share:['a'],date:'2026-12-09',category:'Dining'});
  assert.equal(app.calls.find(x=>x.p_action==='edit').endpoint,'splitgrove_expense_change');
  const updated=app.$('history-list').children[1];
  const actions=updated.children.find(el=>el.className==='expense-actions');
  actions.children[1].listeners.click();
  assert.match(app.$('dialog-title').textContent,/Remove expense/);
  assert.equal(app.calls.some(x=>x.p_action==='remove'),false);
  await app.submit({});
  assert.equal(app.calls.find(x=>x.p_action==='remove').p_data.id,'December 9');
  assert.equal(app.$('history-list').children.length,9);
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

test('a member can cancel or leave from the mobile menu and later rejoin the same history',async()=>{
  const app=await load('#expenses',false,false,{member:true,earliest:'2023-01'});
  assert.equal(app.$('leave-group').hidden,false);
  app.click('mobile-menu-open');
  app.click('mobile-leave');
  assert.equal(app.$('mobile-menu').open,false);
  assert.match(app.$('dialog-title').textContent,/Leave this group/);
  app.click('dialog-cancel');
  assert.equal(app.calls.some(x=>x.p_action==='leave'),false);
  app.click('leave-group');
  await app.submit({});
  const leave=app.calls.find(x=>x.p_action==='leave');
  assert.equal(leave.p_data.group_id,'group-a');
  assert.equal('successor' in leave.p_data,false);
  assert.equal(app.$('group-name').textContent,'Other home');
  assert.equal(app.$('group').children.some(x=>x.value==='group-a'),false);
  assert.match(app.$('history-summary').textContent,/No expenses/);

  app.click('join-group-test');
  await app.submit({invite:'a'.repeat(64)});
  assert.match(app.$('status').textContent,/history is available again/);
  assert.equal(app.$('group-name').textContent,'Shared home');
  assert.ok(app.$('history-month').children.some(x=>x.value==='2023-01'));
  app.change('history-month','2023-01');
  await setImmediate();
  assert.ok(app.$('history-month').children.some(x=>x.value==='2023-02'));
  assert.match(JSON.stringify(app.$('history-list').children),/Early rent/);
});

test('only an active member can take over ownership before the owner leaves',async()=>{
  const people=[{id:'a',name:'Ali',initials:'AL'},{id:'b',name:'Noor',initials:'NO',active:false},{id:'c',name:'Rana',initials:'RA'}];
  const app=await load('#overview',false,false,{people});
  assert.match(app.$('group-info').textContent,/2 members/);
  app.click('add-expense-test');
  assert.deepEqual(app.$('fields').children.at(-1).children.slice(1).map(x=>x.children[0].value),['a','c']);
  app.click('close-dialog');
  app.click('leave-group');
  const successors=app.$('fields').children[1].children[0].children;
  assert.deepEqual(successors.map(x=>x.value),['','c']);
  await app.submit({successor:'b'});
  assert.equal(app.calls.some(x=>x.p_action==='leave'),false);
  await app.submit({successor:'c'});
  assert.equal(app.calls.find(x=>x.p_action==='leave').p_data.successor,'c');

  const solo=await load('#overview',false,false,{people:people.slice(0,2)});
  solo.click('leave-group');
  assert.equal(solo.$('save-entry').hidden,true);
  assert.match(solo.$('fields').children[1].textContent,/only active member/);
});

test('an existing account can add its name on mobile and see it on expenses, balances and PDFs',async()=>{
  const people=[{id:'a',name:'Member 123456',initials:'M'},{id:'b',name:'Noor Fatima',initials:'NF'}];
  const app=await load('#expenses',false,false,{needsName:true,people});
  assert.equal(app.$('signed-in-user').textContent,'Name not set');
  assert.equal(app.$('edit-display-name').textContent,'Add your name');
  app.click('mobile-menu-open');
  app.click('mobile-display-name');
  assert.equal(app.$('mobile-menu').open,false);
  assert.equal(app.$('dialog-title').textContent,'Add your name');
  await app.submit({display_name:'  Abdul   Salam  '});
  assert.equal(app.calls.at(-1).p_data.display_name,'Abdul Salam');
  assert.equal(app.$('signed-in-user').textContent,'Abdul Salam');
  assert.equal(app.$('mobile-signed-in').textContent,'Abdul Salam');
  assert.equal(app.$('edit-display-name').textContent,'Edit display name');
  assert.match(JSON.stringify(app.$('history-list').children),/Abdul Salam, Noor Fatima/);
  await app.click('download-statement');
  assert.equal(app.exported[0].memberLabel('a'),'Abdul Salam');
  app.go('#balances');
  assert.equal(app.$('balances-page-list').children[0].children[1].children[0].textContent,'Abdul Salam (you)');
});
