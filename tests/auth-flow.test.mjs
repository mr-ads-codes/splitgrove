import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { setImmediate } from 'node:timers/promises';
import { authConfig } from '../auth-config.mjs';
import * as rules from '../auth-rules.mjs';
import * as inactivity from '../inactivity.mjs';
import * as displayNames from '../display-name.mjs';
import * as platform from '../platform.mjs';

const source = await readFile(new URL('../auth.mjs',import.meta.url),'utf8');
const program = source.replace(/^import (?:\{[^\n]+\}) from '[^']+';\n/gm,'')
  .replace("await import('./supabase.mjs')",'({createClient:mockCreateClient})');

function element() {
  return {
    children:[], listeners:{}, textContent:'', hidden:false,
    append(...nodes) {this.children.push(...nodes);},
    replaceChildren(...nodes) {this.children=nodes;},
    querySelector() {return this.children[0];},
    addEventListener(type,cb) {this.listeners[type]=cb;},
    setAttribute() {}, removeAttribute() {}, focus() {}
  };
}

async function load(suffix = '', handlers = {}, savedState = {}, installed = false) {
  const origin=installed?'https://splitgrove.localhost':'https://mr-ads-codes.github.io', pathname=installed?'/':'/splitgrove/';
  const location=new URL(origin+pathname+suffix);
  const nodes=new Map(), storage=new Map(Object.entries(savedState)), calls=[];
  const sessionStorage={getItem:key=>storage.get(key),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
  const $=id=>{if (!nodes.has(id)) nodes.set(id,element());return nodes.get(id);};
  const auth=new Proxy({}, {get:(_,method)=>async (...args)=>{
    calls.push([method,structuredClone(args[0])]);
    return handlers[method] ? handlers[method](...args) : {data:{},error:null};
  }});
  const history={replaceState:(_state,_title,path)=>{location.href=new URL(path,location).href;}};
  location.replace=path=>{location.href=new URL(path,location).href;};
  const host=()=>{const listeners=new Map();return {addEventListener:(name,cb)=>listeners.set(name,cb),removeEventListener:(name,cb)=>{if(listeners.get(name)===cb)listeners.delete(name);}};};
  const timers=new Map();
  let now=10000000, sequence=0;
  const window={...host(),sessionStorage,setTimeout:(cb,delay)=>{timers.set(++sequence,[cb,now+delay]);return sequence;},clearTimeout:id=>timers.delete(id)};
  const document={...host(),getElementById:$,createElement:element};
  function tick(ms) {
    now+=ms;
    for (const [id,[cb,until]] of [...timers]) if(until<=now && timers.delete(id)) cb();
  }
  const submit=(data={})=>$('auth-form').listeners.submit({preventDefault(){},target:new Map(Object.entries(data))});
  await runInNewContext('(async()=>{'+program+'\n})()',{
    ...rules, ...inactivity, ...displayNames, nativeApp:installed, publicAppUrl:()=>platform.publicAppUrl(location,installed),
    authConfig:{...authConfig,emailDeliveryEnabled:false}, location, history, sessionStorage, window,
    storedSessionExpired:storage=>inactivity.storedSessionExpired(storage,now),
    createInactivityMonitor:options=>inactivity.createInactivityMonitor({...options,now:()=>now}),
    document, mockCreateClient:()=>({auth}),
    activateLedger:async(_backend,_invite,check)=>{if(check()){$('ledger-shell').hidden=false;$('account').hidden=true;}},
    URL, URLSearchParams, TextEncoder, FormData:class {constructor(data){return data;}}
  });
  return {$, submit, calls, location, storage, tick, nav: label=>$('auth-switches').children.find(button=>button.textContent===label).onclick()};
}

test('public signup shows its real fields and posts to Supabase with a canonical activation URL',async()=>{
  const app=await load('?view=signup');
  assert.equal(app.$('auth-submit').disabled,false);
  assert.equal(app.$('auth-fields').children.length,5);
  assert.equal(app.$('auth-fields').children[0].children[1].autocomplete,'name');
  assert.match(app.$('auth-intro').textContent,/at least 6 characters/);
  const password='xM7!eL';
  await app.submit({display_name:'  Noor   Fatima ',username:'Example_One',email:'one@example.test',password,confirmation:password});
  const [,request]=app.calls.find(([name])=>name==='signUp');
  assert.equal(request.email,'one@example.test');
  assert.equal(request.password,password);
  assert.equal(request.options.data.username,'example_one');
  assert.equal(request.options.data.display_name,'Noor Fatima');
  assert.equal(request.options.emailRedirectTo,'https://mr-ads-codes.github.io/splitgrove/?view=verify');
  assert.match(app.$('auth-status').textContent,/Verify email/);
});

test('signup rejects missing or invalid names and accepts non-Latin names',async()=>{
  const app=await load('?view=signup');
  const valid={username:'other_user',email:'other@example.test',password:'e4!Tk7',confirmation:'e4!Tk7'};
  for(const display_name of ['', 'X'.repeat(81), 'Noor\u202e']) {
    await app.submit({...valid,display_name});
    assert.match(app.$('auth-error').textContent,/Enter a name/);
  }
  assert.equal(app.calls.some(([name])=>name==='signUp'),false);
  await app.submit({...valid,display_name:'محمد علی'});
  assert.equal(app.calls.find(([name])=>name==='signUp')[1].options.data.display_name,'محمد علی');
});

test('installed app sends email verification and recovery to the public website',async()=>{
  const signup=await load('?view=signup',{}, {},true);
  const fields={display_name:'Test Person',username:'tester',email:'testing@example.invalid',password:'A12c4!',confirmation:'A12c4!'};
  await signup.submit(fields);
  assert.equal(signup.calls.find(([name])=>name==='signUp')[1].options.emailRedirectTo,'https://mr-ads-codes.github.io/splitgrove/?view=verify');
  assert.match(signup.$('auth-status').textContent,/return to this app/);
  let resetRedirect;
  const reset=await load('?view=forgot',{
    resetPasswordForEmail:(_email,options)=>{resetRedirect=options.redirectTo;return {error:null};}
  }, {},true);
  await reset.submit({email:fields.email});
  assert.equal(resetRedirect,'https://mr-ads-codes.github.io/splitgrove/?view=recovery');
  assert.match(reset.$('auth-status').textContent,/return to this app/);
});

test('activation is not redeemed on page load and removes the link after confirmation',async()=>{
  const app=await load('?view=verify#token_hash=example');
  assert.deepEqual(app.calls,[]);
  assert.equal(app.$('auth-submit').textContent,'Verify email');
  await app.submit();
  assert.deepEqual(app.calls,[['verifyOtp',{token_hash:'example',type:'email'}],['signOut',{scope:'local'}]]);
  assert.equal(app.location.hash,'');
  assert.equal(app.$('account-title').textContent,'Welcome back');
});

test('recovery continues only after a click and then allows a new password',async()=>{
  const app=await load('?view=recovery#token_hash=example');
  assert.deepEqual(app.calls,[]);
  assert.equal(app.$('auth-fields').children.length,0);
  await app.submit();
  assert.deepEqual(app.calls,[['verifyOtp',{token_hash:'example',type:'recovery'}]]);
  assert.equal(app.$('account-title').textContent,'Choose a new password');
  assert.equal(app.storage.get('splitgrove-password-recovery'),'1');
  assert.match(app.$('auth-intro').textContent,/at least 6 characters/);
  const password='tK2!rL';
  await app.submit({password,confirmation:password});
  assert.deepEqual(app.calls.slice(1),[['updateUser',{password}],['signOut',{scope:'global'}]]);
  assert.equal(app.storage.size,0);
  assert.match(app.$('auth-status').textContent,/Password updated/);
});

test('signup and reset reject passwords shorter than six characters without calling Auth',async()=>{
  const signup=await load('?view=signup');
  const reset=await load('?view=recovery#token_hash=example');
  await reset.submit();
  const password='e4!Tk';
  await signup.submit({username:'example_one',email:'one@example.test',password,confirmation:password});
  await reset.submit({password,confirmation:password});
  assert.equal(signup.calls.some(([name])=>name==='signUp'),false);
  assert.equal(reset.calls.some(([name])=>name==='updateUser'),false);
  for(const app of [signup,reset]) assert.match(app.$('auth-error').textContent,/at least 6 characters/);
});

test('an expired link leads directly to the public request-a-new-link form',async()=>{
  const app=await load('?view=recovery#token_hash=example',{verifyOtp:()=>({error:{status:403,code:'otp_expired'}})});
  await app.submit();
  assert.equal(app.$('auth-submit').disabled,true);
  assert.match(app.$('auth-error').textContent,/expired/);
  await app.nav('Get a new reset link');
  assert.equal(app.$('auth-submit').disabled,false);
  await app.submit({email:'one@example.test'});
  assert.deepEqual(app.calls.at(-1),['resetPasswordForEmail','one@example.test']);
});

test('temporary delivery failures are reported on the form',async()=>{
  const app=await load('?view=resend',{resend:()=>({error:{status:500}})});
  await app.submit({email:'one@example.test'});
  assert.match(app.$('auth-error').textContent,/couldn’t send the email/);
  assert.equal(app.$('auth-submit').disabled,false);
});

test('an expired stored session is not restored after reload',async()=>{
  const app=await load('#expenses',{},{
    [inactivity.lastActivityKey]:'8000000',
    'splitgrove-portal-session-v1':'fixture-session',
    'splitgrove-password-recovery':'1'
  });
  assert.equal(app.storage.size,0);
  assert.deepEqual(app.calls,[]);
  assert.match(app.$('auth-status').textContent,/30 minutes of inactivity/);
});

test('automatic sign-out immediately hides the ledger and clears the tab even when offline',async()=>{
  const app=await load('#expenses',{signOut:()=>new Promise(()=>{})});
  await app.submit({identifier:'one@example.test',password:'fake-password'});
  app.storage.set('splitgrove-portal-session-v1','fixture-session');
  assert.equal(app.$('account').hidden,true);
  app.tick(inactivity.idleLimit);
  assert.equal(app.$('ledger-shell').hidden,true);
  assert.equal(app.$('account').hidden,false);
  assert.match(app.$('auth-status').textContent,/30 minutes of inactivity/);
  await setImmediate();
  assert.deepEqual(app.calls.find(([name])=>name==='signOut'),['signOut',{scope:'local'}]);
  app.tick(1800);
  assert.equal(app.storage.has('splitgrove-portal-session-v1'),false);
  assert.equal(app.storage.get(inactivity.idleNoticeKey),'1');
  assert.equal(app.location.hash,'');
});
