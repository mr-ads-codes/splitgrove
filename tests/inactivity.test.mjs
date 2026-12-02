import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createInactivityMonitor, idleLimit, lastActivityKey } from '../inactivity.mjs';

function setup(saved = null) {
  let clock=10000000, expirations=0, sequence=0, blocked=false;
  const timers=new Map(), state=new Map();
  function surface() {
    const handlers=new Map();
    return {
      addEventListener:(type,fn)=>handlers.set(type,fn),
      removeEventListener:(type,fn)=>{if(handlers.get(type)===fn)handlers.delete(type);},
      fire:(type,isTrusted=true)=>handlers.get(type)?.({type,isTrusted,cancelable:true,preventDefault(){},stopImmediatePropagation(){blocked=true;}})
    };
  }
  if(saved!==null) state.set(lastActivityKey,saved);
  const window={...surface(),setTimeout(fn,ms){timers.set(++sequence,{fn,at:clock+ms});return sequence;},clearTimeout:id=>timers.delete(id)};
  const document={...surface(),hidden:false};
  const storage={getItem:key=>state.get(key),setItem:(key,value)=>state.set(key,value)};
  const monitor=createInactivityMonitor({window,document,storage,now:()=>clock,onExpire:()=>expirations++});
  const advance=(ms,runTimers=true)=>{
    clock+=ms;
    if(runTimers)for(const [id,timer] of [...timers]) if(timer.at<=clock && timers.delete(id)) timer.fn();
  };
  return {monitor,window,document,storage,advance,expired:()=>expirations,blocked:()=>blocked};
}

test('times out at 30 minutes but not one millisecond before',()=>{
  const timer=setup();
  assert.equal(timer.monitor.start(),true);
  timer.advance(idleLimit-1);
  assert.equal(timer.expired(),0);
  timer.advance(1);
  assert.equal(timer.expired(),1);
  timer.window.fire('pageshow');
  assert.equal(timer.expired(),1);
});

test('trusted activity restarts the deadline, while synthetic events and focus alone do not',()=>{
  const timer=setup();
  timer.monitor.start();
  timer.advance(idleLimit/2);
  timer.document.fire('pointerdown');
  timer.advance(idleLimit/2);
  timer.document.fire('input',false);
  timer.window.fire('focus');
  assert.equal(timer.expired(),0);
  timer.advance(idleLimit/2);
  assert.equal(timer.expired(),1);
});

test('suspended-tab resume and a first late input both trigger expiry',()=>{
  for (const event of ['resume','click']) {
    const timer=setup();
    timer.monitor.start();
    timer.advance(idleLimit+100,false);
    timer.document.fire(event);
    assert.equal(timer.expired(),1);
    if(event==='click')assert.equal(timer.blocked(),true);
  }
});

test('reload preserves the original deadline; a fresh login resets it',()=>{
  const timestamp=String(10000000-idleLimit+5000);
  const restored=setup(timestamp);
  assert.equal(restored.monitor.start(),true);
  assert.equal(restored.storage.getItem(lastActivityKey),timestamp);
  restored.advance(5000);
  assert.equal(restored.expired(),1);
  const fresh=setup('1');
  assert.equal(fresh.monitor.start({fresh:true}),true);
  fresh.advance(5000);
  assert.equal(fresh.expired(),0);
});
