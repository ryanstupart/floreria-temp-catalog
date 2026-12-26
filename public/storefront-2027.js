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
