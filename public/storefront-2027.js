"use strict";
const search=document.querySelector("#search");
if(search){
  const cards=[...document.querySelectorAll(".product-card")], count=document.querySelector("#count"), empty=document.querySelector("#empty");
  const normalize=s=>s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g,"");
  function filter(){const q=normalize(search.value.trim());let n=0;for(const card of cards){card.hidden=!normalize(card.dataset.search).includes(q);if(!card.hidden)n++;}count.textContent=n+" "+count.dataset.label;empty.hidden=n!==0 || cards.length===0;}
  search.addEventListener("input",filter);
  document.querySelector("#clearSearch").addEventListener("click",()=>{search.value="";filter();search.focus();});
}
if(navigator.doNotTrack!=="1" && window.doNotTrack!=="1" && !navigator.globalPrivacyControl){
  const page=document.body.dataset.page, lang=document.body.dataset.lang;
  function send(event,value){fetch("/api/analytics/event",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({event,page,lang,value}),keepalive:true,credentials:"omit"}).catch(()=>{});}
  try{
    const now=Date.now(), last=Number(sessionStorage.getItem("florentina-last-active")||0);
    if(!last||now-last>30*60*1000)send("visit");
    sessionStorage.setItem("florentina-last-active",String(now));
    send("pageview");
    let started=document.visibilityState==="visible"?performance.now():null;
    function flush(){if(started===null)return;const end=performance.now(), seconds=Math.min(60,Math.floor((end-started)/1000));if(seconds>0){send("engagement",seconds);sessionStorage.setItem("florentina-last-active",String(Date.now()));}started=end;}
    setInterval(()=>{if(document.visibilityState==="visible")flush();},30000);
    document.addEventListener("visibilitychange",()=>{if(document.visibilityState==="hidden"){flush();started=null;}else started=performance.now();});
    addEventListener("pagehide",flush);
    document.addEventListener("click",e=>{const link=e.target.closest("a[data-contact]");if(link)send("contact",link.dataset.contact);});
  }catch(_error){/* Storage disabled: do not track. */}
}


// The photo strip advances only while visible, and pauses for interaction or reduced motion.
const gallery=document.querySelector(".floral-gallery");
if(gallery){
  const track=gallery.querySelector(".gallery-track"), controls=gallery.querySelector(".gallery-controls");
  const prev=gallery.querySelector("[data-gallery-prev]"),next=gallery.querySelector("[data-gallery-next]"),toggle=gallery.querySelector("[data-gallery-pause]");
  const motion=matchMedia("(prefers-reduced-motion: reduce)");
  let paused=motion.matches, hovered=false, focused=false, visible=false;
  function updateToggle(){toggle.textContent=paused?"▶":"Ⅱ";toggle.setAttribute("aria-label",paused?toggle.dataset.play:toggle.dataset.pause);}
  function move(dir){
    const tile=track.querySelector(".gallery-tile");
    if(!tile)return;
    const end=track.scrollWidth-track.clientWidth;
    if(end<4)return;
    const step=tile.getBoundingClientRect().width+14;
    let target=track.scrollLeft+dir*step;
    if(dir>0&&track.scrollLeft>=end-4)target=0;
    if(dir<0&&track.scrollLeft<=4)target=end;
    track.scrollTo({left:Math.min(end,Math.max(0,target)),behavior:motion.matches?"instant":"smooth"});
  }
  controls.hidden=false;updateToggle();
  prev.addEventListener("click",()=>move(-1));next.addEventListener("click",()=>move(1));
  toggle.addEventListener("click",()=>{paused=!paused;updateToggle();});
  gallery.addEventListener("mouseenter",()=>hovered=true);gallery.addEventListener("mouseleave",()=>hovered=false);
  gallery.addEventListener("focusin",()=>focused=true);gallery.addEventListener("focusout",e=>{if(!gallery.contains(e.relatedTarget))focused=false;});
  if("IntersectionObserver" in window){new IntersectionObserver(entries=>{visible=entries.some(e=>e.isIntersecting);},{threshold:.2}).observe(track);}
  if(motion.addEventListener)motion.addEventListener("change",e=>{if(e.matches){paused=true;updateToggle();}});
  setInterval(()=>{if(visible&&!paused&&!hovered&&!focused&&document.visibilityState==="visible")move(1);},3800);
}
