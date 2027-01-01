import {emomSteps,readMoves,workoutSteps,writeMoves} from './steps.js';
import {openPlayer,wirePlayer} from './player.js';
import {PARTS,carry,editMin,emomSec,liftText,stepText,toEdit} from './custom.js';
import {dayEditor,weekEditor,wireEditor} from './editor.js';
import {suggestToday,buildWorkout,getSplit,pickExercise,roundOf,liftHistory} from './routine.js';
import {later,pickAll} from './tap.js';
import {markTasks,openSaved,wireSaved} from './saved.js';
import {fetchSaved,openDb,sb,callHub,callMail,callHealth,callPhone,HUB_URL} from './store.js';
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const IOS=/iPhone|iPad|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const pad=n=>String(n).padStart(2,'0');
const iso=d=>d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate());
const today=()=>iso(new Date());
const nowTime=()=>{const d=new Date();return pad(d.getHours())+':'+pad(d.getMinutes())};
const toDate=(day,time)=>new Date(day+'T'+(time||'00:00')+':00');
const shift=(day,n)=>{const d=toDate(day,'12:00');d.setDate(d.getDate()+n);return iso(d)};
const okDay=s=>/^\d{4}-\d\d-\d\d$/.test(s||'')&&!isNaN(toDate(s));
const fmtDay=day=>{
  if(!okDay(day))return'';
  const n=Math.round((toDate(day,'12:00')-toDate(today(),'12:00'))/864e5);
  if(n===0)return'Today';if(n===1)return'Tomorrow';if(n===-1)return'Yesterday';
  const y=day.slice(0,4)===today().slice(0,4)?undefined:'numeric';
  return toDate(day).toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric',year:y});
};
const fmtTime=t=>/^\d\d:\d\d$/.test(t||'')?toDate('2026-01-01',t).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit'}).replace(':00',''):'';
const when=x=>[fmtDay(x.date),fmtTime(x.time)].filter(Boolean).join(', ');
const nextDate=(day,repeat)=>{
  // Move to the first repeat after today, keeping the original day of the month.
  const start=toDate(day,'12:00');let n=0,out;
  do{
    n++;const d=new Date(start);
    if(repeat==='daily')d.setDate(d.getDate()+n);
    else if(repeat==='weekly')d.setDate(d.getDate()+7*n);
    else{const dom=d.getDate(),m=repeat==='yearly'?12*n:n;d.setDate(1);d.setMonth(d.getMonth()+m);
      d.setDate(Math.min(dom,new Date(d.getFullYear(),d.getMonth()+1,0).getDate()))}
    out=iso(d);
  }while(out<=today()&&n<5000);
  return out;
};

/* ---------- saved data ---------- */
const NAMES=['items','notes','workouts','calm','care','days','routine','settings','health'];
const data=Object.fromEntries(NAMES.map(n=>[n,[]]));
const ready={};
let db=null,me=null;
const status=t=>{$('status').textContent=t;$('status').hidden=!t};
const find=(name,id)=>data[name].find(x=>x.id===id);
const strip=({id,...rest})=>rest;
const queues={};
const inTurn=(key,job)=>queues[key]=(queues[key]||Promise.resolve()).catch(()=>{}).then(job);
const put=(name,id,body)=>{
  if(!db)return Promise.reject(new Error('offline'));
  const ref=id?db.collection(name).doc(id):db.collection(name).doc();
  return inTurn(name+ref.id,()=>ref.set(body)).then(()=>ref.id);
};
const drop=(name,id)=>db?inTurn(name+id,()=>db.collection(name).doc(id).delete()):Promise.reject(new Error('offline'));
const failed=()=>toast("That didn't save. Check your connection and try again.");
const connect=()=>{
  db=openDb(NAMES,on=>status(on?'':"You're offline. What you see may be out of date, and changes won't save."));
  for(const name of NAMES)db.collection(name).onSnapshot(snap=>{
    data[name]=snap.docs.map(d=>({...d.data(),id:d.id}));ready[name]=true;later(name,()=>render(name));
  });
};

