export const idleLimit = 30 * 60 * 1000;
export const lastActivityKey = 'splitgrove-last-activity-v1';
export const idleNoticeKey = 'splitgrove-idle-signout-v1';

function validTimestamp(value) {
  return value != null && value !== '' && Number.isSafeInteger(Number(value)) && Number(value) >= 0;
}

function expired(stamp, now) {
  return !validTimestamp(stamp) || now < Number(stamp) || now - Number(stamp) >= idleLimit;
}

export function storedSessionExpired(storage, now = Date.now()) {
  const stamp = storage.getItem(lastActivityKey);
  return stamp != null && expired(stamp,now);
}

// Auth refreshes and background requests do not count as user input.
const inputs = ['pointerdown','pointermove','touchstart','wheel','keydown','click','input','submit'];
const passiveInputs = new Set(['pointermove','touchstart','wheel']);
const capture = event => ({capture:true,passive:passiveInputs.has(event)});

export function createInactivityMonitor({window,document,storage,onExpire,now=Date.now}) {
  let active=false, stamp=0, lastPersisted=0, timer=null;

  function persist() {
    storage.setItem(lastActivityKey,String(stamp));
    lastPersisted=stamp;
  }

  function stop() {
    if (!active) return;
    active=false;
    window.clearTimeout(timer);
    timer=null;
    for (const event of inputs) document.removeEventListener(event,onInput,true);
    document.removeEventListener('visibilitychange',check);
    document.removeEventListener('resume',check);
    window.removeEventListener('focus',check);
    window.removeEventListener('pageshow',check);
    window.removeEventListener('pagehide',persist);
  }

  function check() {
    if (!active) return false;
    if (!expired(stamp,now())) return true;
    stop();
    onExpire();
    return false;
  }

  function schedule() {
    timer=window.setTimeout(()=>{
      if (check()) schedule();
    },Math.max(0,idleLimit-(now()-stamp)));
  }

  function onInput(event) {
    if (document.hidden || !event.isTrusted) return;
    // The first input after a long sleep must not revive the old session.
    if (!check()) {
      if (event.cancelable && !passiveInputs.has(event.type)) event.preventDefault();
      event.stopImmediatePropagation();
      return;
    }
    stamp=now();
    if (stamp-lastPersisted>=1000) persist();
  }

  function start({fresh=false}={}) {
    stop();
    const previous=storage.getItem(lastActivityKey);
    if (!fresh && previous!=null && expired(previous,now())) {
      onExpire();
      return false;
    }
    stamp=fresh || previous==null ? now() : Number(previous);
    persist();
    active=true;
    for (const event of inputs) document.addEventListener(event,onInput,capture(event));
    document.addEventListener('visibilitychange',check);
    document.addEventListener('resume',check);
    window.addEventListener('focus',check);
    window.addEventListener('pageshow',check);
    window.addEventListener('pagehide',persist);
    schedule();
    return true;
  }

  return { start, stop, check };
}
