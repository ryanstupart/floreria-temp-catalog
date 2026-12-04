/* Florería Florentina Christmas storefront smoke checks — no customer submissions. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

(async()=>{
  fs.mkdirSync(path.resolve('artifacts'),{recursive:true});
  const browser=await chromium.launch({headless:true,args:['--no-sandbox']});
  try{
    const page=await browser.newPage({viewport:{width:1440,height:900},deviceScaleFactor:1});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const response=await page.goto('http://127.0.0.1:3000/',{waitUntil:'domcontentloaded',timeout:30000});
    assert.equal(response.status(),200);
    await page.locator('.product-card').first().waitFor({timeout:40000});
    assert.match(await page.locator('.christmas-hero h1').innerText(),/season to\s+feel loved/i);
    assert.equal(await page.locator('.christmas-postcard').count(),1);
    assert.ok(await page.locator('.christmas-botanical svg').count()===0); // botanical itself is SVG
    assert.equal(await page.locator('script[src="/christmas-effects.js"]').count(),1);
    assert.equal(await page.locator('link[href="/christmas-2026.css"]').count(),1);
    assert.equal(await page.locator('a[href="/bouquet-builder.html"]').count(),0,'Boutique builder must be shelved from navigation');
    assert.equal(await page.getByText('The Thanksgiving Floral Collection').count(),0);
    assert.ok(await page.locator('.product-card').count()>0,'Real product catalog should populate');
    // Snow must be visible straight away, not only after a long timeout.
    const snow=page.locator('.christmas-hero-snow .christmas-snowflake');
    assert.ok(await snow.count()>=25,'At least 25 initial snowflakes should be seeded');
    await page.waitForTimeout(950);
    const activeFlakes=await page.locator('.christmas-hero-snow').evaluate(layer=>
      [...layer.children].filter(el=>parseFloat(getComputedStyle(el).opacity)>.25).length
    );
    assert.ok(activeFlakes>=12,'Snow should actually be visibly falling: '+activeFlakes);
    await page.screenshot({path:'artifacts/christmas-desktop-hero.png',animations:'allow',fullPage:false});
    await page.locator('.christmas-motion-toggle').click();
    assert.equal(await snow.count(),0,'Turning snowfall off removes all active flakes');
    assert.equal(await page.locator('.christmas-motion-toggle').getAttribute('aria-pressed'),'false');
    await page.locator('.christmas-motion-toggle').click();
    assert.ok(await snow.count()>=25,'Turning snowfall back on reseeds the snow scene');
    assert.equal(await page.locator('.christmas-motion-toggle').getAttribute('aria-pressed'),'true');


    // User interactions: bilingual Christmas wish, copy, search, details modal.
    const firstWish=await page.locator('#christmasWishEnglish').innerText();
    await page.locator('#christmasNextWish').click();
    assert.notEqual(await page.locator('#christmasWishEnglish').innerText(),firstWish);
    assert.match(await page.locator('#christmasWishSpanish').innerText(),/Navidad/);
    const originalCount=await page.locator('.product-card').count();
    const title=await page.locator('.product-card .product-title').first().innerText();
    const searchTerm=(title.match(/[a-zA-ZÀ-ÿ]{4,}/)||[])[0]||title;
    await page.locator('#christmasProductSearch').fill(searchTerm);
    assert.ok(await page.locator('.product-card:visible').count()>0);
    assert.ok(await page.locator('.product-card:visible').count()<=originalCount);
    await page.locator('#christmasProductSearch').fill('ZZZnothingmatch123XYZ');
    await page.waitForFunction(() => [...document.querySelectorAll('.product-card')].every(el => el.hidden));
    assert.equal(await page.locator('.product-card:visible').count(),0);
    assert.equal(await page.locator('#christmasNoResults').isVisible(),true);
    await page.locator('#christmasClearSearch').click();
    await page.waitForFunction(() => [...document.querySelectorAll('.product-card')].every(el => !el.hidden));
    assert.equal(await page.locator('#christmasProductSearch').inputValue(),'');
    assert.equal(await page.locator('.product-card:visible').count(),originalCount);
    const firstPrice=await page.locator('.product-card .product-price').first().innerText();
    await page.locator('.product-card').first().click();
    assert.equal(await page.locator('#productModal').evaluate(el=>el.classList.contains('show')),true);
    assert.equal((await page.locator('#modalBody .product-price').first().innerText()).trim(),firstPrice.trim());
    assert.equal(await page.locator('#modalBody a[href^="mailto:"]').count(),1);
    await page.locator('#closeModal').click();
    assert.equal(await page.locator('#productModal').evaluate(el=>el.classList.contains('show')),false);
    assert.equal(await page.locator('#contactForm').count(),1);
    assert.equal(errors.length,0,'Desktop browser errors: '+errors.join('|'));

    async function jump(target,offset=0,p=page){
      await p.evaluate(({target,offset})=>{
        const element=document.querySelector(target);
        if(!element)throw Error('Missing screenshot target: '+target);
        window.scrollTo({top:element.getBoundingClientRect().top+window.scrollY+offset-82,behavior:'instant'});
      },{target,offset});
      await p.waitForTimeout(450);
    }
    await jump('#holidayWish');
    await page.screenshot({path:'artifacts/christmas-holiday-wishes.png',animations:'disabled',fullPage:false});
    await jump('#catalog',330);
    await page.screenshot({path:'artifacts/christmas-desktop-catalog.png',animations:'disabled',fullPage:false});
    console.log('PASS desktop: Christmas design, unchanged catalog prices, search, wishes, modal and contact form');

    // Mobile
    const mobile=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:1});
    const mobileErrors=[];
    mobile.on('pageerror',e=>mobileErrors.push(e.message));
    await mobile.goto('http://127.0.0.1:3000/',{waitUntil:'domcontentloaded',timeout:30000});
    await mobile.locator('.product-card').first().waitFor({timeout:40000});
    assert.ok(await mobile.locator('.christmas-hero-snow .christmas-snowflake').count()>=25,
      'Mobile should also show snowfall immediately');
    await mobile.screenshot({path:'artifacts/christmas-mobile-hero.png',animations:'allow',fullPage:false});
    const dimensions=await mobile.evaluate(()=>({width:document.documentElement.scrollWidth,viewport:window.innerWidth}));
    assert.ok(dimensions.width<=dimensions.viewport+3,'Horizontal mobile overflow '+JSON.stringify(dimensions));
    await mobile.locator('#christmasProductSearch').fill('flower');
    await mobile.locator('#christmasClearSearch').click();
    await mobile.waitForFunction(() => [...document.querySelectorAll('.product-card')].every(el => !el.hidden));
    assert.equal(await mobile.locator('.product-card:visible').count(),await mobile.locator('.product-card').count());
    await jump('#catalog',380,mobile);
    await mobile.screenshot({path:'artifacts/christmas-mobile-catalog.png',animations:'disabled',fullPage:false});
    assert.equal(mobileErrors.length,0,'Mobile browser errors: '+mobileErrors.join('|'));
    console.log('PASS mobile: no horizontal overflow, responsive floral catalog, search and graceful layout');

    // Reduced-motion preference
    const reduced=await browser.newPage({viewport:{width:820,height:760},reducedMotion:'reduce'});
    await reduced.goto('http://127.0.0.1:3000/',{waitUntil:'domcontentloaded',timeout:30000});
    await reduced.locator('.product-card').first().waitFor({timeout:40000});
    assert.equal(await reduced.locator('.christmas-motion-toggle').count(),0);
    assert.equal(await reduced.locator('.christmas-snowflake').count(),0);
    assert.equal(await reduced.locator('.christmas-hero-snow').evaluate(el=>getComputedStyle(el).display),'none');
    await reduced.locator('#christmasNextWish').click();
    assert.match(await reduced.locator('#christmasWishEnglish').innerText(),/Christmas/);
    console.log('PASS reduced motion: no ambient effects, accessible messaging and intact catalog');
    await page.close();await mobile.close();await reduced.close();
  } finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
