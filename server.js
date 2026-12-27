require("dotenv").config();

const express = require("express");
const cookieParser = require("cookie-parser");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const multer = require("multer");
const { createClient } = require("@supabase/supabase-js");
const adminSecurity = require("./security");
const { createRateLimiter } = require("./request-guard");
const { createInquiryStore } = require("./inquiry-store");
const { removeStoredPhotos } = require("./storage-security");
const storefront = require("./storefront");
const { createAnalytics } = require("./analytics");
const analytics = createAnalytics(process.env.ANALYTICS_DATA_FILE || path.join(__dirname,"data","analytics.json"), Boolean(process.env.ANALYTICS_DATA_FILE));

const app = express();
const PORT = process.env.PORT || 3000;
app.set("trust proxy", 1);
app.disable("x-powered-by");

const DATA_FILE = process.env.INQUIRY_DATA_FILE || path.join(__dirname, "data", "inquiries.json");
const inquiryStore = createInquiryStore(DATA_FILE);
const LEGACY_PRODUCTS_FILE = path.join(__dirname, "public", "products.js");
const SUPABASE_URL = process.env.SUPABASE_URL;
const SUPABASE_SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const STORAGE_BUCKET = process.env.SUPABASE_STORAGE_BUCKET || "product-images";
const supabase = SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY
  ? createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
      auth: { persistSession: false, autoRefreshToken: false }
    })
  : null;

const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 8 * 1024 * 1024, files: 8, fields: 10,
    fieldSize: 48 * 1024, fieldNameSize: 100,
    parts: 24, headerPairs: 80
  },
  fileFilter: (_req, file, cb) => {
    const allowed = ["image/jpeg", "image/png", "image/webp"];
    if (!allowed.includes(file.mimetype)) {
      const error = new Error("Only JPEG, PNG, and WebP images are allowed.");
      error.statusCode = 400;
      return cb(error);
    }
    cb(null, true);
  }
});

// Defense-in-depth headers. CSP allows existing inline stylesheet declarations,
// but blocks inline JavaScript, plugins and cross-origin frame embedding.
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Content-Security-Policy": [
      "default-src 'self'",
      "script-src 'self'",
      "script-src-attr 'none'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com data:",
      "img-src 'self' data: blob: https:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'none'"
    ].join("; ")
  });
  if (process.env.NODE_ENV === "production" || process.env.RENDER) {
    res.set("Strict-Transport-Security", "max-age=31536000");
  }
  next();
});

