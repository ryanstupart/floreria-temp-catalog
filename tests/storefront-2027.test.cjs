"use strict";
const {test,before,after}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),"florentina-analytics-"));
process.env.ANALYTICS_DATA_FILE=path.join(tmp,"analytics.json");
process.env.NODE_ENV="development";
delete process.env.RENDER;
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;
const {app}=require("../server");
const {render,routes}=require("../storefront");
const {createAnalytics}=require("../analytics");
let server,base;
before(async()=>{server=await new Promise(resolve=>{const s=app.listen(0,"127.0.0.1",()=>resolve(s));});base="http://127.0.0.1:"+server.address().port;});
after(async()=>{await new Promise(r=>server.close(r));fs.rmSync(tmp,{recursive:true,force:true});});
test("English and Spanish are distinct HTML pages with correct language metadata",async()=>{
  for(const lang of ["en","es"])for(const route of Object.values(routes[lang])){
    const r=await fetch(base+route),html=await r.text();
    assert.equal(r.status,200);assert.match(html,new RegExp('<html lang="'+lang+'">'));assert.match(html,/© 2027 Florería Florentina LLC/);
    assert.match(html,/hreflang="en"/);assert.match(html,/hreflang="es"/);assert.match(html,/application\/ld\+json/);
    assert.match(r.headers.get("x-robots-tag"),/noindex/);assert.doesNotMatch(html,/christmas-effects|christmas-2026/);
    assert.doesNotMatch(html,lang==="en"?/Nuestra historia|Llámanos/:/Our story|Call us/);
  }
});
test("Catalog and product details are server-rendered and preserve existing product records",async()=>{
  const r=await fetch(base+"/catalog");const html=await r.text();
  assert.match(html,/Colorful Wedding Bouquet/);assert.match(html,/href="\/catalog\/product-1"/);
  const detail=await fetch(base+"/catalog/product-1");assert.equal(detail.status,200);assert.match(await detail.text(),/Colorful Wedding Bouquet/);
  const es=await fetch(base+"/es/catalogo/product-1");assert.equal(es.status,200);assert.match(await es.text(),/Pregunta por este arreglo/);
  assert.equal((await fetch(base+"/catalog/not-found")).status,404);
});
test("Rendered catalog escapes untrusted names, descriptions and URLs",()=>{
  const html=render({lang:"en",page:"catalog",products:[{id:"product-1",title:'<script>alert(1)</script>',description:'" onclick="evil()',image:"javascript:alert(1)",price:10}]});
  assert.doesNotMatch(html,/<script>alert|src="javascript:| onclick="evil/);
});
test("Analytics has bounded event schema, privacy controls, and private read access",async()=>{
  const post=(data,headers={})=>fetch(base+"/api/analytics/event",{method:"POST",headers:{"content-type":"application/json",...headers},body:JSON.stringify(data)});
  assert.equal((await post({event:"visit",page:"home",lang:"en"})).status,204);
  assert.equal((await post({event:"pageview",page:"catalog",lang:"es"})).status,204);
  assert.equal((await post({event:"engagement",page:"catalog",lang:"es",value:30})).status,204);
  assert.equal((await post({event:"contact",page:"contact",lang:"en",value:"phone"})).status,204);
  assert.equal((await post({event:"engagement",page:"home",lang:"en",value:1000})).status,400);
  assert.equal((await post({event:"visit",page:"home",lang:"en",email:"x@y.test"})).status,400);
  assert.equal((await post({event:"visit",page:"home",lang:"en"},{origin:"https://other.invalid"})).status,403);
  assert.equal((await post({event:"visit",page:"home",lang:"en"},{DNT:"1"})).status,204);
  assert.equal((await fetch(base+"/api/admin/analytics")).status,401);
  const report=createAnalytics(process.env.ANALYTICS_DATA_FILE,true).report(30);
  assert.equal(report.visits,1);assert.equal(report.pageviews,1);assert.equal(report.averageEngagementSeconds,30);assert.equal(report.contacts.phone,1);assert.equal(report.languages.es,1);
  assert.throws(()=>createAnalytics(path.join(__dirname,"../public/analytics.json")));
});


test("Both homepages render a catalog-backed spotlight and featured products",async()=>{
  for(const [route,lang,headline,detail] of [["/","en","Floral spotlight","/catalog/"],["/es","es","Flores destacadas","/es/catalogo/"]]){
    const r=await fetch(base+route),html=await r.text();
    assert.equal(r.status,200);assert.ok(html.includes(headline));assert.match(html,/id="featured-title"/);
    assert.equal((html.match(/class="product-card"/g)||[]).length,4);
    assert.ok(html.includes('href="'+detail+'product-1"'));
  }
  const fallback=render({lang:"en",page:"home",products:[]});
  assert.match(fallback,/A bouquet made just for you/);
  const hidden=render({lang:"en",page:"home",products:[{id:"product-3",title:"Hidden test bouquet",image:"https://example.com/test.jpg",isVisible:false}]});
  assert.doesNotMatch(hidden,/Hidden test bouquet/);
});

test("Imported product entities are decoded and safely escaped on the storefront",()=>{
  const html=render({lang:"en",page:"home",products:[{id:"product-1",title:"Red & Pink",description:"Roses &amp; lilies &lt;script&gt;",image:"https://example.com/photo.jpg"}]});
  assert.match(html,/Roses &amp; lilies &lt;script&gt;/);
  assert.doesNotMatch(html,/&amp;amp;/);
});


test("Home gallery uses distinct visible catalog photos and translated controls",async()=>{
  for(const [route,heading,detail] of [["/","From our flower shop","/catalog/"],["/es","Desde nuestra florería","/es/catalogo/"]]){
    const html=await (await fetch(base+route)).text();
    assert.ok(html.includes(heading));assert.match(html,/id="floral-gallery-track"/);
    assert.equal((html.match(/class="gallery-tile"/g)||[]).length,12);
    const gallery=html.slice(html.indexOf('class="floral-gallery"'),html.indexOf("</main>"));
    assert.equal(new Set([...gallery.matchAll(/class="gallery-tile" href="([^"]+)"/g)].map(m=>m[1])).size,12);
    assert.ok(gallery.includes('href="'+detail));
    assert.match(gallery,/data-gallery-pause/);assert.match(gallery,/loading="lazy"/);
  }
  const fallback=render({lang:"en",page:"home",products:[]});
  assert.doesNotMatch(fallback,/id="floral-gallery-track"/);
});
