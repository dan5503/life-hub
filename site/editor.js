// The editor for your own version of a workout, and for which days are in your round. It only draws and reads boxes;
// the app opens it in the sheet and saves what comes back.
import {PARTS,cleanStep,editMin,liftText,readDose,rowMin,stepText,writeDose} from './custom.js';
import {bumpTune,readTune,showTune,tuneRow} from './tune.js';
import {pickAll} from './tap.js';

const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const HEAD={warm:'Warm-up',lifts:'Lifts',finish:'Finisher',items:'Steps'};
const option=(v,l,on)=>`<option value="${esc(v)}" ${on?'selected':''}>${esc(l)}</option>`;
const byName=(a,b)=>a.name.localeCompare(b.name);

/** o: {model, routine, exOf(lift) -> exercise id} */
export function dayEditor({model,routine,exOf}){
  const m=JSON.parse(JSON.stringify(model)),open=new Set();
  for(const p of PARTS)if(m[p])m[p]=m[p].filter(r=>!r.off).map(r=>p==='lifts'?{...r}:cleanStep(r));
  const parts=()=>PARTS.filter(p=>m[p]),info=l=>routine.exercises[exOf(l)];
  const title=(p,r)=>p==='lifts'?r.custom??info(r)?.name??'Choose an exercise':r.name||'New step';
  const text=(p,r)=>p==='lifts'?`${liftText(r,info(r)?.unit)}, ${r.restSec?showTune('restSec',r.restSec)+' rest':'no rest'}`:stepText(r);
  const kindOf=s=>s.emom?'emom':s.timer?(s.timer.rounds?'rounds':'time'):'sets';
  const box=(id,k,v,label)=>tuneRow(k,v,label,id);
  // Always there and hidden when it doesn't apply, so changing a number never has to draw the row again.
  const only=(on,key,inside)=>`<div data-if="${key}" ${on?'':'hidden'}>${inside}</div>`;
  const picker=(id,l)=>{
    const now=exOf(l),alike=[...new Set(Object.values(routine.movements).filter(x=>[x.gym,x.dumbbells,x.home].includes(now)).flatMap(x=>[x.gym,x.dumbbells,x.home,...Object.values(x.gentle||{})]))].filter(x=>x!==now&&routine.exercises[x]);
    const muscles=routine.exercises[now]?.muscles||[],near=Object.entries(routine.exercises).filter(([k,x])=>k!==now&&!alike.includes(k)&&x.muscles[0]&&x.muscles[0]===muscles[0]).map(([k])=>k),all=Object.entries(routine.exercises).map(([k,x])=>({k,name:x.name})).sort(byName);
    return`<label>Exercise<select name="${id}-ex">${l.custom!=null?option('+','Something else',true):now?option(now,routine.exercises[now].name,true):option('','Choose an exercise',true)}
      ${alike.length+near.length?`<optgroup label="Good swaps">${[...alike,...near].map(k=>option(k,routine.exercises[k].name)).join('')}</optgroup>`:''}<optgroup label="Every exercise">${all.filter(x=>x.k!==now).map(x=>option(x.k,x.name)).join('')}</optgroup>${l.custom!=null?'':option('+','Something else, I will type it')}</select></label>
      ${l.custom!=null?`<label>Name<input name="${id}-custom" value="${esc(l.custom)}" autocomplete="off" placeholder="Landmine press"></label>`:''}`;
  };
  const fields=(p,r,id)=>{
    if(p==='lifts'){const sec=info(r)?.unit==='seconds';return picker(id,r)+box(id+'-sets','sets',r.sets)+box(id+'-lo','lo',r.reps[0],sec?'Seconds, from':'Reps, from')+box(id+'-hi','hi',r.reps[1],sec?'Seconds, to':'Reps, to')+box(id+'-restSec','restSec',r.restSec)}
    const k=kindOf(r),d=readDose(r.dose),t=r.timer||{};
    return`<label>Name<input name="${id}-name" value="${esc(r.name)}" autocomplete="off" placeholder="Row"></label>`+(k==='emom'?'':`<label>How it runs<select name="${id}-kind">${option('time','For a set time',k==='time')}${option('rounds','Hard and easy rounds',k==='rounds')}${option('sets','Sets and reps',k==='sets')}</select></label>`)
      +(k==='time'?box(id+'-tlead','tlead',t.lead):k==='rounds'?box(id+'-first','first',t.lead||0)+box(id+'-rounds','rounds',t.rounds)+box(id+'-on','on',t.on)+box(id+'-off','off',t.off)+box(id+'-tsets','tsets',t.sets||1)+only((t.sets||1)>1,id+'-between',box(id+'-between','between',t.between||0,'Rest each time through'))
      :k==='sets'?box(id+'-sets','sets',d.sets)+`<label>Each set<input name="${id}-amount" value="${esc(d.amount)}" autocomplete="off" placeholder="10 each side"></label>`+only(d.sets>1,id+'-restSec',box(id+'-restSec','restSec',r.rest??60))
      :box(id+'-warmSec','warmSec',r.emom.warmSec||0)+box(id+'-rounds','rounds',r.emom.rounds)+box(id+'-every','every',r.emom.every||60)+box(id+'-between','between',r.emom.between||0));
  };
  const row=(p,r,i,n)=>{const id=`${p}-${i}`;return`<details class="edrow" data-row="${id}" ${open.has(id)?'open':''}><summary><span><b>${esc(title(p,r))}</b><small>${esc(text(p,r))}</small></span><span class="pmin">${rowMin(p,r)} min</span></summary><div>${fields(p,r,id)}
    <div class="row"><button type="button" class="plain" data-ed="up" data-id="${id}" ${i?'':'disabled'} aria-label="Move up">↑</button><button type="button" class="plain" data-ed="down" data-id="${id}" ${i<n-1?'':'disabled'} aria-label="Move down">↓</button><button type="button" class="plain late" data-ed="out" data-id="${id}">Remove</button></div></div></details>`};
  const html=()=>`<label>Name<input name="name" value="${esc(m.name)}" autocomplete="off"></label><p id="edMin"><b>About ${editMin(m)} min</b> <span class="soft">Tap a row to change it. Save keeps it from now on.</span></p>`
    +parts().map(p=>`<section class="edpart"><h3>${HEAD[p]}</h3>${m[p].map((r,i)=>row(p,r,i,m[p].length)).join('')}<button type="button" class="plain" data-ed="add" data-id="${p}">Add ${p==='lifts'?'an exercise':'a step'}</button></section>`).join('');
  // Boxes back into the model.
  const read=form=>{
    const at=n=>form.elements[n],val=n=>at(n)?.value;
    m.name=(val('name')??m.name).trim();
    for(const p of parts())m[p].forEach((r,i)=>{
      const id=`${p}-${i}`,num=(k,old,f=k)=>at(`${id}-${k}`)?readTune(f,val(`${id}-${k}`),old):old;
      if(p==='lifts'){
        const ex=val(id+'-ex');
        if(ex==='+')r.custom=val(id+'-custom')??'';
        else if(ex!=null&&ex!==(exOf(r)||'')){delete r.custom;delete r.move;r.ex=ex;if(info(r)?.unit==='seconds'&&r.reps[1]<20)r.reps=[20,45];else if(info(r)?.unit==='reps'&&r.reps[0]>=20&&r.reps[1]>=40)r.reps=[8,12]}
        else if(ex!=null)delete r.custom;
        r.sets=num('sets',r.sets);const lo=num('lo',r.reps[0]),hi=num('hi',r.reps[1]);
        r.reps=lo!==r.reps[0]?[lo,Math.max(lo,hi)]:[Math.min(lo,hi),hi];r.restSec=num('restSec',r.restSec);return;
      }
      if(at(id+'-name')){const n=val(id+'-name').trim();if(n!==r.name){r.name=n;delete r.gentle}}
      if(r.emom){for(const k of ['warmSec','rounds','every','between'])r.emom[k]=num(k,r.emom[k]||0);r.emom.name=r.name;return}
      const k=val(id+'-kind')||kindOf(r),was=kindOf(r);
      if(k!==was){delete r.timer;delete r.dose;if(k==='time')r.timer={lead:300};else if(k==='rounds')r.timer={lead:0,rounds:6,on:30,off:30,say:'Hard'};else r.dose='3 sets of 10';return}
      if(k==='time')r.timer={...r.timer,lead:num('tlead',r.timer.lead)};
      else if(k==='rounds')r.timer={...r.timer,lead:num('first',r.timer.lead||0),rounds:num('rounds',r.timer.rounds),on:num('on',r.timer.on),off:num('off',r.timer.off),sets:num('tsets',r.timer.sets||1),between:num('between',r.timer.between||0)};
      else if(at(id+'-amount')){const d=readDose(r.dose),sets=num('sets',d.sets);r.dose=writeDose({sets,word:d.word||(sets>1?'set':''),amount:val(id+'-amount').trim()});if(sets>1&&at(id+'-restSec'))r.rest=num('restSec',r.rest??60)}
    });
  };
  const act=(what,id)=>{
    const[p,n]=id.split('-'),i=+n,list=m[p];
    const swap=(a,b)=>{[list[a],list[b]]=[list[b],list[a]];for(const[x,y]of[[a,b],[b,a]])if(marks.has(`${p}-${x}`))open.add(`${p}-${y}`)};
    const marks=new Set(open);
    if(what==='add'){list.push(p==='lifts'?{ex:'',main:false,sets:3,reps:[8,12],restSec:75}:{name:'',how:'',timer:{lead:300}});open.add(`${p}-${list.length-1}`);return}
    for(const x of marks)if(x.startsWith(p+'-'))open.delete(x);
    if(what==='out'){list.splice(i,1);for(const x of marks){const[q,k]=x.split('-');if(q===p&&+k!==i)open.add(`${p}-${+k>i?k-1:k}`)}}
    else{const j=i+(what==='up'?-1:1);for(const x of marks){const[q,k]=x.split('-');if(q===p&&+k!==i&&+k!==j)open.add(x)}swap(i,j)}
  };
  // What to save, or an Error that says what is missing. mine collects exercises you typed in yourself.
  const result=()=>{
    const out=JSON.parse(JSON.stringify(m)),mine={};out.name=out.name||'My workout';
    if(out.lifts)out.lifts=out.lifts.flatMap(l=>{
      if(l.custom!=null){const name=l.custom.trim().slice(0,60);if(!name)return[];const ex=Object.keys(routine.exercises).find(k=>routine.exercises[k].name.toLowerCase()===name.toLowerCase())||'my-'+(name.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'')||Date.now());
        if(!routine.exercises[ex])mine[ex]={name,unit:'reps',stepLb:5,muscles:[],helps:[],how:'',own:true};const{custom,move,...rest}=l;return[{...rest,ex}]}
      return exOf(l)?[l]:[]});
    for(const p of['warm','finish','items'])if(out[p])out[p]=out[p].filter(s=>s.name);
    if(!PARTS.some(p=>out[p]?.length)){const e=new Error('Add at least one thing to this workout first.');e.say=true;throw e}
    return{edit:out,mine};
  };
  // Brings the page in line with the model without replacing anything, so no tap is lost and the box you are in stays put.
  const refresh=box=>{
    const t=document.createElement('template');t.innerHTML=html();const now=t.content,pair=(sel,key,job)=>{for(const el of box.querySelectorAll(sel)){const as=[...now.querySelectorAll(sel)].find(x=>key(x)===key(el));if(as)job(el,as)}};
    pair('input[name]',x=>x.name,(el,as)=>{if(el.value!==as.value)el.value=as.value});
    pair('[data-if]',x=>x.dataset.if,(el,as)=>{el.hidden=as.hidden});
    pair('details[data-row]',x=>x.dataset.row,(el,as)=>{el.querySelector('summary').innerHTML=as.querySelector('summary').innerHTML});
    box.querySelector('#edMin').innerHTML=now.querySelector('#edMin').innerHTML;
  };
  return{html,read,act,result,refresh,open};
}

