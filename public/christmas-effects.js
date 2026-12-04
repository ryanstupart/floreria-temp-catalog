/* Florería Florentina — Christmas 2026 seasonal effects.
   No customer/order data is sent by this script. Maintains native catalog and modal. */
(() => {
  'use strict';
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const grid = document.getElementById('productsGrid');
  const search = document.getElementById('christmasProductSearch');
  const clear = document.getElementById('christmasClearSearch');
  const counter = document.getElementById('christmasResultCount');
  const noResults = document.getElementById('christmasNoResults');
  const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const allCards = () => grid ? [...grid.querySelectorAll('.product-card')] : [];

  // Search actual catalog cards only. Preserve product titles, descriptions, prices and click handlers.
  let searchQueued = false;
  function updateCatalog() {
    searchQueued = false;
    const cards = allCards();
    const query = normalize(search ? search.value : '');
    let visible = 0;
    cards.forEach(card => {
      if (!card.dataset.christmasKeyboard) {
        card.dataset.christmasKeyboard = 'true';
        card.tabIndex = 0;
        card.setAttribute('role', 'button');
        const title = card.querySelector('.product-title');
        card.setAttribute('aria-label', (title ? title.textContent : 'Floral arrangement') + ' — View details / Ver detalles');
        card.addEventListener('keydown', event => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            card.click();
          }
        });
      }
      const matches = !query || normalize(card.textContent).includes(query);
      card.hidden = !matches;
      if (matches) visible++;
    });
    if (counter) counter.textContent = !cards.length
      ? ''
      : query ? visible + ' of ' + cards.length + ' arrangements / arreglos'
      : cards.length + ' arrangements / arreglos';
    if (clear) clear.disabled = !query;
    if (noResults) noResults.hidden = !(query && cards.length && visible === 0);
    decorate();
  }
  function scheduleCatalog() {
    if (searchQueued) return;
    searchQueued = true;
    requestAnimationFrame(updateCatalog);
  }
  if (search) search.addEventListener('input', scheduleCatalog);
  if (clear) clear.addEventListener('click', () => {
    if (search) { search.value = ''; search.focus(); }
    scheduleCatalog();
  });
  if (grid && 'MutationObserver' in window) {
    new MutationObserver(scheduleCatalog).observe(grid, { childList: true });
  }
  scheduleCatalog();

  const wishes = [
    ['May your home be filled with laughter, your heart with warmth, and your days with love.',
      'Que tu hogar se llene de risas, tu corazón de calidez y tus días de amor.'],
    ['May this Christmas bring you little moments that become beautiful memories.',
      'Que esta Navidad te regale pequeños momentos que se conviertan en hermosos recuerdos.'],
    ['The best part of the season is sharing it with someone like you.',
      'Lo más bonito de esta temporada es compartirla con alguien como tú.'],
    ['Wishing you a season full of wonder, kindness, and flowers that make you smile.',
      'Te deseo una temporada llena de ilusión, cariño y flores que te hagan sonreír.'],
    ['May you feel loved in every small moment, today and throughout the new year.',
      'Que te sientas querido en cada pequeño momento, hoy y durante el año nuevo.'],
    ['Here’s to warm hugs, thoughtful surprises, and all the love we get to give.',
      'Brindemos por los abrazos, las sorpresas bonitas y todo el amor que podemos compartir.']
  ];
  const english = document.getElementById('christmasWishEnglish');
  const spanish = document.getElementById('christmasWishSpanish');
  const next = document.getElementById('christmasNextWish');
  const copy = document.getElementById('christmasCopyWish');
  const feedback = document.getElementById('christmasWishFeedback');
  const card = document.querySelector('.christmas-wish-card');
  let wishIndex = 0;
  let effectsEnabled = !reducedMotion;

  function sparkle() {
    if (!effectsEnabled || !next || reducedMotion) return;
    for (let i = 0; i < 6; i++) {
      const span = document.createElement('span');
      span.className = 'christmas-wish-petal';
      span.textContent = ['✧', '✦', '❄'][i % 3];
      span.setAttribute('aria-hidden', 'true');
      span.style.setProperty('--spark-x', ((i - 2.5) * 20) + 'px');
      span.style.setProperty('--spark-y', (-37 - Math.abs(i - 2.5) * 18) + 'px');
      next.appendChild(span);
      span.addEventListener('animationend', () => span.remove(), { once: true });
    }
  }
  if (next) next.addEventListener('click', () => {
    wishIndex = (wishIndex + 1) % wishes.length;
    if (english) english.textContent = wishes[wishIndex][0];
    if (spanish) spanish.textContent = wishes[wishIndex][1];
    if (feedback) feedback.textContent = '';
    if (card && effectsEnabled) {
      card.classList.remove('wish-changed');
      void card.offsetWidth;
      card.classList.add('wish-changed');
    }
    sparkle();
  });
  if (copy) copy.addEventListener('click', async () => {
    try {
      if (!navigator.clipboard?.writeText) throw Error('Clipboard unavailable');
      await navigator.clipboard.writeText(wishes[wishIndex].join('\n'));
      if (feedback) feedback.textContent = 'Copied with love / Copiado con cariño ✓';
    } catch (_err) {
      if (feedback) feedback.textContent = 'Please select the message to copy / Seleccione el mensaje para copiar.';
    }
  });

  const revealSelector = [
    '.christmas-custom-inner', '.christmas-wish', '.christmas-catalog .section-title',
    '.christmas-catalog .product-card', '.christmas-about > div',
    '.christmas-contact > div', '.christmas-contact > form'
  ].join(', ');
  const revealObserver = !reducedMotion && 'IntersectionObserver' in window
    ? new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          revealObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.04, rootMargin: '0px 0px 30px 0px' })
    : null;
  function decorate() {
    if (!revealObserver) return;
    document.querySelectorAll(revealSelector).forEach(el => {
      if (el.dataset.christmasRevealed) return;
      el.dataset.christmasRevealed = 'true';
      el.classList.add('christmas-reveal');
      revealObserver.observe(el);
    });
  }
  decorate();

  // Accessibility: motion is off for reduced-motion preference; otherwise the
  // visitor can stop both decorative snow and light animation at any time.
  if (reducedMotion) return;
  const hero = document.querySelector('.christmas-hero');
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'christmas-motion-toggle';
  toggle.setAttribute('aria-pressed', 'true');
  toggle.setAttribute('aria-label', 'Turn decorative snowfall off / Apagar nieve decorativa');
  toggle.textContent = '✧ Snow on / Nieve';
  toggle.addEventListener('click', () => {
    effectsEnabled = !effectsEnabled;
    toggle.setAttribute('aria-pressed', String(effectsEnabled));
    toggle.setAttribute('aria-label', effectsEnabled
      ? 'Turn decorative snowfall off / Apagar nieve decorativa'
      : 'Turn decorative snowfall on / Encender nieve decorativa');
    toggle.textContent = effectsEnabled ? '✧ Snow on / Nieve' : '✧ Snow off / Sin nieve';
    document.body.classList.toggle('christmas-quiet', !effectsEnabled);
    if (!effectsEnabled) document.querySelectorAll('.christmas-snowflake, .christmas-wish-petal').forEach(el => el.remove());
  });
  document.body.appendChild(toggle);
  const snowLayer = hero?.querySelector('.christmas-hero-snow');
  if (snowLayer) {
    // A small batch appears immediately. Previously the first flake did not
    // appear for 2.2s and only nine could exist, making snow nearly invisible.
    const MAX_FLAKES = 42;
    function addFlake(startWithinScene = false) {
      if (!effectsEnabled || document.hidden || snowLayer.childElementCount >= MAX_FLAKES) return;
      const flake = document.createElement('span');
      const roll = Math.random();
      const kind = roll < .18 ? 'star' : roll < .44 ? 'crystal' : 'dot';
      flake.className = 'christmas-snowflake christmas-snowflake--' + kind;
      flake.setAttribute('aria-hidden', 'true');
      flake.textContent = kind === 'star' ? '✧' : kind === 'crystal' ? '❄' : '';
      const duration = 13 + Math.random() * 9;
      const heroHeight = Math.max(hero.clientHeight, 500);
      flake.style.left = (Math.random() * 96 + 2) + '%';
      flake.style.setProperty('--snow-size',
        (kind === 'dot' ? 3 + Math.random() * 5 : 12 + Math.random() * 10) + 'px');
      flake.style.setProperty('--snow-drift', (Math.random() * 190 - 95) + 'px');
      flake.style.setProperty('--snow-length', (heroHeight + 70) + 'px');
      flake.style.setProperty('--snow-duration', duration + 's');
      if (startWithinScene) flake.style.animationDelay = '-' + (Math.random() * duration * .86).toFixed(2) + 's';
      snowLayer.appendChild(flake);
      flake.addEventListener('animationend', () => flake.remove(), { once: true });
    }

    function seedSnow() {
      if (!effectsEnabled) return;
      for (let i = 0; i < 32; i++) addFlake(true);
    }
    seedSnow();
    setInterval(() => {
      if (!effectsEnabled || document.hidden) return;
      // Replenish gradually; keep the snow delicate, visible and bounded.
      addFlake(false);
      if (snowLayer.childElementCount < 25) addFlake(true);
    }, 650);
    toggle.addEventListener('click', () => {
      if (effectsEnabled) seedSnow();
    });
  }
  const progress = document.createElement('div');
  progress.className = 'christmas-scroll-progress';
  progress.setAttribute('aria-hidden', 'true');
  document.body.appendChild(progress);
  let scrollQueued = false;
  function updateProgress() {
    scrollQueued = false;
    const max = document.documentElement.scrollHeight - window.innerHeight;
    progress.style.transform = 'scaleX(' + (max > 0 ? window.scrollY / max : 0) + ')';
  }
  window.addEventListener('scroll', () => {
    if (scrollQueued) return;
    scrollQueued = true;
    requestAnimationFrame(updateProgress);
  }, { passive: true });
  window.addEventListener('resize', updateProgress, { passive: true });
  updateProgress();
})();