app.use(express.json({ limit: "100kb" }));
app.use(express.urlencoded({ extended: false, limit: "100kb" }));
app.use(cookieParser());
// Bounded per-client API budgets reduce accidental and automated overload.
const adminBudget = createRateLimiter({ windowMs: 5 * 60 * 1000, limit: 300 });
const catalogBudget = createRateLimiter({ windowMs: 60 * 1000, limit: 90 });
app.use("/api/admin", adminBudget.middleware, adminSecurity.protectAdmin);
app.use("/api/products", catalogBudget.middleware);
app.get("/healthz", (_req, res) => {
  res.set("Cache-Control", "no-store");
  res.json({ status: "ok" });
});
// When Supabase is configured, do not expose stale bundled/hidden catalog data.
app.use((req, res, next) => {
  if ((process.env.NODE_ENV === "production" || process.env.RENDER) &&
      ["/api/products/legacy", "/products.js"].includes(req.path)) {
    return res.sendStatus(404);
  }
  next();
});
// Only the real custom domain is indexable; previews and admin stay out of search.
function indexable(req) {
  return ["www.floreriaflorentina.com", "floreriaflorentina.com"].includes(req.hostname.toLowerCase()) &&
    !/dev|preview/i.test((process.env.RENDER_SERVICE_NAME || "")+" "+(process.env.RENDER_EXTERNAL_HOSTNAME || ""));
}
app.use((req,res,next)=>{
  if(!indexable(req) || /^\/(?:admin(?:\.html)?|api)(?:\/|$)/.test(req.path)) res.set("X-Robots-Tag","noindex, nofollow");
  next();
});
app.get("/index.html", (_req,res)=>res.redirect(301,"/"));
app.get("/robots.txt",(req,res)=>{
  res.type("text/plain").send(indexable(req)?"User-agent: *\nDisallow: /admin\nDisallow: /api/\nSitemap: "+storefront.BASE+"/sitemap.xml\n":"User-agent: *\nDisallow: /admin\nDisallow: /api/\n");
});
app.get("/sitemap.xml",catalogBudget.middleware,async(req,res)=>{
  if(!indexable(req))return res.status(404).end();
  const all=[];
  for(const lang of ["en","es"])for(const route of Object.values(storefront.routes[lang]))all.push(route);
  try{const items=await publicProducts();for(const p of items)if(storefront.idOk(p.id))for(const lang of ["en","es"])all.push(storefront.urlFor(lang,"catalog",p.id));}catch{}
  res.type("application/xml").send('<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'+all.map(route=>'<url><loc>'+storefront.esc(storefront.BASE+route)+'</loc></url>').join("")+'</urlset>');
});
const analyticsBudget=createRateLimiter({windowMs:60000,limit:100});
app.post("/api/analytics/event",analyticsBudget.middleware,(req,res)=>{
  res.set("Cache-Control","no-store");
  if(req.get("DNT")==="1"||req.get("Sec-GPC")==="1")return res.sendStatus(204);
  if(!req.is("application/json")||Number(req.get("content-length")||0)>1024)return res.sendStatus(400);
  if(req.get("sec-fetch-site") && req.get("sec-fetch-site")!=="same-origin")return res.sendStatus(403);
  if(req.get("origin")){try{if(new URL(req.get("origin")).host!==req.get("host"))return res.sendStatus(403);}catch{return res.sendStatus(403);}}
  return res.sendStatus(analytics.record(req.body));
});
app.get("/api/admin/analytics",(req,res)=>{
  res.set("Cache-Control","no-store");
  const period=[7,30,90].includes(Number(req.query.days))?Number(req.query.days):30;
  res.json(analytics.report(period));
});
async function publicProducts(){
  if(supabase)return fetchDbProducts();
  if(process.env.NODE_ENV==="production"||process.env.RENDER)throw new Error("Catalog not configured");
  return loadLegacyProducts();
}
for(const lang of ["en","es"]){
  for(const [page,route] of Object.entries(storefront.routes[lang])){
    const handler=async(req,res)=>{
      let products=[],product=null,unavailable=false;
      if(page==="home"){
        // The home page remains available even if the catalog temporarily fails.
        try{products=await publicProducts();}catch{}
      }
      if(page==="catalog"){
        try{products=await publicProducts();}catch{unavailable=true;}
        if(req.params.id){
          if(unavailable)return res.status(503).type("html").send(storefront.render({lang,page,unavailable,indexable:false}));
          product=products.find(p=>p.id===req.params.id);
          if(!product)return res.status(404).type("html").send(storefront.render({lang,page,products:[],indexable:false}));
        }
      }
      res.status(unavailable?503:200).type("html").send(storefront.render({lang,page,products,product,unavailable,indexable:indexable(req)&&!unavailable}));
    };
    if(page==="catalog"){app.get(route,catalogBudget.middleware,handler);app.get(route+"/:id",catalogBudget.middleware,handler);}
    else if(page==="home")app.get(route,catalogBudget.middleware,handler);
    else app.get(route,handler);
  }
}
app.use(express.static(path.join(__dirname, "public"), {
  index: false,
  dotfiles: "deny",
  etag: true,
  maxAge: 0,
  setHeaders(res, filePath) {
    if (/\.(html|js|webmanifest)$/.test(filePath)) res.setHeader("Cache-Control", "no-cache");
  }
}));


function ensureSupabase(res) {
  if (supabase) return true;
  res.status(503).json({ error: "Supabase is not configured on this environment." });
  return false;
}

function loadLegacyProducts() {
  try {
    const source = fs.readFileSync(LEGACY_PRODUCTS_FILE, "utf8");
    const match = source.match(/window\.PRODUCTS\s*=\s*(\[[\s\S]*\]);?\s*$/);
    return match ? JSON.parse(match[1]) : [];
  } catch (error) {
    console.error("Unable to read legacy products:", error.message);
    return [];
  }
}

function mapDbProduct(row) {
  const images = (row.product_images || [])
    .sort((a, b) => (a.display_order || 0) - (b.display_order || 0))
    .map((item) => item.image_url);
  return {
    id: row.id,
    title: row.name,
    name: row.name,
    description: row.description || "",
    price: Number(row.price),
    image: images[0] || "",
    images,
    isVisible: row.is_visible
  };
}

