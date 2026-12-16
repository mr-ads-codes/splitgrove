import { authConfig } from './auth-config.mjs?v=3';
import { hasAuthConfig, loginIdentifier, normalizeUsername, usernamePattern } from './auth-rules.mjs';
import { activateLedger } from './app.mjs?v=12';
import { createInactivityMonitor, idleNoticeKey, lastActivityKey, storedSessionExpired } from './inactivity.mjs';
import { displayNameMax, displayNameError, normalizeDisplayName } from './display-name.mjs';

const $ = id => document.getElementById(id);
const query = new URLSearchParams(location.search);
const fragment = new URLSearchParams(location.hash.slice(1));
const testing = authConfig.environment === 'testing';
const testEmailDisabled = testing && !authConfig.emailDeliveryEnabled;
const inviteStorageKey = testing ? 'splitgrove-invite-testing-v1' : 'splitgrove-invite';
const minPasswordLength = 6;
const passwordHint = `Use at least ${minPasswordLength} characters.`;
{
  const configured = hasAuthConfig(authConfig);
  const incomingInvite = fragment.get('invite');
  if (incomingInvite && /^[a-f0-9]{64}$/i.test(incomingInvite)) {
    sessionStorage.setItem(inviteStorageKey,incomingInvite);
    history.replaceState(null,'',location.pathname+location.search);
  }
  const screen = {
    signin: ['Welcome back',testEmailDisabled ? 'Sign in with a testing account. Your live account and ledgers are on splitgrove.com.' : 'Sign in with your username or email.','Sign in'],
    signup: ['Create an account','We’ll send a link to activate your account. '+passwordHint,'Create account'],
    forgot: ['Reset your password','Enter the email address you used to sign up.','Send reset link'],
    resend: ['Resend activation link','Enter the email address you used to sign up.','Send activation link'],
    verify: ['Verify your email','Confirm this email address to activate your Splitgrove account.','Verify email'],
    recovery: ['Reset your password','Continue to choose a new password for your Splitgrove account.','Continue to reset'],
    reset: ['Choose a new password',passwordHint,'Update password'],
    home: ['You’re signed in','Your account is active. If the ledger is unavailable, refresh to try loading it again.','Sign out']
  };
  const initialView = testEmailDisabled ? 'signin' : query.get('view');
  const callbackView = ['verify','recovery'].includes(initialView);
  let view = ['signin','signup','forgot','resend','verify','recovery'].includes(initialView) ? initialView : 'signin';
  let emailLink = callbackView ? { token:fragment.get('token_hash'), code:query.get('code') } : null;
  let backend = null, auth = null, busy = false, recoveryVerified = false;
  let connecting = configured, idleSigningOut = false;
  const authStorageKey = testing ? 'splitgrove-testing-session-v1' : 'splitgrove-portal-session-v1';
  const recoveryKey = 'splitgrove-password-recovery';
  const inactivityMessage = 'You were signed out after 30 minutes of inactivity. Please sign in again.';
  const showIdleNotice = sessionStorage.getItem(idleNoticeKey)==='1' || storedSessionExpired(sessionStorage);
  if (showIdleNotice) {
    clearLocalAuth(callbackView);
    sessionStorage.removeItem(idleNoticeKey);
    if (!callbackView) view='signin';
  }
  const idle = createInactivityMonitor({window,document,storage:sessionStorage,onExpire:signOutInactive});
  if (emailLink?.code) {
    // Keep legacy PKCE codes out of the query string; use the in-memory copy.
    history.replaceState(null,'',returnUrl(initialView)+location.hash);
  }

  function field(label, name, type, autocomplete, props = {}) {
    const group = document.createElement('div');
    group.className = 'auth-field';
    const l = document.createElement('label'); l.htmlFor = name; l.textContent = label;
    const input = Object.assign(document.createElement('input'), { id:name,name,type,autocomplete,required:true,...props });
    group.append(l);
    if (type === 'password') {
      const row = document.createElement('div'); row.className = 'password-row';
      const toggle = document.createElement('button'); toggle.type = 'button';
      toggle.textContent = 'Show';
      toggle.setAttribute('aria-label',`Show ${label.toLowerCase()}`);
      toggle.setAttribute('aria-controls',name);
      toggle.onclick = () => {
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        toggle.textContent = show ? 'Hide' : 'Show';
        toggle.setAttribute('aria-label',`${toggle.textContent} ${label.toLowerCase()}`);
      };
      row.append(input,toggle);group.append(row);
    } else group.append(input);
    $('auth-fields').append(group);
  }
  function message(text, isError = false) {
    $('auth-error').textContent = isError ? text : '';
    $('auth-status').textContent = isError ? '' : text;
    $('auth-status').hidden = isError || !text;
  }
  function updateAvailability() {
    const notice = $('auth-config-note');
    const awaitingLink = view === 'verify' || view === 'recovery';
    $('auth-intro').textContent = screen[view][1];
    notice.hidden = Boolean(auth);
    notice.textContent = connecting ? 'Connecting to Splitgrove…'
      : 'The account service is unavailable. Please refresh or try again later.';
    $('auth-submit').textContent = screen[view][2];
    $('auth-submit').disabled = busy || idleSigningOut || !auth || (awaitingLink && !emailLink?.token && !emailLink?.code);
  }
  function render(next = view, focus = false) {
    view = next;
    $('account-title').textContent = screen[view][0];
    updateAvailability();
    $('auth-fields').replaceChildren();
    if (view === 'signin') field('Username or email','identifier','text','username',{maxLength:254,autocapitalize:'none',spellcheck:false});
    if (view === 'signup') {
      field('Your name','display_name','text','name',{maxLength:displayNameMax*2,autocapitalize:'words',placeholder:'Name shown to group members'});
      field('Username (for sign-in)','username','text','username',{minLength:3,maxLength:24,pattern:'[A-Za-z0-9_]{3,24}',title:'Use 3–24 letters, numbers or underscores.',autocapitalize:'none',spellcheck:false});
    }
    if (['signup','forgot','resend'].includes(view)) field('Email address','email','email','email',{maxLength:254,placeholder:'you@gmail.com',autocapitalize:'none',spellcheck:false});
    if (['signin','signup','reset'].includes(view)) {
      field(view === 'reset' ? 'New password' : 'Password','password','password',view === 'signin' ? 'current-password' : 'new-password',{minLength:view === 'signin' ? 0 : minPasswordLength,maxLength:72});
      if (view === 'signup' || view === 'reset') field('Confirm password','confirmation','password','new-password',{minLength:minPasswordLength,maxLength:72});
    }
    const links = view === 'signin' ? (testEmailDisabled ? [] : [['signup','Create an account'],['forgot','Forgot password?'],['resend','Resend activation link']])
      : view === 'verify' ? [['resend','Get a new activation link'],['signin','Back to sign in']]
      : view === 'recovery' ? [['forgot','Get a new reset link'],['signin','Back to sign in']]
      : view === 'home' ? [] : [['signin','Back to sign in']];
    $('auth-switches').replaceChildren(...links.map(([target,label])=>{
      const link = document.createElement('button');link.type='button';link.textContent=label;
      link.onclick=()=>changeView(target);return link;
    }));
    if (focus) ($('auth-fields').querySelector(':enabled') ?? (!$('auth-submit').disabled ? $('auth-submit') : $('auth-switches').querySelector('button')))?.focus();
  }
  async function changeView(next) {
    if (busy || idleSigningOut) return;
    if (view === 'reset' && recoveryVerified) {
      // Do not turn a password-recovery session into a regular login.
      busy = true;
      try { const {error} = await auth.signOut({scope:'local'}); if(error) throw error; }
      catch { message('Could not end the recovery session. Please try again.',true);return; }
      finally { busy = false; }
      recoveryVerified = false;
      sessionStorage.removeItem(recoveryKey);
      stopIdleSession();
    }
    if (emailLink) clearEmailLink();
    message('');render(next,true);
  }
  function returnUrl(kind) {
    const url = new URL(location.pathname,location.origin);
    url.searchParams.set('view',kind);
    if (testing) url.searchParams.set('channel','testing');
    return url.href;
  }
  function clearEmailLink() {
    emailLink = null;
    history.replaceState(null,'',location.pathname);
  }
  function checkEmailError(error, fallback) {
    if (!error) return;
    if (error.status === 429) throw new Error('Too many email requests. Wait a few minutes and try again.');
    if (error.name === 'AuthRetryableFetchError') throw new Error('Can’t reach the account service. Check your connection and try again.');
    if (error.status >= 500 || error.code === 'email_address_not_authorized') throw new Error('We couldn’t send the email right now. Please try again later.');
    // Keep reset and resend responses neutral about whether an account exists.
    if (fallback && !['user_not_found','email_not_confirmed','email_already_confirmed'].includes(error.code)) throw new Error(fallback);
  }
  function stopIdleSession() {
    idle.stop();
    sessionStorage.removeItem(lastActivityKey);
  }
  function clearLocalAuth(keepVerifier = false) {
    sessionStorage.removeItem(authStorageKey);
    if (!keepVerifier) sessionStorage.removeItem(authStorageKey+'-code-verifier');
    sessionStorage.removeItem(recoveryKey);
    sessionStorage.removeItem(lastActivityKey);
  }
  function signOutInactive() {
    if (idleSigningOut) return;
    idleSigningOut=true;
    recoveryVerified=false;
    sessionStorage.setItem(idleNoticeKey,'1');
    $('ledger-shell').hidden=true;
    $('ledger-skip').hidden=true;
    for (const id of ['dialog','mobile-menu']) if ($(id).open) $(id).close();
    $('account').hidden=false;
    render('signin');
    message(inactivityMessage);
    let finished=false;
    const finish=()=>{
      if (finished) return;
      finished=true;
      window.clearTimeout(fallback);
      clearLocalAuth();
      location.replace(location.pathname);
    };
    // Fail closed in this tab even if Supabase cannot be reached.
    const fallback=window.setTimeout(finish,1800);
    void Promise.resolve().then(async ()=>{
      try { await auth.stopAutoRefresh(); } catch {}
      if (!finished) await auth.signOut({scope:'local'});
    }).then(finish,finish);
  }
  const openWorkspace = async (fresh = false) => {
    if (!idle.start({fresh})) return;
    try { await activateLedger(backend,sessionStorage.getItem(inviteStorageKey),idle.check); }
    catch { if (!idleSigningOut) message('Your account is active, but the ledger could not be loaded. Please refresh or try again later.',true); }
  };
  for (const id of ['ledger-signout','mobile-signout']) $(id).addEventListener('click',async event=>{
    const button=event.currentTarget;
    button.disabled=true;
    let result;try {result=await auth.signOut({scope:'local'});} catch {}
    if (!result || result.error) { button.disabled=false;$('status').textContent='Could not sign out. Please try again.';return; }
    stopIdleSession();
    location.replace(location.pathname);
  });
  async function signIn(identifier, password) {
    const credentials = loginIdentifier(identifier);
    if (!credentials) throw new Error('Enter your username or email address.');
    if (credentials.email) {
      const {error} = await auth.signInWithPassword({email:credentials.email,password});
      if (error) throw new Error('Could not sign in. Check your username or email, password, and email verification.');
      return;
    }
    const response = await fetch(authConfig.url.replace(/\/$/,'')+'/functions/v1/username-login',{
      method:'POST',cache:'no-store',headers:{'Content-Type':'application/json','apikey':authConfig.publishableKey},
      body:JSON.stringify({username:credentials.username,password})
    });
    if (response.status === 429) throw new Error('Too many attempts. Try again later, or use your email address.');
    if (!response.ok) throw new Error('Could not sign in. Check your username or email, password, and email verification.');
    const {access_token,refresh_token}=await response.json();
    const {error} = await auth.setSession({access_token,refresh_token});
    if(error) throw new Error('Could not start your session. Please try again.');
  }
  $('auth-form').addEventListener('submit',async event=>{
    event.preventDefault(); if (busy || idleSigningOut) return;
    const data = new FormData(event.target), email = String(data.get('email') ?? '').trim().toLowerCase();
    const password = String(data.get('password') ?? '');
    const pending = view; let next = view, note = '';
    if (!auth) {
      message(connecting ? 'Still connecting. Try again in a moment.' : 'Can’t reach the account service. Refresh to try again.',true);
      return;
    }
    message(''); busy = true; $('auth-submit').disabled = true; $('auth-form').setAttribute('aria-busy','true');
    try {
      if (['signup','reset'].includes(pending)) {
        if (password.length < minPasswordLength) throw new Error(passwordHint);
        if (new TextEncoder().encode(password).length > 72) throw new Error('Use a shorter password with fewer multibyte characters.');
        if (password !== data.get('confirmation')) throw new Error('The two passwords don’t match.');
      }
      const username = pending === 'signup' ? normalizeUsername(data.get('username')) : null;
      if (pending === 'signup' && !usernamePattern.test(username)) throw new Error('Choose 3–24 letters, numbers or underscores for your username.');
      if (pending === 'signin') { await signIn(data.get('identifier'),password); next = 'home'; }
      if (pending === 'signup') {
        const display_name=normalizeDisplayName(data.get('display_name'));
        if (!display_name) throw new Error(displayNameError);
        const {data: result,error} = await auth.signUp({email,password,options:{data:{username,display_name},emailRedirectTo:returnUrl('verify')}});
        checkEmailError(error);
        if (error) throw new Error('Could not create the account. Try a different username or check your details.');
        if (result?.session) await auth.signOut({scope:'local'});
        next='signin';note='Check your inbox and spam folder. Open the newest Splitgrove email and select Verify email before signing in.';
      }
      if (pending === 'forgot') {
        const {error} = await auth.resetPasswordForEmail(email,{redirectTo:returnUrl('recovery')});
        checkEmailError(error,'Could not request a reset link. Check your email address and try again.');
        next='signin';note='If an account exists for that email, a reset link will arrive. Use the newest email and check your spam folder if needed.';
      }
      if (pending === 'resend') {
        const {error}=await auth.resend({type:'signup',email,options:{emailRedirectTo:returnUrl('verify')}});
        checkEmailError(error,'Could not request an activation link. Check your email address and try again.');
        next='signin';note='If this account still needs activation, an email will arrive with a new link. Use the newest email.';
      }
      if (pending === 'verify' || pending === 'recovery') {
        const {token,code} = emailLink ?? {};
        if (!token && !code) throw new Error('This email link is incomplete. Use the newest email or get a new link below.');
        const {error} = token
          ? await auth.verifyOtp({token_hash:token,type:pending === 'verify' ? 'email' : 'recovery'})
          : await auth.exchangeCodeForSession(code);
        if (error) {
          if (error.name === 'AuthRetryableFetchError' || error.status >= 500) throw new Error('Could not check this link. Check your connection and try again.');
          if (error.status === 429) throw new Error('Too many requests. Wait a few minutes and try again.');
          clearEmailLink();
          throw new Error(pending === 'verify'
            ? 'This link has expired or was already used. Get a new activation link, or sign in if your email is already verified.'
            : 'This link has expired or was already used. Get a new reset link below.');
        }
        clearEmailLink();
        if (pending === 'recovery') {
          sessionStorage.setItem(recoveryKey,'1');
          recoveryVerified = true;
          next = 'reset';
        } else {
          const {error:signOutError} = await auth.signOut({scope:'local'});
          if (signOutError) throw new Error('Your email is verified. Refresh the page to continue.');
          next = 'signin';note = 'Your email is verified. You can now sign in.';
        }
      }
      if (pending === 'reset') {
        if (!recoveryVerified) throw new Error('Open a fresh password reset link first.');
        const {error} = await auth.updateUser({password});
        if (error) throw new Error('Could not update the password. Try a different password or request a new link.');
        const {error: signOutError} = await auth.signOut({scope:'global'});
        if (signOutError) {
          const {error: localError} = await auth.signOut({scope:'local'});
          if(localError) throw new Error('Your password was updated. Close this tab to end the recovery session.');
        }
        recoveryVerified=false;sessionStorage.removeItem(recoveryKey);stopIdleSession();next='signin';note='Password updated. Sign in with your new password.';
      }
      if (pending === 'home') {
        const {error} = await auth.signOut({scope:'local'});
        if (error) throw new Error('Could not sign out. Please try again.');
        stopIdleSession();
        next='signin';note='You’ve signed out.';
      }
    } catch (err) {
      if (err instanceof TypeError) message('Unable to connect. Please try again.',true);
      else message(err.message ?? 'Something went wrong. Please try again.',true);
    } finally {
      busy=false; $('auth-form').removeAttribute('aria-busy');
      if (!idleSigningOut) {
        if (next !== pending) render(next,true); else updateAvailability();
        if (note) message(note);
        if (next==='reset'&&pending==='recovery') idle.start({fresh:true});
        if (next==='home'&&pending==='signin') await openWorkspace(true);
      }
    }
  });
  render();
  if (callbackView && !emailLink?.token && !emailLink?.code) {
    message('This email link is incomplete. Open the newest email or get a new link below.',true);
  } else if (showIdleNotice && !callbackView) message(inactivityMessage);
  if (configured) {
    try {
      const {createClient} = await import('./supabase.mjs');
      backend=createClient(authConfig.url,authConfig.publishableKey,{auth:{flowType:'pkce',detectSessionInUrl:false,storage:window.sessionStorage,storageKey:authStorageKey}});
      auth=backend.auth;
      if (!callbackView && !showIdleNotice) {
        // Use the local session only to decide whether a server-side user check is needed.
        // A first-time visitor without a session is not a connection error.
        const {data:cached}=await auth.getSession();
        const {data}=cached?.session ? await auth.getUser() : {};
        if(data?.user && sessionStorage.getItem(recoveryKey)==='1') {
          if (idle.start()) { recoveryVerified=true;render('reset'); }
        }
        else if(data?.user?.email_confirmed_at) {render('home');await openWorkspace();}
      }
    } catch(err) {
      message(err instanceof TypeError?'Could not connect to the account service.':err.message,true);
    } finally {
      connecting = false;
      updateAvailability();
    }
  }
}
