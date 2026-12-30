// The full-screen workout player: one step at a time, with rest and set timers.
// It knows nothing about saving. The app hands it steps and gets back the same values the list form uses.
import {elapsed,emomParts,startOf,timerAt,timerParts,totalSec} from './steps.js';
import {PARTS,editMin,rowMin,shorten} from './custom.js';
import {bumpTune,readTune,showTune,tuneRow} from './tune.js';
import {later,pickAll,pressing} from './tap.js';

const icon=d=>`<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const mmss=n=>Math.floor(n/60)+':'+String(n%60).padStart(2,'0');
const mins=sec=>Math.max(1,Math.round(sec/60))+' min';
let P=null,ticker=0,audio=null,wake=null,heard='';

/* ---------- sound, and keeping the screen on ---------- */
const quiet=()=>localStorage.getItem('lifehub-quiet')==='1';
const beep=(hz,ms,after=0)=>{
  if(quiet()||!audio||audio.state!=='running')return;
  const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime+after/1000;
  o.frequency.value=hz;g.gain.setValueAtTime(.25,t);g.gain.exponentialRampToValueAtTime(.001,t+ms/1000);
  o.connect(g).connect(audio.destination);o.start(t);o.stop(t+ms/1000);
};
const tone={soon:()=>beep(660,140),go:()=>{beep(990,450);navigator.vibrate?.(200)},stop:()=>{beep(520,200);beep(520,200,260);navigator.vibrate?.([120,80,120])}};
// Phones only allow sound that began with a tap.
const unlock=()=>{const A=window.AudioContext||window.webkitAudioContext;if(!A)return;audio??=new A();if(audio.state!=='running')audio.resume().catch(()=>{})};
const stayAwake=async()=>{
  if(!P?.began||wake||document.visibilityState!=='visible')return;
  try{const w=await navigator.wakeLock?.request('screen');if(!w)return;if(!P)return void w.release();wake=w;w.addEventListener('release',()=>{wake=null})}catch{}
};
document.addEventListener('visibilitychange',()=>{if(P){stayAwake();tick()}});

/* ---------- where we are ---------- */
const step=()=>P.steps[P.i];
// The choices on an EMOM's setup screen, kept for this workout only.
const optOf=s=>s.timer?{tlead:s.timer.lead||0,first:s.timer.lead||0,rounds:s.timer.rounds||0,on:s.timer.on,off:s.timer.off,...P.opt}:({rounds:s.emom.rounds,every:s.emom.every||60,work:s.emom.work||0,lead:s.emom.lead??10,between:s.emom.between||0,warmSec:s.emom.warmSec||0,...P.opt});
const partsOf=s=>s.kind==='emom'?emomParts({...s.emom,...optOf(s)}):s.timer&&P.opt?timerParts({...s.timer,...(o=>({lead:s.timer.rounds?o.first:o.tlead,rounds:o.rounds,on:o.on,off:o.off}))(optOf(s))}):s.parts;
// "15" alone reads as nothing on a big screen, so say what it counts.
const reps=a=>/^\d+( to \d+| ?- ?\d+)?$/.test(a||'')?a+' reps':a||'';
const working=parts=>totalSec(parts.filter(p=>!p.lead));
const startText=parts=>`Start (${mmss(working(parts))})`;
const keep=()=>{if(P.began)P.o.keep({values:P.values,began:P.began,at:{i:P.i,clock:P.clock,rest:P.rest,opt:P.opt,rests:P.rests,passed:P.passed,end:P.view==='end'}})};
const show=view=>{P.view=view;keep();draw()};
const goTo=(i,rest=0)=>{
  P.i=i;P.clock={base:0,from:0};P.opt=null;P.hold=0;heard='';
  P.rest=rest?{until:Date.now()+rest*1000,total:rest}:null;
  show(i>=P.steps.length?'end':'step');
};
const next=(done=true)=>{
  const s=step();
  if(done){if(!P.passed.includes(P.i))P.passed.push(P.i);if(s.did)P.values[s.did]='1'}
  goTo(P.i+1,done&&P.steps[P.i+1]&&s.rest?P.rests[s.name]??s.rest:0);
};

/* ---------- drawing ---------- */
const doneSet=s=>s.key&&P.values['ok-'+s.key];
const isDone=(s,i)=>s.key?!!doneSet(s):P.passed.includes(i);
const pounds=s=>{const lb=parseFloat(P.values['lb-'+s.key]);return lb>0?`${P.o.added(s.ex)?'+':''}${lb} lb`:''};
const brief=s=>s.kind==='set'?[`Set ${s.n} of ${s.of}`,pounds(s),`${P.values['reps-'+s.key]||s.reps.join(' to ')} ${s.timed?'seconds':s.unit}`].filter(Boolean).join(' · ')
  :s.of>1?`${s.word[0].toUpperCase()+s.word.slice(1)} ${s.n} of ${s.of}${s.dose?', '+s.dose:''}`:s.kind==='emom'?`${optOf(s).rounds} rounds, ${mins(working(partsOf(s)))}`:s.dose||(s.parts?mins(totalSec(s.parts)):s.how);
const groups=()=>{const out=[];P.steps.forEach((s,i)=>{const g=out.at(-1);if(g&&g.name===s.name&&g.group===s.group)g.steps.push([s,i]);else out.push({name:s.name,group:s.group,steps:[[s,i]]})});return out};
const sum=g=>{
  const [s]=g.steps[0],all=g.steps.length;
  if(s.kind==='set')return`${all} x ${s.reps.join(' to ')} ${s.timed?'seconds':s.unit}${pounds(s)?' at '+pounds(s):''}`;
  if(s.kind==='emom')return brief(s)+': '+s.emom.moves.map(m=>[m.name,m.amount].filter(Boolean).join(' ')).join(', ');
  return all>1?`${all} ${s.word}s of ${s.dose}`:s.dose||s.how;
};
const next1=s=>s?`<p class="pnext"><span class="soft">Next</span> ${esc(s.name)}${s.kind==='set'||s.of>1?`, ${esc(brief(s))}`:''}</p>`:'<p class="pnext"><span class="soft">Next</span> Finish and save</p>';

const overview=()=>{
  const left=P.steps.findIndex((s,i)=>!isDone(s,i)),on=P.began;
  let last='';
  return`<h2 tabindex="-1">${esc(P.o.title)}</h2><p class="soft">${[P.o.minutes?`About ${P.o.minutes} min.`:'',P.o.changed||'',esc(P.o.say||'')].filter(Boolean).join(' ')}</p>
  ${P.o.versions?.length>1&&!on?`<div class="chips">${P.o.versions.map(v=>`<button type="button" data-p="pick" data-v="${esc(v.id)}" aria-pressed="${v.id===P.o.version}">${esc(v.name)}</button>`).join('')}</div>`:''}
  <div class="row">${P.o.trim?'<button type="button" class="plain" data-p="trim">Short on time?</button>':''}${P.o.edit?'<button type="button" class="plain" data-p="edit">Edit workout</button>':''}</div>
  <ol class="pall">${groups().map(g=>{
    const ok=g.steps.filter(([s,i])=>isDone(s,i)).length,head=['Warm-up','Finisher'].includes(g.group)?g.group:'',h=head&&head!==last?`<li class="phead">${head}</li>`:!head&&last==='Warm-up'?'<li class="phead">Lifts</li>':'';last=head||'x';
    return h+`<li><button type="button" data-p="jump" data-i="${(g.steps.find(([s,i])=>!isDone(s,i))||g.steps[0])[1]}"><b>${ok===g.steps.length?'✓ ':''}${esc(g.name)}</b><small>${esc(sum(g))}${ok&&ok<g.steps.length?` · ${ok} of ${g.steps.length} done`:''}</small></button></li>`}).join('')}</ol>
  <div class="pacts"><button type="button" class="primary big" data-p="begin" data-i="${on?Math.min(P.i,P.steps.length):Math.max(0,left)}">${on?'Continue':'Start'}</button>
  ${P.o.list?'<button type="button" class="plain" data-p="list">Fill it in as a list</button>':''}${on?'<button type="button" class="plain" data-p="over">Start over</button>':''}</div>`;
};
const stepper=(name,label,value,by,mode)=>`<div class="pnum"><label for="p-${name}">${label}</label><div><button type="button" class="plain" data-p="less" data-k="${name}" data-by="${by}" aria-label="Less, ${label}">−</button><input id="p-${name}" inputmode="${mode}" autocomplete="off" value="${esc(value)}"><button type="button" class="plain" data-p="more" data-k="${name}" data-by="${by}" aria-label="More, ${label}">+</button></div></div>`;
const how=s=>s.how?`<details class="phow"><summary>How to do it</summary><p>${esc(s.how)}</p></details>`:'';
const setView=s=>`<p class="pwhere">Set ${s.n} of ${s.of}</p><h2 tabindex="-1">${esc(s.name)}</h2>
  <p class="soft">Aim for ${s.reps.join(' to ')} ${s.timed?'seconds':esc(s.unit)}. ${esc(s.why)}</p>
  <div class="two">${stepper('lb',P.o.added(s.ex)?'Added lb':'Weight, lb',P.values['lb-'+s.key]??'',P.o.stepLb(s.ex),'decimal')}${stepper('reps',s.timed?'Seconds':s.unit==='reps'?'Reps':s.unit[0].toUpperCase()+s.unit.slice(1),P.values['reps-'+s.key]??'',s.timed?5:1,'numeric')}</div>
  ${s.timed?`<p class="pclock small" id="pClock" role="timer">0:00</p>`:''}${P.o.last(s.ex)}${how(s)}<p id="pErr" class="late" role="alert" hidden></p>
  <div class="pacts">${s.timed?`<button type="button" class="plain big" data-p="hold">${P.hold?'Stop':'Start the clock'}</button>`:''}<button type="button" class="primary big" data-p="set">${doneSet(s)?'Save this set':'Done with this set'}</button></div>`;
const timerView=s=>{
  const parts=partsOf(s),fresh=!P.clock.base&&!P.clock.from;
  if(s.kind==='emom'&&fresh){
    const o=optOf(s),one=s.emom.moves.length<2;
    return`<h2 tabindex="-1">${esc(s.name)}</h2>
    <div class="tunes">${tuneRow('warmSec',o.warmSec,'Warm-up'+(s.emom.warmName?', '+esc(s.emom.warmName.toLowerCase()):''))}${tuneRow('lead',o.lead)}${tuneRow('rounds',o.rounds)}${tuneRow('every',o.every,one?'Each round':'Each move')}${tuneRow('work',o.work)}${tuneRow('between',o.between)}</div>
    <p class="soft">Tap a number to type your own. Your times are kept for next time. With work before rest off, do your reps and rest until the next minute.</p>
    ${P.o.editEmom&&!s.emom.open?'<div class="row between"><b>Moves</b><button type="button" class="plain" data-p="edit">Edit moves</button></div>':''}
    ${s.emom.open?'':`<ol class="pmoves">${s.emom.moves.map(m=>`<li><b>${esc(m.name)}</b> <span>${esc(m.amount)}</span></li>`).join('')}</ol>`}
    <div class="pacts pstick"><button type="button" class="primary big" data-p="run" id="pStart">${startText(parts)}</button></div>`;
  }
  const one=parts.length<2,btn=(p,label,d)=>`<button type="button" class="plain big" data-p="${p}" aria-label="${label}">${icon(d)}</button>`;
  return`<p class="pwhere" id="pWhere"></p><h2 tabindex="-1" id="pSay">${esc(s.name)}</h2><p id="pAmount" class="pamount"></p>
    <p class="pclock" id="pClock" role="timer"></p><div class="pbar"><i id="pBar"></i></div>
    <div class="ptransport${one?' one':''}">${one?'':btn('backPart','Back one','<path d="M6 5v14M19 5 9 12l10 7z"/>')}<button type="button" class="primary big" data-p="run" id="pRun"></button>${one?'':btn('nextPart','Skip ahead one','<path d="M18 5v14M5 5l10 7-10 7z"/>')}</div>
    ${s.timer&&fresh?`<div class="tunes">${s.timer.rounds?tuneRow('first',optOf(s).first)+tuneRow('rounds',optOf(s).rounds)+tuneRow('on',optOf(s).on)+tuneRow('off',optOf(s).off):tuneRow('tlead',optOf(s).tlead)}</div>`:''}
    ${s.kind==='timer'&&(s.dose||s.how)?`<p class="soft">${esc([s.timer?'':s.dose,s.how].filter(Boolean).join('. '))}</p>`:''}
    ${one?'':'<ul class="pthen" id="pThen"></ul><div class="row between soft"><span>Elapsed <b id="pGone"></b></span><span>Left <b id="pLeft"></b></span></div>'}`;
};
const doView=s=>`<p class="pwhere">${s.of>1?`${esc(s.word[0].toUpperCase()+s.word.slice(1))} ${s.n} of ${s.of}`:esc(s.group===s.name?'':s.group)}</p><h2 tabindex="-1">${esc(s.name)}</h2>${s.dose?`<p class="pamount">${esc(s.dose)}</p>`:''}${s.how?`<p>${esc(s.how)}</p>`:''}
  <div class="pacts"><button type="button" class="primary big" data-p="did">Done</button></div>`;
const restView=s=>`<p class="pwhere">Rest</p><p class="pclock" id="pClock" role="timer"></p><div class="pbar"><i id="pBar"></i></div>
  <h2 tabindex="-1">${esc(s.name)}</h2><p class="pamount">${esc(brief(s))}</p>
  <div class="pacts"><button type="button" class="primary big" data-p="rested">Start now</button><div class="two"><button type="button" class="plain" data-p="shorter">15 sec less</button><button type="button" class="plain" data-p="longer">15 sec more</button></div></div><p class="soft">Changing it here keeps it for the rest of this exercise.</p>`;
// Short on time: Claude picks what to leave out, or you do.
const trimView=()=>{
  const e=P.trim,full=editMin(P.o.trim.full),all=PARTS.flatMap(p=>e[p]||[]),heads={warm:'Warm-up',lifts:'Lifts',finish:'Finisher'},min=editMin(e);
  return`<h2 tabindex="-1">Short on time?</h2><p class="soft">Pick how long you have and I'll choose what to leave out, main lifts last.${all.length>1?' Or untick things yourself.':''}</p>
  <div class="chips">${[20,30,45,60].filter(n=>n<full).map(n=>`<button type="button" data-p="fit" data-v="${n}" aria-pressed="${P.fit===n}">${n} min</button>`).join('')}<button type="button" data-p="fit" data-v="0" aria-pressed="${!P.fit&&!all.some(r=>r.off)}">Full, ${full} min</button></div>
  <div class="tunes">${tuneRow('target',P.fit||Math.min(full,min))}</div>
  <ul class="ptrim">${PARTS.map(p=>(e[p]||[]).map((r,i)=>(!i&&heads[p]?`<li class="phead">${heads[p]}</li>`:'')+`<li><label class="opt"><input type="checkbox" class="box" data-part="${p}" data-i="${i}" ${r.off?'':'checked'} ${all.length<2?'disabled':''}><span><b>${esc(P.o.trim.name(p,r))}</b><small>${esc(P.o.trim.text(p,r))}</small></span><span class="pmin">${rowMin(p,r)} min</span></label></li>`).join('')).join('')}</ul>
  <div class="pacts pstick"><button type="button" class="primary big" data-p="useTrim" ${all.some(r=>!r.off)?'':'disabled'}>Use this (${min} min)</button><button type="button" class="plain" data-p="all">Never mind</button></div>`;
};
const stay=job=>{const y=$('player').scrollTop;job();$('player').scrollTop=y};
const stateNow=()=>P.began?{values:{...P.values},passed:[...P.passed],steps:P.steps,began:P.began}:null;
const endView=()=>{
  const sets=P.steps.filter(s=>s.key),did=sets.filter(doneSet).length;
  return`<h2 tabindex="-1">${sets.length&&did<sets.length?'Finish here?':'Nice work'}</h2><p class="soft">${sets.length?`${did} of ${sets.length} sets done.`:'That is the whole workout.'}</p>
  ${P.o.distance?`<label for="p-distance">Distance<input id="p-distance" autocomplete="off" placeholder="3 mi" value="${esc(P.values.distance)}"></label>`:''}
  <fieldset><legend>How hard was it?</legend><div class="moods three">${['Easy','Steady','Hard'].map(x=>`<label>${x}<input type="radio" name="p-effort" value="${x}" ${P.values.effort===x?'checked':''}></label>`).join('')}</div></fieldset>
  <label for="p-note">How it went<textarea id="p-note" placeholder="How you felt">${esc(P.values.note)}</textarea></label><p id="pErr" class="late" role="alert" hidden></p>
  <div class="pacts"><button type="button" class="primary big" data-p="save">Save workout</button></div>`;
};
const draw=()=>{
  const s=step(),view=P.view==='step'&&P.rest?'rest':P.view,n=P.steps.filter(isDone).length;
  $('playerBody').innerHTML=`<div><header><button type="button" class="plain" data-p="close">Close</button><div class="pbar" role="img" aria-label="${n} of ${P.steps.length} steps done"><i style="width:${n/P.steps.length*100}%"></i></div>${view==='all'||view==='trim'?'':`<button type="button" class="plain" data-p="sound" aria-label="Sound" aria-pressed="${!quiet()}">${icon('<path d="M4 9v6h4l5 4V5L8 9z"/>'+(quiet()?'<path d="m17 9 5 6M22 9l-5 6"/>':'<path d="M17 8.500a5 5 0 0 1 0 7M19.500 6a9 9 0 0 1 0 12"/>'))}</button>${P.steps.length>1||P.began?'<button type="button" class="plain" data-p="all">All steps</button>':''}`}</header>
  <section class="p-${view}">${view==='all'?overview():view==='trim'?trimView():view==='end'?endView():view==='rest'?restView(s):s.kind==='set'?setView(s):s.kind==='do'?doView(s):timerView(s)}</section>
  ${(view==='step'||view==='rest')&&(P.steps.length>1||P.began)?`<footer>${view==='step'?next1(P.steps[P.i+1]):''}<div class="row between"><button type="button" class="plain" data-p="prev" ${P.i?'':'disabled'}>Previous step</button><button type="button" class="plain" data-p="skip">Skip step</button></div></footer>`:view==='end'?'<footer><button type="button" class="plain" data-p="prev">Previous step</button></footer>':''}</div>`;
  $('player').scrollTop=0;$('player').querySelector('h2')?.focus({preventScroll:true});
  tick();
};

/* ---------- the clock ---------- */
const say=(id,text)=>{const el=$(id);if(el&&el.textContent!==text)el.textContent=text};
const drawThen=next=>{const el=$('pThen');if(!el)return;const html=next.map(p=>`<li><span>${esc(p.say)}${p.amount?` <small>${esc(p.amount)}</small>`:''}</span><span>${mmss(p.sec)}</span></li>`).join('');if(el.dataset.html!==html){el.dataset.html=html;el.innerHTML=html}};
const hear=(key,sound)=>{if(heard!==key){heard=key;sound()}};
const tick=()=>{
  if(!P||P.view!=='step')return;
  if(P.rest){
    const left=Math.ceil((P.rest.until-Date.now())/1000);
    if(left<=0){if(pressing())return;P.rest=null;tone.go();show('step');return}
    say('pClock',mmss(left));$('pBar').style.width=Math.min(100,left/P.rest.total*100)+'%';
    if(left<=3)hear('rest'+left,tone.soon);
    return;
  }
  const s=step();
  if(s.timed&&P.hold){
    const n=Math.floor((Date.now()-P.hold)/1000);say('pClock',mmss(n));$('p-reps').value=n;P.values['reps-'+s.key]=String(n);
    if(n>=s.reps[1])hear('hold',tone.go);
    return;
  }
  if(s.kind!=='timer'&&s.kind!=='emom'||!$('pRun'))return;
  const parts=partsOf(s),t=timerAt(parts,elapsed(P.clock)),p=parts[t.i],on=!!P.clock.from;
  if(t.over){
    if(on){P.clock={base:totalSec(parts)*1000,from:0};hear('over',tone.stop);keep()}
    say('pWhere','');say('pSay',s.name);say('pAmount','Time');say('pClock','0:00');drawThen([]);say('pLeft','0:00');say('pRun','Next');$('pBar').style.width='100%';$('player').dataset.hard='';
    return;
  }
  const rest=p.stopAt&&t.into>=p.stopAt,many=parts.length>1;
  $('player').dataset.hard=on&&p.hard&&!rest?'1':'';
  say('pWhere',p.where||(many?s.name:s.of>1?`${s.word[0].toUpperCase()+s.word.slice(1)} ${s.n} of ${s.of}`:''));
  say('pSay',rest?'Rest':many||s.kind==='emom'?p.say:s.name);say('pAmount',rest?'':p.stopAt&&on?`${reps(p.amount)}, stop at ${mmss(p.sec-p.stopAt)}`:reps(p.amount));
  say('pClock',mmss(t.left));$('pBar').style.width=t.left/p.sec*100+'%';
  drawThen(parts.slice(t.i+1,t.i+5));
  const gone=Math.floor(elapsed(P.clock)/1000);
  say('pGone',mmss(gone));say('pLeft',mmss(totalSec(parts)-gone));
  say('pRun',on?'Pause':P.clock.base?'Carry on':'Start the timer');
  if(!on)return;
  if(heard&&!heard.startsWith('part'+t.i+':'))hear(`part${t.i}:go`,tone.go);
  if(t.left<=3)hear(`part${t.i}:${t.left}`,tone.soon);
  else if(rest)hear(`part${t.i}:stop`,tone.stop);
  else if(!heard)heard=`part${t.i}:on`;
};

/* ---------- taps ---------- */
const readSet=()=>{const s=step();if(P.view==='step'&&s?.kind==='set'&&$('p-lb')){P.values['lb-'+s.key]=$('p-lb').value.trim();P.values['reps-'+s.key]=$('p-reps').value.trim()}};
const readEnd=()=>{if(P.view!=='end')return;P.values.effort=$('player').querySelector('[name=p-effort]:checked')?.value||'';P.values.note=$('p-note').value;if($('p-distance'))P.values.distance=$('p-distance').value};
const nudge=(b,dir)=>{const el=$('p-'+b.dataset.k),by=+b.dataset.by;el.value=Math.max(0,Math.round(((parseFloat(el.value)||0)+dir*by)*100)/100);readSet();keep()};
const jumpPart=dir=>{const parts=partsOf(step()),t=timerAt(parts,elapsed(P.clock)),to=t.over?t.i:t.i+dir;P.clock={base:(to>=parts.length?totalSec(parts):startOf(parts,to))*1000,from:P.clock.from&&to<parts.length?Date.now():0};heard=`part${Math.min(to,parts.length-1)}:on`;keep();tick()};
// Changing one box updates the others in place, so the screen never jumps while you set it up.
const setOpt=(k,v)=>{
  P.opt={...P.opt,[k]:v};const o=optOf(step());
  if(o.work&&o.work>=o.every)P.opt.work=k==='work'?o.every-5:0;
  for(const el of $('player').querySelectorAll('[data-k]'))if(el.id.startsWith('t-'))el.value=showTune(el.dataset.k,optOf(step())[el.dataset.k]);
  later('start',()=>{if(P&&$('pStart'))$('pStart').textContent=startText(partsOf(step()))});keep();tick();
};
const setTarget=n=>DO.fit({dataset:{v:n>=editMin(P.o.trim.full)?0:n}});
const DO={
  close:()=>closePlayer(),
  all:()=>show('all'),
  begin:b=>{if(!P.began){P.began=Date.now();P.o.begin?.(P.began)}stayAwake();const i=+b.dataset.i;if(P.view==='all'&&i===P.i&&P.started){show(i>=P.steps.length?'end':'step')}else{P.started=true;goTo(i)}},
  jump:b=>{DO.begin(b)},
  over:b=>{if(!b.dataset.sure){b.dataset.sure='1';b.textContent='Tap again to clear it';return}const o=P.o;o.forget();shut();o.again()},
  list:()=>{const o=P.o;shut();o.list()},
  set:()=>{
    const s=step();if(P.hold){P.hold=0}readSet();
    if(!(parseFloat(P.values['reps-'+s.key])>0)){$('pErr').textContent=`Fill in the ${s.timed?'seconds':'reps'} first, or skip this step.`;$('pErr').hidden=false;$('p-reps').value='';$('p-reps').focus();return}
    P.values['ok-'+s.key]='1';
    // The same weight carries to the sets still to come.
    for(const o of P.steps)if(o.key&&o.i===s.i&&o.n>s.n&&!doneSet(o))P.values['lb-'+o.key]=P.values['lb-'+s.key];
    next();
  },
  hold:()=>{if(P.hold){P.hold=0;readSet();keep();draw()}else{P.hold=Date.now();heard='';draw()}},
  did:()=>next(),
  run:()=>{
    const parts=partsOf(step());
    if(timerAt(parts,elapsed(P.clock)).over)return next();
    const fresh=!P.clock.base&&!P.clock.from;
    if(!P.began){P.began=Date.now();P.started=true;P.o.begin?.(P.began);stayAwake()}
    if(fresh&&step().kind==='emom'&&P.opt)P.o.remember?.(step().emom,optOf(step()));
    P.clock=P.clock.from?{base:elapsed(P.clock),from:0}:{base:P.clock.base,from:Date.now()};
    if(step().kind==='emom')P.values.rounds=optOf(step()).rounds;
    if(fresh)tone.go();keep();fresh?draw():tick();
  },
  backPart:()=>jumpPart(-1),nextPart:()=>jumpPart(1),
  sound:()=>{localStorage.setItem('lifehub-quiet',quiet()?'0':'1');draw();if(!quiet())tone.soon()},
  rested:()=>{P.rest=null;show('step')},
  longer:()=>DO.restBy(15),shorter:()=>DO.restBy(-15),
  restBy:n=>{const s=P.steps[P.i-1],to=Math.max(5,P.rest.total+n);P.rest.until+=(to-P.rest.total)*1000;P.rest.total=to;if(s)P.rests[s.name]=to;keep();tick()},
  trim:()=>{P.trim=JSON.parse(JSON.stringify(P.o.trim.now));P.fit=0;P.view='trim';draw()},
  fit:b=>{const n=+b.dataset.v;P.fit=n;P.trim=n?shorten(P.o.trim.full,n):JSON.parse(JSON.stringify(P.o.trim.full));later('trim',()=>{if(P?.view==='trim')stay(draw)})},
  useTrim:()=>{const o=P.o,e=P.trim,st=stateNow(),full=JSON.stringify(e)===JSON.stringify(o.trim.full);shut();o.useToday(full?null:e,st)},
  edit:()=>{const o=P.o,st=stateNow();keep();shut();(o.edit||o.editEmom)(st)},
  pick:b=>{const o=P.o;shut();o.pick(b.dataset.v)},
  prev:()=>goTo(Math.max(0,Math.min(P.i,P.steps.length)-1)),
  skip:()=>next(false),
  less:b=>nudge(b,-1),more:b=>nudge(b,1),
  save:async b=>{
    b.disabled=true;b.textContent='Saving';
    try{await P.o.save({...P.values});shut()}
    catch(e){if(!P)return;$('pErr').textContent=e.say?e.message:"That didn't save. Nothing is lost, so try again.";$('pErr').hidden=false;b.disabled=false;b.textContent='Save workout'}
  }
};
const shut=()=>{clearInterval(ticker);wake?.release().catch(()=>{});wake=null;P=null;$('player').close();$('playerBody').innerHTML='';$('player').dataset.hard=''};
export const closePlayer=()=>{if(!P)return;readSet();readEnd();if(P.clock.from&&P.view==='step')P.clock={base:elapsed(P.clock),from:0};keep();const o=P.o;shut();o.closed?.()};

/** o: {title, say, minutes, steps, values, began, at, distance, added(ex), stepLb(ex), last(ex), begin(ms), keep(state), forget(), again(), save(values), list(), closed()} */
export const openPlayer=o=>{
  const at=o.at||{};
  P={o,steps:o.steps,values:{...o.values},began:o.began||0,started:!!o.at,i:Math.min(at.i||0,o.steps.length),clock:at.clock||{base:0,from:0},rest:at.rest||null,opt:at.opt||null,rests:at.rests||{},passed:at.passed||[],hold:0,view:o.steps.length===1&&o.steps[0].kind==='emom'&&!o.began&&!o.versions?'step':'all'};
  if(o.startAt==='trim'&&o.trim){P.trim=JSON.parse(JSON.stringify(o.trim.now));P.fit=0;P.view='trim'}
  draw();if(!$('player').open)$('player').showModal();
  clearInterval(ticker);ticker=setInterval(tick,200);stayAwake();
};
export const wirePlayer=()=>{
  $('player').addEventListener('click',e=>{
    const t=e.target.closest('[data-tune]');
    if(t&&P){const k=t.parentElement.querySelector('input').dataset.k;if(k==='target')setTarget(bumpTune(k,+$('t-target').value,+t.dataset.tune));else setOpt(k,bumpTune(k,optOf(step())[k],+t.dataset.tune));return}
    const b=e.target.closest('[data-p]');if(!b||!P)return;
    unlock();if(b.dataset.p!=='less'&&b.dataset.p!=='more'){readSet();readEnd()}
    DO[b.dataset.p](b);
  });
  $('player').addEventListener('change',e=>{
    if(P&&e.target.dataset.part){const{part,i}=e.target.dataset,r=P.trim[part][i];if(e.target.checked)delete r.off;else r.off=true;stay(draw);return}
    if(P&&e.target.id==='t-target')return setTarget(readTune('target',e.target.value,editMin(P.trim)));
    const k=e.target.id?.startsWith('t-')&&e.target.dataset.k;if(k&&P)setOpt(k,readTune(k,e.target.value,optOf(step())[k]))});
  $('player').addEventListener('focusin',e=>{if(e.target.matches('.tune input,.pnum input'))pickAll(e.target)});
  $('player').addEventListener('input',e=>{if(e.target.dataset.part||e.target.id?.startsWith('t-'))return;readSet();readEnd();keep()});
  $('player').addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.tagName==='INPUT')e.target.blur()}); // return puts the keyboard away
  $('player').addEventListener('cancel',e=>{e.preventDefault();closePlayer()});
};
