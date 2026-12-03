import { parseAmount,ledger } from './ledger.mjs';
import { historyPageSize, newestExpenses, readExpenseHistory, recentExpenseLimit, statementFilename, statementMonths } from './expense-history.mjs?v=5';
import { expenseStatementPdf } from './expense-statement-pdf.mjs';
import { displayNameMax, displayNameError, normalizeDisplayName } from './display-name.mjs';
import { nativeApp, publicAppUrl, shareMobilePdf, shareMobileInvite } from './platform.mjs';

const $ = id => document.getElementById(id);
const el = (tag, content, className) => {
  const node = document.createElement(tag);
  if (content != null) node.textContent = content;
  if (className) node.className = className;
  return node;
};
const icon = id => {
  const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
  const use = document.createElementNS(svg.namespaceURI,'use');
  svg.setAttribute('aria-hidden','true'); use.setAttribute('href','#' + id); svg.append(use); return svg;
};
const dateFormat = new Intl.DateTimeFormat('en-PK',{day:'numeric',month:'short',timeZone:'UTC'});
const monthFormat = new Intl.DateTimeFormat('en-PK',{month:'long',year:'numeric',timeZone:'UTC'});
const historyDateFormat = new Intl.DateTimeFormat('en-PK',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const monthLabel = key => monthFormat.format(new Date(key+'-01'));
const fmt = new Intl.NumberFormat('en-PK',{style:'currency',currency:'PKR',minimumFractionDigits:0,maximumFractionDigits:2});
const fmtMoney = cents => fmt.format(cents / 100);
const iso = d => [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
const today = new Date(), current = iso(today).slice(0,7);
const category = {Groceries:'bag',Utilities:'bolt',Dining:'meal',Transport:'wallet',Other:'receipt'};
const views = [['overview','Overview','grid'],['expenses','Expenses','receipt'],['balances','Balances','people'],['settlements','Settlements','wallet'],['feedback','Feedback','feedback-icon']];
const emptyGroup = () => ({id:'',name:'Your groups',description:'',members:[],expenses:[],settlements:[]});
let groups = [], group = emptyGroup(), actor = '', month = current, openForm, toastTimer;
let live = null, liveName = '', busy = false;
let activeView = 'overview', historyState = null, exportBusy = false, expenseDraft = null, feedbackBusy = false;
let leaveDraft = null;
const entryButton = name => document.querySelector('[data-open="'+name+'"]');
const emptyNotice = 'Create a group for your shared expenses, or join one using an invitation.';
const statementButtonLabel = nativeApp?'Share statement (PDF)':'Download statement (PDF)';

async function request(action,data = {},endpoint = 'tabwoven_ledger') {
  const {data:answer,error}=await live.rpc(endpoint,{p_action:action,p_data:data});
  if(error) {
    if (['42501','P0001'].includes(error.code)) throw new Error(error.message);
    throw new Error('The ledger request could not be completed. Please check your connection and refresh.');
  }
  return answer;
}
async function selectGroup(groupId,period = month) {
  const selected=groups.find(g=>g.id===groupId);
  if(!selected){group=emptyGroup();render();return;}
  const result=await request('month',{group_id:groupId,month:period});
  group={...selected,...result,description:'Shared ledger'};month=period;render();
}
async function loadGroups(preferred) {
  const account=await request('groups');
  actor=account.viewer;liveName=account.display_name;groups=account.groups;
  renderAccountName();
  await selectGroup(preferred && groups.some(g=>g.id===preferred) ? preferred : groups[0]?.id);
}
function renderAccountName() {
  for(const id of ['signed-in-user','mobile-signed-in']) $(id).textContent=liveName||'Name not set';
  for(const id of ['edit-display-name','mobile-display-name']) $(id).textContent=liveName?'Edit display name':'Add your name';
}
export async function activateLedger(client, inviteCode, isSessionActive = () => true) {
  live=client;
  await loadGroups();
  if (!isSessionActive()) return;
  $('account').hidden=true;$('ledger-shell').hidden=false;$('ledger-skip').hidden=false;
  $('ledger-signout').hidden=false;
  if(inviteCode) startForm('join',inviteCode);
}
async function guard(operation) {
  if(busy)return;
  busy=true;
  try{await operation();}catch(error){announce(error.message);render();}finally{busy=false;}
}
const member = person => group.members.find(p => p.id === person);
const activeMembers = () => group.members.filter(p => p.active !== false);
function options(node, entries, selected) {
  node.replaceChildren(...entries.map(([value,label]) => new Option(label,value,false,value === selected)));
}
function announce(message) {
  $('status').textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('status').textContent = '',4500);
}
for (const nav of document.querySelectorAll('[data-navigation]')) {
  const mobile=nav.id==='mobile-dock';
  for(const [anchor,label,picture] of views) {
    if (mobile && anchor==='feedback') continue;
    if (mobile && anchor==='balances') nav.append($('mobile-add-expense'));
    const link=el('a');
    link.href='#'+anchor;link.dataset.view=anchor;link.setAttribute('aria-label',label);
    const caption=mobile ? ({overview:'Home',settlements:'Settle'}[anchor] ?? label) : label;
    link.append(icon(picture),el('span',caption));nav.append(link);
  }
}
function navState(event) {
  const anchor = location.hash.slice(1);
  const [view,label] = views.find(([value])=>value===anchor) ?? views[0];
  const changed = view !== activeView;
  activeView = view;
  $('crumb').textContent=label;
  $('mobile-view-label').textContent=label;
  for(const link of document.querySelectorAll('[data-view]')) {
    if(link.dataset.view===view) link.setAttribute('aria-current','location'); else link.removeAttribute('aria-current');
  }
  displayLedgerView();
  if (event && changed && !$('ledger-shell').hidden && !$(view)?.hidden) $(view)?.focus();
}
window.addEventListener('hashchange',navState);
const months = Array.from({length:24},(_,i)=>iso(new Date(today.getFullYear(),today.getMonth()-i,1)).slice(0,7));
function ledgerMonths(earliest) {
  const dates = [...months];
  if (/^(?:20\d\d|2100)-(?:0[1-9]|1[0-2])$/.test(earliest??'')) {
    let cursor=dates.at(-1);
    while (cursor>earliest) {
      const [y,m]=cursor.split('-').map(Number);
      cursor=m===1 ? (y-1)+'-12' : y+'-'+String(m-1).padStart(2,'0');
      dates.push(cursor);
    }
  }
  return [...new Set([...dates,month])].sort().reverse();
}
function row(list,{mark,initials,title,details,amount,tone}) {
  const li=el('li'), graphic=el('span',null,'avatar'), copy=el('div',null,'row-text');
  graphic.setAttribute('aria-hidden','true');
  if (initials) graphic.textContent=initials; else graphic.append(icon(mark));
  copy.append(el('strong',title),el('small',details));
  li.append(graphic,copy,el('strong',amount,'money '+(tone??'')));list.append(li);return li;
}
function entries(listId,data,empty,add) {
  const list=$(listId);list.replaceChildren();
  if(!data.length) list.append(el('li',empty,'empty')); else for(const entry of data) add(list,entry);
}
function displayLedgerView() {
  const overviewVisible = Boolean(group.id) && activeView === 'overview';
  const feedbackVisible=Boolean(live) && activeView==='feedback';
  $('feedback').hidden=!feedbackVisible;
  $('workspace-intro').hidden=feedbackVisible;
  $('workspace-notice').hidden=feedbackVisible||Boolean(group.id);
  $('mobile-empty-actions').hidden=feedbackVisible||!live||Boolean(group.id);
  $('month-summary').hidden = !overviewVisible;
  $('ledger-details').hidden = !overviewVisible;
  for (const page of ['expenses','balances','settlements']) $(page).hidden = !group.id || activeView !== page;
  if (!$('expenses').hidden) renderHistory();
}
function feedbackError(text='') {
  $('feedback-error').textContent=text;
  $('feedback-error').hidden=!text;
}
function feedbackCount() {
  $('feedback-count').textContent=$('feedback-details').value.length.toLocaleString('en-PK')+' / 2,000';
}
async function sendFeedback(event) {
  event.preventDefault();
  if (!live || activeView!=='feedback' || feedbackBusy || $('ledger-shell').hidden) return;
  const data=new FormData(event.target);
  const kind=data.get('kind'), subject=String(data.get('subject')??'').trim(), details=String(data.get('details')??'').trim();
  if (!['complaint','suggestion'].includes(kind)) { feedbackError('Choose a type of feedback.');return; }
  if (subject.length<5 || subject.length>120) {feedbackError('Enter a subject of 5 to 120 characters.');$('feedback-subject').focus();return;}
  if (details.length<15 || details.length>2000) {feedbackError('Enter details of 15 to 2,000 characters.');$('feedback-details').focus();return;}
  feedbackError();
  feedbackBusy=true;
  const button=$('feedback-submit');
  const controls=['feedback-kind','feedback-subject','feedback-details','feedback-submit'];
  for (const id of controls) $(id).disabled=true;
  button.textContent='Sending…';
  try {
    const {data:receipt,error}=await live.rpc('splitgrove_submit_feedback',{p_kind:kind,p_subject:subject,p_details:details});
    if (error?.code==='42501') {feedbackError('Please sign in with a verified email to send feedback.');return;}
    if (error?.code==='P0001' && error.message==='Feedback rate limit reached.') {feedbackError('You’ve reached the limit for now. Please try again in an hour.');return;}
    if (error || !/^SG-[A-F0-9]{16}$/.test(receipt?.reference??'')) throw new Error('Feedback not confirmed');
    $('feedback-form').reset();
    feedbackCount();
    $('feedback-reference').textContent=receipt.reference;
    $('feedback-form').hidden=true;
    $('feedback-confirmation').hidden=false;
    if (activeView==='feedback' && !$('ledger-shell').hidden) $('feedback-confirmation').focus();
  } catch {
    feedbackError('We couldn’t confirm that your feedback was saved. Your message is still here. Please try again.');
  } finally {
    feedbackBusy=false;
    for (const id of controls) $(id).disabled=false;
    button.textContent='Send feedback';
  }
}
function detailPair(label, detail) {
  const node = el('div');
  node.append(el('dt',label),el('dd',detail));
  return node;
}
const memberLabel = id => member(id)?.name ?? 'Former member';
function expenseActions(listItem,expense) {
  if (expense.payer!==actor) return;
  const controls=el('div',null,'expense-actions');
  const groupId=group.id;
  for (const [type,label] of [['edit','Edit'],['remove','Remove']]) {
    const button=el('button',label,'button outline');
    button.type='button';button.setAttribute('aria-label',label+' expense: '+expense.title);
    button.addEventListener('click',()=>{if(group.id===groupId)startForm(type+'-expense',expense);});
    controls.append(button);
  }
  listItem.append(controls);
}
function detailedExpense(list,e) {
  const li=el('li',null,'history-row');
  const summary=el('div');
  const date=el('time',historyDateFormat.format(new Date(e.date)),'history-date');
  date.dateTime=e.date;
  summary.append(el('h3',e.title,'history-title'),date,el('p',e.category,'history-category'));
  const details=el('dl',null,'history-meta');
  details.append(detailPair('Paid by',memberLabel(e.payer)),detailPair('Shared with',e.participants.map(memberLabel).join(', ')));
  li.append(summary,details,el('strong',fmtMoney(e.amount),'money'));
  expenseActions(li,e);
  list.append(li);
}
function renderHistory() {
  const selected = $('history-period').value;
  const dates=selected==='month' ? [month] : statementMonths(Number(selected));
  const key=dates.join(',');
  const heading=dates.length===1 ? monthLabel(dates[0]) : monthLabel(dates[0])+' – '+monthLabel(dates.at(-1));
  $('history-month-field').hidden=selected!=='month';
  if (!historyState || historyState.group!==group || historyState.key!==key) {
    const source = group, sourceMonth = month;
    const state = {group:source,key,dates,rows:null,error:false,limit:historyPageSize};
    historyState = state;
    if (dates.length === 1 && dates[0] === sourceMonth) {
      state.rows = newestExpenses(source.expenses);
    } else {
      const repaint = () => {
        if (activeView==='expenses' && group===source && historyState===state) renderHistory();
      };
      void readExpenseHistory(dates,async period=>{
        if (source!==group || historyState!==state) throw new Error('Period changed.');
        if (period===sourceMonth) return source.expenses;
        const result=await request('month',{group_id:source.id,month:period});
        return result.expenses;
      }).then(rows=>{state.rows=rows;repaint();},()=>{state.error=true;repaint();});
    }
  }
  const {rows,error,limit} = historyState;
  $('history-list').setAttribute('aria-busy',String(!rows&&!error));
  $('download-statement').disabled = exportBusy || !rows?.length;
  $('retry-history').hidden = !error;
  $('more-expenses').hidden = !rows || rows.length<=limit;
  if (!rows) {
    $('history-list').replaceChildren();
    $('history-summary').textContent=error ? 'Could not load the full period. Please try again.' : 'Loading expenses for '+heading+'…';
    return;
  }
  const size = rows.length;
  const total = rows.reduce((sum,e)=>sum+e.amount,0);
  const counts = size>limit ? 'Showing '+limit+' of '+size+' expenses' : size+(size===1?' expense':' expenses');
  $('history-summary').textContent=heading+' · '+(size ? counts+' · '+fmtMoney(total)+' total' : 'No expenses in this period');
  const visible = document.createDocumentFragment();
  for (const e of rows.slice(0,limit)) detailedExpense(visible,e);
  $('history-list').replaceChildren(visible);
}
async function downloadStatement() {
  const state = historyState;
  if (busy || exportBusy || activeView!=='expenses' || state?.group!==group || !state.rows?.length) return;
  exportBusy=true;
  const button=$('download-statement');
  button.disabled=true;button.textContent='Preparing PDF…';
  try {
    const names = new Map(group.members.map(person=>[person.id,person.name]));
    const blob=await expenseStatementPdf({rows:state.rows,groupName:state.group.name,dates:state.dates,memberLabel:id=>names.get(id)??'Former member'});
    if (state!==historyState || state.group!==group || activeView!=='expenses' || busy) return;
    const filename=statementFilename(group.name,state.dates,'pdf');
    if (await shareMobilePdf(blob,filename)) return;
    const href=URL.createObjectURL(blob), link=el('a');
    link.href=href;link.download=filename;
    document.body.append(link);link.click();link.remove();
    setTimeout(()=>URL.revokeObjectURL(href),30000);
    announce('Expense statement download started.');
  } catch {
    if (state===historyState && activeView==='expenses') announce('Could not create the PDF statement. Please try again.');
  } finally {
    exportBusy=false;button.textContent=statementButtonLabel;
    button.disabled=!historyState?.rows?.length || historyState?.group!==group;
  }
}
function renderMemberBalances(listId, balances) {
  entries(listId,group.members.filter(p=>p.active!==false || balances.get(p.id)!==0),'No members.',(list,p)=>{
    const amount=balances.get(p.id);
    const note=p.active===false?' · Former member':'';
    row(list,{initials:p.initials||'M',title:p.name+(p.id===actor?' (you)':''),details:(amount>0?'Is owed':amount<0?'Owes the group':'Settled')+note,amount:fmtMoney(Math.abs(amount)),tone:amount>0?'positive':amount<0?'negative':''});
  });
}
function render() {
  const {balances,expenses,settlements,spending}=ledger(group,month), value=balances.get(actor);
  const absent=!group.id;
  const memberCount=activeMembers().length;
  $('workspace-notice').textContent=absent?(groups.length?'Choose a group to open its ledger.':emptyNotice):'';
  entryButton('expense').hidden=absent;entryButton('join').hidden=!live;entryButton('invite').hidden=!live||!group.owner;
  $('refresh-ledger').hidden=!live||absent;
  $('mobile-workspace-picker').hidden=!groups.length;
  $('mobile-add-expense').hidden=absent;
  $('mobile-dock').dataset.quickAdd=String(!absent);
  $('mobile-invite').hidden=!live||!group.owner;
  $('mobile-refresh').hidden=!live||absent;
  for (const id of ['leave-group','mobile-leave']) $(id).hidden=!live||absent;
  $('group-name').textContent=group.name;
  $('group-info').textContent=absent?'Start a ledger with your friends.':group.description+' · '+memberCount+(memberCount===1?' member':' members');
  const groupOptions=groups.map(g=>[g.id,g.name]);
  if(absent && groups.length) groupOptions.unshift(['','Choose a group']);
  for (const select of [$('group'),$('mobile-group')]){options(select,groupOptions,group.id);select.disabled=!groups.length;}
  if(absent){
    historyState=null;
    for (const id of ['expense-list','history-list','balance-list','balances-page-list','settlement-list']) $(id).replaceChildren();
    displayLedgerView();return;
  }
  const dates=ledgerMonths(group.history_start);
  for (const id of ['month','history-month','balances-month','settlement-month']) options($(id),dates.map(key=>[key,monthLabel(key)]),month);
  displayLedgerView();
  $('balance-total').textContent=fmtMoney(Math.abs(value));
  $('balance-caption').textContent=value>0?'The group owes you':value<0?'You owe the group':'You’re settled up for this month';
  $('spending').textContent=fmtMoney(spending);$('count').textContent=expenses.length;
  const recent = newestExpenses(expenses).slice(0,recentExpenseLimit);
  $('activity-count').textContent=expenses.length>recent.length ? recent.length+' of '+expenses.length : recent.length+(recent.length===1?' entry':' entries');
  document.querySelector('[data-open="settlement"]').disabled=memberCount<2;
  entries('expense-list',recent,'No expenses this month.',(list,e)=>{
    const li=row(list,{mark:category[e.category],title:e.title,details:dateFormat.format(new Date(e.date))+' · '+memberLabel(e.payer)+' · '+e.participants.length+' sharing',amount:fmtMoney(e.amount)});
    expenseActions(li,e);
  });
  for (const id of ['balance-list','balances-page-list']) renderMemberBalances(id,balances);
  entries('settlement-list',[...settlements].reverse(),'No settlement requests this month.',(list,s)=>{
    const label={pending:'Awaiting confirmation',confirmed:'Confirmed',declined:'Declined'}[s.status];
    const li=row(list,{mark:'wallet',title:memberLabel(s.from)+' → '+memberLabel(s.to),details:s.method+' · '+label,amount:fmtMoney(s.amount),tone:s.status==='pending'?'pending':''});
    if(s.status==='pending'&&s.to===actor) {
      const actions=el('div',null,'row-actions');
      for(const [decision,label,style] of [['confirmed','Confirm payment','primary'],['declined','Decline','outline']]) {
        const button=el('button',label,'button '+style);button.type='button';
        button.addEventListener('click',()=>guard(async ()=>{
          await request('respond',{group_id:group.id,id:s.id,decision});
          await selectGroup(group.id);
          render();$('settlements').focus();announce(decision==='confirmed'?'Payment confirmed. This month’s balances are updated.':'Payment declined. Balances did not change.');
        }));actions.append(button);
      }li.append(actions);
    }
  });
}
function field(label,control){const node=el('label',label);node.append(control);return node;}
function input(name,type,props={}){return Object.assign(el('input'),{name,type,required:true},props);}
function select(name,items){const node=Object.assign(el('select'),{name,required:true});options(node,items,items[0]?.[0]);return node;}
function startForm(form,prefill='') {
  if(busy||!live)return;
  if ($('mobile-menu').open) $('mobile-menu').close();
  const isEdit=form==='edit-expense', isRemove=form==='remove-expense', isLeave=form==='leave';
  if ((isEdit||isRemove) && (!prefill?.id || prefill.payer!==actor || !group.id)) return;
  if (isLeave && !group.id) return;
  leaveDraft=isLeave?{id:group.id,name:group.name,owner:group.owner}:null;
  expenseDraft = isEdit||isRemove ? {groupId:group.id,expense:prefill} : null;
  openForm=form;$('error').textContent='';const fields=$('fields');fields.replaceChildren();
  $('save-entry').hidden=false;$('save-entry').className='button '+(isRemove||isLeave?'danger':'primary');
  $('dialog-cancel').hidden=!isRemove&&!isLeave;
  $('dialog-cancel').textContent=isLeave?'Stay in group':'Keep expense';
  const amount=field('Amount (PKR)',input('amount','text',{inputMode:'decimal',placeholder:'0.00',maxLength:11,value:isEdit?(prefill.amount/100).toFixed(2):''}));
  if(form==='group'){
    $('dialog-title').textContent='Create a group';$('save-entry').textContent='Create group';
    fields.append(field('Group name',input('title','text',{maxLength:64})),el('p','You’ll be the group owner and can invite people to join.','muted'));
  }else if(form==='profile'){
    $('dialog-title').textContent=liveName?'Edit display name':'Add your name';
    $('save-entry').textContent='Save name';
    fields.append(field('Your name',input('display_name','text',{maxLength:displayNameMax*2,autocomplete:'name',autocapitalize:'words',value:liveName||''})),
      el('p','This is the name people in your groups will see on balances, expenses and statements. Your sign-in details stay the same.','muted'));
  }else if(form==='join'){
    $('dialog-title').textContent='Join a group';$('save-entry').textContent='Join group';
    fields.append(field('Invitation link or code',input('invite','text',{value:prefill,maxLength:400})),el('p','Ask the group owner for a current invitation.','muted'));
  }else if(form==='invite'){
    $('dialog-title').textContent='Invite a member';$('save-entry').textContent='Generate invitation';
    fields.append(el('p','Create a link for one person. It expires after seven days or after they join.','muted'));
  }else if(isLeave){
    $('dialog-title').textContent='Leave this group?';$('save-entry').textContent='Leave group';
    fields.append(el('p','“'+leaveDraft.name+'” will disappear from your workspace. Your expenses, balances and payment history will be kept. If you rejoin with a valid invitation and the same account, you’ll see that history again.'));
    if(leaveDraft.owner){
      const successors=activeMembers().filter(p=>p.id!==actor);
      if(!successors.length){
        fields.append(el('p','You’re the only active member. Invite someone to join before you can pass ownership and leave.','muted'));
        $('save-entry').hidden=true;
      }else{
        fields.append(field('Transfer ownership to',select('successor',[['','Choose a member'],...successors.map(p=>[p.id,p.name])])),el('p','The new owner will manage invitations. If you rejoin later, you’ll rejoin as a member.','muted'));
      }
    }
  }else if(isRemove){
    $('dialog-title').textContent='Remove expense?';$('save-entry').textContent='Remove expense';
    fields.append(el('p','“'+prefill.title+'” will be removed from this group. Its month’s balances will be recalculated. This cannot be undone.'));
  }else if(form==='expense' || isEdit){
    $('dialog-title').textContent=isEdit?'Edit expense':'Add an expense';$('save-entry').textContent=isEdit?'Save changes':'Save expense';
    const split=el('fieldset');split.append(el('legend','Share with'));
    for(const p of group.members.filter(p=>p.active!==false || isEdit&&prefill.participants.includes(p.id))){const label=el('label');label.append(input('share','checkbox',{required:false,checked:!isEdit||prefill.participants.includes(p.id),value:p.id}),document.createTextNode(p.name+(p.active===false?' (former member)':'')));split.append(label);}
    const categoryField=select('category',Object.keys(category).map(c=>[c,c]));
    if(isEdit)categoryField.value=prefill.category;
    fields.append(field('Expense name',input('title','text',{maxLength:80,value:isEdit?prefill.title:''})),amount,field('Category',categoryField),field('Expense date',input('date','date',{value:isEdit?prefill.date:month===current?iso(today):month+'-01',min:'2000-01-01',max:'2100-12-31'})),split);
  }else{
    if(activeMembers().length<2)return;
    $('dialog-title').textContent='Record a payment';$('save-entry').textContent='Send for confirmation';
    fields.append(field('Recipient',select('to',activeMembers().filter(p=>p.id!==actor).map(p=>[p.id,p.name]))),amount,field('Payment method',select('method',[['Cash','Cash'],['Online','Online']])),el('p','Applies to '+monthFormat.format(new Date(month+'-01'))+' only.','muted'));
  }$('dialog').showModal();
  if(isRemove||isLeave)$('dialog-cancel').focus();
}
async function updateExpense(action,data,period) {
  if (!expenseDraft || expenseDraft.groupId!==group.id || expenseDraft.expense.payer!==actor) throw new Error('Open this expense from the active group.');
  await request(action,{...data,group_id:expenseDraft.groupId,id:expenseDraft.expense.id},'splitgrove_expense_change');
  try {await selectGroup(group.id,period);}
  catch {
    historyState=null;
    $('dialog').close();
    announce('Expense '+(action==='edit'?'updated':'removed')+'. Refresh to see the updated ledger.');
    return;
  }
  $('dialog').close();
  announce(action==='edit'?'Expense updated.':'Expense removed.');
}
$('entry-form').addEventListener('submit',async event=>{
  event.preventDefault();if(busy||!live)return;const data=new FormData(event.target);busy=true;$('save-entry').disabled=true;
  try{
    if(openForm==='group'){
      const name=String(data.get('title')).trim();if(!name)throw new Error('Enter a group name.');
      const result=await request('create_group',{name});await loadGroups(result.group_id);announce('Group created.');
    }else if(openForm==='profile'){
      const display_name=normalizeDisplayName(data.get('display_name'));
      if(!display_name) throw new Error(displayNameError);
      const saved=await request('set_display_name',{display_name});
      liveName=saved.display_name;
      group.members=group.members.map(p=>p.id===actor?{...p,name:liveName,initials:saved.initials}:p);
      renderAccountName();announce('Your display name was saved.');
    }else if(openForm==='join'){
      let code=String(data.get('invite')).trim();
      if(!/^[a-f0-9]{64}$/i.test(code)) {try {code=new URLSearchParams(new URL(code).hash.slice(1)).get('invite')??'';}catch{code='';}}
      const result=await request('join',{code});sessionStorage.removeItem('splitgrove-invite');await loadGroups(result.group_id);announce(result.rejoined?'You rejoined the group. Your history is available again.':'You joined the group.');
    }else if(openForm==='leave'){
      const target=leaveDraft, successor=data.get('successor');
      if(!target || target.id!==group.id) throw new Error('Open Leave group from the active group.');
      if(target.owner && !activeMembers().some(p=>p.id===successor && p.id!==actor)) throw new Error('Choose an active member to take over.');
      await request('leave',{group_id:target.id,...(target.owner?{successor}:{})});
      $('dialog').close();leaveDraft=null;expenseDraft=null;
      groups=groups.filter(g=>g.id!==target.id);group=emptyGroup();render();
      try{await loadGroups();announce('You left '+target.name+'.');}
      catch{announce('You left '+target.name+'. Refresh to see your remaining groups.');}
      $('main').focus();return;
    }else if(openForm==='invite'){
      const {code}=await request('invite',{group_id:group.id});
      const link=publicAppUrl();link.hash='invite='+code;
      const control=input('generated','text',{value:link.href,readOnly:true,required:false});const copy=el('button','Copy invitation','button outline');copy.type='button';
      copy.onclick=async()=>{try{await navigator.clipboard.writeText(link.href);copy.textContent='Copied';}catch{control.focus();control.select();}};
      const buttons=[copy];
      if(nativeApp){
        const share=el('button','Share invitation','button primary');share.type='button';
        share.onclick=async()=>{try{await shareMobileInvite(link.href);}catch{announce('Could not share the invitation. You can copy its link instead.');}};
        buttons.unshift(share);
      }
      $('fields').replaceChildren(field('One-use invitation link',control),...buttons,el('p','Share this link privately with the person you want to invite.','muted'));$('save-entry').hidden=true;control.focus();control.select();return;
    }else if(openForm==='remove-expense'){
      await updateExpense('remove',{},month);return;
    }else if(openForm==='expense' || openForm==='edit-expense'){
      const title=String(data.get('title')).trim(), participants=data.getAll('share'), date=data.get('date');
      if(!title||!participants.length)throw new Error('Enter a name and choose at least one participant.');
      if(participants.some(person=>!member(person)||(member(person).active===false&&!expenseDraft?.expense.participants.includes(person)))||!Object.hasOwn(category,data.get('category'))||!/^\d{4}-\d{2}-\d{2}$/.test(date))throw new Error('Check the category, date and participants.');
      const expense={title,amount:parseAmount(data.get('amount')),category:data.get('category'),participants,date};
      if(expense.amount>1000000000)throw new Error('Enter an amount of up to PKR 10,000,000.');
      if(openForm==='edit-expense'){
        const keepRange=activeView==='expenses' && $('history-period').value!=='month';
        await updateExpense('edit',expense,keepRange?month:date.slice(0,7));return;
      }
      await request('expense',{group_id:group.id,...expense});await selectGroup(group.id,date.slice(0,7));announce('Expense saved.');
    }else{
      const to=data.get('to'),method=data.get('method');if(to===actor||!activeMembers().some(p=>p.id===to)||!['Cash','Online'].includes(method))throw new Error('Choose a recipient and payment method.');
      const amount=parseAmount(data.get('amount'));
      if(amount>1000000000)throw new Error('Enter an amount of up to PKR 10,000,000.');
      await request('payment',{group_id:group.id,recipient:to,amount,method,month});await selectGroup(group.id);
      announce('Request recorded. Balances stay unchanged until confirmed.');
    }
    $('dialog').close();render();
  }catch(err){$('error').textContent=err.message;}finally{busy=false;$('save-entry').disabled=false;}
});
$('close-dialog').addEventListener('click',()=>$('dialog').close());
$('dialog-cancel').addEventListener('click',()=>$('dialog').close());
$('mobile-menu-open').addEventListener('click',()=>{if (!$('mobile-menu').open) $('mobile-menu').showModal();});
$('mobile-menu-close').addEventListener('click',()=>$('mobile-menu').close());
$('mobile-feedback').addEventListener('click',()=>$('mobile-menu').close());
$('feedback-details').addEventListener('input',feedbackCount);
$('feedback-form').addEventListener('submit',sendFeedback);
$('feedback-again').addEventListener('click',()=>{
  $('feedback-confirmation').hidden=true;
  $('feedback-form').hidden=false;
  $('feedback-subject').focus();
});
for(const button of document.querySelectorAll('[data-open]')) button.addEventListener('click',()=>startForm(button.dataset.open));
for(const node of [$('group'),$('mobile-group')]) node.addEventListener('change',event=>{
  if(!live||busy){render();return;}
  const next=event.target.value;void guard(()=>selectGroup(next));
});
for(const node of [$('month'),$('history-month'),$('balances-month'),$('settlement-month')]) node.addEventListener('change',event=>{
  if(!live||busy){render();return;}const next=event.target.value;void guard(()=>selectGroup(group.id,next));
});
$('history-period').addEventListener('change',displayLedgerView);
$('retry-history').addEventListener('click',()=>{historyState=null;displayLedgerView();});
$('more-expenses').addEventListener('click',()=>{if(historyState){historyState.limit+=historyPageSize;displayLedgerView();}});
$('download-statement').addEventListener('click',downloadStatement);
$('download-statement').textContent=statementButtonLabel;
for (const id of ['refresh-ledger','mobile-refresh']) $(id).addEventListener('click',()=>guard(async()=>{
  await loadGroups(group.id);
  if ($('mobile-menu').open) $('mobile-menu').close();
  announce('Ledger refreshed.');
}));
navState();render();
