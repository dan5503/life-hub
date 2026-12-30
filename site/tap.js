// Redrawing a button between the moment you press it and the moment you let go loses the tap, above all in Safari,
// where leaving a box you typed in saves it at that very moment. So redraws wait until the tap has done its work.
let down=false,timer=0;
const jobs=new Map();
const flush=()=>{down=false;clearTimeout(timer);const all=[...jobs.values()];jobs.clear();for(const f of all)try{f()}catch(e){console.error(e)}};
const soon=ms=>{clearTimeout(timer);timer=setTimeout(flush,ms)};
/** True while a finger or the mouse is part way through a tap. */
export const pressing=()=>down;
/** Runs job now, or right after the tap in progress. A newer job with the same key replaces the older one. */
export const later=(key,job)=>{if(down)jobs.set(key,job);else job()};
addEventListener('pointerdown',()=>{down=true;soon(1500)},true);
addEventListener('pointerup',()=>soon(350),true); // the click follows within this, and if none comes the redraw still happens
addEventListener('pointercancel',()=>soon(0),true);
addEventListener('click',()=>{if(down)soon(0)},true);
/** Selects what is in a box, so typing replaces it. Safari undoes a selection made while the finger is still down. */
export const pickAll=el=>later('pick',()=>{if(document.activeElement===el)el.setSelectionRange(0,el.value.length)});