async function fetchDbProducts({ includeHidden = false } = {}) {
  let query = supabase
    .from("products")
    .select("id,name,description,price,is_visible,created_at,updated_at,product_images(id,image_url,storage_path,display_order)")
    .order("created_at", { ascending: false });
  if (!includeHidden) query = query.eq("is_visible", true);
  const { data, error } = await query;
  if (error) throw error;
  return (data || []).map(mapDbProduct);
}

function safeStorageName(originalName, ext = ".jpg") {
  const base = path.basename(originalName || "image", ext)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60) || "image";
  return `${Date.now()}-${crypto.randomUUID()}-${base}${ext}`;
}

function inspectImage(file) {
  const bytes = file.buffer;
  if (!Buffer.isBuffer(bytes) || bytes.length < 12) return null;
  let format = null;
  if (bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])) &&
      bytes.toString("ascii", 12, 16) === "IHDR") {
    format = { ext: ".png", mime: "image/png" };
  } else if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    format = { ext: ".jpg", mime: "image/jpeg" };
  } else if (bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP") {
    format = { ext: ".webp", mime: "image/webp" };
  }
  return format && format.mime === file.mimetype ? format : null;
}

async function uploadProductFiles(productId, files) {
  if (!files.length) return [];
  // Validate every file before uploading any of them; reject disguised HTML/SVG.
  const formats = files.map(inspectImage);
  if (formats.some(format => !format)) {
    const error = new Error("Upload an actual JPEG, PNG, or WebP image.");
    error.statusCode = 400;
    throw error;
  }

  const { data: existingImages, error: existingError } = await supabase
    .from("product_images")
    .select("display_order")
    .eq("product_id", productId)
    .order("display_order", { ascending: false })
    .limit(1);
  if (existingError) throw existingError;

  const startingOrder = existingImages?.length
    ? Number(existingImages[0].display_order || 0) + 1
    : 0;

  const rows = [];
  const uploadedPaths = [];

  try {
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      const storagePath = `${productId}/${safeStorageName(file.originalname, formats[index].ext)}`;

      const { error: uploadError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .upload(storagePath, file.buffer, {
          contentType: formats[index].mime,
          cacheControl: "3600",
          upsert: false
        });
      if (uploadError) {
        throw new Error(`Photo upload failed for ${file.originalname}: ${uploadError.message}`);
      }

      uploadedPaths.push(storagePath);
      const { data: publicData } = supabase.storage
        .from(STORAGE_BUCKET)
        .getPublicUrl(storagePath);

      if (!publicData?.publicUrl) {
        throw new Error(`Supabase did not return a public URL for ${file.originalname}.`);
      }

      rows.push({
        product_id: productId,
        image_url: publicData.publicUrl,
        storage_path: storagePath,
        display_order: startingOrder + index
      });
    }

    const { error: insertError } = await supabase
      .from("product_images")
      .insert(rows);
    if (insertError) {
      throw new Error(`Photo record could not be saved: ${insertError.message}`);
    }

    return rows;
  } catch (error) {
    if (uploadedPaths.length) {
      const { error: cleanupError } = await supabase.storage
        .from(STORAGE_BUCKET)
        .remove(uploadedPaths);
      if (cleanupError) {
        console.error("Unable to clean up failed photo uploads:", cleanupError.message);
      }
    }
    throw error;
  }
}

function readInquiries() { return inquiryStore.read(); }
function writeInquiries(inquiries) { return inquiryStore.write(inquiries); }

// The old shared admin token and hardcoded passwords were removed.
// All /api/admin requests pass through adminSecurity.protectAdmin.
// Public product catalog. Uses Supabase when configured and falls back to the bundled catalog.
app.get("/api/products", async (_req, res) => {
  res.set("Cache-Control", "no-store");
  try {
    if (!supabase) {
      if (process.env.NODE_ENV === "production" || process.env.RENDER) {
        return res.status(503).json({ error: "Catalog temporarily unavailable." });
      }
      return res.json(loadLegacyProducts());
    }
    return res.json(await fetchDbProducts());
  } catch (error) {
    console.error("Product load failed:", error.message);
    return res.status(503).json({ error: "Catalog temporarily unavailable." });
  }
});

app.get("/api/products/legacy", (_req, res) => {
  res.set("Cache-Control", "no-store");
  return res.json(loadLegacyProducts());
});

app.get("/api/admin/products", async (_req, res) => {
  if (!ensureSupabase(res)) return;
  try {
    return res.json(await fetchDbProducts({ includeHidden: true }));
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "The operation could not be completed." });
  }
});

