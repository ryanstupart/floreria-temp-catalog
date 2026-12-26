"use strict";
const fs=require("node:fs");
const path=require("node:path");
const PAGES=new Set(["home","about","catalog","catalog-detail","contact","privacy"]);
const CHANNELS=new Set(["phone","email","whatsapp","directions"]);
const zero=()=>({visits:0,pageviews:0,engagedSeconds:0,contacts:{phone:0,email:0,whatsapp:0,directions:0},pages:{},languages:{en:0,es:0}});
const day=()=>new Date().toISOString().slice(0,10);
function valid(body){
  if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).some(k=>!["event","page","lang","value"].includes(k))||!PAGES.has(body.page)||!["en","es"].includes(body.lang))return false;
  if(body.event==="visit"||body.event==="pageview")return body.value===undefined;
  if(body.event==="engagement")return Number.isInteger(body.value)&&body.value>=1&&body.value<=60;
  return body.event==="contact"&&CHANNELS.has(body.value);
}
function createAnalytics(file, persistent=false){
  const target=path.resolve(file);
  const publicDir=path.resolve(__dirname,"public");
  if(target===publicDir||target.startsWith(publicDir+path.sep))throw Error("Analytics data must be private");
  file=target;
  let days={};
  try{days=JSON.parse(fs.readFileSync(file,"utf8"));if(!days||typeof days!=="object"||Array.isArray(days))days={};}catch{}
  const prune=()=>{const cutoff=new Date(Date.now()-89*86400000).toISOString().slice(0,10);for(const key of Object.keys(days))if(key<cutoff||key>day())delete days[key];};
  prune();
  function save(){fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});const temp=file+".tmp";fs.writeFileSync(temp,JSON.stringify(days),{mode:0o600});fs.renameSync(temp,file);}
  let budgetStart=Date.now(),budget=0;
  function record(body){
    if(!valid(body))return 400;
    if(Date.now()-budgetStart>=60000){budget=0;budgetStart=Date.now();}
    if(++budget>1000)return 429;
    prune();
    const row=days[day()]||=zero();
    if(body.event==="visit")row.visits++;
    if(body.event==="pageview"){row.pageviews++;row.pages[body.page]=(row.pages[body.page]||0)+1;row.languages[body.lang]++;}
    if(body.event==="engagement")row.engagedSeconds+=body.value;
    if(body.event==="contact")row.contacts[body.value]++;
    try{save();}catch{console.error("Analytics aggregate could not be persisted.");}
    return 204;
  }
  function report(period=30){
    prune();const cutoff=new Date(Date.now()-(period-1)*86400000).toISOString().slice(0,10),total=zero(),daily=[];
    for(const [date,row] of Object.entries(days).sort())if(date>=cutoff){
      total.visits+=row.visits;total.pageviews+=row.pageviews;total.engagedSeconds+=row.engagedSeconds;
      for(const k of CHANNELS)total.contacts[k]+=row.contacts[k];
      for(const k of PAGES)total.pages[k]=(total.pages[k]||0)+(row.pages[k]||0);
      for(const k of ["en","es"])total.languages[k]+=row.languages[k];
      daily.push({date,visits:row.visits,pageviews:row.pageviews,contactClicks:Object.values(row.contacts).reduce((a,b)=>a+b,0)});
    }
    return {...total,averageEngagementSeconds:total.visits?Math.round(total.engagedSeconds/total.visits):0,contactClicks:Object.values(total.contacts).reduce((a,b)=>a+b,0),period,persistent,daily};
  }
  return {record,report};
}
module.exports={createAnalytics,valid};
