import { authConfig } from './auth-config.mjs';
import { authActionMode, hasAuthConfig, loginIdentifier, normalizeUsername, usernamePattern } from './auth-rules.mjs';
import { activateLedger } from './app.mjs';

const $ = id => document.getElementById(id);
const query = new URLSearchParams(location.search);
const fragment = new URLSearchParams(location.hash.slice(1));
{
  const configured = hasAuthConfig(authConfig);
  const incomingInvite = fragment.get('invite');
  if (incomingInvite && /^[a-f0-9]{64}$/i.test(incomingInvite)) {
    sessionStorage.setItem('splitgrove-invite',incomingInvite);
    history.replaceState(null,'',location.pathname+location.search);
  }
  const screen = {
    signin: ['Welcome back','Sign in with your username or email.','Sign in'],
    signup: ['Create an account','Use Gmail or another email address. We’ll send a link to activate your account.','Create account'],
    forgot: ['Reset your password','Enter the email address you used to sign up.','Send reset link'],
    resend: ['Resend activation link','Enter the email address you used to sign up.','Send activation link'],
    reset: ['Choose a new password','Use at least 12 characters.','Update password'],
    home: ['You’re signed in','Your account is active. If the ledger is unavailable, refresh to try loading it again.','Sign out']
  };
  const initialView = query.get('view');
  let view = ['signin','signup','forgot','resend'].includes(initialView) ? initialView : 'signin';
  let backend = null, auth = null, busy = false, recoveryVerified = false;
  let connecting = configured;
  const recoveryKey = 'splitgrove-password-recovery';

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
    const mode = authActionMode(view,Boolean(auth),authConfig.emailDeliveryEnabled);
    const notice = $('auth-config-note');
    const emailUnavailable = mode === 'email-unavailable';
    $('auth-intro').textContent = emailUnavailable ? 'This action needs email delivery.' : screen[view][1];
    notice.hidden = mode === 'live';
    notice.textContent = emailUnavailable
      ? 'Account emails are temporarily unavailable. If you already have a verified account, you can still sign in.'
      : connecting ? 'Connecting to Splitgrove…'
      : 'The account service is unavailable. Please refresh or try again later.';
    $('auth-submit').textContent = screen[view][2];
    $('auth-submit').disabled = busy || mode !== 'live';
    $('auth-submit').hidden = emailUnavailable;
    $('auth-fields').hidden = emailUnavailable;
  }
  function render(next = view, focus = false) {
    view = next;
    $('account-title').textContent = screen[view][0];
    updateAvailability();
    $('auth-fields').replaceChildren();
    if (view === 'signin') field('Username or email','identifier','text','username',{maxLength:254,autocapitalize:'none',spellcheck:false});
    if (view === 'signup') field('Username','username','text','username',{minLength:3,maxLength:24,pattern:'[A-Za-z0-9_]{3,24}',title:'Use 3–24 letters, numbers or underscores.',autocapitalize:'none',spellcheck:false});
    if (['signup','forgot','resend'].includes(view)) field('Email address','email','email','email',{maxLength:254,placeholder:'you@gmail.com',autocapitalize:'none',spellcheck:false});
    if (['signin','signup','reset'].includes(view)) {
      field(view === 'reset' ? 'New password' : 'Password','password','password',view === 'signin' ? 'current-password' : 'new-password',{minLength:view === 'signin' ? 0 : 12,maxLength:72});
      if (view === 'signup' || view === 'reset') field('Confirm password','confirmation','password','new-password',{minLength:12,maxLength:72});
    }
    const links = view === 'signin' ? [['signup','Create an account'],['forgot','Forgot password?'],['resend','Resend activation link']] : view === 'home' ? [] : [['signin','Back to sign in']];
    $('auth-switches').replaceChildren(...links.map(([target,label])=>{
      const link = document.createElement('button');link.type='button';link.textContent=label;
      link.onclick=()=>changeView(target);return link;
    }));
    if (focus) ($('auth-fields').querySelector(':enabled') ?? $('auth-switches').querySelector('button') ?? $('auth-submit')).focus();
  }
  async function changeView(next) {
    if (busy) return;
    if (view === 'reset' && recoveryVerified) {
      // Do not turn a password-recovery session into a regular login.
      busy = true;
      try { const {error} = await auth.signOut({scope:'local'}); if(error) throw error; }
      catch { message('Could not end the recovery session. Please try again.',true);return; }
      finally { busy = false; }
      recoveryVerified = false;
      sessionStorage.removeItem(recoveryKey);
    }
    message('');render(next,true);
  }
  function returnUrl(kind) {
    const url = new URL(location.pathname,location.origin);
    url.searchParams.set('view',kind);
    return url.href;
  }
  function cleanCallback() {
    history.replaceState(null,'',location.pathname);
  }
  const openWorkspace = async () => {
    try { await activateLedger(backend,sessionStorage.getItem('splitgrove-invite')); }
    catch { message('Your account is active, but the ledger could not be loaded. Please refresh or try again later.',true); }
  };
  $('ledger-signout').addEventListener('click',async event=>{
    const button=event.currentTarget;
    button.disabled=true;
    let result;try {result=await auth.signOut({scope:'local'});} catch {}
    if (!result || result.error) { button.disabled=false;$('status').textContent='Could not sign out. Please try again.';return; }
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
    event.preventDefault(); if (busy) return;
    const data = new FormData(event.target), email = String(data.get('email') ?? '').trim().toLowerCase();
    const password = String(data.get('password') ?? '');
    const pending = view; let next = view, note = '';
    const mode = authActionMode(pending,Boolean(auth),authConfig.emailDeliveryEnabled);
    if (mode !== 'live') {
      if (mode === 'email-unavailable') return;
      message(connecting ? 'Still connecting. Try again in a moment.' : 'Can’t reach the account service. Refresh to try again.',true);
      return;
    }
    message(''); busy = true; $('auth-submit').disabled = true; $('auth-form').setAttribute('aria-busy','true');
    try {
      if (['signup','reset'].includes(pending)) {
        if (new TextEncoder().encode(password).length > 72) throw new Error('Use a shorter password with fewer multibyte characters.');
        if (password !== data.get('confirmation')) throw new Error('The two passwords don’t match.');
      }
      const username = pending === 'signup' ? normalizeUsername(data.get('username')) : null;
      if (pending === 'signup' && !usernamePattern.test(username)) throw new Error('Choose 3–24 letters, numbers or underscores for your username.');
      if (pending === 'signin') { await signIn(data.get('identifier'),password); next = 'home'; }
      if (pending === 'signup') {
        const {data: result,error} = await auth.signUp({email,password,options:{data:{username},emailRedirectTo:returnUrl('verify')}});
        if (error) throw new Error(error.status === 429 ? 'Too many requests. Please try again later.' : 'Could not create the account. Try a different username or check your details.');
        if (result?.session) await auth.signOut({scope:'local'});
        next='signin';note='Check your email for the confirmation link, then sign in.';
      }
      if (pending === 'forgot') {
        const {error} = await auth.resetPasswordForEmail(email,{redirectTo:returnUrl('recovery')});
        if (error?.status === 429) throw new Error('Too many requests. Please try again later.');
        if (error && error.status >= 500) throw new Error('Email delivery is temporarily unavailable. Try again later.');
        next='signin';note='If an account exists for that email, you’ll receive a reset link.';
      }
      if (pending === 'resend') {
        const {error}=await auth.resend({type:'signup',email,options:{emailRedirectTo:returnUrl('verify')}});
        if(error?.status===429)throw new Error('Too many requests. Please try again later.');
        if(error&&error.status>=500)throw new Error('Email delivery is temporarily unavailable. Try again later.');
        next='signin';note='If this account still needs activation, an email will arrive with a new link.';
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
        recoveryVerified=false;sessionStorage.removeItem(recoveryKey);next='signin';note='Password updated. Sign in with your new password.';
      }
      if (pending === 'home') {
        const {error} = await auth.signOut({scope:'local'});
        if (error) throw new Error('Could not sign out. Please try again.');
        next='signin';note='You’ve signed out.';
      }
    } catch (err) {
      if (err instanceof TypeError) message('Unable to connect. Please try again.',true);
      else message(err.message ?? 'Something went wrong. Please try again.',true);
    } finally {
      busy=false; $('auth-form').removeAttribute('aria-busy');
      if (next !== pending) render(next,true); else updateAvailability();
      if (note) message(note);
      if (next==='home'&&pending==='signin') await openWorkspace();
    }
  });
  render();
  if (configured) {
    try {
      const {createClient} = await import('./supabase.mjs');
      backend=createClient(authConfig.url,authConfig.publishableKey,{auth:{flowType:'pkce',detectSessionInUrl:false,storage:window.sessionStorage,storageKey:'splitgrove-portal-session-v1'}});
      auth=backend.auth;
      if (initialView === 'verify' || initialView === 'recovery') {
        const token = fragment.get('token_hash'), code = query.get('code');
        cleanCallback();
        if (!token && !code) throw new Error('The email link is incomplete or expired. Request a fresh link.');
        const {error}=token ? await auth.verifyOtp({token_hash:token,type:initialView==='verify'?'email':'recovery'}) : await auth.exchangeCodeForSession(code);
        if (error) throw new Error('That email link is expired or already used. Please request a new one.');
        if (initialView === 'recovery') { sessionStorage.setItem(recoveryKey,'1');recoveryVerified=true;render('reset'); }
        else { await auth.signOut({scope:'local'});render('signin');message('Your email is verified. You can now sign in.'); }
      } else {
        // Use the local session only to decide whether a server-side user check is needed.
        // A first-time visitor without a session is not a connection error.
        const {data:cached}=await auth.getSession();
        const {data}=cached?.session ? await auth.getUser() : {};
        if(data?.user && sessionStorage.getItem(recoveryKey)==='1') { recoveryVerified=true;render('reset'); }
        else if(data?.user?.email_confirmed_at) {render('home');await openWorkspace();}
      }
    } catch(err) {
      if (initialView === 'verify' || initialView === 'recovery') render('signin');
      message(err instanceof TypeError?'Could not connect to the account service.':err.message,true);
    } finally {
      connecting = false;
      updateAvailability();
    }
  }
}
