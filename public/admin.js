const loginForm=document.getElementById("loginForm"),dashboard=document.getElementById("dashboard"),logoutBtn=document.getElementById("logoutBtn"),welcomeTitle=document.getElementById("welcomeTitle");
const productForm=document.getElementById("productForm"),productsList=document.getElementById("productsList"),productIdInput=document.getElementById("productId"),photosInput=document.getElementById("photosInput"),photoPreview=document.getElementById("photoPreview"),existingImages=document.getElementById("existingImages"),cancelEditBtn=document.getElementById("cancelEditBtn"),importLegacyBtn=document.getElementById("importLegacyBtn");
let products=[]; const labels={new:"New / Nuevo",in_progress:"In Progress / En progreso",completed:"Completed / Completado"};
const esc=(v)=>String(v||"").replace(/[&<>'"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;","'":"&#39;",'"':"&quot;"}[c]));
const money=(v)=>new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"}).format(Number(v)||0);
const safeImage=(url)=>{try{const parsed=new URL(String(url||""),location.origin);return ["http:","https:"].includes(parsed.protocol)?esc(parsed.href):"";}catch{return "";}};
let csrfToken="";
async function adminFetch(url,options={}){
  const method=(options.method||"GET").toUpperCase();
  const headers=new Headers(options.headers||{});
  if(!["GET","HEAD","OPTIONS"].includes(method)&&csrfToken) headers.set("X-CSRF-Token",csrfToken);
  const result=await window.fetch(url,{...options,headers,credentials:"same-origin",cache:"no-store"});
  if(result.status===401&&url!=="/api/admin/login"){
    csrfToken="";
    dashboard.style.display="none";
    loginForm.style.display="block";
    loginForm.querySelector(".form-status").textContent="Session expired. Please sign in again. / Sesión caducada.";
  }
  return result;
}
function setWelcome(name){const n=name||"Admin";welcomeTitle.textContent=`Welcome, ${n} / Bienvenido, ${n}`}
function showDashboard(name){loginForm.style.display="none";dashboard.style.display="block";setWelcome(name);loadProducts();loadInquiries()}
loginForm.addEventListener("submit",async e=>{
  e.preventDefault();
  const status=loginForm.querySelector(".form-status");
  const data=Object.fromEntries(new FormData(loginForm));
  try{
    const r=await adminFetch("/api/admin/login",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
    if(!r.ok){status.textContent=r.status===429?"Too many attempts. Try again in 15 minutes. / Demasiados intentos.":r.status===503?"Admin login is not configured. Contact the site administrator. / Acceso no configurado.":"Invalid login. / Acceso incorrecto.";return;}
    const result=await r.json();
    csrfToken=result.csrfToken;
    loginForm.reset();
    status.textContent="";
    showDashboard(result.name);
  }catch(error){status.textContent="Unable to connect. Please try again. / No se pudo conectar.";}
});
logoutBtn.addEventListener("click",async()=>{try{await adminFetch("/api/admin/logout",{method:"POST"});}finally{csrfToken="";location.reload();}});
document.querySelectorAll("[data-tab]").forEach(btn=>btn.addEventListener("click",()=>{document.querySelectorAll("[data-tab]").forEach(b=>b.classList.toggle("active",b===btn));document.querySelectorAll(".panel").forEach(p=>p.classList.remove("active"));document.getElementById(btn.dataset.tab+"Panel").classList.add("active")}));
photosInput.addEventListener("change",()=>{photoPreview.innerHTML="";[...photosInput.files].forEach(file=>{const img=document.createElement("img");img.src=URL.createObjectURL(file);photoPreview.appendChild(img)})});
function resetProductForm(){productForm.reset();productForm.is_visible.checked=true;productIdInput.value="";photoPreview.innerHTML="";existingImages.innerHTML="";document.getElementById("productFormTitle").textContent="Add Product / Agregar Producto";cancelEditBtn.style.display="none"}
cancelEditBtn.addEventListener("click",resetProductForm);
function editProduct(id){const p=products.find(x=>x.id===id);if(!p)return;productIdInput.value=p.id;productForm.name.value=p.title;productForm.description.value=p.description||"";productForm.price.value=p.price;productForm.is_visible.checked=p.isVisible;document.getElementById("productFormTitle").textContent="Edit Product / Editar Producto";cancelEditBtn.style.display="inline-block";renderExistingImages(p);window.scrollTo({top:0,behavior:"smooth"})}
function renderExistingImages(p){existingImages.innerHTML=(p.images||[]).map(url=>`<div class="existing-image"><img src="${safeImage(url)}"><button type="button" data-remove-image="${esc(url)}">×</button></div>`).join("");existingImages.querySelectorAll("[data-remove-image]").forEach(btn=>btn.addEventListener("click",async()=>{if(!confirm("Remove this photo? / ¿Eliminar esta foto?"))return;const r=await adminFetch(`/api/admin/products/${p.id}/images`,{method:"DELETE",headers:{"Content-Type":"application/json"},body:JSON.stringify({imageUrl:btn.dataset.removeImage})});if(r.ok){await loadProducts();editProduct(p.id)}}))}
productForm.addEventListener("submit",async e=>{
  e.preventDefault();
  const status=productForm.querySelector(".form-status");
  const saveButton=document.getElementById("saveProductBtn");
  const id=productIdInput.value;
  const fd=new FormData(productForm);
  fd.set("is_visible",productForm.is_visible.checked?"true":"false");

  if(!id && !photosInput.files.length){
    status.textContent="Please choose at least one product photo. / Seleccione al menos una foto.";
    return;
  }

  status.textContent=photosInput.files.length
    ?"Uploading photos and saving product... / Subiendo fotos y guardando producto..."
    :"Saving changes... / Guardando cambios...";
  saveButton.disabled=true;

  try{
    const r=await adminFetch(id?`/api/admin/products/${id}`:"/api/admin/products",{
      method:id?"PATCH":"POST",
      body:fd
    });
    const result=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(result.error||"Could not save product.");

    resetProductForm();
    await loadProducts();
    status.textContent="Saved successfully. The product is now available in Supabase. / Guardado correctamente.";
  }catch(error){
    status.textContent=`${error.message} / No se pudo guardar el producto.`;
  }finally{
    saveButton.disabled=false;
  }
});
async function loadProducts(){const r=await adminFetch("/api/admin/products");if(!r.ok){productsList.innerHTML='<div class="admin-card empty">Supabase is not configured or the product tables are unavailable.</div>';return}products=await r.json();document.getElementById("productCount").textContent=products.length;document.getElementById("visibleCount").textContent=products.filter(p=>p.isVisible).length;document.getElementById("hiddenCount").textContent=products.filter(p=>!p.isVisible).length;if(!products.length){productsList.innerHTML='<div class="admin-card empty">No Supabase products yet. Use “Import Current Catalog” once or add a product manually.</div>';return}productsList.innerHTML=products.map(p=>`<article class="product-admin-card"><img src="${safeImage(p.image||"")}" alt=""><div class="product-admin-content"><div class="product-top"><span class="badge ${p.isVisible?"":"hidden"}">${p.isVisible?"Visible":"Hidden"}</span><strong>${money(p.price)}</strong></div><h3>${esc(p.title)}</h3><p>${esc((p.description||"").slice(0,130))}</p><div class="actions"><button data-edit="${esc(p.id)}">Edit</button><button class="secondary" data-toggle="${esc(p.id)}">${p.isVisible?"Hide":"Publish"}</button><button class="delete-btn" data-delete-product="${esc(p.id)}">Delete</button></div></div></article>`).join("");productsList.querySelectorAll("[data-edit]").forEach(b=>b.addEventListener("click",()=>editProduct(b.dataset.edit)));productsList.querySelectorAll("[data-toggle]").forEach(b=>b.addEventListener("click",async()=>{const p=products.find(x=>x.id===b.dataset.toggle);const fd=new FormData();fd.set("is_visible",(!p.isVisible).toString());await adminFetch(`/api/admin/products/${p.id}`,{method:"PATCH",body:fd});loadProducts()}));productsList.querySelectorAll("[data-delete-product]").forEach(b=>b.addEventListener("click",async()=>{if(!confirm("Delete this product and its uploaded photos? / ¿Eliminar este producto y sus fotos?"))return;await adminFetch(`/api/admin/products/${b.dataset.deleteProduct}`,{method:"DELETE"});loadProducts()}))}
importLegacyBtn.addEventListener("click",async()=>{if(!confirm("Import the entire current catalog into an empty Supabase table? Run this only once."))return;importLegacyBtn.disabled=true;importLegacyBtn.textContent="Importing...";const r=await adminFetch("/api/admin/products/import-legacy",{method:"POST"});const result=await r.json().catch(()=>({}));alert(r.ok?`${result.imported} products imported successfully.`:(result.error||"Import failed."));importLegacyBtn.disabled=false;importLegacyBtn.textContent="Import Current Catalog";loadProducts()});
async function loadInquiries(){const div=document.getElementById("inquiries"),r=await adminFetch("/api/admin/inquiries");if(!r.ok)return;const items=await r.json();document.getElementById("newCount").textContent=items.filter(i=>i.status==="new").length;document.getElementById("progressCount").textContent=items.filter(i=>i.status==="in_progress").length;document.getElementById("totalCount").textContent=items.length;if(!items.length){div.innerHTML='<div class="admin-card empty"><h2>No active inquiries</h2></div>';return}div.innerHTML=items.map(i=>`<div class="inquiry"><div class="inquiry-top"><div><span class="status">${esc(labels[i.status]||i.statusLabel||"Unknown")}</span><h2>${esc(i.productTitle||"General Contact")}</h2><p class="meta">${new Date(i.createdAt).toLocaleString()}</p></div><label>Status<select data-id="${esc(i.id)}"><option value="new" ${i.status==="new"?"selected":""}>New</option><option value="in_progress" ${i.status==="in_progress"?"selected":""}>In Progress</option><option value="completed">Completed</option></select></label></div><p><strong>Name:</strong> ${esc(i.name)}</p><p><strong>Email:</strong> ${esc(i.email)}</p><p><strong>Phone:</strong> ${esc(i.phone)}</p><p><strong>Message:</strong><br>${esc(i.message)}</p><button class="delete-btn" data-delete="${esc(i.id)}">Delete</button></div>`).join("");div.querySelectorAll("select[data-id]").forEach(s=>s.addEventListener("change",async()=>{await adminFetch(`/api/admin/inquiries/${s.dataset.id}`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({status:s.value})});loadInquiries()}));div.querySelectorAll("[data-delete]").forEach(b=>b.addEventListener("click",async()=>{if(confirm("Delete this inquiry?")){await adminFetch(`/api/admin/inquiries/${b.dataset.delete}`,{method:"DELETE"});loadInquiries()}}))}
(async()=>{
  try{
    const r=await adminFetch("/api/admin/session");
    if(!r.ok)return;
    const session=await r.json();
    if(!session.authenticated||!session.csrfToken)return;
    csrfToken=session.csrfToken;
    showDashboard(session.name);
  }catch(_error){/* Anonymous visitors stay on the login form. */}
})();


async function loadAnalytics(){
  const status=document.querySelector("#analyticsStatus"),stats=document.querySelector("#analyticsStats"),channels=document.querySelector("#analyticsChannels"),pages=document.querySelector("#analyticsPages"),daily=document.querySelector("#analyticsDaily");
  status.textContent="Loading analytics…";stats.replaceChildren();channels.replaceChildren();pages.replaceChildren();daily.replaceChildren();
  try{
    const r=await adminFetch("/api/admin/analytics?days="+encodeURIComponent(document.querySelector("#analyticsDays").value));
    if(!r.ok)throw Error("Analytics unavailable");
    const a=await r.json(), fmt=n=>Number(n||0).toLocaleString(), duration=n=>Math.floor(n/60)+"m "+n%60+"s";
    stats.innerHTML=[["Visits",fmt(a.visits)],["Page views",fmt(a.pageviews)],["Avg. active time / visit",duration(a.averageEngagementSeconds)],["Contact clicks",fmt(a.contactClicks)]].map(([label,value])=>'<div class="stat"><strong>'+esc(value)+'</strong><span>'+esc(label)+'</span></div>').join("");
    const rows=obj=>Object.entries(obj).map(([label,value])=>'<p>'+esc(label)+': <strong>'+esc(fmt(value))+'</strong></p>').join("");
    channels.innerHTML=rows(a.contacts);pages.innerHTML=rows({...a.pages,English:a.languages.en,Spanish:a.languages.es});
    daily.innerHTML=a.daily.length?a.daily.map(row=>'<p>'+esc(row.date)+' — '+fmt(row.visits)+' visits · '+fmt(row.pageviews)+' views · '+fmt(row.contactClicks)+' contact clicks</p>').join(""):"No activity recorded.";
    status.textContent=(a.persistent?"Configured analytics data path.":"Temporary storage: counts can reset on deploy/restart. Configure a private persistent data path before launch.")+" Visits are browser-session estimates; time counts visible-page activity.";
  }catch{status.textContent="Unable to load analytics. Please try again.";}
}
document.querySelector('[data-tab="analytics"]').addEventListener("click",loadAnalytics);
document.querySelector("#analyticsDays").addEventListener("change",loadAnalytics);
document.querySelector("#analyticsRefresh").addEventListener("click",loadAnalytics);
