// Keeps the app's own files for opening offline, and shows alerts. Saved things are never stored here.
const CACHE='lifehub-10';
const FILES=['./','app.css','app.js','store.js','routine.js','routine.json','steps.js','player.js','tune.js','tap.js','saved.js','custom.js','editor.js','vendor/supabase.js','manifest.webmanifest','icons/192.png'];
addEventListener('install',e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(FILES)).then(()=>skipWaiting())));
addEventListener('activate',e=>e.waitUntil((async()=>{
  for(const k of await caches.keys())if(k.startsWith('lifehub-')&&k!==CACHE)await caches.delete(k);
  await clients.claim();
})()));
addEventListener('fetch',e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||!u.href.startsWith(registration.scope)||u.pathname.endsWith('.shortcut'))return;
  e.respondWith((async()=>{
    const c=await caches.open(CACHE);
    try{
      const r=await fetch(e.request.mode==='navigate'?u.pathname:e.request,{cache:'no-cache',signal:AbortSignal.timeout(6000)});
      if(r.ok)c.put(u.pathname,r.clone());
      return r;
    }catch(err){const kept=await c.match(u.pathname);if(kept)return kept;throw err}
  })());
});
addEventListener('push',e=>{
  let n={};try{n=e.data.json()}catch{}
  e.waitUntil(registration.showNotification(n.title||'Life Hub',{body:n.body||'',tag:n.tag,data:{go:n.go||''},icon:'icons/192.png',badge:'icons/192.png'}));
});
addEventListener('notificationclick',e=>{
  e.notification.close();
  const go=/^[\w-]+$/.test(e.notification.data?.go)?e.notification.data.go:'';
  e.waitUntil((async()=>{
    const open=(await clients.matchAll({type:'window'})).find(c=>c.url.startsWith(registration.scope));
    if(!open)return clients.openWindow('./#'+(go||'today'));
    if(go)open.postMessage({go});
    return open.focus();
  })());
});
