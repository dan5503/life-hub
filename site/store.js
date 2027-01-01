// Talks to the database. The key below is meant to be public: it opens nothing until the owner signs in.
export const HUB_URL='https://nsztlfsgtiasgaayxrrq.supabase.co';
const HUB_KEY='sb_publishable_80uYsT3xJ5Z0CDU2IEewsg_11PCKNcx';
export const sb=supabase.createClient(HUB_URL,HUB_KEY,{auth:{storageKey:'lifehub-auth',detectSessionInUrl:false}});

/** Ask one of the hub's server functions to do something. Throws an Error with words fit to show. */
const call=async(name,action,more={})=>{
  const {data:{session}}=await sb.auth.getSession();
  let r;
  try{r=await fetch(HUB_URL+'/functions/v1/'+name,{method:'POST',headers:{'Content-Type':'application/json',apikey:HUB_KEY,...(session?{Authorization:'Bearer '+session.access_token}:{})},body:JSON.stringify({action,...more})})}
  catch{throw new Error("Can't reach the hub. Check your connection.")}
  const out=await r.json().catch(()=>({}));
  if(!r.ok)throw new Error(out.error||'Something went wrong. Try again.');
  return out;
};
export const callHub=(action,more)=>call('hub',action,more);
export const callMail=(action,more)=>call('mail',action,more);
export const callHealth=(action,more)=>call('health',action,more);
export const callPhone=(action,more)=>call('phone',action,more);

const PAGE=1000;
/** The sorted saved posts from other apps. Read when that tab opens, not with everything else. */
export const fetchSaved=async()=>{
  const rows=[];
  for(let from=0;;from+=PAGE){
    const {data,error}=await sb.from('saved').select('id,data').order('id').range(from,from+PAGE-1);
    if(error)throw error;
    rows.push(...data);if(data.length<PAGE)return rows.map(r=>({...r.data,id:r.id}));
  }
};
/** Everything saved, kept in memory and refreshed whenever the app comes back into view. */
export const openDb=(names,online)=>{
  const cache=Object.fromEntries(names.map(n=>[n,new Map()])),subs={};
  let writing=0,changes=0,pulling=null,loaded=false;
  const fire=n=>(subs[n]||[]).forEach(f=>f({docs:[...cache[n]].map(([id,v])=>({id,data:()=>v}))}));
  const fetchAll=async()=>{
    const rows=[];
    for(let from=0;;from+=PAGE){
      const {data,error}=await sb.from('docs').select('coll,id,data').order('coll').order('id').range(from,from+PAGE-1);
      if(error)throw error;
      rows.push(...data);if(data.length<PAGE)return rows;
    }
  };
  const pull=()=>pulling??=(async()=>{
    try{
      for(let go=0;go<5;go++){
        const at=changes,rows=await fetchAll();
        if(writing||at!==changes){await new Promise(r=>setTimeout(r,600));continue} // something was saved meanwhile, so this copy is old
        const next=Object.fromEntries(names.map(n=>[n,new Map()]));
        for(const r of rows)next[r.coll]?.set(r.id,r.data);
        for(const n of names){
          const same=loaded&&JSON.stringify([...next[n]])===JSON.stringify([...cache[n]].sort((a,b)=>a[0]<b[0]?-1:1));
          cache[n]=next[n];if(!same)fire(n);
        }
        loaded=true;break;
      }
      online(true);
    }catch(e){console.warn('refresh failed',e?.message);online(false)}
    finally{pulling=null}
  })();
  // Show the change at once, then save it. If saving fails, put things back.
  const write=async(n,id,value,send)=>{
    const had=cache[n].has(id),old=cache[n].get(id);
    value===undefined?cache[n].delete(id):cache[n].set(id,value);
    writing++;changes++;fire(n);
    try{const {error}=await send();if(error)throw error;online(true)}
    catch(e){if(cache[n].get(id)===value){had?cache[n].set(id,old):cache[n].delete(id);fire(n)}throw e}
    finally{writing--;changes++}
  };
  const wake=()=>document.visibilityState==='visible'&&pull();
  addEventListener('visibilitychange',wake);addEventListener('online',wake);addEventListener('offline',()=>online(false));
  setInterval(wake,120000);if(!navigator.onLine)online(false);pull();
  return{
    pull,
    collection:n=>({
      doc:(id=crypto.randomUUID())=>({id,
        set:v=>{const data=JSON.parse(JSON.stringify(v));return write(n,id,data,()=>sb.from('docs').upsert({coll:n,id,data},{onConflict:'user_id,coll,id'}))},
        delete:()=>write(n,id,undefined,()=>sb.from('docs').delete().eq('coll',n).eq('id',id))}),
      onSnapshot:f=>{(subs[n]??=[]).push(f);if(loaded)fire(n)}
    })
  };
};