/* ---------- toast ---------- */
let toastTimer;
const toast=(text,undo,label='Undo')=>{
  const [s,b]=$('toast').children;s.textContent=text;b.hidden=!undo;b.textContent=label;
  b.onclick=()=>{$('toast').hidden=true;undo().catch(failed)};
  const host=document.querySelector('dialog[open]')||document.body; // an open sheet covers everything outside it, so show the message inside it
  if($('toast').parentNode!==host)host.append($('toast'));
  $('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,undo?8000:4500);
};

// A sheet that closes hands the message to whatever is on top now.
document.addEventListener('close',()=>{const host=document.querySelector('dialog[open]')||document.body;if($('toast').parentNode!==host)host.append($('toast'))},true);

/* ---------- quick add: finds a day and a time in plain words ---------- */
const WEEK=['sunday','monday','tuesday','wednesday','thursday','friday','saturday'];
const parse=raw=>{
  let text=' '+raw.trim()+' ',date='',time='';
  const take=(re,fn)=>{const m=text.match(re);if(m&&fn(m)!==false)text=text.replace(m[0],' ')};
  take(/\s(?:at\s+)?(\d{1,2})(?::(\d\d))?\s?(am|pm)(?=\s)/i,m=>{
    if(+m[1]<1||+m[1]>12||+(m[2]||0)>59)return false;
    time=pad(+m[1]%12+(/pm/i.test(m[3])?12:0))+':'+(m[2]||'00')});
  take(/\s(today|tonight|tomorrow)(?=\s)/i,m=>{date=/tomorrow/i.test(m[1])?shift(today(),1):today()});
  if(!date)take(/\s(?:on\s+|next\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday|mon|tue|tues|wed|thu|thur|thurs|fri)(?=\s)/i,m=>{
    const w=WEEK.findIndex(d=>d.startsWith(m[1].toLowerCase()));
    date=shift(today(),((w-new Date().getDay()+7)%7)||7)});
  if(!date)take(/\s(?:on\s+)?(\d{1,2})\/(\d{1,2})(?=\s)/,m=>{
    const y=new Date().getFullYear(),mk=yr=>{const d=new Date(yr,m[1]-1,+m[2]);return d.getMonth()===m[1]-1&&d.getDate()===+m[2]?iso(d):''};
    let d=mk(y);if(d&&d<today())d=mk(y+1);if(!d)return false;date=d});
  if(time&&!date)date=time>nowTime()?today():shift(today(),1);
  const title=text.replace(/\s+/g,' ').trim();
  return{title:title||raw.trim(),date,time};
};
$('quick').onsubmit=async e=>{
  e.preventDefault();const box=$('quickText'),raw=box.value.trim();if(!raw)return;
  const p=parse(raw);box.value='';
  try{
    const id=await put('items',null,{...p,kind:'task',done:false,repeat:'',note:'',source:'me',link:'',created:Date.now()});
    toast(p.date?'Added for '+when(p):'Added to Someday',()=>drop('items',id));
  }catch{if(!box.value)box.value=raw;failed()}
};

/* ---------- events from your own calendars, read only ---------- */
let cal=[],calAt=0;
// iPhone calendars arrive with the shortcut. A choice made here beats what the server last used, so turning one off hides it at once.
const phoneCals=()=>{const pick=find('settings','calendarChoice')?.on||{};return(find('settings','phoneCalendar')?.calendars||[]).map(c=>({name:c.name,was:!!c.on,on:Object.hasOwn(pick,c.name)?!!pick[c.name]:!!c.on}))};
const phoneEvents=()=>{
  const on=new Set(phoneCals().filter(c=>c.on).map(c=>c.name));
  return(find('settings','phoneCalendar')?.events||[]).filter(e=>on.has(e.from)).map(e=>({kind:'event',cal:e.from,title:e.title,date:e.date,time:e.time,note:e.place}));
};
// The same event often sits in two calendars, such as two holiday lists, or was added here too. It shows once.
const withCal=()=>{
  const key=e=>[String(e.title).trim().toLowerCase(),e.date,e.time||''].join('|'),seen=new Set(data.items.filter(x=>x.kind==='event').map(key));
  return[...data.items,...[...cal,...phoneEvents()].filter(e=>{const k=key(e);return!seen.has(k)&&seen.add(k)})];
};
const loadCal=async(force)=>{
  if(!ready.settings||(!force&&Date.now()-calAt<15*6e4))return[];
  calAt=Date.now();
  const list=find('settings','calendars')?.list||[];
  const r=list.length?await callHub('calendar',{from:today(),tz:Intl.DateTimeFormat().resolvedOptions().timeZone}):{events:[],failed:[]};
  cal=r.events.map(e=>({kind:'event',cal:e.from,title:e.title,date:e.date,time:e.time,note:e.place}));
  drawToday();drawPlan();return r.failed;
};
addEventListener('visibilitychange',()=>{if(me&&document.visibilityState==='visible')loadCal().catch(()=>{calAt=0})});

/* ---------- drawing ---------- */
const FROM={email:'From email',video:'From a saved video',text:'From a text',iphone:'From iPhone',saved:'From a saved post'};
const byWhen=(a,b)=>((a.date||'9999')+(a.time||'99')).localeCompare((b.date||'9999')+(b.time||'99'));
const list=rows=>'<ul class="list">'+rows.join('')+'</ul>';
const itemRow=(x,bare)=>{
  if(x.cal)return`<li><span class="tick cal" aria-hidden="true"><i></i></span><span class="open"><b>${esc(x.title)}</b><small>${esc([bare?fmtTime(x.time):when(x),x.note,x.cal].filter(Boolean).join(' · '))}</small></span></li>`;
  const late=x.kind!=='event'&&!x.done&&x.date&&x.date<today();
  const w=bare&&!late?fmtTime(x.time):when(x);
  const meta=[dayOf(today()).focus===x.id&&!x.done?'Matters most':'',x.kind==='event'?'Event':'',x.repeat?'Repeats '+x.repeat:'',FROM[x.source]||''].filter(Boolean).join(' · ');
  return`<li class="${x.done?'done':''}"><button class="tick ${x.kind==='event'?'ev':''}" role="checkbox" aria-checked="${!!x.done}" aria-label="Done: ${esc(x.title)}" data-done="${esc(x.id)}"><i></i></button>
  <button class="open" data-edit="items" data-id="${esc(x.id)}"><b>${esc(x.title)}</b><small>${late?'<span class="late">Still open from '+esc(w)+'</span>':esc(w)}${w&&meta?' · ':''}${esc(meta)}</small></button></li>`;
};
const empty=t=>`<p class="empty">${t}</p>`;
const isPast=x=>x.kind==='event'&&x.date&&x.date<today();

const drawSky=()=>{
  const d=new Date(),h=d.getHours()+d.getMinutes()/60;
  $('sky').className=h<5||h>=18?'night':h<11?'':'day';
  $('hello').textContent=(h>=5&&h<12?'Good morning':h>=12&&h<17?'Good afternoon':'Good evening')+(me?.user_metadata?.name?', '+me.user_metadata.name:'');
  $('date').textContent=d.toLocaleDateString('en-US',{weekday:'long',month:'long',day:'numeric'});
  const at=hour=>{const t=Math.min(1,Math.max(0,(hour-6)/16));return[20+360*t,122-244*t*(1-t)]};
  const place=(el,[x,y])=>{el.setAttribute('cx',x);el.setAttribute('cy',y)};
  place($('sun'),at(h));
  const timed=withCal().filter(x=>!x.done&&x.date===today()&&/^\d\d:\d\d$/.test(x.time||'')).sort(byWhen);
  $('dots').innerHTML=timed.map(x=>{const[a,b]=at(+x.time.slice(0,2)+x.time.slice(3)/60);return`<circle cx="${a}" cy="${b}" r="3.5" fill="#fff"/>`}).join('');
  const n=timed.find(x=>x.time>=nowTime());
  const left=data.items.filter(x=>!x.done&&!isPast(x)&&x.date&&x.date<=today()).length;
  $('next').textContent=n?`Next: ${n.title} at ${fmtTime(n.time)}`:left?`${left} ${left===1?'thing':'things'} for today`:'Nothing pressing right now';
};
const drawTiles=()=>{
  const t=today(),open=withCal().filter(x=>!x.done&&x.date&&!isPast(x)),ws=shift(t,-new Date().getDay()),late=open.filter(x=>x.date<t).length;
  $('tiles').innerHTML=[[open.filter(x=>x.date===t).length,'Today','plan'],[late,'Still open','plan'],[open.filter(x=>x.date>t&&x.date<=shift(t,7)).length,'Upcoming','plan'],[data.workouts.filter(x=>x.date>=ws&&x.date<=t).length,'Workouts','move']]
    .map(([n,l,k])=>`<button class="tile ${l==='Still open'&&n?'hot':''}" data-tab="${k}"><b>${n}</b>${l}</button>`).join('');
};
const drawTraining=()=>{
  const t=today(),ws=shift(t,-new Date().getDay()),w=data.workouts,week=w.filter(x=>x.date>=ws&&x.date<=t),last=[...w].sort((a,b)=>byWhen(b,a))[0];
  $('week').innerHTML=WEEK.map((d,i)=>{const day=shift(ws,i),on=week.some(x=>x.date===day);return`<span>${d[0].toUpperCase()}<b class="${on?'hit':''} ${day===t?'now':''}">${+day.slice(8)}</b></span>`}).join('');
  $('weekText').textContent=!last?'Log a workout and your week fills in.':week.length?`${week.length} ${week.length===1?'workout':'workouts'}, ${week.reduce((s,x)=>s+(+x.minutes||0),0)} minutes this week`:`Last one: ${last.type}, ${fmtDay(last.date)}`;
};
const drawReset=()=>{ // one of your own calming things, a different one each day
  const own=data.calm,n=Math.floor(toDate(today(),'12:00')/864e5);
  $('resetText').textContent=own.length?own[n%own.length].text:'In for four, out for six.';
};
const drawToday=()=>{
  drawSky();drawTiles();drawTraining();drawCheckin();
  const t=today(),open=withCal().filter(x=>!x.done&&!isPast(x)&&x.date).sort(byWhen);
  const needs=open.filter(x=>x.date<t);
  $('needs').hidden=!needs.length;$('needsList').innerHTML=list(needs.map(x=>itemRow(x)));
  const plate=[...open.filter(x=>x.date===t),...data.items.filter(x=>x.done&&x.doneOn===t)];
  $('plate').innerHTML=plate.length?list(plate.map(x=>itemRow(x,true))):empty('Clear for today. Type anything above, with a day or time if it has one.');
  const soon=open.filter(x=>x.date>t&&x.date<=shift(t,7));
  $('soon').innerHTML=soon.length?list(soon.map(x=>itemRow(x))):empty('The next seven days are open.');
};

const MOODS=['Rough','Low','Okay','Good','Great'];
// The first one is also what the morning check-in and Reset my day fill in, so it keeps their field name.
const WINS=[['morning','Get done','One task that matters'],['move','Move','A workout, a walk, a stretch'],['mind','Mind','Something good for your head']];
let paceFor='';const paceTimers={};
const dayOf=day=>find('days',day)||{id:day};
// Move checks itself off once a workout is in for the day. One the Watch only guessed at waits until you say what it was.
const workedOut=()=>data.workouts.some(x=>x.date===today()&&(x.plan||!unnamed(x)));
const isWon=k=>{const v=dayOf(today())[k+'Done'];return k==='move'?v??workedOut():!!v};
const drawDay=()=>{
  const t=today(),d=dayOf(t),off=!ready.days;
  if(paceFor!==t){ // built once a day, then patched in place so typing and taps are never lost
    paceFor=t;
    $('mood').innerHTML=MOODS.map((m,i)=>`<button data-mood="${i+1}">${m}</button>`).join('');
    $('wins').innerHTML=WINS.map(([k,l,p])=>`<div><label for="p-${k}">${l}</label><input id="p-${k}" data-pace="${k}" data-day="${t}" placeholder="${p}" autocomplete="off"><button class="tick" role="checkbox" aria-label="${l} done" data-pdone="${k}"><i></i></button></div>`).join('');
    $('line').innerHTML=`<label for="p-line">One line about today<input id="p-line" data-pace="line" data-day="${t}" placeholder="What stood out?" autocomplete="off"></label>`;
  }
  for(const b of $('mood').children){b.disabled=off;b.setAttribute('aria-pressed',d.mood===+b.dataset.mood)}
  for(const el of $('pace').querySelectorAll('[data-pace],[data-pdone]')){
    el.disabled=off;const k=el.dataset.pace;
    if(!k)el.setAttribute('aria-checked',isWon(el.dataset.pdone));
    else if(el!==document.activeElement&&!paceTimers[k]&&el.value!==(d[k]||''))el.value=d[k]||'';
  }
};
const saveDay=(day,patch)=>{
  if(!ready.days)return;
  const next={...dayOf(day),...patch,id:day};
  data.days=[...data.days.filter(x=>x.id!==day),next];
  put('days',day,{...strip(next),date:day}).catch(failed);
};
const flushPace=el=>{const k=el.dataset.pace;if(!paceTimers[k])return;clearTimeout(paceTimers[k]);delete paceTimers[k];saveDay(el.dataset.day,{[k]:el.value})};
$('pace').addEventListener('input',e=>{const el=e.target,k=el.dataset.pace;clearTimeout(paceTimers[k]);paceTimers[k]=setTimeout(()=>flushPace(el),900)});
$('pace').addEventListener('focusout',e=>e.target.dataset.pace&&flushPace(e.target));

let planTab='next';
const drawPlan=()=>{
  $('planTabs').innerHTML=[['next','Coming up'],['some','Someday'],['done','Done']].map(([k,l])=>`<button data-plan="${k}" aria-pressed="${planTab===k}">${l}</button>`).join('');
  const all=data.items;let html;
  if(planTab==='next'){
    const open=withCal().filter(x=>!x.done&&x.date&&!isPast(x)).sort(byWhen),groups=new Map();
    for(const x of open){const k=x.date<today()?'Still open':fmtDay(x.date);groups.set(k,[...(groups.get(k)||[]),x])}
    html=[...groups].map(([k,v])=>`<section><h2>${esc(k)}</h2>`+list(v.map(x=>itemRow(x,true)))+'</section>').join('');
  }else{
    const rows=planTab==='some'?all.filter(x=>!x.done&&!x.date).sort((a,b)=>(b.created||0)-(a.created||0)):all.filter(x=>x.done||isPast(x)).sort((a,b)=>String(b.doneOn||b.date||'').localeCompare(String(a.doneOn||a.date||''))).slice(0,100);
    html=rows.length?'<div class="wide">'+list(rows.map(x=>itemRow(x)))+'</div>':'';
  }
  $('plan').innerHTML=html||'<div class="wide">'+empty({next:'Nothing planned yet. Anything with a day will show up here in order.',some:'Things with no date wait here until you are ready.',done:'What you finish shows up here.'}[planTab])+'</div>';
};
const noteCard=(name,x,title,meta)=>`<button class="note" data-edit="${name}" data-id="${esc(x.id)}">${title?`<b>${esc(title)}</b>`:''}<span class="clip">${esc(x.body)}</span><small>${esc(meta)}</small></button>`;
const drawNotes=()=>{
  const q=$('search').value.trim().toLowerCase(),hit=(...s)=>s.join(' ').toLowerCase().includes(q);
  const notes=data.notes.filter(x=>hit(x.title,x.body)).sort((a,b)=>!!b.pin-!!a.pin||(b.updated||0)-(a.updated||0));
  const items=q?data.items.filter(x=>hit(x.title,x.note)).sort(byWhen):[];
  $('notes').innerHTML=(notes.map(x=>noteCard('notes',x,x.title,[x.pin?'Pinned':'',x.updated?fmtDay(iso(new Date(x.updated))):'',FROM[x.source]||''].filter(Boolean).join(' · '))).join('')
    +(items.length?'<h2>Tasks and events</h2>'+list(items.map(x=>itemRow(x))):''))||empty(q?'Nothing matches that.':'Paper scraps, ideas, things people tell you. Put them here.');
};
const fromWatch=x=>x.watch||x.source==='watch';
const drawMove=()=>{
  const t=today(),w=data.workouts,dow=new Date().getDay(),weekStart=shift(t,-dow),start=shift(weekStart,-28);
  const week=w.filter(x=>x.date>=weekStart&&x.date<=t),mins=a=>a.reduce((s,x)=>s+(+x.minutes||0),0);
  $('figs').innerHTML=`<p><b>${week.length}</b>${week.length===1?'workout':'workouts'} this week</p><p><b>${mins(week)}</b>minutes this week</p>`;
  $('month').innerHTML=WEEK.map(d=>`<span>${d[0].toUpperCase()+d.slice(1,3)}</span>`).join('')+Array.from({length:35},(_,i)=>{
    const day=shift(start,i),on=w.filter(x=>x.date===day),m=mins(on);
    return`<button data-logday="${day}" ${day>t?'disabled':''} class="${on.length?'hit':''} ${day===t?'now':''} ${day>t?'later':''}" aria-label="${esc(fmtDay(day))}, ${on.length?m+' minutes':'no workout'}">${+day.slice(8)}${on.length?`<em>${m||'Yes'}</em>`:''}</button>`}).join('');
  const rows=[...w].sort((a,b)=>byWhen(b,a)).slice(0,150);
  $('workouts').innerHTML=rows.length?list(rows.map(x=>`<li><button class="open" data-edit="workouts" data-id="${esc(x.id)}"><b>${esc(x.type)}${+x.minutes?', '+(+x.minutes)+' min':''}</b><small>${esc([when(x),x.distance,+x.avgHr?'heart rate '+Math.round(x.avgHr):'',+x.kcal?Math.round(x.kcal)+' cal':'',x.effort?x.effort+' effort':'',fromWatch(x)?'Apple Watch':'',x.note].filter(Boolean).join(' · '))}</small></button></li>`)):empty('Log your first workout, or tap a day on the calendar.');
};
const IDEAS=['Step outside for five minutes','Take a slow walk with no phone','Stretch my neck and shoulders','Put on one calm song','Call or text someone I trust','Write down what is on my mind'];
const drawCalm=()=>{
  const have=data.calm.map(x=>x.text),left=IDEAS.filter(i=>!have.includes(i));
  $('calm').innerHTML=data.calm.length?list([...data.calm].sort((a,b)=>(a.created||0)-(b.created||0)).map(x=>`<li><button class="open" data-edit="calm" data-id="${esc(x.id)}"><b>${esc(x.text)}</b></button></li>`)):empty('Keep a short list of what settles you, ready for a harder day.');
  $('ideas').innerHTML=ready.calm&&left.length?`<p class="soft" style="margin:14px 0 8px">Ideas to keep, if any fit you</p><div class="chips">${left.map(i=>`<button data-idea="${esc(i)}">${esc(i)}</button>`).join('')}</div>`:'';
};
let careOpen=false;
const drawCare=()=>{
  $('careToggle').textContent=careOpen?'Hide':'Show';$('careToggle').setAttribute('aria-expanded',careOpen);
  $('careHint').textContent=careOpen?'Hidden again when you leave this tab.':'Tucked away until you open them.';
  $('care').hidden=!careOpen;
  $('care').innerHTML=careOpen?`<div class="row" style="margin-top:12px"><button class="primary" data-new="care">New session note</button>${data.care.length?'<button class="plain" id="careCopy">Save a copy</button>':''}</div><div class="cards">`+[...data.care].sort((a,b)=>String(b.date).localeCompare(String(a.date))).map(x=>noteCard('care',{id:x.id,body:[x.body,x.takeaway&&'Taking away: '+x.takeaway,x.next&&'Next time: '+x.next].filter(Boolean).join('\n')},fmtDay(x.date),'')).join('')+'</div>':'';
};
const DRAW={health:()=>drawHealth(),settings:()=>{drawToday();drawPlan();drawPhoneCals();loadCal(true).catch(()=>{calAt=0})},routine:()=>{drawRoutine()},items:()=>{drawToday();drawPlan();drawNotes();markTasks()},notes:drawNotes,workouts:()=>{drawDay();drawMove();drawTiles();drawTraining();drawRoutine();drawBack()},calm:()=>{drawCalm();drawReset()},care:drawCare,days:()=>{drawDay();drawBack();drawToday()}};
const render=name=>DRAW[name]();
const renderAll=()=>NAMES.forEach(n=>n==='settings'||render(n));

/* ---------- tabs ---------- */
const TABS=[['today','Today','<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2M12 19.500v2M2.500 12h2M19.500 12h2M5.300 5.300l1.400 1.400M17.300 17.300l1.400 1.400M5.300 18.700l1.400-1.400M17.300 6.700l1.400-1.400"/>'],['plan','Plan','<rect x="3.500" y="5" width="17" height="15.500" rx="3"/><path d="M3.500 10h17M8 2.800V6M16 2.800V6"/>'],['notes','Notes','<path d="M6 3.500h8l4.500 4.500v12.500H6zM14 3.500V8h4.500M9 12.500h6M9 16h4"/>'],['move','Workouts','<path d="M3 12h2M19 12h2M6.500 7.500v9M17.500 7.500v9M9 5.500v13M15 5.500v13M9 12h6"/>'],['saved','Saved','<path d="M6.500 3.500h11v17L12 16.300 6.500 20.500z"/>'],['calm','Calm','<path d="M12 20c-5-2-8-5.500-8-10 3 0 6 1.500 8 5 2-3.500 5-5 8-5 0 4.500-3 8-8 10zM12 15c-2.500-3.500-2.500-7.500 0-11.500 2.500 4 2.500 8 0 11.500z"/>']];
let tab='today';
// A saved post and its task share an id, so one post never makes two. Tasks the daily check made are known by their link.
const postTask=r=>find('items','saved-'+r.id)||(r.link&&data.items.find(x=>x.link===r.link));
wireSaved(fetchSaved,{find:postTask,tap:async r=>{
  const t=postTask(r);if(t)return openSheet('items',t.id);
  if(!ready.items){toast('Still loading. Try again in a moment.');return}
  const id='saved-'+r.id;
  try{await put('items',id,{title:r.pickTitle||r.title,kind:'task',date:'',time:'',done:false,repeat:'',note:r.summary||'',source:'saved',link:r.link||'',created:Date.now()});toast('Added to Someday',async()=>openSheet('items',id),'Pick a day')}catch{failed()}
}});
const go=name=>{
  if(!TABS.some(t=>t[0]===name))name='today';
  if(tab==='calm'&&name!=='calm'){careOpen=false;drawCare();stopBreath()}
  if(name==='saved'&&me&&(tab!==name||!$('saved').innerHTML))openSaved();
  tab=name;
  for(const[k]of TABS)$('t-'+k).hidden=k!==name;
  $('tabs').innerHTML=TABS.map(([k,l,p])=>`<button data-tab="${k}" ${k===name?'aria-current="page"':''}><svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>${l}</button>`+(k==='notes'?'<button id="plus" aria-label="Add something"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M4 12h16"/></svg><span>Add</span></button>':'')).join('');
};
addEventListener('hashchange',()=>{if(/^#(setup|reset)=/.test(location.hash)){location.reload();return}if(openFrom(location.hash.slice(1)))return;go(location.hash.slice(1));scrollTo(0,0)});

/* ---------- the on-screen keyboard ---------- */
// An iPhone lays the keyboard over the page instead of making room for it, which hides Save. This lifts what is open above it.
const roomForKeys=()=>{
  const v=visualViewport,typing=/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName),gap=!typing||v.scale>1.01?0:Math.round(Math.max(innerHeight,document.documentElement.clientHeight)-v.height-v.offsetTop);
  const was=document.documentElement.style.getPropertyValue('--keys'),now=gap>120?gap+'px':'0px';
  if(was===now)return;
  document.documentElement.style.setProperty('--keys',now);
  if(gap>120)document.activeElement.scrollIntoView({block:'nearest'});
};
if(window.visualViewport)for(const ev of['resize','scroll'])visualViewport.addEventListener(ev,roomForKeys);
addEventListener('scroll',()=>document.documentElement.classList.toggle('moved',scrollY>8),{passive:true});
document.addEventListener('touchstart',()=>{},{passive:true}); // iPhones show a button as pressed only when something listens for touches

/* ---------- the sheet for adding and editing ---------- */
const field=(k,l,v,attrs='')=>`<label for="f-${k}">${l}<input id="f-${k}" name="${k}" value="${esc(v)}" ${attrs}></label>`;
const area=(k,l,v,p='')=>`<label for="f-${k}">${l}<textarea id="f-${k}" name="${k}" placeholder="${p}">${esc(v)}</textarea></label>`;
const pick=(k,l,v,opts)=>`<label for="f-${k}">${l}<select id="f-${k}" name="${k}">${opts.map(([a,b])=>`<option value="${a}" ${a===(v||'')?'selected':''}>${b}</option>`).join('')}</select></label>`;
const link=u=>/^https:\/\//.test(u||'')?`<a href="${esc(u)}" target="_blank" rel="noopener">Open the original</a>`:'';
const KINDS=['Walk','Run','Strength','Cycling','Yoga'];
const ALERTS=[['','Usual'],['0','At the time'],['10','10 minutes before'],['30','30 minutes before'],['60','1 hour before'],['1440','1 day before'],['off','No alert']];
const SHEETS={
  items:{name:'item',need:'title',html:x=>field('title','What is it?',x.title,'autocomplete="off"')
    +pick('kind','Type',x.kind||'task',[['task','Task or reminder'],['event','Event']])
    +`<div class="two">${field('date','Day',x.date,'type="date"')}${field('time','Time',x.time,'type="time"')}</div>`
    +pick('repeat','Repeats',x.repeat,[['','Never'],['daily','Every day'],['weekly','Every week'],['monthly','Every month'],['yearly','Every year']])
    +pick('session','Counseling session?',x.session?'1':'',[['','No'],['1','Yes']])+'<p class="soft">A session alerts you an hour before, and again an hour after it starts to jot down a takeaway. Alerts and your calendar only ever call it an appointment.</p>'
    +(x.session?'<div><button type="button" class="plain" data-act="prep">What I want to bring up</button></div>':'')
    +area('note','Details',x.note)+link(x.link)
    +pick('alert','Alert',x.alert,ALERTS)+'<p class="soft">Usual means at the time for tasks, 30 minutes before for events, and 9 AM when there is no time.</p>',
    clean:(v,x)=>({kind:v.kind,title:v.title.trim(),date:v.date||(v.time?today():''),time:v.time,repeat:v.repeat,alert:v.alert,session:!!v.session,note:v.note,...(x.doneDay?{doneDay:x.doneDay}:{}),done:!!x.done,...(x.doneOn?{doneOn:x.doneOn}:{})})},
  notes:{name:'note',need:'body',html:x=>(x.source==='iphone'?'<p class="soft">From iPhone. Edit this one in Notes on your iPhone, because the next change there replaces it here.</p>':'')+field('title','Title',x.title,'autocomplete="off"')+area('body','Note',x.body)+pick('pin','Keep at the top',x.pin?'1':'',[['','No'],['1','Yes']])+link(x.link),
    clean:v=>({title:v.title.trim(),body:v.body,pin:!!v.pin})},
  workouts:{name:'workout',need:'type',html:x=>field('type','What did you do?',x.type,'autocomplete="off"')+`<div class="chips">${KINDS.map(k=>`<button type="button" data-fill="${k}">${k}</button>`).join('')}</div>`
    +`<div class="two">${field('date','Day (blank is today)',x.date,'type="date"')}${field('time','Started',x.time,'type="time"')}${field('minutes','Minutes',x.minutes,'inputmode="numeric" autocomplete="off"')}${field('distance','Distance',x.distance,'placeholder="3 mi" autocomplete="off"')}</div>`
    +pick('effort','Effort',x.effort,[['','Skip'],['Easy','Easy'],['Steady','Steady'],['Hard','Hard']])+area('note','How it went',x.note,'How you felt')+(x.sets?.length?`<p class="soft">${esc(setLine(x.sets))}</p>`:''),
    clean:v=>({type:v.type.trim(),date:v.date||today(),time:v.time,minutes:Math.max(0,Math.round(parseFloat(v.minutes)||0)),distance:v.distance.trim(),effort:v.effort,note:v.note})},
  calm:{name:'calming thing',need:'text',html:x=>area('text','What helps?',x.text),clean:v=>({text:v.text.trim()})},
  care:{name:'session note',focus:'body',any:['body','takeaway','next'],html:x=>field('date','Session day (blank is today)',x.date,'type="date"')+area('body','What came up',x.body)+area('takeaway','What I am taking away',x.takeaway)+area('next','To bring up next time',x.next),
    clean:v=>({date:v.date||today(),body:v.body,takeaway:v.takeaway,next:v.next})},
  import:{title:'Paste workouts',need:'text',html:x=>`<p class="soft">One workout per line: day, start time, type, minutes, distance.</p>`+area('text','Claude\'s answer',x.text,'2026-12-22, 18:05, Running, 32, 3.1 mi')}
};
let sheet=null,was='';
const values=()=>Object.fromEntries(new FormData($('form')));
const openSheet=(kind,id,draft,restored)=>{
  const s=SHEETS[kind],x={...(id&&find(kind,id)||{}),...(draft||{})};
  if(id&&!find(kind,id)&&!draft)return;
  sheet={kind,id,orig:id?{...find(kind,id)}:{}};
  $('form').innerHTML=`<h2 id="sheetTitle" tabindex="-1" autofocus>${s.title||(id?'Edit ':'New ')+s.name}</h2>${s.html(x)}${s.below?.()||''}<div class="acts"><p id="err" role="alert" hidden></p><button class="primary" id="save">Save</button>${s.extra?.()||''}<button type="button" class="plain" id="cancel">Cancel</button>${id?'<button type="button" class="plain late" id="del">Delete</button>':''}</div>`;
  was=JSON.stringify(restored?{}:values());
  if(!$('sheet').open)$('sheet').showModal();
  if(!id&&(s.focus||s.need))$('f-'+(s.focus||s.need)).focus();
};
const closeSheet=()=>{sheet=null;stopRest();$('sheet').close();$('form').innerHTML=''};
const tryClose=()=>{
  const c=$('cancel');
  const dirty=sheet?.kind==='settings'?Object.values(values()).some(v=>typeof v==='string'&&v):JSON.stringify(values())!==was; // Settings fills in as it loads, so only typed text counts
  if(dirty&&!c.dataset.sure){c.dataset.sure='1';c.textContent='Discard changes';complain("Your changes aren't saved yet.");return}
  closeSheet();
};
$('adder').addEventListener('click',e=>{if(e.target===$('adder'))$('adder').close()});
// In the long workout forms, return puts the keyboard away instead of saving everything.
$('form').addEventListener('focusin',e=>{if(e.target.matches('.set input'))pickAll(e.target)});
$('form').addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.tagName==='INPUT'&&['day','week','lift'].includes(sheet?.kind)){e.preventDefault();e.target.blur()}});
$('sheet').addEventListener('cancel',e=>{e.preventDefault();tryClose()});
const complain=t=>{$('err').textContent=t;$('err').hidden=false};
const readWorkouts=text=>text.split('\n').map(l=>{
  const p=l.replace(/^[\s\-*•|]+/,'').split(/[,|\t]/).map(s=>s.trim());
  return okDay(p[0])&&p[2]?{type:p[2],date:p[0],time:/^\d\d:\d\d$/.test(p[1])?p[1]:'',minutes:Math.round(parseFloat(p[3])||0),distance:p[4]||'',effort:'',note:'',source:'watch',created:Date.now()}:null}).filter(Boolean);
