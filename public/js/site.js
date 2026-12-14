/* Casa de Maria — site público */
(() => {
  'use strict';

  const $ = (s, el = document) => el.querySelector(s);
  const $$ = (s, el = document) => [...el.querySelectorAll(s)];
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const brl = (n) => n == null ? '—' : n.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
  const fmtShort = (iso) => iso ? new Date(iso + 'T12:00:00Z').toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', timeZone: 'UTC' }).replace('.', '') : '—';
  const fmtLong = (iso) => new Date(iso + 'T12:00:00Z').toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: 'long', year: 'numeric', timeZone: 'UTC' });

  // ---- datas (UTC, formato ISO)
  const D = {
    add(iso, n) { const d = new Date(iso + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); },
    diff(a, b) { return Math.round((new Date(b + 'T00:00:00Z') - new Date(a + 'T00:00:00Z')) / 864e5); },
    ym(y, m) { return new Date(Date.UTC(y, m, 1)); },
  };

  async function api(url, body) {
    const opt = body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {};
    const res = await fetch(url, opt);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { const e = new Error(data.error || 'Não foi possível concluir. Tente novamente.'); e.data = data; e.status = res.status; throw e; }
    return data;
  }

  const CATEGORIES = [
    ['externa', 'Fachada e área externa'], ['lazer', 'Piscina e lazer'], ['sala', 'Salas'], ['cozinha', 'Cozinha'],
    ['quartos', 'Quartos'], ['banheiros', 'Banheiros'], ['varanda', 'Varandas e vistas'], ['outros', 'Outros espaços'],
  ];

  const ICONS = {
    kitchen: '<path d="M6 3v8a3 3 0 006 0V3M9 3v18M17 3c-1.7 0-3 2-3 5s1.3 4 3 4v9"/>',
    airConditioning: '<path d="M12 3v18M5 7l14 10M19 7L5 17"/>',
    leisure: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
    bbq: '<path d="M4 10h16a8 8 0 01-16 0zM8 18l-2 4M16 18l2 4M9 6c0-1 1-1 1-2M13 6c0-1 1-1 1-2"/>',
    pool: '<path d="M2 18c2 0 2-1.5 4-1.5S8 18 10 18s2-1.5 4-1.5 2 1.5 4 1.5 2-1.5 4-1.5M8 15V5a2 2 0 014 0M16 15V5a2 2 0 00-4 0M8 9h8"/>',
    parking: '<rect x="4" y="3" width="16" height="18" rx="3"/><path d="M10 17V7h3a3 3 0 010 6h-3"/>',
    wifi: '<path d="M2 9a15 15 0 0120 0M5.5 12.5a10 10 0 0113 0M9 16a5 5 0 016 0"/><circle cx="12" cy="19.5" r=".8"/>',
    linens: '<path d="M3 18V8a2 2 0 012-2h14a2 2 0 012 2v10M3 14h18M3 18h18M7 10h4"/>',
    appliances: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M5 10h14M9 6h.01M9 14v3"/>',
  };
  const AMENITY_LABEL = {
    kitchen: 'Cozinha', airConditioning: 'Ar-condicionado', leisure: 'Áreas de lazer', bbq: 'Churrasqueira', pool: 'Piscina',
    parking: 'Garagem', wifi: 'Wi-Fi', linens: 'Roupas de cama e banho', appliances: 'Utensílios e eletrodomésticos',
  };

  let SITE = null;
  const state = { checkIn: null, checkOut: null, guests: 2, hover: null, unavailable: new Set(), today: null, monthOffset: 0, quote: null };

  // ======================================================================== INÍCIO
  init().catch((e) => { console.error(e); });

  async function init() {
    setupChrome();
    SITE = await api('/api/public/site');
    state.today = SITE.today;
    renderTexts();
    renderGallery();
    renderDetails();
    renderLocation();
    renderFaq();
    setupContact();
    setupSearch();
    setupCalendar();
    setupRequest();
    setupReveal();
  }

  // ------------------------------------------------------------------------ topo / menu
  function setupChrome() {
    const bar = $('#topbar');
    const onScroll = () => bar.classList.toggle('is-solid', window.scrollY > window.innerHeight * 0.6);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    const btn = $('#menuBtn'); const nav = $('#nav');
    const close = () => { nav.classList.remove('is-open'); bar.classList.remove('menu-open'); btn.setAttribute('aria-expanded', 'false'); document.body.style.overflow = ''; };
    btn.addEventListener('click', () => {
      const open = !nav.classList.contains('is-open');
      nav.classList.toggle('is-open', open); bar.classList.toggle('menu-open', open);
      btn.setAttribute('aria-expanded', String(open)); document.body.style.overflow = open ? 'hidden' : '';
    });
    $$('a', nav).forEach((a) => a.addEventListener('click', close));
    $('#year').textContent = new Date().getFullYear();
  }

  function setupReveal() {
    const io = new IntersectionObserver((entries) => entries.forEach((e) => {
      if (e.isIntersecting) { e.target.classList.add('is-visible'); io.unobserve(e.target); }
    }), { threshold: 0.12 });
    $$('.reveal').forEach((el) => io.observe(el));
  }

  // ------------------------------------------------------------------------ textos
  function renderTexts() {
    const p = SITE.property;
    const name = p.name || 'Casa de Maria';
    // A primeira parte do nome ("Casa de", "Lar"...) aparece em itálico, separada do resto
    const m = name.match(/^(Casa d[aeo]s?|Lar|Sítio|Chácara|Recanto)\s+(.+)$/i);
    $$('[data-bind="name"]').forEach((el) => {
      el.textContent = el.closest('.brand') && m ? m[2] : name;
      const small = el.closest('.brand') && el.closest('.brand').querySelector('.brand__small');
      if (small) { small.hidden = !m; if (m) small.textContent = m[1]; }
    });
    $('.hero__lar').hidden = !m;
    if (m) $('.hero__lar').textContent = m[1];
    $('[data-bind="nameRest"]').textContent = m ? m[2] : name;
    $('[data-bind="tagline"]').textContent = p.tagline || '';
    $('[data-bind="intro"]').textContent = p.intro || '';
    $('[data-bind="description"]').textContent = p.description || '';
    document.title = `${name} · Temporada no campo`;

    const loc = [p.city, p.state].filter(Boolean).join(' · ');
    if (loc) { $('#heroLocation').textContent = loc; $('#heroLocation').hidden = false; }
    $('#footerLoc').textContent = [p.region, [p.city, p.state].filter(Boolean).join(' — ')].filter(Boolean).join(', ');

    const hero = SITE.photos.find((ph) => ph.is_hero);
    if (hero && hero.file !== $('#heroImg').getAttribute('src')) { $('#heroImg').src = hero.file; $('#heroImg').alt = hero.caption; }

    $('#highlights').innerHTML = (p.highlights || []).map((h) => `<li class="reveal"><h3>${esc(h.title)}</h3><p>${esc(h.text)}</p></li>`).join('');

    const max = (p.facts && p.facts.maxGuests) || 20;
    state.guests = Math.min(2, max);
    $('#searchGuests').innerHTML = Array.from({ length: max }, (_, i) => `<option value="${i + 1}"${i + 1 === state.guests ? ' selected' : ''}>${i + 1} hóspede${i ? 's' : ''}</option>`).join('');
  }

  // ------------------------------------------------------------------------ galeria + lightbox
  let lbList = []; let lbIndex = 0;
  function renderGallery() {
    const photos = SITE.photos;
    const present = CATEGORIES.filter(([k]) => photos.some((p) => p.category === k));
    const tabs = [['all', 'Todos', photos.length], ...present.map(([k, l]) => [k, l, photos.filter((p) => p.category === k).length])];
    $('#galleryTabs').innerHTML = tabs.map(([k, l, n], i) =>
      `<button class="tab" role="tab" data-cat="${k}" aria-selected="${i === 0}">${esc(l)}<small>${n}</small></button>`).join('');
    const show = (cat) => {
      lbList = cat === 'all' ? photos : photos.filter((p) => p.category === cat);
      $('#galleryGrid').innerHTML = lbList.map((p, i) => `
        <button class="shot is-in" data-i="${i}" style="animation-delay:${Math.min(i, 10) * 40}ms" aria-label="Ampliar: ${esc(p.caption)}">
          <img src="${esc(p.file)}" alt="${esc(p.caption)}" loading="lazy" decoding="async">
          <figcaption>${esc(p.caption)}</figcaption>
        </button>`).join('');
    };
    show('all');
    $('#galleryTabs').addEventListener('click', (e) => {
      const b = e.target.closest('.tab'); if (!b) return;
      $$('.tab').forEach((t) => t.setAttribute('aria-selected', String(t === b)));
      show(b.dataset.cat);
    });
    $('#galleryGrid').addEventListener('click', (e) => { const s = e.target.closest('.shot'); if (s) openLightbox(Number(s.dataset.i)); });

    const lb = $('#lightbox');
    $('#lbClose').addEventListener('click', closeLightbox);
    $('#lbPrev').addEventListener('click', () => stepLightbox(-1));
    $('#lbNext').addEventListener('click', () => stepLightbox(1));
    lb.addEventListener('click', (e) => { if (e.target === lb || e.target.classList.contains('lightbox__figure')) closeLightbox(); });
    document.addEventListener('keydown', (e) => {
      if (lb.hidden) return;
      if (e.key === 'Escape') closeLightbox();
      if (e.key === 'ArrowLeft') stepLightbox(-1);
      if (e.key === 'ArrowRight') stepLightbox(1);
    });
    let x0 = null;
    lb.addEventListener('touchstart', (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    lb.addEventListener('touchend', (e) => {
      if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null;
      if (Math.abs(dx) > 50) stepLightbox(dx < 0 ? 1 : -1);
    });
  }
  let lbReturn = null;
  function openLightbox(i) { lbReturn = document.activeElement; lbIndex = i; paintLightbox(); $('#lightbox').hidden = false; document.body.style.overflow = 'hidden'; $('#lbClose').focus(); }
  function closeLightbox() { $('#lightbox').hidden = true; document.body.style.overflow = ''; if (lbReturn) lbReturn.focus(); }
  function stepLightbox(d) { lbIndex = (lbIndex + d + lbList.length) % lbList.length; paintLightbox(); }
  function paintLightbox() {
    const p = lbList[lbIndex];
    $('#lbImg').src = p.file; $('#lbImg').alt = p.caption;
    $('#lbCaption').textContent = p.caption; $('#lbCount').textContent = `${lbIndex + 1} / ${lbList.length}`;
    const next = lbList[(lbIndex + 1) % lbList.length]; if (next) new Image().src = next.file;
  }

  // ------------------------------------------------------------------------ detalhes
  function renderDetails() {
    const p = SITE.property; const f = p.facts || {};
    const facts = [
      ['Hóspedes', f.maxGuests, f.maxGuests ? 'capacidade máxima' : ''],
      ['Quartos', f.bedrooms, ''],
      ['Camas', f.beds ? '' : null, f.beds],
      ['Banheiros', f.bathrooms, ''],
      ['Vagas', f.parkingSpots, f.parkingSpots != null ? 'na garagem' : ''],
    ].filter(([, v, s]) => v != null && v !== '' || s);
    $('#facts').innerHTML = facts.map(([l, v, s]) => `<div><dt>${l}</dt><dd>${v != null && v !== '' ? esc(v) : ''}${s ? `<small>${esc(s)}</small>` : ''}</dd></div>`).join('');
    $('#facts').hidden = facts.length === 0;

    const am = Object.entries(p.amenities || {}).filter(([, v]) => v);
    $('#amenities').innerHTML = am.map(([k, v]) => `<li><svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[k] || ''}</svg><div><strong>${AMENITY_LABEL[k] || k}</strong><span>${esc(v)}</span></div></li>`).join('');
    $('#amenitiesPanel').hidden = am.length === 0;

    const times = [['Check-in', p.checkInTime], ['Check-out', p.checkOutTime]].filter(([, v]) => v);
    $('#times').innerHTML = times.map(([l, v]) => `<div><span>${l}</span><strong>${esc(v)}</strong></div>`).join('');
    $('#times').hidden = !times.length;
    $('#rules').innerHTML = (p.rules || []).map((r) => `<li>${esc(r)}</li>`).join('');
    const pol = [['Animais de estimação', p.petsPolicy], ['Festas e eventos', p.partiesPolicy]].filter(([, v]) => v);
    $('#policies').innerHTML = pol.map(([l, v]) => `<div><strong>${l}:</strong> ${esc(v)}</div>`).join('');
    const hasRules = times.length || (p.rules || []).length || pol.length;
    $('#rulesPanel').hidden = !hasRules;
    $('.details__grid').hidden = !am.length && !hasRules;
    $('#detailsEmpty').hidden = facts.length || am.length || hasRules;
  }

  // ------------------------------------------------------------------------ localização
  function renderLocation() {
    const p = SITE.property;
    const hasMap = p.map && p.map.lat != null && p.map.lng != null;
    const has = p.city || p.region || hasMap || (p.nearby || []).length;
    $('#localizacao').hidden = !has;
    $$('[data-section-link="localizacao"]').forEach((a) => { a.hidden = !has; });
    if (!has) return;
    $('#locTitle').innerHTML = p.city ? `${esc(p.city)}${p.state ? `, <em>${esc(p.state)}</em>` : ''}` : 'Onde fica';
    $('#locRegion').textContent = p.region || '';
    $('#nearby').innerHTML = (p.nearby || []).map((n) => `<li><span>${esc(n.name)}</span><span>${esc(n.distance)}</span></li>`).join('');
    if (hasMap) {
      // Mostra apenas uma área ampla ao redor do ponto aproximado, sem marcador exato.
      const span = 0.6 / Math.pow(2, (p.map.zoom || 13) - 10);
      const bbox = [p.map.lng - span, p.map.lat - span * 0.8, p.map.lng + span, p.map.lat + span * 0.8].map((n) => n.toFixed(4)).join(',');
      $('#mapFrame').src = `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik`;
      $('#mapBox').hidden = false;
    }
  }

  // ------------------------------------------------------------------------ FAQ e contato
  function renderFaq() {
    $('#faqList').innerHTML = (SITE.property.faq || []).map((q) => `<details><summary>${esc(q.q)}</summary><p>${esc(q.a)}</p></details>`).join('');
  }

  function waLink(text) {
    const n = (SITE.property.contact && SITE.property.contact.whatsapp || '').replace(/\D/g, '');
    return n ? `https://wa.me/${n}?text=${encodeURIComponent(text || '')}` : null;
  }

  function setupContact() {
    const c = SITE.property.contact || {};
    const link = waLink(SITE.property.whatsappMessage);
    if (link) { $('#waFloat').href = link; $('#waFloat').hidden = false; }
    const parts = [];
    if (link) parts.push(`<a href="${esc(link)}" target="_blank" rel="noopener">WhatsApp: ${esc(c.whatsapp)}</a>`);
    if (c.email) parts.push(`<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>`);
    $('#footerContact').innerHTML = parts.join('');
    if (parts.length) {
      $('#privContact').innerHTML = `pelo ${parts.join(' ou ')}`.replace(/<a /g, '<a class="link-btn" ');
      $('#faqContact').innerHTML = `Se a sua pergunta não estiver aqui, ${link ? `<a class="link-btn" href="${esc(link)}" target="_blank" rel="noopener">chame no WhatsApp</a>` : `escreva para <a class="link-btn" href="mailto:${esc(c.email)}">${esc(c.email)}</a>`}.`;
    }
    $('#privacyOpen').addEventListener('click', () => openModal('#privacyModal'));
    document.addEventListener('click', (e) => { if (e.target.closest('[data-privacy]')) openModal('#privacyModal'); });
  }

  // ------------------------------------------------------------------------ busca do topo
  function setupSearch() {
    const form = $('#searchForm');
    form.checkIn.min = state.today;
    form.checkIn.addEventListener('change', () => {
      form.checkOut.min = form.checkIn.value ? D.add(form.checkIn.value, 1) : state.today;
      if (form.checkOut.value && form.checkOut.value <= form.checkIn.value) form.checkOut.value = '';
      if (form.checkIn.value && !form.checkOut.value && form.checkOut.showPicker) { try { form.checkOut.showPicker(); } catch { /* opcional */ } }
    });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      state.guests = Number(form.guests.value) || 1;
      const a = form.checkIn.value; const b = form.checkOut.value;
      if (a && b && b > a && a >= state.today) {
        state.checkIn = a; state.checkOut = b;
        // leva o calendário até o mês da entrada
        const t = new Date(state.today + 'T00:00:00Z'); const c = new Date(a + 'T00:00:00Z');
        state.monthOffset = Math.max(0, (c.getUTCFullYear() - t.getUTCFullYear()) * 12 + c.getUTCMonth() - t.getUTCMonth());
      }
      paintGuests(); renderCalendar(); updateQuote();
      $('#disponibilidade').scrollIntoView({ behavior: 'smooth' });
    });
  }

  // ------------------------------------------------------------------------ calendário
  const MAX_MONTHS = 18;
  async function setupCalendar() {
    $('#calPrev').addEventListener('click', () => { state.monthOffset = Math.max(0, state.monthOffset - 1); renderCalendar(); });
    $('#calNext').addEventListener('click', () => { state.monthOffset = Math.min(MAX_MONTHS - 1, state.monthOffset + 1); renderCalendar(); });
    $('#calClear').addEventListener('click', () => { state.checkIn = state.checkOut = null; renderCalendar(); updateQuote(); });
    $('#calMonths').addEventListener('click', (e) => { const b = e.target.closest('.day'); if (b && !b.disabled) pick(b.dataset.d); });
    $('#calMonths').addEventListener('mouseover', (e) => {
      const b = e.target.closest('.day');
      if (state.checkIn && !state.checkOut && b && !b.disabled && b.dataset.d !== state.hover) { state.hover = b.dataset.d; renderCalendar(); }
    });
    $('#gMinus').addEventListener('click', () => { state.guests = Math.max(1, state.guests - 1); paintGuests(); updateQuote(); });
    $('#gPlus').addEventListener('click', () => { state.guests = Math.min(maxGuests(), state.guests + 1); paintGuests(); updateQuote(); });
    paintGuests();
    await loadAvailability();
  }
  const maxGuests = () => (SITE.property.facts && SITE.property.facts.maxGuests) || 20;
  function paintGuests() {
    $('#gCount').textContent = state.guests;
    $('#gMinus').disabled = state.guests <= 1;
    $('#gPlus').disabled = state.guests >= maxGuests();
    $('#searchGuests').value = String(state.guests);
  }

  async function loadAvailability() {
    const to = D.add(state.today, 31 * (MAX_MONTHS + 1));
    try {
      const r = await api(`/api/public/availability?from=${state.today}&to=${to}`);
      state.unavailable = new Set(r.unavailable);
    } catch { /* mantém o calendário utilizável mesmo sem a lista */ }
    renderCalendar();
  }

  // Pode fazer check-out em "d"? Todas as noites entre a entrada e d-1 precisam estar livres.
  function rangeFree(a, b) {
    for (let d = a; d < b; d = D.add(d, 1)) if (state.unavailable.has(d)) return false;
    return true;
  }

  function pick(d) {
    if (!state.checkIn || state.checkOut || d <= state.checkIn) {
      if (state.unavailable.has(d)) return;
      state.checkIn = d; state.checkOut = null; state.hover = null;
    } else if (rangeFree(state.checkIn, d)) {
      state.checkOut = d; state.hover = null;
    } else {
      if (state.unavailable.has(d)) return;
      state.checkIn = d; state.checkOut = null;
    }
    renderCalendar(); updateQuote();
  }

  function renderCalendar() {
    const wide = window.matchMedia('(min-width: 901px)').matches;
    const t = new Date(state.today + 'T00:00:00Z');
    const months = [0, 1].map((i) => D.ym(t.getUTCFullYear(), t.getUTCMonth() + state.monthOffset + i));
    const selectingOut = state.checkIn && !state.checkOut;
    const end = state.checkOut || (selectingOut && state.hover > state.checkIn && rangeFree(state.checkIn, state.hover) ? state.hover : null);

    $('#calMonths').innerHTML = months.map((m) => {
      const y = m.getUTCFullYear(); const mo = m.getUTCMonth();
      const t0 = m.toLocaleDateString('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
      const title = t0.charAt(0).toUpperCase() + t0.slice(1);
      const first = new Date(Date.UTC(y, mo, 1)).getUTCDay();
      const days = new Date(Date.UTC(y, mo + 1, 0)).getUTCDate();
      let cells = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S'].map((x) => `<span class="month__dow">${x}</span>`).join('');
      for (let i = 0; i < first; i++) cells += '<span class="day day--empty"></span>';
      for (let n = 1; n <= days; n++) {
        const d = `${y}-${String(mo + 1).padStart(2, '0')}-${String(n).padStart(2, '0')}`;
        const cls = ['day'];
        const past = d < state.today;
        const busy = state.unavailable.has(d);
        let disabled = past;
        if (past) cls.push('day--past');
        else if (selectingOut && d > state.checkIn) {
          if (!rangeFree(state.checkIn, d)) { disabled = true; if (busy) cls.push('day--busy'); }
          else if (busy) cls.push('day--checkout-only');
        } else if (busy) { cls.push('day--busy'); disabled = true; }
        if (d === state.today) cls.push('day--today');
        if (d === state.checkIn) { cls.push('day--start'); if (end) cls.push('day--has-end'); }
        if (end && d === end) cls.push('day--end');
        if (state.checkIn && end && d > state.checkIn && d < end) cls.push('day--range');
        const label = `${fmtLong(d)}${busy && !past ? ', indisponível' : ''}`;
        cells += `<button class="${cls.join(' ')}" data-d="${d}" ${disabled ? 'disabled' : ''} aria-label="${label}" aria-pressed="${d === state.checkIn || d === state.checkOut}">${n}</button>`;
      }
      return `<div class="month"><h3 class="month__title">${title}</h3><div class="month__grid">${cells}</div></div>`;
    }).join('');

    $('#calPrev').disabled = state.monthOffset === 0;
    $('#calNext').disabled = state.monthOffset >= MAX_MONTHS - (wide ? 2 : 1);
    $('#qIn').textContent = fmtShort(state.checkIn);
    $('#qOut').textContent = fmtShort(state.checkOut);
  }
  window.addEventListener('resize', debounce(() => renderCalendar(), 150));

  // ------------------------------------------------------------------------ simulação
  let quoteSeq = 0;
  async function updateQuote() {
    const body = $('#quoteBody'); const btn = $('#requestBtn');
    btn.disabled = true; state.quote = null;
    if (!state.checkIn || !state.checkOut) {
      body.innerHTML = `<p class="quote__hint">${state.checkIn ? 'Agora escolha o dia de saída.' : 'Selecione as datas no calendário para ver a simulação de valores.'}</p>`;
      return;
    }
    const seq = ++quoteSeq;
    body.style.opacity = .5;
    let q;
    try { q = await api('/api/public/quote', { checkIn: state.checkIn, checkOut: state.checkOut, guests: state.guests }); }
    catch (e) { q = { ok: false, errors: [e.message] }; }
    if (seq !== quoteSeq) return;
    body.style.opacity = 1;
    state.quote = q;

    const nights = D.diff(state.checkIn, state.checkOut);
    let html = '';
    if (q.available === false) html += '<span class="quote__status quote__status--no">Período indisponível</span>';
    else if (q.available) html += `<span class="quote__status quote__status--ok">Disponível · ${nights} noite${nights > 1 ? 's' : ''}</span>`;

    if (q.priced) {
      html += '<ul class="quote__lines">';
      for (const l of q.lines) html += `<li><span>${esc(l.label)} · ${brl(l.rate)} × ${l.nights}</span><span>${brl(l.subtotal)}</span></li>`;
      for (const f of q.fees) html += `<li><span>${esc(f.label)}</span><span>${brl(f.amount)}</span></li>`;
      if (q.discount) html += `<li class="is-discount"><span>${esc(q.discount.label)}</span><span>− ${brl(q.discount.amount)}</span></li>`;
      html += '</ul>';
      html += `<div class="quote__total"><span>Total estimado<br><small>média de ${brl(q.averageNightly)} por noite</small></span><strong>${brl(q.total)}</strong></div>`;
    }
    if (q.errors && q.errors.length && q.available !== false) {
      html += `<p class="quote__msg">${esc(q.errors[0])}</p>`;
    } else if (q.available === false) {
      html += '<p class="quote__msg">Algumas noites desse período já estão ocupadas. Escolha outras datas no calendário.</p>';
    }
    body.innerHTML = html;
    btn.disabled = !(q.available === true && (q.ok || q.priced === false));
  }

  // ------------------------------------------------------------------------ solicitação
  function setupRequest() {
    $('#requestBtn').addEventListener('click', () => {
      const q = state.quote; if (!q) return;
      const nights = D.diff(state.checkIn, state.checkOut);
      $('#reqSummary').innerHTML = `
        <div><span>Entrada</span><strong>${fmtShort(state.checkIn)}</strong></div>
        <div><span>Saída</span><strong>${fmtShort(state.checkOut)}</strong></div>
        <div><span>${nights} noite${nights > 1 ? 's' : ''} · ${state.guests} hósp.</span><strong>${q.priced ? brl(q.total) : 'A combinar'}</strong></div>`;
      $('#reqFormView').hidden = false; $('#reqDoneView').hidden = true; $('#reqError').hidden = true;
      openModal('#requestModal');
      setTimeout(() => $('#reqForm').name.focus(), 50);
    });

    const form = $('#reqForm');
    form.addEventListener('input', (e) => { const f = e.target.closest('.field'); if (f) f.classList.remove('is-invalid'); });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const err = $('#reqError'); err.hidden = true;
      const data = {
        name: form.name.value.trim(), phone: form.phone.value.trim(), email: form.email.value.trim(), notes: form.notes.value.trim(),
        website: form.website.value, consent: form.consent.checked,
        checkIn: state.checkIn, checkOut: state.checkOut, guests: state.guests,
      };
      const local = validate(data);
      if (local) { showErr(local.msg, local.field); return; }
      const btn = $('#reqSubmit'); btn.disabled = true; btn.textContent = 'Enviando…';
      try {
        const r = await api('/api/public/requests', data);
        showDone(r); form.reset();
        await loadAvailability();
      } catch (ex) {
        showErr(ex.message, ex.data && ex.data.field);
        if (ex.status === 409) loadAvailability().then(updateQuote);
      } finally { btn.disabled = false; btn.textContent = 'Enviar solicitação'; }
    });

    function showErr(msg, field) {
      err.textContent = msg; err.hidden = false;
      if (field && form[field]) { const f = form[field].closest('.field'); if (f) f.classList.add('is-invalid'); form[field].focus(); }
    }
    const err = $('#reqError');
  }

  function validate(d) {
    if (d.name.split(/\s+/).length < 2) return { msg: 'Informe nome e sobrenome.', field: 'name' };
    const digits = d.phone.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 13) return { msg: 'Informe um telefone válido, com DDD.', field: 'phone' };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(d.email)) return { msg: 'Informe um e-mail válido.', field: 'email' };
    if (!d.consent) return { msg: 'Para enviar, é preciso concordar com o uso dos dados.', field: 'consent' };
    return null;
  }

  function showDone(r) {
    $('#doneList').innerHTML = `
      <dt>Código</dt><dd>${esc(r.code)}</dd>
      <dt>Entrada</dt><dd>${fmtLong(r.checkIn)}</dd>
      <dt>Saída</dt><dd>${fmtLong(r.checkOut)}</dd>
      <dt>Estadia</dt><dd>${r.nights} noite${r.nights > 1 ? 's' : ''} · ${r.guests} hóspede${r.guests > 1 ? 's' : ''}</dd>
      <dt>Valor estimado</dt><dd>${r.total != null ? brl(r.total) : 'A combinar com o anfitrião'}</dd>
      <dt>Status</dt><dd class="status">${esc(r.statusLabel)}</dd>`;
    $('#doneText').textContent = 'O anfitrião vai analisar o pedido e entrar em contato para confirmar a hospedagem. ' +
      (r.holdUntil ? 'As datas ficam reservadas para você por algumas horas enquanto isso.' : 'As datas só ficam garantidas depois da confirmação.');
    const wa = $('#doneWa');
    if (r.whatsappLink) { wa.href = r.whatsappLink; wa.hidden = false; } else wa.hidden = true;
    $('#reqFormView').hidden = true; $('#reqDoneView').hidden = false;
    state.checkIn = state.checkOut = null; renderCalendar(); updateQuote();
  }

  // ------------------------------------------------------------------------ modais
  let modalReturn = null;
  function openModal(sel) {
    modalReturn = document.activeElement;
    const m = $(sel); m.hidden = false; document.body.style.overflow = 'hidden';
    const close = (ev) => {
      if (ev.type === 'keydown' && ev.key !== 'Escape') return;
      if (ev.type === 'click' && !(ev.target === m || ev.target.closest('[data-close]'))) return;
      m.hidden = true; document.body.style.overflow = '';
      m.removeEventListener('click', close); document.removeEventListener('keydown', close);
      if (modalReturn) modalReturn.focus();
    };
    m.addEventListener('click', close); document.addEventListener('keydown', close);
  }

  function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
})();
