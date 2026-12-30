// One row with minus, a box you can type in, and plus. Used for every time and count in a workout.
const mmss=n=>Math.floor(n/60)+':'+String(n%60).padStart(2,'0');
// by: how much one tap changes it. big: a plain number typed in the box means minutes, not seconds.
const FIELDS={
  warmSec:{label:'Warm-up',by:v=>v>60?60:30,min:0,max:3600,none:'None',big:true},
  rounds:{label:'Rounds',by:()=>1,min:1,max:90,count:true},
  every:{label:'Each move',by:()=>15,min:15,max:900},
  work:{label:'Work before rest',by:()=>5,min:0,max:895,none:'Off'},
  between:{label:'Rest between rounds',by:()=>15,min:0,max:900,none:'None'},
  lead:{label:'Get-ready countdown',by:()=>5,min:0,max:300,none:'None'}
};
const hold=(f,n)=>Math.min(f.max,Math.max(f.min,Math.round(n)));
export const showTune=(k,v)=>{const f=FIELDS[k];return f.count?String(v):!v&&f.none?f.none:mmss(v)};
/** Reads "1:30", "90 sec", "10 min" or a plain number. Anything else keeps the old value. */
export const readTune=(k,text,old)=>{
  const f=FIELDS[k],t=String(text).trim().toLowerCase(),clock=/^(\d+):(\d{1,2})$/.exec(t),n=/^(\d+(?:\.\d+)?)\s*(m|s)?/.exec(t);
  if(clock)return hold(f,+clock[1]*60+ +clock[2]);
  if(!n)return f.none&&/^(none|off|no)?$/.test(t)?f.min:old;
  return hold(f,f.count?+n[1]:+n[1]*(n[2]==='m'||!n[2]&&f.big?60:1));
};
export const bumpTune=(k,v,dir)=>{if(k==='work'&&!v)return dir>0?40:0;const f=FIELDS[k],by=f.by(dir<0?v:v+1);return hold(f,dir>0?Math.floor(v/by)*by+by:Math.ceil(v/by)*by-by)};
export const tuneRow=(k,v,label=FIELDS[k].label)=>`<div class="tune"><label for="t-${k}">${label}</label><button type="button" class="plain" data-tune="-1" aria-label="Less, ${label}">−</button><input id="t-${k}" data-k="${k}" autocomplete="off" ${FIELDS[k].count?'inputmode="numeric"':''} value="${showTune(k,v)}"><button type="button" class="plain" data-tune="1" aria-label="More, ${label}">+</button></div>`;