$('form').onsubmit=async e=>{
  e.preventDefault();if(!sheet)return;
  if(sheet.kind==='settings'){ // nothing here is saved as a form, above all not a password: Enter presses the button beside the field
    const act={calName:'calAdd',calUrl:'calAdd',mailAddr:'mailAdd',mailPass:'mailAdd',pwOld:'pwSave',pwNew:'pwSave'}[document.activeElement?.name];
    if(act)$('form').querySelector(`[data-act=${act}]`).click();
    return;
  }
  const now=sheet,{kind,id,orig}=now,s=SHEETS[kind],v=values(),btn=$('save');
  if(s.any&&!s.any.some(k=>v[k].trim())){complain('Write something first.');return}
  if(s.need&&!v[s.need].trim()){complain('Fill in "'+$('f-'+s.need).closest('label').firstChild.textContent+'" first.');return}
  btn.disabled=true;btn.textContent='Saving';
  try{
    if(kind==='import'){
      if(!ready.workouts){throw new Error('loading')}
      const found=readWorkouts(v.text);
      if(!found.length){complain('No workouts found. Each line should start with a day like 2026-12-22.');return}
      let merged=0;
      for(const x of [...found]){
        const mine=data.workouts.find(w=>w.plan&&w.date===x.date&&!fromWatch(w)&&kindOf(w.type)===kindOf(x.type));
        if(mine){found.splice(found.indexOf(x),1);merged++;await put('workouts',mine.id,{...strip(mine),minutes:x.minutes||mine.minutes,time:x.time||mine.time,watch:true})}
        else if(data.workouts.some(w=>fromWatch(w)&&w.date===x.date&&w.time===x.time))found.splice(found.indexOf(x),1);
      }
      const key=x=>[x.date,x.time,String(x.type).toLowerCase(),+x.minutes||0].join(),have=new Set(data.workouts.map(key));
      const fresh=found.filter(x=>!have.has(key(x))&&have.add(key(x)));
      for(const x of fresh)x.id=await put('workouts',null,x);
      closeSheet();if(!offerCount(fresh,'Added '+fresh.length))toast(`Added ${fresh.length}, skipped ${found.length-fresh.length} already here`+(merged?`, matched ${merged} to your plan`:''));return;
    }
    if(s.save){await s.save(v);if(sheet===now)closeSheet();return}
    const body={source:'me',link:'',created:Date.now(),...strip(orig),...s.clean(v,orig)};
    if(kind==='notes')body.updated=Date.now();
    const saved=await put(kind,id,body);
    if(sheet===now)closeSheet();
    if(kind==='workouts'&&!id&&offerCount([{...body,id:saved}],'Saved'))return;
    toast(kind==='items'&&!id?(body.date?'Added for '+when(body):'Added to Someday'):'Saved');
  }catch(err){if(sheet===now)complain(err.say?err.message:"That didn't save. Your words are still here, so try again.")}
  finally{if(sheet===now&&$('save')){btn.disabled=false;btn.textContent='Save'}}
};

/* ---------- copies ---------- */
const saveCopy=async(filename,text)=>{
  const file=new File([text],filename,{type:'text/plain'});
  try{
    if(IOS&&navigator.canShare?.({files:[file]}))return await navigator.share({files:[file]});
    const a=document.createElement('a');a.href=URL.createObjectURL(file);a.download=filename;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
  }catch(e){if(e.name!=='AbortError')toast("Couldn't save the file.")}
};
$('backup').onclick=()=>{
  if(!['items','notes','workouts'].every(n=>ready[n])){toast('Not ready to save a copy yet.');return}
  saveCopy('life-hub-'+today()+'.md',['# Tasks and events',...[...data.items].sort(byWhen).map(x=>`- [${x.done?'x':' '}] ${[x.date,x.time,x.title,x.note].filter(Boolean).join(' ')}`),'','# Notes',...data.notes.map(x=>`## ${x.title||'Note'}\n${x.body}\n`),'# Workouts',...[...data.workouts].sort(byWhen).map(x=>'- '+[x.date,x.time,x.type,x.minutes?x.minutes+' min':'',x.distance,x.effort,x.note].filter(Boolean).join(', '))].join('\n'));
};

/* ---------- breathing ---------- */
let breath=0;
const stopBreath=()=>{clearTimeout(breath);breath=0;$('orb').className='orb';$('orbText').textContent='Ready';$('breatheBtn').textContent='Start breathing'};
const breathe=inward=>{$('orb').className='orb '+(inward?'in':'out');$('orbText').textContent=inward?'Breathe in':'Breathe out';breath=setTimeout(()=>breathe(!inward),inward?4000:6000)};
$('breatheBtn').onclick=()=>{if(breath)return stopBreath();$('breatheBtn').textContent='Stop';breathe(true)};

/* ---------- taps ---------- */
const ASK='List my Apple Health workouts from the last 14 days, one per line and nothing else, in exactly this form: YYYY-MM-DD, HH:MM (24-hour start time), type, minutes, distance';
const finish=async id=>{
  const x=find('items',id);if(!x)return;const old=strip(x);let next;
  if(x.done){next={...old,done:false};delete next.doneOn}
  else if(x.repeat&&x.date)next={...old,date:nextDate(x.date,x.repeat)};
  else next={...old,done:true,doneOn:today()};
  if(x.session&&!x.done&&x.date)next.doneDay=x.date; // the takeaway nudge still comes after an early tick
  try{await put('items',id,next);if(!x.done)toast(x.repeat&&x.date?'Done. Next one: '+fmtDay(next.date):x.source==='iphone'?'Done. Reminders gets it the next time the shortcut runs':'Done',()=>put('items',id,old))}catch{failed()}
};
document.addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b)return;const d=b.dataset;
  if(d.tab){if(d.tab==='plan'&&planTab!=='next'&&!b.closest('nav')){planTab='next';drawPlan()}location.hash!=='#'+d.tab?location.hash=d.tab:scrollTo(0,0);if(tab!==d.tab)go(d.tab)}
  else if(d.done)finish(d.done);
  else if(d.new==='settings')openSettings(d.at)
  else if(d.lift!==undefined)openLift(d.lift);
  else if(d.edit)openSheet(d.edit,d.id);
  else if(d.new){$('adder').close();openSheet(d.new,null,d.kind?{kind:d.kind}:null)}
  else if(b.id==='plus')$('adder').showModal();
  else if(b.id==='adderClose')$('adder').close();
  else if(d.logday){const on=data.workouts.filter(x=>x.date===d.logday);on.length===1?openSheet('workouts',on[0].id):openSheet('workouts',null,{date:d.logday})}
  else if(d.plan){planTab=d.plan;drawPlan()}
  else if(d.mood){const n=+d.mood;saveDay(today(),{mood:dayOf(today()).mood===n?0:n});drawDay()}
  else if(d.pdone){const k=d.pdone,on=!isWon(k);saveDay(today(),{[k+'Done']:k==='move'&&!on&&!workedOut()?null:on});drawDay()}
  else if(d.idea)put('calm',null,{text:d.idea,created:Date.now()}).catch(failed);
  else if(d.fill)$('f-type').value=d.fill;
  else if(b.id==='cancel')tryClose();
  else if(b.id==='resetBtn'){location.hash='calm';go('calm');scrollTo(0,0);if(!breath)$('breatheBtn').click()}
  else if(b.id==='del'){const{kind,id,orig}=sheet;try{await drop(kind,id);closeSheet();toast('Deleted',()=>put(kind,id,strip(orig)))}catch{complain("That didn't delete. Try again.")}}
  else if(b.id==='careToggle'){careOpen=!careOpen;drawCare()}
  else if(b.id==='careCopy')saveCopy('session-notes-'+today()+'.md',[...data.care].sort((a,b)=>String(a.date).localeCompare(String(b.date))).map(x=>`# ${x.date}\n${x.body}\n\nTaking away: ${x.takeaway||''}\nNext time: ${x.next||''}\n`).join('\n'));
  else if(b.id==='copyAsk')navigator.clipboard.writeText(ASK).then(()=>toast('Copied. Paste it into a chat in the Claude app.'),()=>toast("Couldn't copy. Ask Claude for your last 14 days of workouts."));
});
$('search').addEventListener('input',drawNotes);
let seen=today();
setInterval(()=>{if(today()!==seen){seen=today();renderAll()}else{drawSky();drawCheckin()}},60000);