/** Which days are in the round, and in what order. days: [{id, name, minutes}], spare: days that can be added. */
export function weekEditor({days,spare}){
  let on=[...days],off=[...spare];
  const html=()=>`<p class="soft">Your workouts go in this order, one a day. If you miss one, it waits for you.</p><ol class="edweek">${on.map((d,i)=>`<li><span><b>${esc(d.name)}</b><small>${d.minutes?`About ${d.minutes} min`:'New, empty until you edit it'}</small></span><span class="row"><button type="button" class="plain" data-ed="up" data-id="${i}" ${i?'':'disabled'} aria-label="Move ${esc(d.name)} up">↑</button><button type="button" class="plain" data-ed="down" data-id="${i}" ${i<on.length-1?'':'disabled'} aria-label="Move ${esc(d.name)} down">↓</button><button type="button" class="plain late" data-ed="out" data-id="${i}" ${on.length>1?'':'disabled'} aria-label="Take out ${esc(d.name)}">✕</button></span></li>`).join('')}</ol>
    <label>Add a workout<select name="weekAdd" data-ed="add">${option('','Choose one',true)}${off.map(d=>option(d.id,d.name)).join('')}${option('new-lift','New lifting workout')}${option('new-dynamic','New dynamic workout')}${option('new-mobility','New mobility workout')}${option('new-cardio','New cardio workout')}</select></label><input type="hidden" name="order" value="${esc(on.map(d=>d.id).join())}">`;
  const act=(what,id)=>{
    const i=+id;
    if(what==='add'){const old=off.find(d=>d.id===id);if(old){off=off.filter(d=>d!==old);on.push(old)}else{const kind=id.slice(4);on.push({id:`my-${kind}-${Date.now()}`,kind,fresh:true,name:{lift:'My lifting',dynamic:'My dynamic',mobility:'My mobility',cardio:'My cardio'}[kind]})}}
    else if(what==='out'){const[d]=on.splice(i,1);if(!d.fresh)off.push(d)}
    else{const j=i+(what==='up'?-1:1);[on[i],on[j]]=[on[j],on[i]]}
  };
  return{html,act,read(){},refresh(){},result:()=>on};
}