function productFields(body, editing = false) {
  const result = {};
  if (!editing || body.name !== undefined) {
    if (typeof body.name !== "string" || !body.name.trim() || body.name.trim().length > 150)
      return { error: "Product name must be between 1 and 150 characters." };
    result.name = body.name.trim();
  }
  if (!editing || body.description !== undefined) {
    if (typeof body.description !== "string" && body.description !== undefined)
      return { error: "Product description must be text." };
    const description = (body.description || "").trim();
    if (description.length > 10000) return { error: "Description must not exceed 10,000 characters." };
    result.description = description;
  }
  if (!editing || body.price !== undefined) {
    const value = typeof body.price === "string" ? body.price.trim() : "";
    if (!/^(?:0|[1-9]\d{0,4})(?:\.\d{1,2})?$/.test(value))
      return { error: "Enter a valid price between $0 and $99,999.99." };
    result.price = Number(value);
  }
  if (!editing || body.is_visible !== undefined) {
    if (body.is_visible !== undefined && !["true", "false"].includes(String(body.is_visible)))
      return { error: "Invalid visibility value." };
    result.is_visible = String(body.is_visible) !== "false";
  }
  return { fields: result };
}

function validateProductId(req, res, next) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.id))
    return res.status(400).json({ error: "Invalid product ID." });
  next();
}

app.post("/api/admin/products", upload.array("photos", 8), async (req, res) => {
  if (!ensureSupabase(res)) return;

  const validated = productFields(req.body);
  if (validated.error) return res.status(400).json({ error: validated.error });
  const { name, description, price, is_visible: isVisible } = validated.fields;
  const files = req.files || [];

  if (!files.length) {
    return res.status(400).json({
      error: "Please select at least one JPEG, PNG, or WebP product photo."
    });
  }

  let createdProductId = null;

  try {
    const { data: product, error } = await supabase
      .from("products")
      .insert({ name, description, price, is_visible: isVisible })
      .select()
      .single();

    if (error) throw error;
    createdProductId = product.id;

    await uploadProductFiles(product.id, files);

    const products = await fetchDbProducts({ includeHidden: true });
    const savedProduct = products.find((item) => item.id === product.id);
    if (!savedProduct) throw new Error("The product was saved but could not be reloaded.");

    return res.status(201).json(savedProduct);
  } catch (error) {
    console.error("Product creation failed:", error);

    if (createdProductId) {
      const { error: rollbackError } = await supabase
        .from("products")
        .delete()
        .eq("id", createdProductId);
      if (rollbackError) {
        console.error("Product rollback failed:", rollbackError.message);
      }
    }

    return res.status(500).json({ error: "The product could not be saved." });
  }
});

app.patch("/api/admin/products/:id", validateProductId, upload.array("photos", 8), async (req, res) => {
  if (!ensureSupabase(res)) return;
  const validated = productFields(req.body, true);
  if (validated.error) return res.status(400).json({ error: validated.error });
  const updates = validated.fields;
  try {
    if (Object.keys(updates).length) {
      const { error } = await supabase.from("products").update(updates).eq("id", req.params.id);
      if (error) throw error;
    }
    await uploadProductFiles(req.params.id, req.files || []);
    const products = await fetchDbProducts({ includeHidden: true });
    const product = products.find((item) => item.id === req.params.id);
    if (!product) return res.status(404).json({ error: "Product not found." });
    return res.json(product);
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "The operation could not be completed." });
  }
});

app.delete("/api/admin/products/:id/images", validateProductId, async (req, res) => {
  if (!ensureSupabase(res)) return;
  const imageUrl = String(req.body.imageUrl || "");
  try {
    const { data: image, error: findError } = await supabase
      .from("product_images").select("id,storage_path").eq("product_id", req.params.id).eq("image_url", imageUrl).maybeSingle();
    if (findError) throw findError;
    if (!image) return res.status(404).json({ error: "Image not found." });
    if (image.storage_path) await removeStoredPhotos(supabase.storage, STORAGE_BUCKET, [image.storage_path]);
    const { error } = await supabase.from("product_images").delete().eq("id", image.id);
    if (error) throw error;
    return res.json({ success: true });
  } catch (error) {
    return res.status(500).json({ error: "The operation could not be completed." });
  }
});

