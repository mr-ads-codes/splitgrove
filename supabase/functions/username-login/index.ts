const env = (key: string) => Deno.env.get(key);

function projectKey(jsonName: string, legacyName: string): string | undefined {
  try { const keys = JSON.parse(env(jsonName) ?? '{}'); return keys.default ?? env(legacyName); }
  catch { return env(legacyName); }
}

async function boundedBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw Error('Missing body');
  const decoder = new TextDecoder();
  let count = 0, text = '';
  try {
    for (;;) {
      const {done,value} = await reader.read(); if (done) break;
      count+=value.byteLength;
      if (count > 4096) { await reader.cancel(); throw Error('Body too large'); }
      text+=decoder.decode(value,{stream:true});
    }
    return JSON.parse(text+decoder.decode());
  } finally { reader.releaseLock(); }
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get('origin');
  const allowed = (env('TABWOVEN_ALLOWED_ORIGINS') ?? 'https://tabwoven.mr-ads.chatgpt.site').split(',').map(v => v.trim()).filter(Boolean);
  allowed.push('https://mr-ads-codes.github.io','https://splitgrove.localhost','capacitor://splitgrove.localhost');
  const headers: Record<string,string> = {'Cache-Control':'no-store','Content-Type':'application/json','Vary':'Origin'};
  const reply = (status:number, data:unknown) => new Response(JSON.stringify(data),{status,headers});
  if (!origin || !allowed.includes(origin)) return reply(403,{error:'Request not allowed.'});
  headers['Access-Control-Allow-Origin']=origin;
  headers['Access-Control-Allow-Headers']='content-type, apikey';
  headers['Access-Control-Allow-Methods']='OPTIONS, POST';
  if (request.method==='OPTIONS') return new Response(null,{status:204,headers});
  if (request.method!=='POST') return reply(405,{error:'Method not allowed.'});
  const invalid=()=>reply(401,{error:'Could not sign in.'});
  const unavailable=()=>reply(503,{error:'Sign-in service unavailable.'});
  let payload;
  try { payload=await boundedBody(request); } catch { return reply(400,{error:'Invalid request.'}); }
  const {username,password}=payload ?? {};
  if (typeof username!=='string'||!/^[a-z0-9_]{3,24}$/.test(username)||typeof password!=='string'||!password||new TextEncoder().encode(password).length>72) return invalid();
  const url=env('SUPABASE_URL');
  const admin=projectKey('SUPABASE_SECRET_KEYS','SUPABASE_SERVICE_ROLE_KEY');
  const client=projectKey('SUPABASE_PUBLISHABLE_KEYS','SUPABASE_ANON_KEY');
  if(!url||!admin||!client) return unavailable();
  try {
    const rpcHeaders:Record<string,string>={apikey:admin,'Content-Type':'application/json'};
    if(admin.startsWith('eyJ'))rpcHeaders.Authorization='Bearer '+admin;
    const lookup=await fetch(url+'/rest/v1/rpc/tabwoven_username_login_lookup',{
      method:'POST',headers:rpcHeaders,body:JSON.stringify({p_username:username}),signal:AbortSignal.timeout(6000),redirect:'error'
    });
    if(!lookup.ok)return unavailable();
    const {allowed:lookupAllowed,email}=await lookup.json();
    if(!lookupAllowed)return reply(429,{error:'Try again later.'});
    // Use the unprivileged key for password verification; send no email to the caller.
    const verified=await fetch(url+'/auth/v1/token?grant_type=password',{
      method:'POST',headers:{apikey:client,'Content-Type':'application/json'},
      body:JSON.stringify({email:typeof email==='string'?email:'no-such-user@tabwoven.invalid',password}),
      signal:AbortSignal.timeout(6000),redirect:'error'
    });
    if(verified.status===429)return reply(429,{error:'Try again later.'});
    if(verified.status>=500)return unavailable();
    if(!verified.ok||typeof email!=='string')return invalid();
    const {access_token,refresh_token}=await verified.json();
    if(typeof access_token!=='string'||typeof refresh_token!=='string')return unavailable();
    return reply(200,{access_token,refresh_token});
  } catch { return unavailable(); }
});