/** Wires one editor into a box on the page. */
export function wireEditor(box,getEditor,getForm){
  // Rows left open stay open when the list is drawn again.
  const mark=()=>{const o=getEditor().open;if(!o)return;o.clear();for(const d of box.querySelectorAll('details[data-row][open]'))o.add(d.dataset.row)};
  const redraw=()=>{const y=box.closest('dialog').scrollTop;box.innerHTML=getEditor().html();box.closest('dialog').scrollTop=y};
  box.addEventListener('click',e=>{
    const ed=getEditor(),t=e.target.closest('[data-tune]'),b=e.target.closest('button[data-ed]');
    if(t){const i=t.parentElement.querySelector('input'),k=i.dataset.k;i.value=showTune(k,bumpTune(k,readTune(k,i.value,0),+t.dataset.tune));i.dispatchEvent(new Event('change',{bubbles:true}))}
    if(b){ed.read(getForm());mark();ed.act(b.dataset.ed,b.dataset.id);redraw()}
  });
  box.addEventListener('change',e=>{
    const ed=getEditor(),t=e.target;
    if(t.name==='weekAdd'){if(t.value){ed.act('add',t.value);redraw()}return}
    ed.read(getForm());
    if(t.tagName==='SELECT'){mark();redraw()}else ed.refresh(box);
  });
  box.addEventListener('focusin',e=>{if(e.target.dataset.k)pickAll(e.target)});
}