app.delete("/api/admin/products/:id", validateProductId, async (req, res) => {
  if (!ensureSupabase(res)) return;
  try {
    const { data: images, error: imageError } = await supabase.from("product_images").select("storage_path").eq("product_id", req.params.id);
    if (imageError) throw imageError;
    const paths = (images || []).map((item) => item.storage_path).filter(Boolean);
    if (paths.length) await removeStoredPhotos(supabase.storage, STORAGE_BUCKET, paths);
    const { error } = await supabase.from("products").delete().eq("id", req.params.id);
    if (error) throw error;
    return res.json({ success: true });
  } catch (error) {
    return res.status(500).json({ error: "The operation could not be completed." });
  }
});

app.post("/api/admin/products/import-legacy", async (_req, res) => {
  if (!ensureSupabase(res)) return;
  try {
    const legacy = loadLegacyProducts().filter((p) => !/test/i.test(p.title || ""));
    const { count, error: countError } = await supabase.from("products").select("id", { count: "exact", head: true });
    if (countError) throw countError;
    if (count > 0) return res.status(409).json({ error: "Supabase already contains products. Import was stopped to prevent duplicates." });
    let imported = 0;
    for (const item of legacy) {
      const { data: product, error } = await supabase.from("products").insert({
        name: item.title,
        description: item.description || "",
        price: Number(item.price) || 0,
        is_visible: true
      }).select().single();
      if (error) throw error;
      if (item.image) {
        const { error: imageError } = await supabase.from("product_images").insert({
          product_id: product.id,
          image_url: item.image,
          storage_path: null,
          display_order: 0
        });
        if (imageError) throw imageError;
      }
      imported += 1;
    }
    return res.json({ success: true, imported });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "The operation could not be completed." });
  }
});

// Public inquiries remain disabled following the earlier spam incident.
// Never leave a write-capable endpoint under a "disabled"-sounding name.
const inquiriesDisabled = (_req, res) => res.status(410).json({
  error: "Online inquiry forms are currently disabled. Please call, email, or use WhatsApp."
});
app.post("/api/inquiries", inquiriesDisabled);
app.post("/api/inquiries-disabled", inquiriesDisabled);

app.post("/api/admin/login", adminSecurity.login);
app.get("/api/admin/session", adminSecurity.session);
app.post("/api/admin/logout", adminSecurity.logout);

app.get("/api/admin/inquiries", (req, res) => {
  const visibleInquiries = readInquiries().filter((item) => item.status !== "completed");
  return res.json(visibleInquiries);
});

app.patch("/api/admin/inquiries/:id", (req, res) => {
  const allowed = {
    new: "New / Nuevo",
    in_progress: "In Progress / En progreso",
    completed: "Completed / Completado"
  };

  const { status } = req.body;

  if (!allowed[status]) {
    return res.status(400).json({ error: "Invalid status." });
  }

  const inquiries = readInquiries();
  const inquiry = inquiries.find((item) => item.id === req.params.id);

  if (!inquiry) {
    return res.status(404).json({ error: "Inquiry not found." });
  }

  inquiry.status = status;
  inquiry.statusLabel = allowed[status];
  inquiry.updatedAt = new Date().toISOString();

  writeInquiries(inquiries);

  return res.json({ success: true, inquiry });
});

app.delete("/api/admin/inquiries/:id", (req, res) => {
  const inquiries = readInquiries();
  const filtered = inquiries.filter((item) => item.id !== req.params.id);

  if (filtered.length === inquiries.length) {
    return res.status(404).json({ error: "Inquiry not found." });
  }

  writeInquiries(filtered);
  return res.json({ success: true });
});


app.get("/admin", (req, res) => {
  res.sendFile(path.join(__dirname, "public", "admin.html"));
});

app.use((error, _req, res, _next) => {
  // Do not log request bodies, uploaded filenames, headers, or secret-bearing errors.
  console.error("Request failed:", error?.name || "Error", error?.code || "", error?.status || "");

  if (error instanceof multer.MulterError) {
    const messages = {
      LIMIT_FILE_SIZE: "Each photo must be 8 MB or smaller.",
      LIMIT_FILE_COUNT: "You can upload no more than 8 photos at one time.",
      LIMIT_UNEXPECTED_FILE: "The photo upload field was not recognized."
    };
    return res.status(400).json({
      error: messages[error.code] || `Photo upload error: ${error.message}`
    });
  }

  if (error.statusCode === 400) return res.status(400).json({ error: error.message });
  if (error.type === "entity.too.large" || error.status === 413) {
    return res.status(413).json({ error: "Request body is too large." });
  }
  return res.status(500).json({ error: "The request could not be completed." });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`Floreria Florentina app running at http://localhost:${PORT}`);
  });
}
module.exports = { app, inspectImage, productFields };