/* ---------- workout routine ---------- */
let ROUTINE=null;
fetch('routine.json').then(r=>r.json()).then(r=>{ROUTINE=r;drawRoutine()}).catch(()=>{});
const DAYS=['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
// Your own changes: {days, today, order, since, mine}. site/routine.js says what each one holds.
const edits=()=>{const e=find('routine','edits');return e?strip(e):{}};
const saveEdits=e=>put('routine','edits',e);
const plan=()=>{
  if(!ROUTINE)return null;
  const e=edits();Object.assign(ROUTINE.exercises,e.mine);
  return{...ROUTINE.profile,startDate:today(),...find('routine','main'),emoms:find('routine','emoms')?.list||[],edits:e};
};
const nextMonday=()=>shift(today(),(8-new Date().getDay())%7);
const suggestion=()=>{const p=plan();return p&&suggestToday(ROUTINE,p,p.startDate,data.workouts,today())};
const TYPE={lift:'Strength',dynamic:'Dynamic',mobility:'Mobility',cardio:'Cardio'};
// Which kind of session a logged workout looks like, from its name.
const kindOf=type=>/emom/i.test(type)?'dynamic':/strength|weight|lift|core/i.test(type)?'lift':/hiit|interval|functional|plyo|cross|dynamic|circuit/i.test(type)?'dynamic':/yoga|stretch|mobility|pilates|flexib/i.test(type)?'mobility':/run|walk|hik|cycl|bik|swim|row|cardio|ellip|stair/i.test(type)?'cardio':'';
// A workout done outside the plan can still move the round on, if you say so.
const matches=entries=>{
  const p=plan(),split=p&&getSplit(ROUTINE,p),hits=[];if(!split?.rolling)return hits;
  const left=roundOf(split,data.workouts,today()).left;
  for(const x of entries){
    const kind=kindOf(x.type),day=kind!=='lift'&&kind&&x.minutes>=15&&split.days.find(d=>d.kind===kind&&left.includes(d.id)&&!hits.some(h=>h.day===d.id));
    if(day)hits.push({id:x.id,day:day.id,name:day.name,split:split.id});
  }
  return hits;
};
const countIn=async hits=>{
  const phase=suggestion().phase;
  for(const h of hits){const x=find('workouts',h.id);if(x)await put('workouts',h.id,{...strip(x),plan:{split:h.split,day:h.day,phase},sets:[]})}
  toast('Counted as '+hits.map(h=>h.name.toLowerCase()).join(' and '));
};
const offerCount=(entries,said)=>{
  const hits=matches(entries);if(!hits.length)return false;
  toast(`${said}. Count it toward your round?`,()=>countIn(hits),'Count it');
  return true;
};
// Workouts that came in from the Watch by themselves in the last two days and could count, until you say yes or no.
// One found from heart rate alone has no kind, so it could be any session still open, and you pick.
const unnamed=x=>!!x.found&&!kindOf(x.type);
const waiting=()=>{
  const p=plan(),split=p&&getSplit(ROUTINE,p);if(!split?.rolling)return[];
  const from=data.workouts.filter(x=>x.source==='watch'&&!x.plan&&!x.extra&&x.date>=shift(today(),-1)&&x.date<=today()).sort(byWhen),left=roundOf(split,data.workouts,today()).left;
  const open=split.days.filter(d=>left.includes(d.id));
  return[...matches(from.filter(x=>!unnamed(x))),...(open.length?from.filter(x=>unnamed(x)&&x.minutes>=15).map(x=>({id:x.id,split:split.id,open})):[])];
};
// The Watch entry that recorded the session you are saving: the same kind that day, or one of no known kind within 30 minutes of it.
const watchFor=(kind,time,minutes)=>{
  const at=t=>{const[h,m]=(t||'').split(':');return h?+h*60+ +m:NaN},from=at(time);
  const gap=x=>{const a=at(x.time);return isNaN(a)?9999:Math.max(0,a-(from+minutes),from-(a+(+x.minutes||0)))};
  return data.workouts.filter(x=>x.source==='watch'&&!x.plan&&x.date===today()&&(unnamed(x)?gap(x)<=30:kindOf(x.type)===kind))
    .sort((a,b)=>gap(a)-gap(b)||unnamed(a)-unnamed(b)||Math.abs(at(a.time)-from)-Math.abs(at(b.time)-from))[0];
};
const unitOf=e=>e.unit==='seconds'?'sec':'reps';
const targetLine=e=>`${e.sets} x ${e.target.reps[0]} to ${e.target.reps[1]} ${unitOf(e)}`+(e.target.lb?` at ${e.target.lb} lb`:'');
const setLine=sets=>{const by=new Map();for(const s of sets){const n=ROUTINE?.exercises[s.ex]?.name||s.ex;by.set(n,[...(by.get(n)||[]),s.reps+(s.lb?' at '+s.lb+' lb':'')])}return[...by].map(([n,v])=>n+': '+v.join(', ')).join('. ')};
const headline=s=>{
  const w=s.workout,next=(s.round?'Next is ':'Next lift is ')+w.name+'.';
  if(!s.round&&plan().startDate>today())return['Starts '+fmtDay(plan().startDate),`First up is ${w.name}, about ${w.minutes} minutes.`];
  if(s.kind==='done')return['Done for today','Nice work. '+next];
  if(s.kind==='rest')return['Today: rest',next];
  if(!s.round&&s.kind==='cardio')return[`Today: ${s.minutes} minutes of easy cardio`,ROUTINE.cardioNote+' '+next];
  return['Today: '+w.name,`About ${w.minutes} min${w.edited?', your version':''}`];
};
// The first few things in a workout, to tell the days apart at a glance.
const gist=w=>{
  const emom=w.items?.find(i=>i.emom);if(emom&&w.items.length===1)return emom.name;
  const all=(w.exercises||w.items).map(x=>x.name.replace(/ \(.*/,'')),n=all.length>4?3:4;
  return all.slice(0,n).join(', ')+(all.length>n?` and ${all.length-n} more`:'');
};
const buildDay=(id,p=plan())=>buildWorkout(ROUTINE,p,id,suggestion().phase,data.workouts,today());
const readDraft=()=>{try{const d=JSON.parse(localStorage.getItem('lifehub-lift'));return d&&d.day===today()?d:null}catch{return null}};
const rowsOf=w=>{
  const sum=e=>PARTS.filter(p=>p!=='lifts'&&p!=='items').map(p=>[p,(e[p]||[]).filter(r=>!r.off)]),e=toEdit(w),side=Object.fromEntries(sum(e));
  if(w.items)return w.items.flatMap(i=>i.emom?[...(i.emom.warmSec?[[i.emom.warmName||'Warm-up',stepText({timer:{lead:i.emom.warmSec}})]]:[]),[i.name,`${i.emom.rounds} x ${i.emom.moves.length} moves`]]:[[i.name,stepText(i)||i.dose]]);
  const names=l=>l.map(r=>r.name).join(', ');
  return[...(side.warm.length?[['Warm-up',names(side.warm)]]:[]),...w.exercises.map(x=>[x.name.replace(/ \(.*/,''),targetLine(x)]),...(side.finish.length?[['Finisher',names(side.finish)]]:[])];
};
// Each day of the round with the day it falls on if none are missed.
const dayRows=(s,split)=>{
  const first=s.kind==='done'?1:0,p=plan(),row=(d,when,done)=>{const w=buildDay(d.id,p);return{id:d.id,name:d.name,when,done,gist:gist(w),min:w.minutes}};
  const left=s.round.left.map((id,i)=>{const n=i+first;return row(split.days.find(d=>d.id===id),n===0?'Today':n===1?'Tomorrow':DAYS[toDate(shift(today(),n),'12:00').getDay()],false)});
  return[...left,...s.round.done.map(id=>row(split.days.find(d=>d.id===id),'✓ Done',true))];
};
const drawRoutine=()=>{
  plan();drawLifts();drawEmoms();
  if(!ROUTINE||!ready.routine||!ready.workouts)return;
  const p=plan();
  const s=suggestion(),split=getSplit(ROUTINE,p),draft=readDraft(),going=draft&&(draft.w||buildDay(draft.dayId,p)),[big,small]=going?['Under way: '+going.name,`About ${going.minutes} min in all`]:headline(s);
  const start=draft?`<button class="primary" data-lift="${esc(draft.dayId)}">Continue workout</button>`:s.kind===s.workout.kind&&(s.round||p.startDate<=today())?'<button class="primary" data-lift="">Start workout</button>':`<button class="plain" data-lift="">${s.kind==='done'?'See the next one':'Do it today'}</button>`;
  $('trainToday').innerHTML=`<p style="margin:14px 0 10px"><b>${esc(big)}</b></p><div class="row">${start}</div>`;
  const [hit]=waiting(),done=hit&&find('workouts',hit.id);
  const ask=hit?`<div class="card row between" style="margin-top:18px"><p style="flex:1 1 200px"><b>${esc(done.type)}, ${+done.minutes} min, from your Watch</b>${done.time?', '+esc(fmtTime(done.time)):''}<br><span class="soft">${hit.open?'Which session was it?':`Count it as ${esc(hit.name.toLowerCase())} in your round?`}</span></p>${hit.open?`<select id="whichDay" aria-label="Which session was it?"><option value="">Choose a session</option>${hit.open.map(d=>`<option value="${esc(d.id)}">${esc(d.name)}</option>`).join('')}</select>`:''}<div class="row"><button class="primary" data-act="count" data-id="${esc(hit.id)}">Count it</button><button class="plain" data-act="extra" data-id="${esc(hit.id)}">No, it's extra</button></div></div>`:'';
  $('routine').innerHTML=ask+`<div class="card" style="margin-top:18px"><h2 style="margin:0">${esc(big)}</h2><p class="soft" style="margin:4px 0 12px">${esc(small)}</p>
    <ul class="wrows">${(going?rowsOf(going):s.kind==='done'?[]:rowsOf(s.workout)).map(([n,t])=>`<li><b>${esc(n)}</b><span>${esc(t)}</span></li>`).join('')}</ul>
    <div class="row begin">${start}${draft||s.kind==='done'?'':'<button class="plain" data-act="short">Short on time?</button><button class="plain" data-act="editDay">Edit</button>'}</div></div>
    ${s.round?`<div class="row between"><h2>Your days</h2><button class="plain" data-act="week" style="margin:20px 0 10px">Change days</button></div>
    <ul class="days">${dayRows(s,split).map(d=>`<li><button data-lift="${esc(d.id)}" ${d.done?'data-done':''}><span class="dwhen">${esc(d.when)}</span><span><b>${esc(d.name)}</b>${d.done?'':`<small>${esc(d.gist)}</small>`}</span>${d.done?'':`<span class="pmin">${d.min} min</span>`}</button></li>`).join('')}</ul>
    <p class="soft" style="margin-top:8px">Do them in any order. A day you miss just moves to the next one.</p>`
    :`<div class="card" style="margin-top:18px"><h2 style="margin:0">Your week</h2><p class="soft">${esc(split.name)} · ${esc(ROUTINE.phases[s.phase].name)}, week ${s.week}</p>
    <div class="week" style="margin:10px 0 12px">${DAYS.map((d,i)=>`<span>${d}<b class="${split.weekdays.includes(i)?'hit':''}" style="font-size:13px">${split.weekdays.includes(i)?'Lift':split.cardio.weekdays.includes(i)?'Cardio':'Rest'}</b></span>`).join('')}</div>
    <p class="soft" style="margin-bottom:8px">Or do another day</p><div class="chips">${split.days.map(d=>`<button data-lift="${esc(d.id)}">${esc(d.name)}</button>`).join('')}</div></div>`}
    <div class="row" style="margin-top:12px"><button class="plain" data-new="routine">Routine settings</button></div>`;
};
SHEETS.routine={title:'My routine',
  html:()=>{const p={startDate:nextMonday(),...ROUTINE.profile,...find('routine','main')};
    return ROUTINE.guesses.map(g=>g.many?`<div><b>${esc(g.question)}</b><div class="row" style="margin-top:8px">${g.options.map(([k,l])=>`<label style="display:flex;align-items:center;gap:8px;min-height:44px;font-size:16px;font-weight:400"><input type="checkbox" name="${g.field}-${k}" value="1" ${p[g.field].includes(k)?'checked':''} class="box">${esc(l)}</label>`).join('')}</div></div>`:pick(g.field,esc(g.question),p[g.field],g.options.map(([a,b])=>[a,esc(b)]))).join('')
      +`<details style="margin:0"><summary>Recent lifts, to pick your first weights (optional)</summary>${ROUTINE.trackedLifts.filter(x=>!added(x)).map(x=>`<div class="set" style="grid-template-columns:1.4fr 1fr 1fr;margin-top:8px"><span>${esc(ROUTINE.exercises[x].name)}</span><input name="now-lb-${x}" inputmode="decimal" autocomplete="off" placeholder="lb" aria-label="${esc(ROUTINE.exercises[x].name)}, pounds" value="${p.current?.[x]?.lb||''}"><input name="now-reps-${x}" inputmode="numeric" autocomplete="off" placeholder="reps" aria-label="${esc(ROUTINE.exercises[x].name)}, reps" value="${p.current?.[x]?.reps||''}"></div>`).join('')}</details>`
      +field('startDate','First day, for plans with set weekdays',p.startDate,'type="date"')+`<details style="margin:0"><summary>Training safely</summary><p class="soft">${esc(ROUTINE.safety)}</p></details>`},
  save:async v=>{
    const p={startDate:v.startDate||today()};
    for(const g of ROUTINE.guesses)p[g.field]=g.many?g.options.map(o=>o[0]).filter(k=>v[g.field+'-'+k]):v[g.field];
    p.current={};for(const x of ROUTINE.trackedLifts){const lb=parseFloat(v['now-lb-'+x]),reps=Math.round(parseFloat(v['now-reps-'+x]));if(lb>0&&reps>0)p.current[x]={lb,reps}}
    await put('routine','main',p);toast(!getSplit(ROUTINE,p).rolling&&p.startDate>today()?'Your routine starts '+fmtDay(p.startDate):'Your routine is set');
  }};
let lift=null,restTimer=0;
const added=ex=>!!ROUTINE.exercises[ex]?.addedWeight;
const lastSets=ex=>{const w=data.workouts.filter(x=>x.sets?.some(s=>s.ex===ex)).sort((a,b)=>byWhen(b,a))[0];return w&&{date:w.date,sets:w.sets.filter(s=>s.ex===ex)}};
const lastLine=ex=>{const l=lastSets(ex);if(!l)return'';return`<p class="soft">Last time, ${esc(fmtDay(l.date))}: ${esc(l.sets.map(s=>(s.lb?(added(ex)?'+':'')+s.lb+' lb x ':'')+s.reps).join(', '))}</p>`};
const likelyReps=(e,n)=>{const l=lastSets(e.ex)?.sets[n],same=l&&(l.lb||0)===(e.target.lb||0);return same?Math.min(l.reps+(l.reps<e.target.reps[1]?1:0),e.target.reps[1]):e.target.reps[0]};

/* ---------- how each lift is going ---------- */
let liftShown='';
const drawLifts=()=>{
  if(!ROUTINE||!ready.workouts)return;
  const used=new Set(data.workouts.flatMap(w=>w.plan?(w.sets||[]).map(s=>s.ex):[])),ids=[...ROUTINE.trackedLifts,...[...used].filter(x=>ROUTINE.exercises[x]?.stepLb&&!ROUTINE.trackedLifts.includes(x))];
  if(!ids.includes(liftShown))liftShown=ids.find(x=>used.has(x))||ids[0];
  const h=liftHistory(ROUTINE,liftShown,data.workouts),wt=s=>s.lb?(added(liftShown)?'+':'')+s.lb+' lb':'Bodyweight',S=h.sessions;
  const line=x=>`${fmtDay(x.date)}: ${wt(x)} for ${x.reps}`+(x.max?`, estimated max ${x.max} lb`:'')+(x.record?', new best':'')+(x.easy?', easy week':'');
  let chart='';
  if(S.length>1){
    const t=S.map(x=>+toDate(x.date,'12:00')),lb=S.map(x=>x.lb),step=Math.max(...lb)-Math.min(...lb)>60?20:10,lo=Math.max(0,Math.floor(Math.min(...lb)/step)*step),hi=Math.max(lo+step,Math.ceil(Math.max(...lb)/step)*step);
    const X=i=>40+(t.at(-1)===t[0]?i/(S.length-1):(t[i]-t[0])/(t.at(-1)-t[0]))*300,Y=v=>120-(v-lo)/(hi-lo)*104;
    chart=`<p id="liftTip" class="soft" aria-live="polite">${esc(line(S.at(-1)))}</p><svg id="liftChart" viewBox="0 0 360 146" role="img" aria-label="${esc(h.name)}, top weight each session, from ${S[0].lb} to ${S.at(-1).lb} pounds">
      ${[lo,(lo+hi)/2,hi].map(v=>`<path d="M40 ${Y(v)}H344" stroke="#2a2f3a"/><text x="32" y="${Y(v)+4}" text-anchor="end">${v}</text>`).join('')}
      <text x="40" y="141">${esc(fmtDay(S[0].date))}</text><text x="344" y="141" text-anchor="end">${esc(fmtDay(S.at(-1).date))}</text>
      <path d="M${S.map((x,i)=>X(i).toFixed(1)+' '+Y(x.lb).toFixed(1)).join('L')}" fill="none" stroke="#d4a73a" stroke-width="2" stroke-linejoin="round"/>
      ${S.map((x,i)=>S.length<=24||x.record||i===S.length-1?`<circle data-x="${X(i)}" cx="${X(i)}" cy="${Y(x.lb)}" r="4" fill="#d4a73a" stroke="#171a21" stroke-width="2"/>`:'').join('')}<circle id="liftDot" r="6" fill="none" stroke="#f0c75e" stroke-width="2" visibility="hidden"/></svg>`;
    drawLifts.at=e=>{
      const box=$('liftChart').getBoundingClientRect(),x=(e.clientX-box.left)/box.width*360;let k=0;S.forEach((_,i)=>{if(Math.abs(X(i)-x)<Math.abs(X(k)-x))k=i});
      $('liftTip').textContent=line(S[k]);const d=$('liftDot');d.setAttribute('cx',X(k));d.setAttribute('cy',Y(S[k].lb));d.setAttribute('visibility','visible');
    };
  }
  const p=plan(),phase=ready.routine&&suggestion().phase;let next;
  if(phase)for(const d of getSplit(ROUTINE,p).days){next=!d.kind&&buildWorkout(ROUTINE,p,d.id,phase,data.workouts,today()).exercises?.find(e=>e.ex===liftShown);if(next)break}
  $('lifts').innerHTML=`<h2>Your lifts</h2><div class="chips">${ids.map(x=>`<button data-act="lift" data-ex="${esc(x)}" aria-pressed="${x===liftShown}">${esc(ROUTINE.exercises[x].name.replace(/ \(.*/,''))}</button>`).join('')}</div>
    <div class="card" style="margin-top:12px">${next?`<p style="margin-bottom:12px"><b>Next time: ${esc(targetLine(next))}</b><br><span class="soft">${esc(next.target.why)}</span></p>`:''}${S.length?`<div class="figs" style="margin:0 0 12px"><p><b>${esc(wt(h.heaviest))}</b>heaviest, for ${h.heaviest.reps}</p>${h.bestMax?`<p><b>${h.bestMax.lb} lb</b>estimated max</p>`:''}</div>${chart||'<p class="soft">Log it once more and your progress line starts here.</p>'}
    <details style="margin-top:8px"><summary>Every session</summary><ul style="margin:0;padding-left:18px">${[...S].reverse().map(x=>`<li>${esc(line(x))}</li>`).join('')}</ul></details>`:`<p class="soft">No ${esc(h.name.toLowerCase())} logged yet. Your weights and records will show up here.</p>`}</div>`;
};
for(const ev of['pointermove','pointerdown'])$('lifts').addEventListener(ev,e=>e.target.closest('#liftChart')&&drawLifts.at(e));

/* ---------- numbers from Apple Health ---------- */
// sum: a day's total, drawn as bars from zero. The rest are readings, drawn as a line.
const METRICS={
  steps:{name:'Steps',sum:true},sleepHours:{name:'Sleep',unit:'hr',digits:1,sum:true},exerciseMin:{name:'Exercise',unit:'min',sum:true},exerciseEst:{name:'Exercise (estimate)',unit:'min',sum:true,workoutsOnly:true},kcal:{name:'Active calories',unit:'cal',sum:true},
  restingHr:{name:'Resting heart rate',unit:'bpm'},hrv:{name:'Heart rate variability',unit:'ms'},weightLb:{name:'Weight',unit:'lb',digits:1},vo2:{name:'Cardio fitness',unit:'VO2 max',digits:1}};
let metricShown='';
const drawHealth=()=>{
  const el=$('health');if(!ready.health)return;
  const has=k=>data.health.filter(d=>Number.isFinite(d[k])&&d.id<=today()).sort((a,b)=>a.id<b.id?-1:1),keys=Object.keys(METRICS).filter(k=>has(k).length&&!(k==='exerciseEst'&&has('exerciseMin').length));
  if(!keys.length){el.innerHTML='<h2>Health</h2><div class="card row between"><p style="flex:1 1 220px"><b>Nothing from your Apple Watch yet</b><br><span class="soft">Workouts, steps, sleep and heart rate will show here once your iPhone is connected.</span></p><button class="primary" data-new="settings" data-at="watchSet">Open the settings</button></div>';return}
  if(!keys.includes(metricShown))metricShown=keys[0];
  const say=(k,v)=>v.toLocaleString('en-US',{maximumFractionDigits:METRICS[k].digits||0}),unit=k=>METRICS[k].unit?' '+METRICS[k].unit:'';
  const m=METRICS[metricShown],from=shift(today(),-29),all=has(metricShown),rows=all.filter(d=>d.id>=from),v=rows.map(d=>d[metricShown]);
  const near=n=>n===0?'Today'+(m.sum&&metricShown!=='sleepHours'?' so far':''):'',gap=id=>Math.round((toDate(today(),'12:00')-toDate(id,'12:00'))/864e5);
  const line=d=>`${near(gap(d.id))||fmtDay(d.id)}: ${say(metricShown,d[metricShown])}${unit(metricShown)}`;
  let chart='<p class="soft">Nothing in the last 30 days.</p>';
  if(rows.length){
    const top=Math.max(...v),low=m.sum?0:Math.min(...v),raw=(top-low)/2||(m.sum?1:2),mag=10**Math.floor(Math.log10(raw)),step=[1,1.5,2,2.5,3,4,5,6,8,10].map(x=>x*mag).find(x=>x>=raw&&Math.floor(low/x)*x+2*x>=top)||10*mag;
    const lo=Math.floor(low/step)*step,hi=lo+2*step,X=d=>48+(29-gap(d.id)+.5)*(300/30),Y=n=>120-(n-lo)/(hi-lo)*104;
    chart=`<p id="healthTip" class="soft" aria-live="polite">${esc(line(rows.at(-1)))}</p><svg id="healthChart" viewBox="0 0 360 146" role="img" aria-label="${esc(m.name)}, last 30 days. The list below has the same numbers.">
      ${[lo,lo+step,hi].map(n=>`<path d="M48 ${Y(n)}H348" stroke="#2a2f3a"/><text x="42" y="${Y(n)+4}" text-anchor="end">${n>=10000?+(n/1000).toFixed(1)+'k':+n.toFixed(2)}</text>`).join('')}
      <text x="48" y="141">${esc(fmtDay(from))}</text><text x="348" y="141" text-anchor="end">Today</text>
      ${m.sum?rows.map(d=>{const y=Math.min(Y(d[metricShown]),117);return`<path data-day="${d.id}" d="M${X(d)-4} 120V${y+3}q0-3 3-3h2q3 0 3 3V120Z" fill="#d4a73a"/>`}).join('')
        :`<path d="M${rows.map(d=>X(d).toFixed(1)+' '+Y(d[metricShown]).toFixed(1)).join('L')}" fill="none" stroke="#d4a73a" stroke-width="2" stroke-linejoin="round"/>`+rows.map(d=>`<circle cx="${X(d)}" cy="${Y(d[metricShown])}" r="4" fill="#d4a73a" stroke="#171a21" stroke-width="2"/>`).join('')}<path id="healthPick" stroke="#f0c75e" stroke-width="1" visibility="hidden"/></svg>`;
    drawHealth.at=e=>{
      const b=$('healthChart').getBoundingClientRect(),x=(e.clientX-b.left)/b.width*360,d=rows.reduce((a,c)=>Math.abs(X(c)-x)<Math.abs(X(a)-x)?c:a);
      $('healthTip').textContent=line(d);$('healthPick').setAttribute('d',`M${X(d)} 12V120`);$('healthPick').setAttribute('visibility','visible');
    };
  }
  const week=k=>{if(METRICS[k].workoutsOnly)return'From workouts';const r=has(k).filter(d=>d.id<today()&&d.id>=shift(today(),-7));return r.length>2?'7-day average '+say(k,r.reduce((s,d)=>s+d[k],0)/r.length):''};
  el.innerHTML=`<h2>Health</h2><div id="stats">${keys.map(k=>{const d=has(k).at(-1);return`<button class="tile" data-act="metric" data-k="${k}" aria-pressed="${k===metricShown}">${METRICS[k].name}<b>${say(k,d[k])}${METRICS[k].unit?` <small>${METRICS[k].unit}</small>`:''}</b>${[d.id===today()?'':fmtDay(d.id),week(k)].filter(Boolean).join('<br>')||'Today'}</button>`}).join('')}</div>
    <div class="card" style="margin-top:12px"><p><b>${esc(m.name)}, last 30 days</b></p>${m.workoutsOnly?'<p class="soft">Worked out from your heart rate during workouts. Days without one are left blank.</p>':''}${chart}${rows.length?`<details style="margin-top:8px"><summary>Every day</summary><ul style="margin:0;padding-left:18px">${[...rows].reverse().map(d=>`<li>${esc(line(d))}</li>`).join('')}</ul></details>`:''}</div>`;
};
for(const ev of['pointermove','pointerdown'])$('health').addEventListener(ev,e=>e.target.closest('#healthChart')&&drawHealth.at(e));

const stopRest=()=>{clearInterval(restTimer);restTimer=0};
const rest=(b,sec)=>{
  stopRest();const end=Date.now()+sec*1000,label=b.dataset.label;
  for(const o of $('form').querySelectorAll('[data-rest]'))o.textContent=o.dataset.label;
  const tick=()=>{const n=Math.ceil((end-Date.now())/1000);if(n<=0){stopRest();b.textContent='Rest over. Next set';navigator.vibrate?.(200);setTimeout(()=>b.textContent=label,6000)}else b.textContent='Rest '+Math.floor(n/60)+':'+pad(n%60)};
  tick();restTimer=setInterval(tick,250);
};
const keepDraft=()=>{if(sheet?.kind==='lift')localStorage.setItem('lifehub-lift',JSON.stringify({day:today(),dayId:lift.workout.dayId,w:lift.workout,began:lift.began,values:values(),at:readDraft()?.at,v:readDraft()?.v||(readDraft()?.at?0:2)}))};
const openLift=(dayId,asList=false,startAt='')=>{
  const p=plan();if(!p)return;
  const s=suggestion(),draft=readDraft(),id=dayId||s.workout.dayId;
  // A workout you have begun keeps its own copy, so nothing changes under you.
  const kept=draft?.dayId===id?draft:null,workout=kept?.w||buildWorkout(ROUTINE,p,id,s.phase,data.workouts,today());
  for(const x of workout.exercises||[])ROUTINE.exercises[x.ex]??={name:x.name,unit:x.unit,stepLb:5,muscles:[],helps:[],how:x.how||''};
  lift={workout,split:p.split,phase:workout.comeback?'learn':s.phase,began:kept?.began||Date.now()};
  if(!workoutSteps(workout).length)return openEditor(workout); // a new day with nothing in it yet
  if(!asList)return playLift(kept,startAt);
  openSheet('lift',null,kept?.values||{},!!kept);
  if(kept){for(const[k,v]of Object.entries(kept.values)){const el=$('form').elements[k];if(el?.type==='checkbox')el.checked=true;else if(el)el.value=v}}
  $('sheet').scrollTop=0;
};
// The step-by-step screen. It fills in the same values as the list, so either one can pick up where the other stopped.
const firstValues=w=>{const first={};w.exercises?.forEach((e,i)=>{for(let n=0;n<e.sets;n++){first[`lb-${i}-${n}`]=String(e.target.lb??'');first[`reps-${i}-${n}`]=String(likelyReps(e,n))}});return first};
const rowName=(p,r)=>p==='lifts'?ROUTINE.exercises[liftOf(r)]?.name||r.ex:r.name;
const liftOf=l=>l.move&&ROUTINE.movements[l.move]?pickExercise(ROUTINE,plan(),l.move):l.ex;
const usual=(w,p=plan())=>{const{today:_,...rest}=p.edits,pick=w.version?{date:today(),pick:{[w.dayId]:w.version}}:undefined;return buildWorkout(ROUTINE,{...p,edits:{...rest,today:pick}},w.dayId,lift?.phase||suggestion().phase,data.workouts,today())};
const todays=()=>{const t=edits().today;return t?.date===today()?t:{date:today(),days:{},pick:{}}};
// Puts a changed version to use, for today or from now on. state is what you had done if the workout is under way.
const useVersion=async(w,edit,scope,state,mine)=>{
  const e=edits(),t=todays(),days={...t.days},next={...e,mine:{...e.mine,...mine}};delete days[w.key];
  if(scope==='today'){if(edit)days[w.key]=edit}
  else{next.days={...e.days};if(edit)next.days[w.key]=edit;else delete next.days[w.key]}
  next.today={...t,days,pick:{...t.pick,...(w.version?{[w.dayId]:w.version}:{})}};
  await saveEdits(next);
  if(state){
    const fresh=buildWorkout(ROUTINE,plan(),w.dayId,lift.phase,data.workouts,today()),moved=carry(state.steps,state.values,state.passed,workoutSteps(fresh),firstValues(fresh));
    localStorage.setItem('lifehub-lift',JSON.stringify({day:today(),dayId:w.dayId,v:2,w:fresh,began:state.began,values:moved.values,at:{i:Math.max(0,workoutSteps(fresh).findIndex((s,i)=>s.key?!moved.values['ok-'+s.key]:!moved.passed.includes(i))),passed:moved.passed}}));
  }
};
const playLift=(kept,startAt)=>{
  const w=lift.workout,day=w.dayId,first=firstValues(w);
  if(kept?.at&&!kept.v&&w.items?.some(i=>i.emom))kept={...kept,at:joinWarm(kept.at)};
  const saved=todays().days?.[w.key],full=toEdit(usual(w)),again=()=>openLift(day);
  openPlayer({title:w.name,say:w.say,minutes:w.minutes,steps:workoutSteps(w),values:{...first,...kept?.values},began:kept?.began,at:kept?.at,distance:w.kind==='cardio',...(w.edited?{}:{remember:rememberEmom}),
    changed:saved?'Changed for today.':w.edited?'Your version.':'',versions:w.versions,version:w.version,startAt,
    trim:{full,now:saved||toEdit(w),name:rowName,text:(p,r)=>p==='lifts'?liftText(r,ROUTINE.exercises[liftOf(r)]?.unit):stepText(r)},
    useToday:(e,state)=>useVersion(w,e,'today',state).then(again,()=>{failed();again()}),
    edit:state=>openEditor(w,state),
    pick:async v=>{const t=todays();await saveEdits({...edits(),today:{...t,pick:{...t.pick,[day]:v}}}).catch(failed);again()},
    added,last:lastLine,stepLb:ex=>ROUTINE.exercises[ex].stepLb||5,
    begin:ms=>{lift.began=ms},
    keep:s=>localStorage.setItem('lifehub-lift',JSON.stringify({day:today(),dayId:day,v:2,w,...s})),
    forget:()=>localStorage.removeItem('lifehub-lift'),again,list:()=>openLift(day,true),closed:drawRoutine,
    save:v=>SHEETS.lift.save({effort:'',note:'',...v})});
};

/* ---------- your own version of a workout, and of the round ---------- */
let editor=null,editing=null;
const drawEditor=()=>`<div id="ed">${editor.html()}</div>`;
const wireEd=()=>wireEditor($('ed'),()=>editor,()=>$('form'));
const openEditor=(w,state=null)=>{
  const emom=w.items?.length===1&&w.items[0].emom,saved=todays().days?.[w.key];
  editing={w,state,back:true};
  if(emom&&w.version)return openSheet('emom',null,{...emom,built:true,changed:emomList().find(x=>x.id===emom.id)?.changed,day:true});
  // A shortened day starts from the usual version, so dropped things are not lost for good.
  const cut=saved&&PARTS.some(p=>saved[p]?.some(r=>r.off));
  editor=dayEditor({model:saved&&!cut?saved:toEdit(usual(w)),routine:ROUTINE,exOf:liftOf});
  openSheet('day',null,{});wireEd();
};
const doneEditing=()=>{const e=editing;editing=null;if(e?.back)openLift(e.w.dayId)};
const commitDay=async scope=>{editor.read($('form'));const{edit,mine}=editor.result();await useVersion(editing.w,edit,scope,editing.state,mine);toast(scope==='today'?'Changed for today':'Saved. This is your version from now on.')};
SHEETS.day={title:'Edit workout',html:drawEditor,
  extra:()=>'<button type="button" class="plain" data-act="dayToday">Just today</button>',
  below:()=>edits().days?.[editing.w.key]&&!editing.w.dayId.startsWith('my-')||todays().days?.[editing.w.key]?'<div><button type="button" class="plain late" data-act="dayReset">Put back the original</button></div>':'',
  save:async()=>{await commitDay('always');closeSheet();doneEditing()}};
SHEETS.week={title:'Your days',html:()=>drawEditor(),save:async()=>{
  const p=plan(),e=p.edits,split=getSplit(ROUTINE,p),on=editor.result(),now=roundOf(split,data.workouts,today()),date=shift(today(),-1),days={...e.days};
  for(const d of on)if(d.fresh)days[d.id]={name:d.name,kind:d.kind,...(d.kind==='lift'?{warm:[],lifts:[],finish:[]}:{items:[]})};
  await saveEdits({...e,days,order:{...e.order,[split.id]:on.map(d=>d.id)},since:{...e.since,[split.id]:{date,rounds:now.rounds,done:now.done,seen:data.workouts.filter(x=>x.plan&&x.date>=date).map(x=>x.id)}}});
  toast('Your days are set');
}};
const openWeek=()=>{
  const p=plan(),e=p.edits,base=ROUTINE.splits.find(s=>s.id===p.split),split=getSplit(ROUTINE,p),card=d=>({id:d.id,name:d.name,minutes:buildDay(d.id,p).minutes});
  const has=id=>split.days.some(d=>d.id===id),mine=Object.entries(e.days||{}).filter(([id])=>id.startsWith('my-')&&!has(id)).map(([id,x])=>({id,name:x.name,minutes:editMin(x)}));
  editor=weekEditor({days:split.days.map(card),spare:[...base.days.filter(d=>!has(d.id)).map(d=>({...card(d),name:e.days?.[d.id]?.name||d.name})),...mine]});
  openSheet('week',null,{});wireEd();
};

/* ---------- EMOM: every minute on the minute ---------- */
// The ready-made ones first. Changing one saves your version under the same id, and putting it back removes that.
const BUILT=()=>[...(ROUTINE?.emoms||[]),{id:'open',name:'Just the timer',from:'Pick any length',open:true,built:true,rounds:10,every:60,moves:[{name:'Go'}]}].map(e=>({...e,built:true}));
const emomList=()=>{const mine=find('routine','emoms')?.list||[],built=BUILT(),has=(l,e)=>l.some(x=>x.id===e.id);return[...mine.filter(e=>!has(built,e)),...built.map(e=>({...e,...mine.find(x=>x.id===e.id),changed:has(mine,e)}))]};
const saveEmom=e=>{const{changed,built,...body}=e,mine=find('routine','emoms')?.list||[];return put('routine','emoms',{list:mine.some(x=>x.id===e.id)?mine.map(x=>x.id===e.id?body:x):[...mine,body]})};
// Times picked on the start screen are kept for next time.
const rememberEmom=(e,o)=>{saveEmom({...(emomList().find(x=>x.id===e.id)||e),...o}).catch(()=>{})};
const readEmom=()=>{try{const d=JSON.parse(localStorage.getItem('lifehub-emom'));return d&&d.day===today()?d:null}catch{return null}};
const emomMin=e=>Math.round(emomSec(e)/60);
const drawEmoms=()=>{
  if(!ROUTINE||!ready.routine)return;
  const kept=readEmom()?.emom.id;
  $('emoms').innerHTML=`<div class="row between"><h2>EMOMs</h2><button class="plain" data-act="emomNew" style="margin:20px 0 10px">New EMOM</button></div>
    <ul class="days">${emomList().map(e=>`<li><button data-act="emom" data-id="${esc(e.id)}"><span><b>${esc(e.name)}</b><small>${kept===e.id?'Started. Tap to continue':e.open?'Any length, no list of moves':esc(`${e.rounds} ${e.rounds===1?'round':'rounds'} of ${e.moves.length} ${e.moves.length===1?'move':'moves'}${e.warmSec?', '+stepText({timer:{lead:e.warmSec}})+' warm-up':''}`)}</small></span><span class="pmin">${emomMin(e)} min</span></button></li>`).join('')}</ul>`;
};
// Until 2026-12-30 the warm-up row was a step of its own. A workout begun before that keeps its place.
const joinWarm=at=>at&&{...at,i:Math.max(0,at.i-1),passed:(at.passed||[]).filter(i=>i).map(i=>i-1),clock:at.i===1&&at.clock&&(at.clock.base||at.clock.from)?{...at.clock,base:at.clock.base+6e5}:at.clock};
const playEmom=id=>{
  let kept=readEmom()?.emom.id===id?readEmom():null;
  if(kept?.emom.warm)kept={...kept,at:joinWarm(kept.at),emom:{...kept.emom,warm:undefined,warmName:'Row',warmSec:600}};
  const e=kept?.emom||emomList().find(x=>x.id===id);if(!e)return;
  let began=kept?.began||0;
  const forget=()=>localStorage.removeItem('lifehub-emom');
  openPlayer({title:e.name,say:'',remember:rememberEmom,editEmom:()=>{editing={emom:id};openSheet('emom',null,emomList().find(x=>x.id===id))},steps:emomSteps(e),values:{...kept?.values},began,at:kept?.at,
    added:()=>false,last:()=>'',stepLb:()=>5,begin:ms=>{began=ms},
    keep:s=>localStorage.setItem('lifehub-emom',JSON.stringify({day:today(),emom:e,...s})),
    forget,again:()=>playEmom(id),closed:drawEmoms,
    save:async v=>{
      const b=new Date(began),time=pad(b.getHours())+':'+pad(b.getMinutes()),clock=Math.round((Date.now()-began)/6e4),rounds=v.rounds||e.rounds;
      const took=clock>=1&&clock<=180?clock:emomMin({...e,rounds}),seen=watchFor('dynamic',time,took);
      const body={...(seen?strip(seen):{date:today(),time,source:'me',created:Date.now(),distance:''}),type:'EMOM',minutes:+seen?.minutes||took,effort:v.effort||'',note:[`${e.name}, ${rounds} ${rounds===1?'round':'rounds'}`,v.note].filter(Boolean).join('. '),...(seen?{watch:true}:{})};
      const saved=await put('workouts',seen?.id||null,body);
      forget();drawEmoms();
      if(!offerCount([{...body,id:saved||seen?.id}],'Saved'))toast('Workout saved. Nice work.');
    }});
};
SHEETS.emom={title:'Your EMOM',need:'moves',extra:()=>editing?.w?'<button type="button" class="plain" data-act="emomToday">Just today</button>':'',html:x=>`<input type="hidden" name="id" value="${esc(x.id)}">`+field('title','Name',x.name,'autocomplete="off" placeholder="Saturday EMOM"')
    +area('moves','Moves, one on each line. Pasting a workout works too.',x.moves?writeMoves(x.moves):'','KB swings 15&#10;Push-ups 12&#10;Farmer carry 40 seconds')
    +`<div class="two">${field('rounds','Rounds',x.rounds||3,'inputmode="numeric" autocomplete="off"')}${field('every','Seconds for each move',x.every||60,'inputmode="numeric" autocomplete="off"')}</div>`
    +`<div class="two">${field('warmName','Warm-up',x.warmName||'','autocomplete="off" placeholder="Row"')}${field('warmMin','Warm-up minutes',x.warmSec?+(x.warmSec/60).toFixed(1):'','inputmode="decimal" autocomplete="off" placeholder="None"')}</div>`
    +(x.id&&(!x.built||x.changed)?`<div><button type="button" class="plain late" data-act="emomDrop">${x.built?'Put back the original':'Delete this EMOM'}</button></div>`:''),
  read:v=>{
    const moves=readMoves(v.moves),within=(n,lo,hi,or)=>Math.min(hi,Math.max(lo,Math.round(parseFloat(n))||or)),old=editing?.w?.items[0].emom||emomList().find(x=>x.id===v.id)||{};
    const{day,...e}={...old,id:v.id||'my-'+Date.now(),name:v.title.trim()||'My EMOM',rounds:within(v.rounds,1,90,3),every:within(v.every,15,900,60),moves,warmName:v.warmName.trim(),warmSec:Math.min(3600,Math.max(0,Math.round((parseFloat(v.warmMin)||0)*60)))};
    if(e.work>=e.every)e.work=0;
    return e;
  },
  save:async v=>{
    const e=SHEETS.emom.read(v),was=editing;
    await saveEmom(e);
    if(was?.w){await useVersion(was.w,null,'today',was.state);closeSheet();toast('Saved. This is your version from now on.');doneEditing();return}
    if(was?.emom){const k=readEmom();if(k?.emom.id===e.id)localStorage.setItem('lifehub-emom',JSON.stringify({...k,emom:e,at:null}))}
    closeSheet();toast(was?'Saved':'Saved. Open it when you are ready.');if(was)playEmom(e.id);
  }};
SHEETS.lift={get title(){return lift.workout.name},
  html:()=>{const w=lift.workout,end=`<input type="hidden" name="more"><div class="two">${field('minutes','Minutes (blank to use the clock)','','inputmode="numeric" autocomplete="off"')}${pick('effort','Effort','',[['','Skip'],['Easy','Easy'],['Steady','Steady'],['Hard','Hard']])}</div>`;
    if(w.items)return`<p>${esc(w.say)}</p>`+w.items.map((e,i)=>`<label class="ex" style="grid-template-columns:28px 1fr;gap:4px 12px;font-weight:400;font-size:16px"><input type="checkbox" class="box" name="did-${i}" value="1"><b>${esc(e.name)}</b><span class="soft" style="grid-column:2">${esc(e.dose||stepText(e))}${e.how?'. '+esc(e.how):''}</span></label>`).join('')+(w.kind==='cardio'?field('distance','Distance','','placeholder="3 mi" autocomplete="off"'):'')+end+area('note','How it went','','How you felt');
    return`<p>${esc(w.say)}</p><details style="margin:0" open><summary>Warm up first</summary><ul class="steplist">${w.warmup.map(x=>`<li>${esc(x)}</li>`).join('')}</ul></details>`
    +w.exercises.map((e,i)=>`<section class="ex"><h3>${esc(e.name)}</h3><p>${esc(targetLine(e))}</p><p class="soft">${esc(e.target.why)}</p><details><summary>How to do it</summary><p class="soft">${esc(e.how)}</p></details>
      ${lastLine(e.ex)}
      ${Array.from({length:e.sets},(_,n)=>{const id=`${i}-${n}`,say=`${esc(e.name)}, set ${n+1}`;return`<div class="set"><span>Set ${n+1}</span><input name="lb-${id}" inputmode="decimal" autocomplete="off" aria-label="${say}, ${added(e.ex)?'added ':''}pounds" placeholder="${added(e.ex)?'+ lb':'lb'}" value="${e.target.lb??''}"><input name="reps-${id}" inputmode="numeric" autocomplete="off" aria-label="${say}, ${unitOf(e)}" placeholder="${unitOf(e)}" value="${likelyReps(e,n)}"><input type="checkbox" class="box" name="ok-${id}" value="1" aria-label="${say} done"></div>`}).join('')}
      <button type="button" class="plain" data-rest="${e.restSec}" data-label="Rest ${e.restSec} seconds">Rest ${e.restSec} seconds</button></section>`).join('')
    +(w.cardioAfter?`<p class="soft">Finish with ${w.cardioAfter} minutes of easy cardio.</p>`:'')
    +(w.finish?`<section class="ex"><h3>Finisher</h3><p>${esc(w.finish.replace(/^Finisher: ?/,'').replace(/^./,c=>c.toUpperCase()))}</p></section>`:'')+end+area('note','How it went','','How you felt')},
  save:async v=>{
    const sets=[];
    lift.workout.exercises?.forEach((e,i)=>{for(let n=0;n<e.sets;n++){const reps=v[`ok-${i}-${n}`]?Math.round(parseFloat(v[`reps-${i}-${n}`])||0):0;if(reps>0)sets.push({ex:e.ex,reps,lb:Math.max(0,parseFloat(v[`lb-${i}-${n}`])||0)})}});
    try{sets.push(...JSON.parse(v.more||'[]').filter(x=>x.reps>0))}catch{} // sets done before the workout was changed
    if(lift.workout.exercises?.length&&!sets.length){const e=new Error('Tick at least one set you did, with its reps.');e.say=true;throw e}
    const clock=Math.round((Date.now()-lift.began)/6e4),b=new Date(lift.began);
    const time=pad(b.getHours())+':'+pad(b.getMinutes()),mine=Math.round(parseFloat(v.minutes)||0),took=mine||(clock>=5&&clock<=180?clock:lift.workout.minutes),seen=watchFor(lift.workout.kind,time,took);
    // If the Watch already sent this session, add the plan to that entry, so it counts once.
    await put('workouts',seen?.id||null,{...(seen?strip(seen):{date:today(),time,source:'me',created:Date.now()}),type:TYPE[lift.workout.kind],minutes:mine||+seen?.minutes||took,distance:(v.distance||'').trim()||seen?.distance||'',effort:v.effort,note:v.note,...(seen?{watch:true}:{}),
      plan:{split:lift.split,day:lift.workout.dayId,phase:lift.phase},sets});
    localStorage.removeItem('lifehub-lift');drawRoutine();
    const best=[...new Set(sets.map(s=>s.ex))].map(ex=>{const h=liftHistory(ROUTINE,ex,data.workouts),r=h.sessions.at(-1);return r?.record&&`${h.name}, ${r.record==='max'?`estimated max ${r.max} lb`:`${r.lb?r.lb+' lb':'bodyweight'} for ${r.reps}`}`}).filter(Boolean);
    toast(best.length?`Saved. New best: ${best.slice(0,2).join(' and ')}`+(best.length>2?` and ${best.length-2} more`:''):'Workout saved. Nice work.');
  }};
wirePlayer();
$('form').addEventListener('input',e=>{
  const [,what,id]=e.target.name?.match(/^(reps|ok)-(\d+-\d+)$/)||[];
  if(what==='reps'&&e.target.value)$('form').elements['ok-'+id].checked=true; // typing reps means the set is done
  if(what==='ok'&&e.target.checked){const b=e.target.closest('.ex').querySelector('[data-rest]');rest(b,+b.dataset.rest)}
  keepDraft();
});

/* ---------- rough moment ---------- */
let roughTimer=0,roughList=[];
const roughEnd=()=>{clearTimeout(roughTimer);if($('rough').open)$('rough').close();$('roughBody').innerHTML=''};
const roughNext=()=>{
  clearTimeout(roughTimer);
  // Your own list first, then the ideas, so there is always another one to show.
  const mix=l=>l.map(t=>[Math.random(),t]).sort((a,b)=>a[0]-b[0]).map(x=>x[1]),own=data.calm.map(x=>x.text);
  if(!roughList.length)roughList=[...mix(own),...mix(IDEAS.filter(i=>!own.includes(i)))];
  $('roughBody').innerHTML=`<p class="soft">One thing that can help</p><h2>${esc(roughList.shift())}</h2><div class="row" style="justify-content:center"><button class="primary" data-act="roughDo">I'll do this</button><button class="plain" data-act="roughNext">Show me another</button></div>`;
};
const roughStart=()=>{
  if(breath)stopBreath();roughList=[];
  $('roughBody').innerHTML='<div class="orb" id="roughOrb"><span></span></div><p>In for 4, out for 6. Just follow along.</p><button class="plain" data-act="roughNext">I\'m ready for the next step</button>';
  $('rough').showModal();
  let half=0;const step=()=>{ // six slow breaths, a minute in all
    if(half===12)return roughNext();
    const inward=half++%2===0,o=$('roughOrb');o.className='orb '+(inward?'in':'out');o.firstChild.textContent=inward?'Breathe in':'Breathe out';
    roughTimer=setTimeout(step,inward?4000:6000);
  };
  requestAnimationFrame(()=>requestAnimationFrame(()=>$('roughOrb')&&step()));
};
$('rough').addEventListener('close',()=>clearTimeout(roughTimer));

/* ---------- morning and evening check-ins, and resetting the day ---------- */
const openToday=()=>data.items.filter(x=>x.kind!=='event'&&!x.done&&x.date&&x.date<=today()).sort(byWhen);
const partNow=()=>{const h=new Date().getHours();return h>=5&&h<12?'am':h>=18?'pm':''};
const drawCheckin=()=>{
  const part=partNow(),el=$('checkin');
  el.hidden=!ready.days||!ready.items||!part||!!dayOf(today())[part+'Done'];
  if(!el.hidden)el.innerHTML=`<p style="flex:1 1 180px"><b>${part==='am'?'Start the day':'Wind down'}</b><br><span class="soft">${part==='am'?"See what's on and pick the one thing that matters most.":'How the day felt, and move what can wait.'}</span></p><div class="row"><button class="plain" data-act="checkin">Take a minute</button><button data-act="skipCheckin" class="soft">Skip</button></div>`;
};
const oneThing=(tasks,chosen)=>tasks.length?`<fieldset><legend>What matters most?</legend>${tasks.map(x=>`<label class="opt"><input type="radio" class="box" name="one" value="${esc(x.id)}" ${x.id===chosen?'checked':''}><span>${esc(x.title)}${x.time?' <small>'+esc(fmtTime(x.time))+'</small>':''}</span></label>`).join('')}</fieldset>`:'';
const movable=(tasks,legend)=>tasks.length?`<fieldset><legend>${legend}</legend>${tasks.map(x=>`<label class="opt"><input type="checkbox" class="box" name="mv-${esc(x.id)}" value="1" ${x.time?'':'checked'}><span>${esc(x.title)}${x.time?' <small>'+esc(fmtTime(x.time))+'</small>':''}</span></label>`).join('')}</fieldset>`:'';
// Moves the ticked tasks to tomorrow and hands back a way to undo it.
const moveOn=async(v,keep)=>{
  const list=openToday().filter(x=>v['mv-'+x.id]&&x.id!==keep),old=list.map(x=>[x.id,strip(x)]);
  for(const x of list)await put('items',x.id,{...strip(x),date:shift(today(),1)});
  return{n:list.length,undo:async()=>{for(const[id,body]of old)await put('items',id,body)}};
};
const once=()=>openToday().filter(x=>!x.repeat); // repeating things keep their own days
SHEETS.am={title:'Start the day',html:()=>{
  const tasks=openToday(),events=withCal().filter(x=>x.kind==='event'&&!x.done&&x.date===today()).sort(byWhen),d=dayOf(today());
  return(events.length?`<div><b style="font-size:14px">On today</b>${events.map(x=>`<p>${esc([fmtTime(x.time),x.title].filter(Boolean).join('  '))}</p>`).join('')}</div>`:'')+oneThing(tasks,d.focus)+field('morning',tasks.length?'Or something else':'One thing that matters today',tasks.some(x=>x.title===d.morning)?'':d.morning,'autocomplete="off"')},
  save:async v=>{
    const own=v.morning.trim(),x=!own&&v.one&&find('items',v.one);
    saveDay(today(),{amDone:true,focus:x?x.id:'',...(own||x?{morning:own||x.title}:{})});drawDay();drawToday();toast('Have a good one.');
  }};
SHEETS.pm={title:'Wind down',html:()=>{const d=dayOf(today());return`<fieldset><legend>How did the day feel?</legend><div class="moods">${MOODS.map((m,i)=>`<label>${m}<input type="radio" name="mood" value="${i+1}" ${d.mood===i+1?'checked':''}></label>`).join('')}</div></fieldset>`
    +field('line','One line about today, if you like',d.line,'autocomplete="off"')+movable(once(),'Move these to tomorrow')},
  save:async v=>{
    const m=await moveOn(v);
    saveDay(today(),{pmDone:true,...(v.mood?{mood:+v.mood}:{}),line:v.line});drawDay();
    m.n?toast(`Saved. Moved ${m.n} to tomorrow.`,m.undo):toast('Saved. Rest well.');
  }};
SHEETS.reset={title:'Reset my day',html:()=>oneThing(openToday(),dayOf(today()).focus)+movable(once(),'Move to tomorrow')+'<p class="soft">What you pick as most important stays on today, even if it is ticked below it. Events stay where they are.</p>',
  save:async v=>{
    const m=await moveOn(v,v.one),x=v.one&&find('items',v.one),before=dayOf(today()),was={focus:before.focus||'',morning:before.morning||''};
    if(x)saveDay(today(),{focus:x.id,morning:x.title});
    drawDay();drawToday();
    toast(x?`Just this one now: ${x.title}`:`Moved ${m.n} to tomorrow`,async()=>{await m.undo();if(x){saveDay(today(),was);drawDay()}});
  }};

/* ---------- before and after a session ---------- */
const lastCare=()=>[...data.care].sort((a,b)=>String(b.date).localeCompare(String(a.date))||(b.created||0)-(a.created||0))[0];
let prepFor=null;
SHEETS.prep={title:'What I want to bring up',html:()=>area('next','Only shown here, inside the app',prepFor?.next,'Anything on your mind for this one'),
  save:async v=>{
    if(prepFor)await put('care',prepFor.id,{...strip(prepFor),...find('care',prepFor.id)&&strip(find('care',prepFor.id)),next:v.next});
    else if(v.next.trim())await put('care',null,{date:today(),body:'',takeaway:'',next:v.next,created:Date.now()});
    toast('Saved');
  }};
const openPrep=()=>{prepFor=lastCare()||null;openSheet('prep')};
const openKeep=day=>{
  const x=data.care.find(c=>c.date===day&&(c.body||c.takeaway));
  x?openSheet('care',x.id):openSheet('care',null,{date:day});$('f-takeaway').focus();
};
// Alerts about a session open the right page. Returns true when the address was one of those.
const openFrom=(where,tries=40)=>{
  const keep=where.match(/^keep-(\d{4}-\d\d-\d\d)$/);
  if(where!=='prep'&&!keep)return false;
  if(!ready.care){if(tries)setTimeout(openFrom,300,where,tries-1);return true}
  if(sheet){toast('Close what you have open, then tap this.',async()=>{openFrom(where)},'Open');return true}
  history.replaceState(null,'','#calm');go('calm');keep?openKeep(keep[1]):openPrep();
  return true;
};
navigator.serviceWorker?.addEventListener('message',e=>{if(me&&e.data?.go)openFrom(e.data.go)});

/* ---------- look back: moods next to workouts ---------- */
let backBy='week',backOff=0,backDay='';
const drawBack=()=>{
  const t=today(),d0=toDate(t,'12:00');let from,n;
  if(backBy==='week'){from=shift(t,-d0.getDay()-7*backOff);n=7}
  else{const m=new Date(d0.getFullYear(),d0.getMonth()-backOff,1,12);from=iso(m);n=new Date(m.getFullYear(),m.getMonth()+1,0).getDate()}
  const days=Array.from({length:n},(_,i)=>{const day=shift(from,i),w=data.workouts.filter(x=>x.date===day);return{day,mood:find('days',day)?.mood||0,w,min:w.reduce((s,x)=>s+(+x.minutes||0),0)}});
  const line=d=>`${fmtDay(d.day)}: `+([d.mood?'felt '+MOODS[d.mood-1].toLowerCase():'',...d.w.map(x=>x.type+(+x.minutes?` ${+x.minutes} min`:''))].filter(Boolean).join(', ')||'nothing logged');
  const step=290/n,X=i=>56+step*(i+.5),top=Math.max(60,...days.map(d=>d.min)),Y=m=>104-(m-1)*21,H=v=>Math.max(3,v/top*44),bar=Math.min(22,step-2);
  if(!days.some(d=>d.day===backDay))backDay=days.some(d=>d.day===t)?t:from;
  const k=days.findIndex(d=>d.day===backDay),some=days.some(d=>d.mood||d.w.length);
  const name=backBy==='week'?(backOff?fmtDay(from)+' to '+fmtDay(shift(from,6)):'This week'):toDate(from).toLocaleDateString('en-US',{month:'long',year:'numeric'});
  $('back').innerHTML=`<h2>Look back</h2><div class="card"><div class="row between"><div class="chips">${[['week','Week'],['month','Month']].map(([v,l])=>`<button data-act="backBy" data-by="${v}" aria-pressed="${v===backBy}">${l}</button>`).join('')}</div><div class="row"><button class="plain" data-act="backGo" data-n="1" aria-label="Earlier">‹</button><button class="plain" data-act="backGo" data-n="-1" aria-label="Later" ${backOff?'':'disabled style="opacity:.4"'}>›</button></div></div>
    <p style="margin-top:12px"><b>${esc(name)}</b></p><p class="soft" aria-live="polite" id="backLine">${esc(line(days[k]))}</p>
    <svg id="backChart" viewBox="0 0 360 200" role="img" aria-label="Mood and workout minutes for each day of ${esc(name)}. The list below has the same details.">
      <rect x="${X(k)-step/2}" y="8" width="${step}" height="164" fill="#1e222b" rx="4"/>
      ${MOODS.map((m,i)=>`<path d="M56 ${Y(i+1)}H346" stroke="#2a2f3a"/><text x="48" y="${Y(i+1)+4}" text-anchor="end">${m}</text>`).join('')}
      <path d="M56 172H346" stroke="#2a2f3a"/><text x="48" y="168" text-anchor="end">Workout</text>
      ${days.map((d,i)=>(d.mood?`<circle cx="${X(i)}" cy="${Y(d.mood)}" r="${n>7?4:6}" fill="#d4a73a"/>`:'')+(d.w.length?`<path d="M${X(i)-bar/2} 172v${-H(d.min)+3}q0-3 3-3h${bar-6}q3 0 3 3v${H(d.min)-3}Z" fill="#7d97ad"/>`:'')+(n===7||i%7===0?`<text x="${X(i)}" y="190" text-anchor="middle">${n===7?DAYS[i]:i+1}</text>`:'')).join('')}
    </svg>${some?`<details style="margin-top:4px"><summary>Day by day</summary><ul style="margin:0;padding-left:18px">${days.filter(d=>d.mood||d.w.length).map(d=>`<li>${esc(line(d))}</li>`).join('')}</ul></details>`:'<p class="soft">Nothing logged here. Blank days are fine.</p>'}</div>`;
  drawBack.pick=e=>{const b=$('backChart').getBoundingClientRect(),i=Math.floor(((e.clientX-b.left)/b.width*360-56)/step);if(days[i]&&days[i].day!==backDay){backDay=days[i].day;drawBack()}};
};
$('back').addEventListener('click',e=>e.target.closest('#backChart')&&drawBack.pick(e));

/* ---------- alerts ---------- */
const canPush='serviceWorker'in navigator&&'PushManager'in window&&'Notification'in window;
const installed=navigator.standalone===true||matchMedia('(display-mode: standalone)').matches;
const pushState=()=>IOS&&!installed?'install':!canPush?'none':Notification.permission==='denied'?'blocked':localStorage.getItem('lifehub-push')==='1'&&Notification.permission==='granted'?'on':'off';
const bytes=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
const subscribe=async()=>{
  const reg=await navigator.serviceWorker.ready;
  const {key}=await callHub('key'),want=bytes(key);
  let sub=await reg.pushManager.getSubscription();
  const has=sub?.options?.applicationServerKey;
  if(sub&&has&&String(new Uint8Array(has))!==String(want)){await sub.unsubscribe();sub=null}
  sub??=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:want});
  const j=sub.toJSON();
  const {error}=await sb.from('push_subs').upsert({endpoint:j.endpoint,p256dh:j.keys.p256dh,auth:j.keys.auth,tz:Intl.DateTimeFormat().resolvedOptions().timeZone},{onConflict:'endpoint'});
  if(error)throw error;
  localStorage.setItem('lifehub-push','1');
};
const alertsOn=async()=>{
  // The permission question has to come straight from the tap, before anything slow.
  const ok=await Notification.requestPermission();
  if(ok!=='granted'){drawNudge();toast('Alerts stay off until you allow them.');return}
  try{await subscribe();await callHub('test');toast('Alerts are on. A test is on its way.')}
  catch(e){console.warn(e);toast("Couldn't turn alerts on. Check your connection and try again.")}
  drawNudge();
};
const alertsOff=async()=>{
  const sub=await (await navigator.serviceWorker?.getRegistration())?.pushManager?.getSubscription();
  if(sub){await sb.from('push_subs').delete().eq('endpoint',sub.endpoint);await sub.unsubscribe()}
  localStorage.removeItem('lifehub-push');drawNudge();
};
const INSTALL='Open this page in Safari, tap Share, then Add to Home Screen. Open Life Hub from its new icon to turn on alerts.';
const drawNudge=()=>{
  const s=pushState(),el=$('nudge');el.hidden=s==='on'||s==='none'||s==='blocked';
  el.innerHTML=s==='install'?`<p><b>Put Life Hub on your Home Screen</b><br><span class="soft">${INSTALL}</span></p>`
    :'<p style="flex:1"><b>Turn on alerts</b><br><span class="soft">Reminders will reach this device, even when the app is closed.</span></p><button class="primary" data-act="alerts">Turn on</button>';
};

/* ---------- settings ---------- */
// The first tap asks, the second within five seconds does it.
const sure=(b,ask)=>{
  if(b.dataset.sure)return true;
  const said=b.textContent;b.dataset.sure='1';b.textContent=ask;setTimeout(()=>{if(b.isConnected){delete b.dataset.sure;b.textContent=said}},5000);
  return false;
};
const openSettings=part=>{
  mailKind='';openSheet('settings');drawPhoneCals();$('sheet').scrollTop=0;if(part)$(part).open=true;$('save').hidden=true;$('cancel').textContent='Close';
  Promise.all([callHealth('status'),callPhone('status')]).then(([h,p])=>drawWatch({...h,phone_at:p.last_at}),()=>drawWatch(null));
  callMail('list').then(r=>drawMail(r.accounts),()=>drawMail(null));
};
const mailState=a=>a.error==='password'?'<span class="warn">Needs a new app password. Make one below and connect it again.</span>'
  :a.error==='connection'?"Couldn't connect last time. It tries again by itself."
  :!a.ok_at?'Added. The first check starts within a few minutes.'
  :'Last checked '+esc(new Date(a.ok_at).toLocaleString([],{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}))+(a.backlog>0?'. Older mail is still loading.':'');
const drawMail=list=>{
  mails=list;drawMailCard();
  const el=$('mailList');if(!el)return;
  el.innerHTML=!list?'<p class="soft">Couldn\'t load your email accounts. Close Settings and open it again.</p>'
    :list.map(a=>`<div class="row between mailrow"><span><b>${esc(a.email)}</b><br><small class="soft">${mailState(a)}</small></span><button type="button" class="plain" data-act="mailDrop" data-id="${esc(a.id)}" aria-label="Remove ${esc(a.email)}">Remove</button></div>`).join('');
  drawMailAdd();
};
// Today asks for an email until one is connected, or until you say not now. A broken one always shows.
const drawMailCard=()=>{
  const el=$('mailCard'),bad=mails?.find(a=>a.error==='password');
  el.hidden=!mails||!(bad||(!mails.length&&!localStorage.getItem('lifehub-nomail')));
  if(!el.hidden)el.innerHTML=`<p style="flex:1 1 180px"><b>${bad?'Reconnect your email':'Connect your email'}</b><br><span class="soft">${bad?esc(bad.email)+' needs a new app password.':'Life Hub can find dates and to-dos in it for you.'}</span></p><div class="row"><button class="primary" data-new="settings" data-at="mailSet">${bad?'Fix it':'Connect'}</button>${bad?'':'<button class="soft" data-act="noMail">Not now</button>'}</div>`;
};
// One service at a time: where to get the app password, then where to paste it.
const out=(url,text)=>`<a class="plain linkish" href="${url}" target="_blank" rel="noopener">${text}</a>`;
const HOW={
  icloud:out('https://support.apple.com/guide/icloud-iphone/automatically-forward-email-mm6b1a3960/icloud','Show me how'),
  outlook:out('https://support.microsoft.com/en-us/outlook/turn-on-or-off-automatic-forwarding-in-outlook-com','Show me how'),
  gmail:out('https://support.google.com/mail/answer/10957','Show me how')};
const MAIL={
  icloud:['iCloud',out('https://account.apple.com','Open your Apple Account'),'Sign in, then choose Sign-In and Security, then App-Specific Passwords. Make one named Life Hub and copy it.'],
  gmail:['Gmail',out('https://myaccount.google.com/apppasswords','Open Google app passwords'),'Type Life Hub as the name, tap Create, and copy the 16 letters.<br>If Google says it isn\'t available, <a href="https://myaccount.google.com/signinoptions/twosv" target="_blank" rel="noopener">turn on 2-Step Verification</a> first, with a phone number or an authenticator app. A passkey alone isn\'t enough.'],
  yahoo:['Yahoo',out('https://login.yahoo.com/account/security','Open Yahoo security'),'Find the app password option, make one named Life Hub, and copy it.'],
  outlook:['Outlook']};
let mailKind='',mails=null;
const drawMailAdd=()=>{
  const el=$('mailNew');if(!el||!mails)return;
  const has=k=>mails.some(a=>a.provider===k),kind=mailKind||mails.find(a=>a.error==='password')?.provider||Object.keys(MAIL).find(k=>!has(k)),m=MAIL[kind];
  const to=mails.length?mails.map(a=>copyRow('Forward to',a.email)).join(mails.length>1?'<p class="soft" style="margin-bottom:8px">or</p>':''):'<p class="warn" style="margin-bottom:10px">Connect one of the others first, so there is somewhere to forward to.</p>';
  el.innerHTML=`<p style="margin-bottom:8px"><b>${mails.length?'Connect the next one':'Pick one to start'}</b></p><div class="chips">${Object.entries(MAIL).map(([k,[n]])=>`<button type="button" data-act="mailKind" data-k="${k}" aria-pressed="${k===kind}">${has(k)?'✓ ':''}${n}</button>`).join('')}</div>`
    +(kind==='outlook'?`<p style="margin:16px 0 10px">Outlook can't connect directly, so have it forward to an email you already connected.</p>${to}${HOW.outlook}`
    :`<ol class="steps"><li><b>Get an app password</b><p class="soft">It lets Life Hub read your mail without your real password.</p>${m[1]}<p class="soft">${m[2]}</p></li>
      <li><b>Paste it here</b>${field('mailAddr','Your '+m[0]+' address','','type="email" inputmode="email" autocomplete="off" autocapitalize="off" spellcheck="false"')}${field('mailPass','App password','','type="password" autocomplete="off"')}<button type="button" class="primary" data-act="mailAdd">Connect</button></li></ol>`)
    +`<details class="help" style="margin-top:14px"><summary>Rather use one new inbox for everything?</summary><p class="soft">Make a new Gmail and connect it under Gmail above. Then forward the others to it. Only new mail comes over. Yahoo still connects directly, because its forwarding costs extra.</p>
      <ul class="steps ways"><li><b>iCloud</b>${HOW.icloud}</li><li><b>Outlook</b>${HOW.outlook}</li><li><b>Old Gmail, on a computer</b>${HOW.gmail}</li></ul></details>`;
};
const copyRow=(label,text)=>`<div class="row between mailrow"><span><small class="soft">${label}</small><br><code>${esc(text)}</code></span><button type="button" class="plain" data-act="copyFeed" data-url="${esc(text)}" aria-label="Copy ${label.toLowerCase()}">Copy</button></div>`;
const cameIn=at=>at?'last came in '+esc(new Date(at).toLocaleString([],{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'})):'nothing yet';
const SHORTCUT=new URL('Send%20to%20Life%20Hub.shortcut',location.href).href; // the signed file. Its name becomes the shortcut's name.
// The Home Screen app opens links in a small viewer that may not download files, so there the link asks for Safari itself.
const inSafari=url=>navigator.standalone===true?'x-safari-'+url:url;
const drawWatch=(r,fresh)=>{
  drawShortcut(r,fresh);
  const el=$('watchOut');if(!el)return;
  if(!r){($('quickOut')||el).innerHTML='<p class="soft">Couldn\'t check this. Close Settings and open it again.</p>';return}
  el.innerHTML=(fresh?`<p style="margin-bottom:12px"><b>Copy what you need now.</b> These are shown only this once. Keep them to yourself, because they let a phone add things here.</p>
      <p style="margin-bottom:4px"><b>For your shortcut</b></p>${copyRow('Reminders and Notes address',HUB_URL+'/functions/v1/phone?key='+fresh.key)}
      <details class="help" style="margin-top:4px"><summary>For Health Auto Export</summary>${copyRow('Address',fresh.url)}${copyRow('Header name',fresh.header)}${copyRow('Key',fresh.key)}</details>`
      :r.on?`<p>Reminders and Notes: ${cameIn(r.phone_at)}</p><p style="margin-bottom:10px">Apple Watch: ${cameIn(r.last_at)}</p>`:'<p style="margin-bottom:10px">Tap Connect on your iPhone, then follow the steps below for what you want to bring in.</p>')
    +`<div class="row"><button type="button" class="${r.on?'plain':'primary'}" data-act="watchKey" ${r.on?'data-on="1"':''}>${r.on?'Make a new key':'Connect'}</button>${r.on?'<button type="button" class="plain" data-act="watchOff">Turn off</button>':''}</div>`
    +(r.on?'<p class="soft" style="margin-top:10px">A new key stops the old one, so paste the new one in both places.</p>':'');
};
// The short way: make a key, copy it, open the shortcut, paste once. Opening is its own tap, because iPhones block a page that opens something after waiting.
const drawShortcut=(r,fresh)=>{
  const el=$('quickOut');if(!el||!r)return;
  el.innerHTML=(r.on&&!fresh?`<p>Reminders and Notes: ${cameIn(r.phone_at)}</p><p>Apple Watch: ${cameIn(r.last_at)}</p>`:'')+`<ol class="steps">
    <li><b>Add the shortcut</b>${fresh?`<p>${fresh.copied?'Your key is copied.':'Copy your key first.'} Open the shortcut, tap Add, and paste the key when it asks.</p><a class="primary linkish" style="color:var(--onmain)" href="${inSafari(SHORTCUT)}" target="_blank" rel="noopener">Open the shortcut</a><p class="soft">If Safari downloads it, tap the arrow in Safari's toolbar, then Downloads, then Send to Life Hub.</p>${navigator.standalone===true?`<p class="soft">Nothing opened? <a href="${SHORTCUT}" target="_blank" rel="noopener">Try this link</a>, then tap the compass to open it in Safari.</p>`:''}${copyRow('Your key, shown only this once',fresh.key)}`
      :`<p class="soft">Do this on your iPhone. It copies a key, and the shortcut asks for it once.</p><button type="button" class="${r.on?'plain':'primary'}" data-act="shortcut" ${r.on?'data-on="1"':''}>${r.on?'Add it again':'Add the shortcut'}</button>`}</li>
    <li><b>Run it once</b><p class="soft">Allow what it asks, and keep the screen on until it says All done. It usually takes under a minute.</p>${RUN}</li>
    <li><b>Have it run by itself</b><p class="soft">In the Shortcuts app, open Send to Life Hub and tap Edit. Turn on the 9:00 PM run at the top. Pick another time if you're not usually on your phone then, because health numbers can't be read while it's locked.</p></li>
    <li><b>Keep Reminders in step</b><p class="soft">Still in Edit, tap the search bar, then Automation, then App. Tap the word App and pick Reminders, then tap Opened and add Closed. Now it also runs each time you open or close Reminders, so what you check off in one shows in the other.</p></li></ol>`;
};
const RUN='<a class="plain linkish" href="shortcuts://run-shortcut?name=Send%20to%20Life%20Hub">Run it</a>';
const drawPhoneCals=()=>{
  const el=$('calPick');if(!el)return;
  const all=phoneCals();el.hidden=!all.length;if(!all.length)return;
  el.innerHTML=`<p style="margin-top:22px"><b>Which iPhone calendars should show here?</b></p><p class="soft" style="margin:4px 0 6px">They all start on, to match your Calendar app. Turn off any you don't want here, and its events stay on your phone.</p>
    ${all.map(c=>`<label class="opt"><input type="checkbox" class="box" data-cal="${esc(c.name)}" ${c.on?'checked':''}><span>${esc(c.name)}</span></label>`).join('')}
    ${all.some(c=>c.on&&!c.was)?`<p class="soft" style="margin:8px 0">Events from a calendar you just turned on come in the next time the shortcut runs.</p>${RUN}`:''}`;
};
document.addEventListener('change',async e=>{
  const name=e.target.dataset.cal;if(name===undefined)return;
  const on=e.target.checked;
  try{await put('settings','calendarChoice',{on:{...find('settings','calendarChoice')?.on,[name]:on}})}catch{drawPhoneCals();failed()}
});
const PHONE_STEPS=`<details class="help" style="margin-top:8px"><summary>Send Reminders and Notes</summary><p class="soft">You build a small shortcut once, on your iPhone. This one only sends to Life Hub and changes nothing on your phone.</p><ol class="steps">
  <li><b>Find your reminders</b><p class="soft">In the Shortcuts app, tap + and add Find Reminders. Tap Add Filter and set Is Completed to No.</p></li>
  <li><b>Go through them</b><p class="soft">Add Repeat with Each, using Reminders.</p></li>
  <li><b>Say what to send</b><p class="soft">Inside the repeat, add Text and paste this:</p>${copyRow('Text for reminders','Reminder: \nDue: \nMade: ')}<p class="soft">After each label, insert Repeat Item, tap it, and choose Title, then Due Date, then Creation Date.</p></li>
  <li><b>Send it here</b><p class="soft">Below End Repeat, add Get Contents of URL and paste the Reminders and Notes address. Set Method to POST and Request Body to JSON. Add one Text field named text, with Repeat Results as its value.</p></li>
  <li><b>Try it</b><p class="soft">Add Show Notification with Contents of URL. Name the shortcut Send to Life Hub, tap play, and allow what it asks. It should say "Life Hub is up to date".</p></li>
  <li><b>Run it every day</b><p class="soft">In the shortcut's Automation settings, choose Time of Day and let it run without asking.</p></li>
  <li><b>Add notes, if you like</b><p class="soft">In Notes, make a folder named Life Hub for the ones to send. Duplicate the shortcut, use Find Notes with Folder set to Life Hub, and paste this instead:</p>${copyRow('Text for notes','Note: \nMade: \nText: ')}<p class="soft">After the labels, choose Name, then Creation Date, then Body.</p></li></ol>
  <p class="soft" style="margin-top:14px">This one goes one way, from your phone to here. The ready-made shortcut also completes reminders you check off here. Reminders keep alerting from your phone, so Life Hub stays quiet about them.</p></details>`;
const WATCH_STEPS=`<details class="help" style="margin-top:8px"><summary>Other ways: Apple Watch through a paid app</summary><ol class="steps">
  <li><b>Get the app that sends it</b>${out('https://apps.apple.com/us/app/health-auto-export-to-csv/id1115567069','Get Health Auto Export')}<p class="soft">Allow it to read Health. Automatic sending needs its paid Premium plan.</p></li>
  <li><b>Start an automation in it</b><p class="soft">Go to Export, Automated, New Automation. Name it Workouts and choose REST API and JSON.</p></li>
  <li><b>Paste from here</b><p class="soft">Tap Connect above. Open "For Health Auto Export" there and paste the address as the URL. Under HTTP Headers, add the header name and the key.</p></li>
  <li><b>Choose workouts</b><p class="soft">Data Type: Workouts, Version 2. Route data and workout metrics: off. Date Range: Previous 7 Days. Sync Frequency: 1 hour. Turn on Enabled, save, and tap Run Now.</p></li>
  <li><b>Make a second one for health numbers</b><p class="soft">Same steps, named Health, with Data Type: Health Metrics. Pick steps, active energy, exercise time, resting heart rate, heart rate variability, sleep, weight and VO2 max. Turn on Summarize Data, by day if it asks.</p></li></ol>
  <p class="soft" style="margin-top:14px">It sends while your iPhone is unlocked, so new workouts can take a while to appear.</p></details>`;
const SHOW='<label class="opt"><input type="checkbox" class="box" data-show><span>Show password</span></label>';
document.addEventListener('change',e=>{if(e.target.matches('[data-show]'))for(const i of e.target.closest('form').querySelectorAll('[autocomplete$="-password"]'))i.type=e.target.checked?'text':'password'});
const part=(id,title,state,body)=>`<details class="part" id="${id}" name="settings"><summary><span><b>${title}</b><small class="soft">${state}</small></span></summary><div>${body}</div></details>`;
SHEETS.settings={title:'Settings',html:()=>{
  const s=pushState(),cals=find('settings','calendars')?.list||[];
  return part('mailSet','Your email','Find dates and to-dos in your mail',`<div id="mailList"><p class="soft">Loading…</p></div><div id="mailNew"></div><p class="soft" style="margin-top:14px">Read only. Claude reads your mail to find dates and to-dos, and its text is deleted after 14 days.</p>`)
  +part('alertSet','Alerts on this device',{on:'On',off:'Off',install:'Needs the Home Screen app',none:'Not available here',blocked:'Blocked'}[s],`<p class="soft" style="margin-bottom:10px">${{on:'Tasks alert at their time, events 30 minutes before, and things with no time at 9 AM.',off:'Turn them on to get reminders here.',install:INSTALL,none:"This browser can't show alerts.",blocked:"Allow notifications for Life Hub in this device's settings, then come back."}[s]}</p>
    <div class="row">${s==='on'?'<button type="button" class="plain" data-act="test">Send a test</button><button type="button" class="plain" data-act="alertsOff">Turn off</button>':s==='off'?'<button type="button" class="primary" data-act="alerts">Turn on</button>':''}</div>`)
  +part('calSet','Calendars',cals.length?cals.map(c=>esc(c.name)).join(', '):'Connect your calendar',`<b>See your calendar in the hub</b><p class="soft" style="margin:4px 0 10px">Paste its private address. Google Calendar, on a computer: Settings, your calendar, Secret address in iCal format. iPhone Calendar: turn on Public Calendar, then Share Link. Anyone with that link can see it.</p>
    ${cals.map((c,i)=>`<div class="row between"><span>${esc(c.name)}</span><button type="button" class="plain" data-act="calDrop" data-i="${i}">Remove</button></div>`).join('')}
    ${field('calName','Name','','placeholder="Family" autocomplete="off"')}<div style="height:10px"></div>${field('calUrl','Calendar address','','inputmode="url" autocomplete="off" autocapitalize="off"')}<div class="row" style="margin-top:10px"><button type="button" class="plain" data-act="calAdd">Add this calendar</button></div>
    <p style="margin-top:20px"><b>See the hub in your calendar</b></p><p class="soft" style="margin:4px 0 10px">Names and times only. Keep the link to yourself.</p><div class="row"><button type="button" class="plain" data-act="feed">Get the calendar link</button></div><div id="feedOut" class="soft"></div>`)
  +part('watchSet','Connect my iPhone','Calendars, Reminders, Notes and Apple Watch',`<div id="quickOut"><p class="soft">Loading…</p></div><div id="calPick" hidden></div><details class="help" style="margin-top:14px"><summary>If that doesn't work</summary><p class="soft" style="margin-bottom:12px">Set it up by hand instead.</p><div id="watchOut"></div>${PHONE_STEPS}${WATCH_STEPS}</details>`)
  +part('moveSet','Bring things over','From the first hub',`<p class="soft" style="margin-bottom:10px">Choose the file you saved there. Anything already here is left alone.</p><div class="row"><button type="button" class="plain" data-act="importFile">Choose the file</button></div><input type="file" id="file" accept=".json,application/json" hidden>`)
  +part('meSet','Account',esc(me?.email),`<p style="margin-bottom:10px"><b>Change password</b></p><input type="email" autocomplete="username" value="${esc(me?.email)}" hidden>${field('pwOld','Current password','','type="password" autocomplete="current-password"')}<div style="height:10px"></div>${field('pwNew','New password, at least 10 characters','','type="password" autocomplete="new-password"')}${SHOW}<div class="row" style="margin-top:4px"><button type="button" class="primary" data-act="pwSave">Change password</button></div>
    <p class="soft" style="margin:10px 0 20px">Your other devices may ask you to sign in again.</p><div class="row"><button type="button" class="plain" data-act="out">Sign out</button></div>`)}};
const ACTS={
  pwSave:async()=>{
    const{pwOld:old,pwNew:fresh}=values();
    if(!old||!fresh)throw new Error('Fill in your current password and the new one.');
    if(fresh.length<10)throw new Error('Use at least 10 characters for the new password.');
    if(fresh===old)throw new Error('The new password is the same as the current one.');
    const check=await sb.auth.signInWithPassword({email:me.email,password:old}); // someone holding an unlocked phone can't change it
    if(check.error)throw new Error(check.error.status===400?"That isn't your current password.":"Couldn't check your password. Try again in a minute.");
    const{error}=await sb.auth.updateUser({password:fresh,current_password:old});
    if(error)throw new Error(error.code==='weak_password'?'That password is too easy to guess. Try a longer one.':"The password didn't change. Try again in a minute.");
    openSettings('meSet');toast('Password changed.');
  },
  mailKind:b=>{mailKind=b.dataset.k;drawMailAdd()},
  noMail:()=>{localStorage.setItem('lifehub-nomail','1');drawMailCard()},
  count:b=>{
    const hit=waiting().find(h=>h.id===b.dataset.id);if(!hit)return;
    if(!hit.open)return countIn([hit]);
    const day=hit.open.find(d=>d.id===$('whichDay').value);if(!day)throw new Error('Choose which session it was first.');
    return countIn([{...hit,day:day.id,name:day.name}]);
  },
  extra:async b=>{const x=find('workouts',b.dataset.id);await put('workouts',x.id,{...strip(x),extra:true})},
  emom:b=>playEmom(b.dataset.id),
  emomNew:()=>{editing=null;openSheet('emom',null,{})},
  emomToday:async()=>{const e=SHEETS.emom.read(values()),{w,state}=editing;if(!e.moves.length)throw new Error('Add at least one move first.');await useVersion(w,{name:w.name,kind:w.kind,items:[{name:e.name,how:'',emom:e}]},'today',state);closeSheet();toast('Changed for today');doneEditing()},
  short:()=>openLift('',false,'trim'),
  editDay:()=>{const s=suggestion();lift={workout:s.workout,split:plan().split,phase:s.phase,began:0};openEditor(s.workout);editing.back=false},
  dayToday:async()=>{await commitDay('today');closeSheet();doneEditing()},
  dayReset:async b=>{if(!sure(b,'Tap again to be sure'))return;const{w,state}=editing;if(!w.dayId.startsWith('my-'))await useVersion(w,null,'always',state);else await useVersion(w,null,'today',state);closeSheet();toast('Back to the original');doneEditing()},
  week:()=>openWeek(),
  emomDrop:async b=>{
    if(!sure(b,'Tap again to be sure'))return;
    const old=find('routine','emoms').list,id=$('form').elements.id.value;
    await put('routine','emoms',{list:old.filter(x=>x.id!==id)});closeSheet();if(editing?.w)doneEditing();toast(BUILT().some(x=>x.id===id)?'Back to the original':'Deleted',()=>put('routine','emoms',{list:old}));
  },
  metric:b=>{metricShown=b.dataset.k;drawHealth()},
  watchKey:async b=>{
    if(b.dataset.on&&!sure(b,'Tap again. Both stop until you paste the new one'))return;
    const r=await callHealth('key');if($('watchOut'))drawWatch({on:true,last_at:null},r);
  },
  shortcut:async b=>{
    if(b.dataset.on&&!sure(b,'Tap again. This replaces your key'))return;
    const made=callHealth('key');let copied=false;
    // Safari only lets a page copy during the tap itself, so it is handed the key as a promise.
    const copy=navigator.clipboard?.write&&window.ClipboardItem?navigator.clipboard.write([new ClipboardItem({'text/plain':made.then(r=>new Blob([r.key],{type:'text/plain'}))})]).then(()=>{copied=true},()=>{}):Promise.resolve();
    const r=await made;await copy;
    drawWatch({on:true,last_at:null},{...r,copied});
  },
  watchOff:async b=>{if(!sure(b,'Tap again to turn off'))return;await callHealth('off');drawWatch({on:false});toast('Off. What already came in stays.')},
  rough:roughStart,roughNext,roughEnd,
  roughDo:()=>{$('roughBody').innerHTML='<h2>Good. Take your time.</h2><button class="primary" data-act="roughEnd">Done</button>'},
  checkin:()=>openSheet(partNow()||'pm'),
  skipCheckin:()=>{saveDay(today(),{[(partNow()||'pm')+'Done']:true});drawCheckin()},
  reset:()=>{if(!ready.items||!ready.days)throw new Error('Still loading. Try again in a moment.');openToday().length?openSheet('reset'):toast('Nothing left to move. Today is clear.')},
  prep:()=>{if(JSON.stringify(values())!==was)throw new Error('Save your changes first.');closeSheet();openPrep()},
  backBy:b=>{backBy=b.dataset.by;backOff=0;drawBack()},
  backGo:b=>{backOff=Math.max(0,backOff+ +b.dataset.n);drawBack()},
  lift:b=>{liftShown=b.dataset.ex;drawLifts()},
  alerts:async()=>{const inSheet=$('sheet').open;if(inSheet)closeSheet();await alertsOn()},
  alertsOff:async()=>{await alertsOff();openSettings('alertSet');toast('Alerts are off on this device.')},
  test:async()=>{const r=await callHub('test');toast(r.sent?'Sent. It should arrive in a moment.':"No device took the alert. Turn alerts off and on again.")},
  feed:async()=>{
    const {token}=await callHub('feed'),url=HUB_URL+'/functions/v1/hub?feed='+token;
    $('feedOut').innerHTML=`<div class="row" style="margin-top:10px"><a class="plain" style="padding:10px 16px;border-radius:8px;text-decoration:none;color:var(--ink)" href="${esc(url.replace('https:','webcal:'))}">Add to Apple Calendar</a><button type="button" class="plain" data-act="copyFeed" data-url="${esc(url)}">Copy the link</button></div><p style="margin-top:8px">For Google Calendar, copy the link, open Google Calendar on a computer, and choose Other calendars, From URL.</p>`;
  },
  calAdd:async()=>{
    const v=values(),url=v.calUrl.trim(),name=v.calName.trim()||'My calendar',list=find('settings','calendars')?.list||[];
    if(!/^(https|webcal):\/\//i.test(url))throw new Error('Paste the whole address, starting with https or webcal.');
    if(!ready.settings)throw new Error('Still loading. Try again in a moment.');
    if(list.some(c=>c.name===name))throw new Error('You already have a calendar with that name.');
    await put('settings','calendars',{list:[...list,{name,url}]});
    const bad=await loadCal(true).catch(()=>[name]);
    if(bad.includes(name)){await put('settings','calendars',{list});throw new Error("Couldn't read that calendar. Check the address. Google, Apple and Outlook calendars work.")}
    openSettings('calSet');toast('Added. Its events are on Today and Plan.');
  },
  calDrop:async b=>{const list=find('settings','calendars').list;await put('settings','calendars',{list:list.filter((_,i)=>i!==+b.dataset.i)});openSettings('calSet');toast('Removed')},
  mailAdd:async b=>{
    const v=values(),email=v.mailAddr.trim(),password=v.mailPass;
    if(!email||!password.trim())throw new Error('Fill in the email address and the app password.');
    const box=$('f-mailPass');box.value='';b.textContent='Signing in…'; // never kept on the device, whether it works or not
    try{const r=await callMail('add',{email,password});mailKind='';drawMail(r.accounts);toast('Connected. Mail starts loading in a few minutes.')}
    finally{b.textContent='Connect'}
  },
  mailDrop:async b=>{
    if(!sure(b,'Tap again to remove'))return;
    const r=await callMail('remove',{id:b.dataset.id});drawMail(r.accounts);toast('Removed, along with its password and saved mail.');
  },
  copyFeed:async b=>{await navigator.clipboard.writeText(b.dataset.url);toast('Copied')},
  importFile:async()=>{const f=$('file');f.onchange=()=>f.files[0]&&importFile(f.files[0]);f.click()},
  out:async()=>{await alertsOff().catch(()=>{});localStorage.removeItem('lifehub-lift');localStorage.removeItem('lifehub-emom');await sb.auth.signOut({scope:'local'});location.reload()}
};
const importFile=async file=>{
  let from;try{from=JSON.parse(await file.text());if(from.app!=='life-hub'||!from.data)throw 0}catch{toast("That isn't a Life Hub file.");return}
  if(!NAMES.every(n=>ready[n])){toast('Still loading. Try again in a moment.');return}
  let added=0,kept=0;
  try{
    for(const n of NAMES)for(const{id,...body}of from.data[n]||[]){
      if(!id||find(n,id)){kept++;continue}
      await put(n,String(id),body);added++;
    }
    closeSheet();toast(`Brought over ${added}`+(kept?`, ${kept} were already here`:''));
  }catch{toast(`Stopped after ${added}. Choose the file again to finish.`)}
};
document.addEventListener('click',async e=>{
  const b=e.target.closest('button');if(!b)return;
  if(b.dataset.rest)return rest(b,+b.dataset.rest);
  const act=ACTS[b.dataset.act];if(!act)return;
  b.disabled=true;
  try{await act(b)}catch(err){toast(err.message||'Something went wrong. Try again.')}finally{b.disabled=false}
});

/* ---------- signing in ---------- */
// Three doors: sign in, make the account with a setup code, or choose a new password with a reset code.
const gate=(code,reset=false)=>{
  const setup=code!==null;
  $('app').hidden=true;$('gate').hidden=false;
  $('gate').innerHTML=`<img src="icons/192.png" alt=""><h1>${reset?'Choose a new password':setup?'Set up Life Hub':'Life Hub'}</h1><p class="soft">${reset?'Use the same email as before. Everything you saved stays.':setup?'Make the one account that can open this hub.':'Private. Sign in to open it.'}</p>
  <form novalidate>${reset?`<input type="hidden" name="code" value="${esc(code)}">`:setup?field('code','Setup code',code,'autocomplete="off" autocapitalize="off"')+field('name','What should it call you?','','autocomplete="given-name"'):''}${field('email','Email','','type="email" autocomplete="username" inputmode="email"')}${field('password',reset?'New password':'Password','',`type="password" autocomplete="${setup?'new-password':'current-password'}"`)}${SHOW}${setup?'<p class="soft">At least 10 characters. Let your phone suggest and save one.</p>':''}
  <p class="late" id="gateErr" role="alert" hidden></p><button class="primary">${reset?'Save and sign in':setup?'Create my account':'Sign in'}</button><button type="button" class="plain" id="gateSwap">${setup?'I know my password':'I have a setup code'}</button>${setup?'':'<details class="help" style="margin:0"><summary>Forgot your password?</summary><p class="soft">Ask Claude for a reset link in your LIFE Hub project. It lets you choose a new one, and everything you saved stays.</p></details>'}</form>`;
  $('gateSwap').onclick=()=>gate(setup?null:'');
  $('gate').querySelector('form').onsubmit=async e=>{
    e.preventDefault();const f=e.target,v=Object.fromEntries(new FormData(f)),btn=f.querySelector('.primary'),err=t=>{$('gateErr').textContent=t;$('gateErr').hidden=false};
    const email=v.email.trim().toLowerCase();btn.disabled=true;
    try{
      if(setup)await callHub('claim',{...v,email,tz:Intl.DateTimeFormat().resolvedOptions().timeZone});
      const {error}=await sb.auth.signInWithPassword({email,password:v.password});
      if(error)throw new Error(error.status===400?"That email and password don't match.":"Couldn't sign in. Check your connection and try again.");
      history.replaceState(null,'','#today');me?location.reload():open();
    }catch(x){err(x.message);btn.disabled=false}
  };
};
const open=async()=>{
  const {data:{session}}=await sb.auth.getSession();
  const [,kind,code]=location.hash.match(/^#(setup|reset)=([\w-]+)$/)||[];
  if(!session||kind==='reset')return gate(code??null,kind==='reset');
  me=session.user;$('gate').hidden=true;$('gate').innerHTML='';$('app').hidden=false;
  const from=location.hash.slice(1);go(from||'today');renderAll();drawNudge();connect();openFrom(from);
  callMail('list').then(r=>drawMail(r.accounts),()=>{});
  if(pushState()==='on')subscribe().catch(()=>{}); // keeps this device's address and time zone fresh
};
// An app left open on a phone can stay on an old version for days. When you come back to it, load the new one if nothing is being written.
const version=()=>Promise.all(['./','app.js','app.css'].map(f=>fetch(f,{method:'HEAD',cache:'no-store'}).then(r=>r.ok?r.headers.get('etag'):Promise.reject()))).then(String);
let running=version().catch(()=>null);
document.addEventListener('visibilitychange',async()=>{
  if(document.visibilityState!=='visible')return;
  const was=await running,now=await version().catch(()=>null);
  if(!was||!now){running=Promise.resolve(was||now);return}
  if(was!==now&&!document.querySelector('dialog[open]')&&!breath&&!$('quickText').value&&!/^(INPUT|TEXTAREA)$/.test(document.activeElement?.tagName))location.reload();
});
sb.auth.onAuthStateChange(ev=>{if(ev==='SIGNED_OUT'&&me)location.reload()});
if('serviceWorker'in navigator)navigator.serviceWorker.register('sw.js').catch(()=>{});
open();
