// Saved posts from other apps, sorted by topic. The list is long and rarely changes, so it loads when you open the tab.
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const NAMES={instagram:'Instagram',facebook:'Facebook'},SKIP='Probably skip',STEP=60;
let all=null,places=[],topic='All',from='',shown=STEP,load=null,tasks=null;
const good=u=>/^https:\/\//.test(u||'');
const month=ms=>ms?new Date(ms).toLocaleDateString('en-US',{month:'short',year:'numeric'}):'';
const inPlace=()=>all.filter(r=>!from||r.source===from);
const button=(kind,v,label,on)=>`<button data-saved="${kind}" data-v="${esc(v)}" aria-pressed="${on}">${esc(label)}</button>`;

/** The posts to list: a search looks through everything in the topic, and under All it also finds the ones marked skip. */
export const pickRows=(rows,topic,search)=>{
  const q=search.trim().toLowerCase();
  const r=topic===SKIP?rows.filter(x=>x.skip):topic==='All'?(q?rows:rows.filter(x=>!x.skip)):rows.filter(x=>!x.skip&&x.topic===topic);
  return q?r.filter(x=>[x.topic,x.title,x.by].join(' ').toLowerCase().includes(q)):r;
};
/** Topics with how many posts are worth a look in each, biggest first. */
export const topicsOf=rows=>{
  const n=new Map();for(const r of rows)if(!r.skip)n.set(r.topic,(n.get(r.topic)||0)+1);
  const skip=rows.filter(r=>r.skip).length;
  return[['All',rows.length-skip],...[...n].sort((a,b)=>b[1]-a[1]),...(skip?[[SKIP,skip]]:[])];
};
const SAY={on:'✓ Task',off:'+ Task'};
const taskButton=r=>{const t=tasks.find(r);return`<button class="plain totask" data-saved="task" data-v="${esc(r.id)}" aria-label="${t?'Open the task for':'Make a task from'} ${esc(r.pickTitle||r.title)}">${t?SAY.on:SAY.off}</button>`};
/** Brings the task buttons in line after a task was added, changed or deleted, without drawing the list again. */
export const markTasks=()=>{
  for(const b of $('saved').querySelectorAll('.totask')){
    const r=all.find(x=>x.id===b.dataset.v),t=r&&tasks.find(r),say=t?SAY.on:SAY.off;if(!r||b.textContent===say)continue;
    b.textContent=say;b.setAttribute('aria-label',(t?'Open the task for ':'Make a task from ')+(r.pickTitle||r.title));
  }
};
const list=()=>{
  const q=$('savedSearch').value,rows=pickRows(inPlace(),topic,q),mixed=topic==='All'||topic===SKIP;
  $('savedCount').textContent=rows.length?rows.length+(rows.length===1?' post':' posts'):'Nothing matches that search here.';
  $('savedList').innerHTML=rows.slice(0,shown).map(r=>{
    const inside=`<b dir="auto">${esc(r.title)}</b><small>${esc([r.by&&r.source==='instagram'?'@'+r.by.replace(/^@/,''):'',month(r.saved),mixed?r.topic:'',r.source==='instagram'?'':NAMES[r.source]||r.source].filter(Boolean).join(' · '))}</small>`;
    return`<li>${good(r.link)?`<a class="open" href="${esc(r.link)}" target="_blank" rel="noopener">${inside}</a>`:`<span class="open">${inside}</span>`}${taskButton(r)}</li>`}).join('');
  $('savedList').hidden=!rows.length;$('savedMore').hidden=rows.length<=shown;
};
const chips=()=>{
  const topics=topicsOf(inPlace());if(!topics.some(t=>t[0]===topic))topic='All';
  $('savedFrom').hidden=places.length<2;
  $('savedFrom').innerHTML=button('from','','Everything',!from)+places.map(p=>button('from',p,NAMES[p]||p,from===p)).join('');
  $('savedTopics').innerHTML=topics.map(([t,n])=>button('topic',t,`${t} ${n}`,t===topic)).join('');
};
const draw=()=>{
  const el=$('saved');
  if(!all.length){el.innerHTML='<p class="empty">Nothing here yet. Your saved Instagram and Facebook posts show up here once they are sorted.</p>';return}
  const picks=all.filter(r=>r.pick!=null&&good(r.link)).sort((a,b)=>a.pick-b.pick),skip=all.filter(r=>r.skip).length,old=$('savedSearch')?.value||'';
  el.innerHTML=`<p class="soft">${all.length-skip} worth a look, ${skip} probably skip.</p>
    ${picks.length?`<h2>Start with these</h2><div class="picks">${picks.map(p=>`<div class="note"><a href="${esc(p.link)}" target="_blank" rel="noopener"><small>${esc(p.topic)}</small><b>${esc(p.pickTitle||p.title)}</b><span>${esc(p.summary)}</span></a>${taskButton(p)}</div>`).join('')}</div>`:''}
    <h2>Everything by topic</h2><input id="savedSearch" type="search" aria-label="Search your saved posts" placeholder="Search your saved posts" autocomplete="off" value="${esc(old)}">
    <div class="chips" id="savedFrom" hidden></div><div class="chips" id="savedTopics"></div>
    <p class="soft" id="savedCount" aria-live="polite"></p><ul class="list" id="savedList"></ul><button class="plain" id="savedMore" data-saved="more">Show more</button>
    <p class="soft" style="margin-top:20px">Summaries come from each post's caption, not the video. Prices and hours may have changed.${places.includes('facebook')?' Facebook shares only whose post it was, so those have no link.':''}</p>`;
  chips();list();
};
/** Call when the tab opens. Shows what is already here at once, then checks for newer. */
export const openSaved=async()=>{
  if(!all)$('saved').innerHTML='<p class="empty">Loading your saved posts…</p>';
  try{
    const got=(await load()).sort((a,b)=>(b.saved||0)-(a.saved||0)||(a.id<b.id?-1:1));
    if(all&&JSON.stringify(got)===JSON.stringify(all))return;
    all=got;places=Object.keys(NAMES).filter(n=>all.some(r=>r.source===n));draw();
  }catch{if(!all)$('saved').innerHTML='<div class="empty"><p>Your saved posts didn\'t load. Check your connection.</p><button class="plain" data-saved="again" style="margin-top:12px">Try again</button></div>'}
};
/** from_: gets the posts. tasks_: {find(post) gives its task if there is one, tap(post) makes or opens it} */
export const wireSaved=(from_,tasks_)=>{
  load=from_;tasks=tasks_;
  $('saved').addEventListener('input',e=>{if(e.target.id==='savedSearch'){shown=STEP;list()}});
  $('saved').addEventListener('click',e=>{
    const b=e.target.closest('[data-saved]');if(!b)return;const{saved:what,v}=b.dataset;
    if(what==='again')return openSaved();
    if(what==='task'){const r=all.find(x=>x.id===v);return r&&tasks.tap(r)}
    if(what==='more'){shown+=100;return list()}
    if(what==='from')from=v;else topic=v;
    shown=STEP;chips();list();
  });
};
