/* ═══════════════════════════════════════════════════════════════════════════
   TORD FIT | سوخاری ترد فیت — Storefront Digital QR Menu Engine
   Base menu prices (no Snappfood discounts) • No seating/table references
   Supports Admin Panel live overrides & Snappfood Reviews Sync
   ═══════════════════════════════════════════════════════════════════════════ */

(() => {
  'use strict';

  const BASE_DATA = window.TORDFIT_DATA;
  if (!BASE_DATA) {
    console.error('TORDFIT_DATA missing');
    return;
  }

  // Optional live refresh from Vercel + Supabase /api/menu (silent fallback on static hosting)
  async function syncLiveMenuFromApi() {
    try {
      const r = await fetch('/api/menu', { cache: 'no-store' });
      if (!r.ok) return;
      const j = await r.json();
      if (j && j.ok && j.source === 'supabase' && j.dataset && Array.isArray(j.dataset.products)) {
        const fresh = JSON.stringify(j.dataset);
        const cur = JSON.stringify(BASE_DATA);
        if (fresh !== cur && !sessionStorage.getItem('tordfit_live_reloaded')) {
          try {
            localStorage.setItem('tordfit_live_menu_cache_v1', fresh);
            sessionStorage.setItem('tordfit_live_reloaded', '1');
            location.reload();
          } catch { /* ignore */ }
        }
      }
    } catch { /* ignore on static GitHub Pages */ }
  }
  syncLiveMenuFromApi();

  // Lightweight privacy-friendly daily visit counter (once per browser session per day)
  (function trackDailyVisit() {
    try {
      const todayKey = 'tordfit_visit_' + new Date().toISOString().slice(0, 10);
      if (sessionStorage.getItem(todayKey)) return;
      sessionStorage.setItem(todayKey, '1');
      const isMobile = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent || '') || window.innerWidth < 768;
      fetch('/api/menu', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ device: isMobile ? 'mobile' : 'desktop' }),
        keepalive: true,
      }).catch(() => {});
    } catch { /* ignore */ }
  })();

  // Merge live Supabase cache (from /api/menu) or local override
  const DATA = (() => {
    let merged = JSON.parse(JSON.stringify(BASE_DATA));
    try {
      const liveCache = JSON.parse(localStorage.getItem('tordfit_live_menu_cache_v1') || 'null');
      if (liveCache && Array.isArray(liveCache.products) && Array.isArray(liveCache.categories)) {
        merged = liveCache;
      }
    } catch { /* ignore */ }
    try {
      const ov = JSON.parse(localStorage.getItem('tordfit_menu_override_v1') || 'null');
      if (ov && Array.isArray(ov.products) && Array.isArray(ov.categories)) {
        merged = ov;
      }
    } catch { /* ignore */ }
    try {
      const synced = JSON.parse(localStorage.getItem('tordfit_reviews_sync_v1') || 'null');
      if (synced && Array.isArray(synced.comments) && synced.rating) {
        merged.comments = synced.comments;
        merged.vendor.rating = synced.rating;
        merged.source = merged.source || {};
        merged.source.lastReviewsSyncedAt = synced.syncedAt || merged.source.lastReviewsSyncedAt;
      }
    } catch { /* ignore */ }
    // Ensure base prices only (no Snappfood discounts shown)
    (merged.products || []).forEach((p) => {
      (p.variations || []).forEach((v) => {
        v.price = Number(v.price || 0);
        v.finalPrice = v.price;
        v.discountAmount = 0;
        v.discountRatio = 0;
      });
      if (p.variations?.length) {
        p.minFinalPrice = Math.min(...p.variations.map((v) => v.price));
        p.maxFinalPrice = Math.max(...p.variations.map((v) => v.price));
      }
      p.maxDiscountRatio = 0;
    });
    return merged;
  })();

  const FA_DIGITS = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
  const toFa = (val) => String(val ?? '').replace(/\d/g, (d) => FA_DIGITS[d]);
  const toEnDigits = (val) =>
    String(val ?? '')
      .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0))
      .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660));
  const formatPrice = (num) => toFa(Number(num || 0).toLocaleString('en-US'));
  const normalizeFa = (str) =>
    toEnDigits(String(str || ''))
      .toLowerCase()
      .replace(/ي/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/\u200c/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const escapeHtml = (str) =>
    String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');

  const safeUrl = (u, fallback = '') => {
    const val = String(u ?? '').trim();
    if (!val) return fallback;
    if (/^(assets\/|\.\/assets\/)/i.test(val) && !val.includes('..')) return val;
    if (/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(val)) return val;
    try {
      const parsed = new URL(val);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href;
    } catch { /* ignore */ }
    return fallback;
  };

  const state = {
    categoryId: 'ALL',
    filterChip: 'all',
    search: '',
    sort: 'default',
    selectedVarByAlias: {},
    tray: [],
    reviewFilter: 'all',
  };

  try {
    const saved = JSON.parse(localStorage.getItem('tordfit_tray_v2') || '[]');
    if (Array.isArray(saved)) state.tray = saved;
  } catch { /* ignore */ }

  const saveTray = () => {
    try { localStorage.setItem('tordfit_tray_v2', JSON.stringify(state.tray)); } catch { /* ignore */ }
  };

  const productsByAlias = new Map(DATA.products.map((p) => [p.alias, p]));
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  let toastTimer = null;
  function showToast(msg) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  function getTehranOpenStatus() {
    if (DATA.vendor.manualOpenOverride === 'open') {
      return { isOpen: true, text: 'هم‌اکنون باز است', hours: getHoursLabel() };
    }
    if (DATA.vendor.manualOpenOverride === 'closed') {
      return { isOpen: false, text: 'فعلاً بسته است', hours: getHoursLabel() };
    }
    try {
      const now = new Date();
      const fmt = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Asia/Tehran',
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
      });
      const parts = fmt.formatToParts(now);
      const hh = Number(parts.find((p) => p.type === 'hour')?.value || 12);
      const mm = Number(parts.find((p) => p.type === 'minute')?.value || 0);
      const mins = hh * 60 + mm;
      const sg = DATA.vendor.scheduleGroups?.[0];
      const [sh, sm] = (sg?.startHour || '11:30').split(':').map(Number);
      const [eh, em] = (sg?.stopHour || '23:15').split(':').map(Number);
      const isOpen = mins >= sh * 60 + sm && mins <= eh * 60 + em;
      return {
        isOpen,
        text: isOpen ? 'هم‌اکنون باز است' : `ساعت کاری: ${getHoursLabel()}`,
        hours: getHoursLabel(),
      };
    } catch {
      return { isOpen: true, text: 'باز است', hours: getHoursLabel() };
    }
  }

  function getHoursLabel() {
    const sg = DATA.vendor.scheduleGroups?.[0];
    return `${toFa(sg?.startHour || '11:30')} تا ${toFa(sg?.stopHour || '23:15')}`;
  }

  function initVendorMeta() {
    const v = DATA.vendor;
    const status = getTehranOpenStatus();
    const headerPill = $('#liveStatusPill');
    const heroPill = $('#heroOpenBadge');
    $('#liveStatusText').textContent = status.text;
    $('#headerHours').textContent = `همه‌روزه ${status.hours}`;
    if (heroPill) {
      heroPill.classList.toggle('closed', !status.isOpen);
      heroPill.querySelector('span:last-child').textContent = status.isOpen ? 'هم‌اکنون باز' : 'خارج از ساعت کاری';
    }
    if (headerPill) headerPill.classList.toggle('closed', !status.isOpen);

    const areaPill = $('.area-pill');
    if (areaPill) areaPill.textContent = `شعبه ${v.area || 'بنی‌هاشم'}`;
    $('.title-fa').textContent = v.nameFa || 'سوخاری ترد فیت';
    if (v.brandEn) {
      const parts = String(v.brandEn).trim().split(/\s+/);
      const first = escapeHtml(parts[0] || 'TORD');
      const rest = escapeHtml(parts.slice(1).join(' ') || '');
      const titleEn = $('.title-en');
      if (titleEn) titleEn.innerHTML = rest ? `${first} <span>${rest}</span>` : first;
      const brandEn = $('.brand-en');
      if (brandEn) brandEn.innerHTML = rest ? `${first} <em>${rest}</em>` : first;
    }
    if (v.brandFa) {
      const brandFa = $('.brand-fa');
      if (brandFa) brandFa.textContent = v.nameFa || v.brandFa;
    }
    if (v.siteDescription) {
      const metaDesc = document.querySelector('meta[name="description"]');
      if (metaDesc) metaDesc.setAttribute('content', v.siteDescription);
    }
    const logoUrl = safeUrl(v.logo, 'assets/logo/tordfit-emblem.png');
    $$('.brand-emblem, .hero-emblem-large, .footer-emblem, .qr-card-emblem').forEach((img) => {
      img.src = logoUrl;
    });
    const coverEl = $('#heroCoverImg');
    if (coverEl && v.cover) coverEl.src = safeUrl(v.cover, 'assets/images/snappfood/vendor_cover_hero.jpg');
    const marqueeTrack = $('.marquee-track');
    if (marqueeTrack && Array.isArray(v.marqueeItems) && v.marqueeItems.length) {
      const itemsHtml = v.marqueeItems
        .map((t) => `<span>${escapeHtml(t)}</span>`)
        .join('<span class="m-dot">✦</span>');
      marqueeTrack.innerHTML = `${itemsHtml}<span class="m-dot">✦</span>${itemsHtml}`;
    }
    const footerTitle = $('.footer-title');
    if (footerTitle) footerTitle.innerHTML = `${escapeHtml(v.nameFa || 'سوخاری ترد فیت')} — <span dir="ltr">${escapeHtml((v.brandEn || 'TORD FIT').toUpperCase())}</span>`;
    const footerSub = $('.footer-sub');
    if (footerSub) footerSub.textContent = `${v.tagline || 'کلیه سوخاری‌ها با مرغ سمین ارائه می‌گردد'} • شعبه ${v.area || 'بنی‌هاشم'}`;
    const footerNote = $('.footer-note');
    if (footerNote && v.footerNote) footerNote.textContent = v.footerNote;
    const bentoHeading = $('.info-bento .bento-card h3');
    if (bentoHeading) bentoHeading.textContent = `شعبه ${v.area || 'بنی‌هاشم'}`;

    $('#heroTagline').textContent = v.tagline || 'کلیه سوخاری‌ها با مرغ سمین ارائه می‌گردد';
    $('#heroAddress').querySelector('span').textContent = `${v.city}، ${v.area} — ${v.address}`;
    $('#heroReviewsBtnText').textContent = `نظرات مشتریان (${toFa(v.rating.reviewCount)})`;
    $('#reviewsCountTab').textContent = toFa(DATA.comments.length);
    $('#statScore').textContent = toFa(Number(v.rating.scoreOutOf10 || 0).toFixed(1));
    $('#statRateSub').textContent = `از ${toFa(v.rating.rateCount)} امتیاز و ${toFa(DATA.comments.length)} نظر`;
    $('#statItems').textContent = toFa(DATA.products.length);
    $('#statCatsSub').textContent = `در ${toFa(DATA.categories.length)} دسته‌بندی کامل`;
    $('#statMinOrder').textContent = formatPrice(v.minOrder);

    const services = [
      { label: 'نوع مجموعه', val: (v.productTypes || []).join(' • ') },
      { label: 'روش تحویل', val: (v.deliveryServices || []).map((d) => d.title).join(' / ') },
      { label: 'محدوده', val: v.area || 'بنی‌هاشم' },
    ];
    $('#serviceStrip').innerHTML = services
      .map((s) => `<span class="service-chip"><span>${escapeHtml(s.label)}:</span> <strong>${escapeHtml(s.val)}</strong></span>`)
      .join('');

    const currency = DATA.source?.currency || 'تومان';
    const packagingVal = v.packagingNote || (v.hasPackaging ? 'دارد' : 'رایگان / بدون هزینه');
    const quick = [
      ['آدرس دقیق', v.address],
      ['محدوده', `${v.city} — ${v.area}`],
      ['ساعت کاری', `همه‌روزه ${status.hours}`],
      ['حداقل سفارش', `${formatPrice(v.minOrder)} ${currency}`],
      ['هزینه بسته‌بندی', packagingVal],
      ['سرویس ارسال', (v.deliveryServices || []).map((d) => d.title).join(' و ')],
    ];
    if (v.phone) quick.push(['شماره تماس', v.phone]);
    if (v.paymentTypes?.length) quick.push(['روش‌های پرداخت', v.paymentTypes.join('، ')]);
    $('#quickInfoList').innerHTML = quick
      .map(([k, val]) => `<li><span class="i-lbl">${escapeHtml(k)}</span><span class="i-val">${escapeHtml(val)}</span></li>`)
      .join('');

    const mapUrl = safeUrl(v.googleMapsUrl) || (v.latitude && v.longitude ? `https://www.google.com/maps?q=${v.latitude},${v.longitude}` : '');
    if (mapUrl) $('#mapGoogleLink').href = mapUrl;
    const sfUrl = safeUrl(DATA.source?.url);
    ['#heroSnappfoodLink', '#footerSnappfoodLink'].forEach((sel) => {
      const el = $(sel);
      if (!el) return;
      if (sfUrl) {
        el.href = sfUrl;
        el.classList.remove('hidden');
      } else {
        el.classList.add('hidden');
      }
    });
    const bentoActions = $('.bento-actions');
    if (bentoActions) {
      const extraBtns = [];
      const neshan = safeUrl(v.neshanUrl);
      const balad = safeUrl(v.baladUrl);
      const insta = safeUrl(v.instagram);
      if (sfUrl) extraBtns.push(`<a href="${escapeHtml(sfUrl)}" target="_blank" rel="noopener noreferrer" class="cta-btn cta-glass small-btn">سفارش از اسنپ‌فود</a>`);
      if (neshan) extraBtns.push(`<a href="${escapeHtml(neshan)}" target="_blank" rel="noopener noreferrer" class="cta-btn cta-glass small-btn">مسیریابی نشان</a>`);
      if (balad) extraBtns.push(`<a href="${escapeHtml(balad)}" target="_blank" rel="noopener noreferrer" class="cta-btn cta-glass small-btn">مسیریابی بلد</a>`);
      if (insta) extraBtns.push(`<a href="${escapeHtml(insta)}" target="_blank" rel="noopener noreferrer" class="cta-btn cta-glass small-btn">اینستاگرام</a>`);
      bentoActions.innerHTML =
        (mapUrl ? `<a id="mapGoogleLink" href="${escapeHtml(mapUrl)}" target="_blank" rel="noopener noreferrer" class="cta-btn cta-glass small-btn">مسیریابی Google Maps</a>` : '') +
        extraBtns.join('');
    }

    $('#ratingMiniSummary').innerHTML = buildRatingSummaryHtml();
    const previewComments = DATA.comments.filter((c) => c.commentText).slice(0, 3);
    $('#miniReviewsList').innerHTML = previewComments.map(buildReviewCardHtml).join('');
  }

  function buildRatingSummaryHtml() {
    const r = DATA.vendor.rating;
    const div = r.diversity || {};
    const rows = [
      ['۵ ستاره', div.five || 0],
      ['۴ ستاره', div.four || 0],
      ['۳ ستاره', div.three || 0],
      ['۲ ستاره', div.two || 0],
      ['۱ ستاره', div.one || 0],
    ];
    return `
      <div class="rating-big-box">
        <div class="rating-big-num">${toFa(Number(r.scoreOutOf10 || 0).toFixed(1))}</div>
        <div class="rating-big-sub">از ۱۰ (${toFa(Number(r.scoreOutOf5 || 0).toFixed(1))} از ۵)</div>
        <div class="rating-big-sub">${toFa(r.rateCount)} امتیاز</div>
      </div>
      <div class="rating-bars">
        ${rows.map(([lbl, pct]) => `
          <div class="r-bar-row">
            <span class="r-bar-label">${lbl}</span>
            <div class="r-bar-track"><div class="r-bar-fill" style="width:${Number(pct)}%"></div></div>
            <span class="r-bar-pct">${toFa(pct)}٪</span>
          </div>`).join('')}
      </div>
    `;
  }

  function buildReviewCardHtml(c) {
    const scoreCls = c.rate >= 8 ? 'high' : c.rate <= 4 ? 'low' : '';
    const deliveryLabel = c.expeditionType === 'ZF_EXPRESS' ? 'اکسپرس' : c.expeditionType === 'PICKUP' ? 'حضوری' : '';
    const validReplies = (c.replies || []).filter((rp) => rp && rp.text);
    return `
      <article class="review-card">
        <div class="rev-head">
          <span class="rev-sender">${escapeHtml(c.sender)}</span>
          <div class="rev-meta">
            ${deliveryLabel ? `<span>${escapeHtml(deliveryLabel)}</span>` : ''}
            <span>${escapeHtml(c.date)}</span>
            <span class="rev-score ${scoreCls}">★ ${toFa(c.rate)}/۱۰</span>
          </div>
        </div>
        ${c.commentText ? `<p class="rev-text">${escapeHtml(c.commentText)}</p>` : '<p class="rev-text" style="opacity:.55">ثبت امتیاز بدون متن</p>'}
        ${c.foods?.length ? `<div class="rev-foods">${c.foods.map((f) => `<span class="rev-food-chip">${escapeHtml(f)}</span>`).join('')}</div>` : ''}
        ${validReplies.length
          ? validReplies
              .map((rp) => `<div class="rev-reply"><strong>پاسخ مجموعه${rp.date ? ` (${escapeHtml(rp.date)})` : ''}:</strong> ${escapeHtml(rp.text)}</div>`)
              .join('')
          : ''}
      </article>
    `;
  }

  function renderSpotlight() {
    const boxes = DATA.products.filter((p) => p.isBox);
    const topRated = DATA.products
      .filter((p) => !p.isBox && p.rate >= 7.5)
      .sort((a, b) => b.rate - a.rate)
      .slice(0, 6);
    const featured = [...boxes, ...topRated];
    const track = $('#spotlightTrack');
    track.innerHTML = featured.map((p) => {
      const badgeText = p.isBox ? 'باکس اشتراکی' : `★ ${toFa(p.rate.toFixed(1))} از ۱۰`;
      return `
        <article class="spot-card" data-open-alias="${escapeHtml(p.alias)}">
          <img src="${escapeHtml(p.images[0])}" alt="${escapeHtml(p.title)}" class="spot-thumb" loading="lazy" />
          <div class="spot-info">
            <span class="spot-badge ${p.isBox ? '' : 'top'}">${badgeText}</span>
            <h3 class="spot-title">${escapeHtml(p.title)}</h3>
            <span class="spot-sub">${escapeHtml(p.description || p.primaryCategoryTitle || '')}</span>
            <div class="spot-price-row">
              <span class="spot-new">${formatPrice(p.minFinalPrice)} <small style="font-size:.7em;color:var(--text-dim)">تومان</small></span>
            </div>
          </div>
        </article>
      `;
    }).join('');

    track.addEventListener('click', (e) => {
      const card = e.target.closest('.spot-card');
      if (card) openItemModal(card.dataset.openAlias);
    });
    $('#spotPrev').addEventListener('click', () => track.scrollBy({ left: 320, behavior: 'smooth' }));
    $('#spotNext').addEventListener('click', () => track.scrollBy({ left: -320, behavior: 'smooth' }));
  }

  function renderCategoryTabs() {
    const wrap = $('#categoryTabs');
    const slider = $('#tabSlider');
    const tabsData = [
      { id: 'ALL', title: 'همه منو', count: DATA.products.length },
      ...DATA.categories.map((c) => ({ id: String(c.id), title: c.title, count: c.productAliases.filter((a) => productsByAlias.has(a)).length })),
    ];
    wrap.innerHTML = '';
    wrap.appendChild(slider);
    tabsData.forEach((t) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `cat-tab${String(state.categoryId) === t.id ? ' active' : ''}`;
      btn.dataset.catId = t.id;
      btn.setAttribute('role', 'tab');
      btn.setAttribute('aria-selected', String(String(state.categoryId) === t.id));
      btn.innerHTML = `<span>${escapeHtml(t.title)}</span><span class="tab-count">${toFa(t.count)}</span>`;
      btn.addEventListener('click', () => {
        state.categoryId = t.id;
        $$('.cat-tab', wrap).forEach((el) => {
          const isAct = el.dataset.catId === t.id;
          el.classList.toggle('active', isAct);
          el.setAttribute('aria-selected', String(isAct));
        });
        positionTabSlider(true);
        renderMenu();
        const anchor = $('#menuAnchor');
        if (anchor && window.scrollY > anchor.offsetTop + 80) {
          anchor.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
      wrap.appendChild(btn);
    });
    requestAnimationFrame(() => positionTabSlider(false));
    window.addEventListener('resize', () => positionTabSlider(false));
  }

  function positionTabSlider(shouldScrollHorizontal = false) {
    const wrap = $('#categoryTabs');
    const scroller = $('#categoryTabsScroll');
    const slider = $('#tabSlider');
    const active = $('.cat-tab.active', wrap);
    if (!active || !slider) return;
    slider.style.width = `${active.offsetWidth}px`;
    slider.style.transform = `translateX(${active.offsetLeft}px)`;
    if (shouldScrollHorizontal && scroller) {
      const targetLeft = active.offsetLeft - (scroller.clientWidth - active.offsetWidth) / 2;
      scroller.scrollTo({ left: targetLeft, behavior: 'smooth' });
    }
  }

  function productMatches(p) {
    const q = normalizeFa(state.search);
    if (q) {
      const hay = normalizeFa([
        p.title,
        p.snappfoodTitle,
        p.description,
        p.primaryCategoryTitle,
        ...(p.ingredients || []),
        ...(p.variations || []).map((v) => v.title),
      ].join(' '));
      if (!hay.includes(q)) return false;
    }
    switch (state.filterChip) {
      case 'combo': return p.isCombo || p.isBox;
      case 'weighted': return p.isWeighted;
      case 'toprated': return p.rate >= 8;
      default: return true;
    }
  }

  function sortProducts(list) {
    const arr = [...list];
    switch (state.sort) {
      case 'rating':
        return arr.sort((a, b) => (b.rate - a.rate) || (a.minFinalPrice - b.minFinalPrice));
      case 'price-asc':
        return arr.sort((a, b) => a.minFinalPrice - b.minFinalPrice);
      case 'price-desc':
        return arr.sort((a, b) => b.minFinalPrice - a.minFinalPrice);
      default:
        return arr;
    }
  }

  function renderMenu() {
    const container = $('#menuSectionsContainer');
    const emptyState = $('#emptyState');
    let sections = [];
    let uniqueShown = new Set();

    if (state.categoryId === 'ALL') {
      if (state.sort === 'default' && !state.search && state.filterChip === 'all') {
        sections = DATA.categories
          .map((c) => {
            const prods = c.productAliases
              .map((al) => productsByAlias.get(al))
              .filter(Boolean)
              .filter(productMatches);
            prods.forEach((p) => uniqueShown.add(p.alias));
            return { title: c.title, products: prods };
          })
          .filter((s) => s.products.length > 0);
      } else {
        const filtered = sortProducts(DATA.products.filter(productMatches));
        filtered.forEach((p) => uniqueShown.add(p.alias));
        if (filtered.length) {
          sections = [{ title: state.search ? `نتایج جستجو برای «${state.search}»` : 'آیتم‌های فیلترشده', products: filtered }];
        }
      }
    } else {
      const cat = DATA.categories.find((c) => String(c.id) === String(state.categoryId));
      if (cat) {
        const prods = sortProducts(
          cat.productAliases
            .map((al) => productsByAlias.get(al))
            .filter(Boolean)
            .filter(productMatches)
        );
        prods.forEach((p) => uniqueShown.add(p.alias));
        if (prods.length) sections = [{ title: cat.title, products: prods }];
      }
    }

    $('#resultCount').textContent = `نمایش ${toFa(uniqueShown.size)} آیتم`;

    if (!sections.length) {
      container.innerHTML = '';
      emptyState.classList.remove('hidden');
      return;
    }

    emptyState.classList.add('hidden');
    container.innerHTML = sections.map((sec) => `
      <div class="menu-group">
        <div class="menu-group-header">
          <h2 class="menu-group-title">
            <span class="group-accent-bar"></span>
            <span>${escapeHtml(sec.title)}</span>
          </h2>
          <span class="group-count">${toFa(sec.products.length)} آیتم</span>
        </div>
        <div class="menu-grid">
          ${sec.products.map(buildFoodCardHtml).join('')}
        </div>
      </div>
    `).join('');

    bindCardInteractions();
    observeCards();
  }

  function buildFoodCardHtml(p) {
    const vars = p.variations || [{ id: 0, title: '', price: 0, active: false }];
    const varIdx = Math.min(state.selectedVarByAlias[p.alias] || 0, Math.max(0, vars.length - 1));
    const v = vars[varIdx] || vars[0];
    const hasMultiVar = vars.length > 1;
    const isAvail = v.active !== false;
    const typeTag = p.isBox ? 'باکس اشتراکی' : p.isCombo ? 'دورچین کامل' : p.isWeighted ? 'وزنی (بدون دورچین)' : (p.primaryCategoryTitle || '');
    const showPhotoCount = (p.images || []).length > 1;

    return `
      <article class="food-card" data-alias="${escapeHtml(p.alias)}">
        <div class="card-media" data-open-detail="${escapeHtml(p.alias)}">
          <img src="${escapeHtml(p.images?.[0] || 'assets/images/snappfood/vendor_cover_hero.jpg')}" alt="${escapeHtml(p.title)}" loading="lazy" decoding="async" />
          <div class="card-media-vignette"></div>
          <div class="card-badges-top">
            <div class="badge-group">
              ${!isAvail ? '<span class="unavailable-pill">ناموجود</span>' : ''}
            </div>
            ${p.rate > 0 ? `<span class="rating-pill">★ ${toFa(p.rate.toFixed(1))}</span>` : ''}
          </div>
          <div class="media-bottom-pills">
            <span class="type-micro-pill">${escapeHtml(typeTag)}</span>
            ${showPhotoCount ? `<span class="rep-micro-pill">${toFa(p.images.length)} تصویر</span>` : ''}
          </div>
        </div>

        <div class="card-body">
          <button type="button" class="card-title-btn" data-open-detail="${escapeHtml(p.alias)}">${escapeHtml(p.title)}</button>
          <p class="card-desc">${escapeHtml(p.description || 'تهیه‌شده با مرغ تازه سمین و ادویه اختصاصی ترد فیت')}</p>

          ${hasMultiVar ? `
            <div class="var-pills" role="group" aria-label="انتخاب نوع یا وزن">
              ${vars.map((opt, idx) => `
                <button type="button" class="var-pill${idx === varIdx ? ' active' : ''}" data-alias="${escapeHtml(p.alias)}" data-var-idx="${idx}">
                  ${escapeHtml(opt.title || `گزینه ${toFa(idx + 1)}`)}
                </button>`).join('')}
            </div>` : ''}

          <div class="card-footer">
            <div class="price-block">
              <span class="price-final">${formatPrice(v.price)} <small>تومان</small></span>
            </div>
            <div class="card-actions">
              <button type="button" class="detail-btn" data-open-detail="${escapeHtml(p.alias)}">جزئیات</button>
              <button type="button" class="add-btn" data-quick-add="${escapeHtml(p.alias)}" ${!isAvail ? 'disabled' : ''}>${isAvail ? '+ افزودن' : 'ناموجود'}</button>
            </div>
          </div>
        </div>
      </article>
    `;
  }

  function bindCardInteractions() {
    $$('.food-card').forEach(bindSingleCard);
  }

  function bindSingleCard(card) {
    card.addEventListener('pointermove', (e) => {
      const rect = card.getBoundingClientRect();
      card.style.setProperty('--mx', `${e.clientX - rect.left}px`);
      card.style.setProperty('--my', `${e.clientY - rect.top}px`);
    });
    $$('[data-open-detail]', card).forEach((el) => {
      el.addEventListener('click', () => openItemModal(el.dataset.openDetail));
    });
    $$('.var-pill', card).forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const alias = btn.dataset.alias;
        state.selectedVarByAlias[alias] = Number(btn.dataset.varIdx);
        const p = productsByAlias.get(alias);
        if (!p) return;
        const w = document.createElement('div');
        w.innerHTML = buildFoodCardHtml(p).trim();
        const fresh = w.firstElementChild;
        fresh.classList.add('in-view');
        card.replaceWith(fresh);
        bindSingleCard(fresh);
      });
    });
    const addBtn = $('[data-quick-add]', card);
    if (addBtn && !addBtn.disabled) {
      addBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        addToTray(addBtn.dataset.quickAdd, state.selectedVarByAlias[addBtn.dataset.quickAdd] || 0, 1);
      });
    }
  }

  let cardObserver;
  function observeCards() {
    if (cardObserver) cardObserver.disconnect();
    cardObserver = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const idx = Array.from(entry.target.parentElement?.children || []).indexOf(entry.target);
            entry.target.style.transitionDelay = `${Math.min((idx % 3) * 65, 180)}ms`;
            entry.target.classList.add('in-view');
            cardObserver.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.08, rootMargin: '0px 0px -20px 0px' }
    );
    $$('.food-card').forEach((c) => cardObserver.observe(c));
  }

  function observeSections() {
    const obs = new IntersectionObserver(
      (entries) => {
        entries.forEach((e) => {
          if (e.isIntersecting) {
            e.target.classList.add('in-view');
            obs.unobserve(e.target);
          }
        });
      },
      { threshold: 0.1 }
    );
    $$('.reveal-on-scroll').forEach((el) => obs.observe(el));
  }

  function openItemModal(alias) {
    const p = productsByAlias.get(alias);
    if (!p) return;
    let activeVarIdx = state.selectedVarByAlias[alias] || 0;
    let qty = 1;
    let activeImgIdx = 0;

    const renderBody = () => {
      const vars = p.variations || [{ id: 0, title: '', price: 0, active: false }];
      const v = vars[activeVarIdx] || vars[0];
      const isAvail = v.active !== false;
      const total = v.price * qty;
      const imgs = p.images?.length ? p.images : ['assets/images/snappfood/vendor_cover_hero.jpg'];

      $('#itemModalBody').innerHTML = `
        <div class="item-modal-grid">
          <div class="modal-gallery-col">
            <div class="modal-gallery-main">
              <img id="modalHeroImg" src="${escapeHtml(imgs[activeImgIdx] || imgs[0])}" alt="${escapeHtml(p.title)}" />
              <div class="card-badges-top">
                <div class="badge-group">
                  ${!isAvail ? '<span class="unavailable-pill">ناموجود</span>' : ''}
                </div>
                ${(v.rate || p.rate) > 0 ? `<span class="rating-pill">★ ${toFa((v.rate || p.rate).toFixed(1))} / ۱۰</span>` : ''}
              </div>
            </div>
            ${imgs.length > 1 ? `
              <div class="modal-thumbs">
                ${imgs.map((src, i) => `
                  <button type="button" class="modal-thumb-btn${i === activeImgIdx ? ' active' : ''}" data-img-idx="${i}">
                    <img src="${escapeHtml(src)}" alt="" />
                  </button>`).join('')}
              </div>` : ''}
          </div>

          <div class="item-detail-col">
            <span class="section-kicker">${escapeHtml(p.primaryCategoryTitle || '')}</span>
            <h2 id="itemModalTitle">${escapeHtml(p.title)}</h2>
            <p class="item-detail-desc">${escapeHtml(p.description || 'تهیه‌شده با مرغ تازه سمین و ادویه اختصاصی ترد فیت.')}</p>

            ${p.ingredients?.length ? `
              <div class="ing-title">محتویات و ترکیبات دقیق:</div>
              <div class="ing-chips">
                ${p.ingredients.map((ing) => `<span class="ing-chip">${escapeHtml(ing)}</span>`).join('')}
              </div>` : ''}

            <div class="ing-title">${vars.length > 1 ? 'انتخاب وزن / نوع / تعداد:' : 'جزئیات قیمت:'}</div>
            <div class="var-table">
              ${vars.map((opt, idx) => `
                <div class="var-option-row${idx === activeVarIdx ? ' active' : ''}" data-opt-idx="${idx}">
                  <div class="var-opt-left">
                    <span class="var-opt-title">${escapeHtml(opt.title || p.title)}</span>
                    <span class="var-opt-meta">
                      ${opt.rate > 0 ? `امتیاز: ${toFa(opt.rate.toFixed(1))} از ۱۰ · ` : ''}
                      ${opt.active !== false ? 'موجود' : 'ناموجود'}
                    </span>
                  </div>
                  <div class="var-opt-prices">
                    <span class="var-opt-final">${formatPrice(opt.price)} <small style="font-size:.7em;font-weight:500">تومان</small></span>
                  </div>
                </div>`).join('')}
            </div>

            <div class="modal-buy-row">
              <div class="qty-stepper">
                <button type="button" id="modalQtyMinus" aria-label="کاهش">−</button>
                <span>${toFa(qty)}</span>
                <button type="button" id="modalQtyPlus" aria-label="افزایش">+</button>
              </div>
              <button type="button" id="modalAddBtn" class="cta-btn cta-primary modal-add-cta" ${!isAvail ? 'disabled' : ''}>
                ${isAvail ? `افزودن • ${formatPrice(total)} تومان` : 'در حال حاضر ناموجود'}
              </button>
            </div>
          </div>
        </div>
      `;

      $$('.modal-thumb-btn', $('#itemModalBody')).forEach((b) => {
        b.addEventListener('click', () => {
          activeImgIdx = Number(b.dataset.imgIdx);
          renderBody();
        });
      });
      $$('.var-option-row', $('#itemModalBody')).forEach((r) => {
        r.addEventListener('click', () => {
          activeVarIdx = Number(r.dataset.optIdx);
          state.selectedVarByAlias[alias] = activeVarIdx;
          renderBody();
        });
      });
      $('#modalQtyMinus').addEventListener('click', () => {
        if (qty > 1) { qty -= 1; renderBody(); }
      });
      $('#modalQtyPlus').addEventListener('click', () => {
        qty += 1; renderBody();
      });
      const addBtn = $('#modalAddBtn');
      if (addBtn && !addBtn.disabled) {
        addBtn.addEventListener('click', () => {
          addToTray(alias, activeVarIdx, qty);
          closeModal('itemModal');
        });
      }
    };

    renderBody();
    openModal('itemModal');
  }

  function addToTray(alias, varIdx, qty) {
    const p = productsByAlias.get(alias);
    if (!p) return;
    const v = p.variations[varIdx] || p.variations[0];
    if (v.active === false) return;
    const key = `${alias}__${v.id}`;
    const existing = state.tray.find((item) => item.key === key);
    if (existing) {
      existing.qty += qty;
    } else {
      state.tray.push({
        key,
        alias,
        varId: v.id,
        title: p.title,
        varTitle: v.title || '',
        img: p.images?.[0] || 'assets/images/snappfood/vendor_cover_hero.jpg',
        unitPrice: v.price,
        qty,
      });
    }
    saveTray();
    updateTrayBadges(true);
    showToast(`«${p.title}${v.title ? ` (${v.title})` : ''}» به لیست انتخاب اضافه شد`);
  }

  function updateTrayBadges(bump = false) {
    const totalQty = state.tray.reduce((sum, it) => sum + it.qty, 0);
    ['#trayBadge', '#mobileTrayBadge'].forEach((sel) => {
      const el = $(sel);
      if (!el) return;
      el.textContent = toFa(totalQty);
      el.classList.toggle('hidden', totalQty === 0);
      if (bump && totalQty > 0) {
        el.classList.remove('bump');
        void el.offsetWidth;
        el.classList.add('bump');
      }
    });
  }

  function renderTrayModal() {
    const body = $('#trayContent');
    if (!state.tray.length) {
      body.innerHTML = `
        <div class="tray-empty">
          <div style="font-size:2.4rem;margin-bottom:8px">🍗</div>
          <p>هنوز آیتمی انتخاب نکرده‌اید.<br/>برای برآورد هزینه، روی دکمه «+ افزودن» غذاها بزنید.</p>
          <button type="button" class="cta-btn cta-primary" data-close="trayModal">بازگشت به منو</button>
        </div>
      `;
      $('[data-close="trayModal"]', body)?.addEventListener('click', () => closeModal('trayModal'));
      return;
    }

    const totalFinal = state.tray.reduce((s, it) => s + it.unitPrice * it.qty, 0);

    body.innerHTML = `
      <div class="tray-list">
        ${state.tray.map((it, idx) => `
          <div class="tray-item">
            <img src="${escapeHtml(it.img)}" alt="${escapeHtml(it.title)}" />
            <div class="tray-item-info">
              <span class="tray-item-title">${escapeHtml(it.title)}</span>
              ${it.varTitle ? `<span class="tray-item-var">${escapeHtml(it.varTitle)}</span>` : ''}
              <div class="tray-item-price">${formatPrice(it.unitPrice * it.qty)} تومان</div>
            </div>
            <div class="qty-stepper" style="padding:4px 7px;gap:7px">
              <button type="button" data-tray-minus="${idx}">−</button>
              <span>${toFa(it.qty)}</span>
              <button type="button" data-tray-plus="${idx}">+</button>
            </div>
          </div>`).join('')}
      </div>

      <div class="tray-summary">
        <div class="tray-sum-row"><span>هزینه بسته‌بندی</span><span style="color:#6ee7b7">رایگان</span></div>
        <div class="tray-sum-row total"><span>مبلغ کل</span><span style="color:var(--gold)">${formatPrice(totalFinal)} تومان</span></div>
      </div>

      <div class="tray-actions">
        <button type="button" id="copyTrayTextBtn" class="cta-btn cta-primary" style="flex:1">کپی لیست انتخاب</button>
        <button type="button" id="clearTrayBtn" class="cta-btn cta-glass">پاک کردن لیست</button>
      </div>
    `;

    $$('[data-tray-minus]', body).forEach((b) => {
      b.addEventListener('click', () => {
        const i = Number(b.dataset.trayMinus);
        state.tray[i].qty -= 1;
        if (state.tray[i].qty <= 0) state.tray.splice(i, 1);
        saveTray();
        updateTrayBadges();
        renderTrayModal();
      });
    });
    $$('[data-tray-plus]', body).forEach((b) => {
      b.addEventListener('click', () => {
        const i = Number(b.dataset.trayPlus);
        state.tray[i].qty += 1;
        saveTray();
        updateTrayBadges(true);
        renderTrayModal();
      });
    });
    $('#clearTrayBtn')?.addEventListener('click', () => {
      state.tray = [];
      saveTray();
      updateTrayBadges();
      renderTrayModal();
      showToast('لیست انتخاب پاک شد');
    });
    $('#copyTrayTextBtn')?.addEventListener('click', () => {
      const lines = [
        'لیست سفارش سوخاری ترد فیت:',
        ...state.tray.map((it) => `• ${it.title}${it.varTitle ? ` (${it.varTitle})` : ''} × ${it.qty} = ${formatPrice(it.unitPrice * it.qty)} تومان`),
        `جمع کل: ${formatPrice(totalFinal)} تومان`,
      ];
      copyText(lines.join('\n'), 'لیست انتخاب کپی شد');
    });
  }

  function renderInfoModal(defaultPane = 'details') {
    const v = DATA.vendor;
    const dayNames = { 6: 'شنبه', 7: 'یکشنبه', 1: 'دوشنبه', 2: 'سه‌شنبه', 3: 'چهارشنبه', 4: 'پنجشنبه', 5: 'جمعه' };
    const orderedDays = [6, 7, 1, 2, 3, 4, 5].map((wd) => {
      const s = (v.schedules || []).find((x) => x.weekday === wd);
      return {
        name: dayNames[wd],
        hours: s ? `${toFa(s.startHour.slice(0, 5))} تا ${toFa(s.stopHour.slice(0, 5))}` : getHoursLabel(),
      };
    });

    $('#infoPaneDetails').innerHTML = `
      <div class="details-grid">
        <div class="detail-tile full">
          <small>نام کامل و شعار</small>
          <strong>${escapeHtml(v.nameFa)} (${escapeHtml(v.brandEn)}) — ${escapeHtml(v.tagline)}</strong>
        </div>
        <div class="detail-tile full">
          <small>آدرس شعبه</small>
          <strong>${escapeHtml(v.address)}</strong>
        </div>
        <div class="detail-tile"><small>شهر / محدوده</small><strong>${escapeHtml(v.city)} — ${escapeHtml(v.area)}</strong></div>
        <div class="detail-tile"><small>حداقل سفارش</small><strong>${formatPrice(v.minOrder)} تومان</strong></div>
        <div class="detail-tile"><small>هزینه بسته‌بندی</small><strong>${v.hasPackaging ? 'دارد' : 'رایگان'}</strong></div>
        <div class="detail-tile"><small>روش تحویل</small><strong>${(v.deliveryServices || []).map((d) => escapeHtml(d.title)).join(' · ')}</strong></div>
        <div class="detail-tile full"><small>دسته‌بندی مجموعه</small><strong>${(v.productTypes || []).map(escapeHtml).join(' · ')}</strong></div>
        <div class="detail-tile full">
          <small>برنامه هفتگی ساعت کاری</small>
          <div class="schedule-grid">
            ${orderedDays.map((d) => `<div class="sched-day"><strong>${d.name}</strong><span>${d.hours}</span></div>`).join('')}
          </div>
        </div>
        <div class="detail-tile full">
          <small>مسیریابی</small>
          <div style="display:flex;gap:8px;margin-top:6px;flex-wrap:wrap">
            <a href="https://www.google.com/maps?q=${v.latitude},${v.longitude}" target="_blank" rel="noopener" class="cta-btn cta-primary small-btn">باز کردن در Google Maps</a>
          </div>
        </div>
      </div>
    `;

    renderReviewsPane();
    switchInfoPane(defaultPane);
    openModal('infoModal');
  }

  function renderReviewsPane() {
    const pane = $('#infoPaneReviews');
    const counts = {
      all: DATA.comments.length,
      pos: DATA.comments.filter((c) => c.rate >= 8).length,
      mid: DATA.comments.filter((c) => c.rate >= 5 && c.rate < 8).length,
      neg: DATA.comments.filter((c) => c.rate < 5).length,
    };
    const filtered = DATA.comments.filter((c) => {
      if (state.reviewFilter === 'pos') return c.rate >= 8;
      if (state.reviewFilter === 'mid') return c.rate >= 5 && c.rate < 8;
      if (state.reviewFilter === 'neg') return c.rate < 5;
      return true;
    });
    pane.innerHTML = `
      <div class="rating-mini-summary">${buildRatingSummaryHtml()}</div>
      <div class="reviews-filter-row">
        <button type="button" class="f-chip${state.reviewFilter === 'all' ? ' active' : ''}" data-rfilter="all">همه نظرات (${toFa(counts.all)})</button>
        <button type="button" class="f-chip${state.reviewFilter === 'pos' ? ' active' : ''}" data-rfilter="pos">مثبت ۸ تا ۱۰ (${toFa(counts.pos)})</button>
        <button type="button" class="f-chip${state.reviewFilter === 'mid' ? ' active' : ''}" data-rfilter="mid">متوسط ۵ تا ۷ (${toFa(counts.mid)})</button>
        <button type="button" class="f-chip${state.reviewFilter === 'neg' ? ' active' : ''}" data-rfilter="neg">انتقادی زیر ۵ (${toFa(counts.neg)})</button>
      </div>
      <div class="reviews-stack">
        ${filtered.map(buildReviewCardHtml).join('')}
      </div>
    `;

    $$('[data-rfilter]', pane).forEach((b) => {
      b.addEventListener('click', () => {
        state.reviewFilter = b.dataset.rfilter;
        renderReviewsPane();
      });
    });
  }

  async function handleSyncReviews() {
    const btn = $('#syncReviewsBtn');
    const meta = $('#syncMetaText');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'در حال همگام‌سازی...';
    }

    // 1. Try local Python backend first (/api/sync-reviews)
    try {
      const r = await fetch('/api/sync-reviews', { method: 'POST' });
      if (r.ok) {
        const res = await r.json();
        if (res.ok && Array.isArray(res.comments)) {
          applySyncedReviews(res.rating, res.comments, res.syncedAt);
          showToast(`${toFa(res.comments.length)} نظر با موفقیت از اسنپ‌فود همگام‌سازی و ذخیره شد.`);
          return;
        }
      }
    } catch { /* fallback to direct fetch */ }

    // 2. Try direct browser fetch to Snappfood (works if CORS permitted)
    try {
      const code = DATA.source?.vendorCode || 'xd8vrw';
      const q = 'client=WEBSITE&optionalClient=WEBSITE&deviceType=WEBSITE&appVersion=8.1.1';
      const revResp = await fetch(`https://apigw.snappfood.ir/menu-read-model/vendor-review/${code}?${q}`);
      if (!revResp.ok) throw new Error('review HTTP ' + revResp.status);
      const revData = (await revResp.json()).data || {};
      const rating = {
        scoreOutOf10: Number((revData.rate || 0).toFixed(2)),
        scoreOutOf5: Number(((revData.rate || 0) / 2).toFixed(2)),
        rateCount: Number(revData.rateCount || 0),
        reviewCount: Number(revData.reviewCount || 0),
        diversity: revData.rateDiversity || {},
      };
      const rawComments = [];
      for (let page = 0; page < 50; page++) {
        const cr = await fetch(`https://snappfood.ir/mobile/v1/restaurant/vendor-comment?vendorCode=${code}&page=${page}&${q}`);
        if (!cr.ok) break;
        const batch = (await cr.json()).data?.comments || [];
        if (!batch.length) break;
        rawComments.push(...batch);
      }
      const comments = rawComments.map((c) => ({
        id: c.commentId,
        date: c.date || '',
        createdDate: c.createdDate || '',
        sender: c.sender || 'کاربر اسنپ‌فود',
        commentText: (c.commentText || '').trim(),
        deliveryComment: (c.deliveryComment || '').trim(),
        rate: Number(c.rate || c.rating || 0),
        feeling: c.feeling || '',
        expeditionType: c.expeditionType || '',
        foods: (c.foods || []).map((f) => (f.title || '').trim()).filter(Boolean),
        replies: (c.replies || [])
          .map((rp) => ({
            sender: 'مدیریت سوخاری تردفیت',
            text: (rp.commentText || rp.text || rp.replyText || '').trim(),
            date: (rp.timestamp || rp.date || '').trim(),
          }))
          .filter((rp) => rp.text),
      }));
      const syncedAt = new Date().toLocaleString('fa-IR');
      applySyncedReviews(rating, comments, syncedAt);
      showToast(`${toFa(comments.length)} نظر جدید از اسنپ‌فود دریافت شد.`);
      return;
    } catch {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '↻ همگام‌سازی نظرات با اسنپ‌فود';
      }
      if (meta) {
        meta.textContent = 'اتصال مستقیم مرورگر به اسنپ‌فود توسط CORS محدود شده است؛ برای آپدیت دائمی از sync_snappfood_reviews.py استفاده کنید.';
      }
      showToast('برای همگام‌سازی بدون محدودیت مرورگر، اسکریپت sync_snappfood_reviews.py را اجرا کنید.');
    }
  }

  function applySyncedReviews(rating, comments, syncedAt) {
    DATA.vendor.rating = rating;
    DATA.comments = comments;
    DATA.source = DATA.source || {};
    DATA.source.lastReviewsSyncedAt = syncedAt;
    try {
      localStorage.setItem('tordfit_reviews_sync_v1', JSON.stringify({ rating, comments, syncedAt }));
    } catch { /* ignore */ }
    initVendorMeta();
    renderReviewsPane();
  }

  function switchInfoPane(paneName) {
    $$('.im-tab', $('#infoModalTabs')).forEach((b) => b.classList.toggle('active', b.dataset.pane === paneName));
    $('#infoPaneDetails').classList.toggle('hidden', paneName !== 'details');
    $('#infoPaneReviews').classList.toggle('hidden', paneName !== 'reviews');
  }

  // ─── Clean QR Code (NEVER points to Snappfood!) ───
  function getMenuQrUrl() {
    const custom = (DATA.source?.qrUrl || '').trim();
    if (custom && !custom.includes('snappfood.ir')) return custom;
    const loc = window.location.href.split('#')[0].split('?')[0];
    if (loc.startsWith('http://') || loc.startsWith('https://')) return loc;
    return 'https://tordfit.ir/';
  }

  function generateQrSvgString(url, sizePx = 220) {
    if (typeof window.qrcode !== 'function') return '<p style="color:#111;font-size:12px">QR Library missing</p>';
    const qr = window.qrcode(0, 'H');
    qr.addData(url, 'Byte');
    qr.make();
    const count = qr.getModuleCount();
    const quiet = 2;
    const total = count + quiet * 2;
    let paths = '';
    for (let r = 0; r < count; r++) {
      for (let c = 0; c < count; c++) {
        if (qr.isDark(r, c)) {
          paths += `<rect x="${c + quiet}" y="${r + quiet}" width="0.96" height="0.96" rx="0.24" fill="#0b0c10" />`;
        }
      }
    }
    return `
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="${sizePx}" height="${sizePx}" shape-rendering="geometricPrecision">
        <rect width="${total}" height="${total}" fill="#ffffff"/>
        ${paths}
      </svg>
    `;
  }

  function renderQrModal() {
    const url = getMenuQrUrl();
    $('#qrSvgHolder').innerHTML =
      generateQrSvgString(url, 200) +
      '<div class="qr-center-badge"><img src="assets/logo/tordfit-emblem.png" alt="" /></div>';
    $('#qrUrlCaption').textContent = url.length > 48 ? `${url.slice(0, 45)}...` : url;
    const hint = $('#qrLocalHint');
    if (hint) {
      hint.classList.toggle('hidden', url !== 'https://tordfit.ir/');
    }
  }

  function copyText(text, successMsg) {
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(text).then(() => showToast(successMsg)).catch(() => fallbackCopy(text, successMsg));
    } else {
      fallbackCopy(text, successMsg);
    }
  }

  function fallbackCopy(text, msg) {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); showToast(msg); } catch { /* ignore */ }
    ta.remove();
  }

  function openModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('hidden');
    document.body.style.overflow = 'hidden';
  }

  function closeModal(id) {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add('hidden');
    if ($$('.modal-backdrop:not(.hidden)').length === 0) {
      document.body.style.overflow = '';
    }
  }

  function bindEvents() {
    const header = $('#siteHeader');
    const heroImg = $('#heroCoverImg');
    window.addEventListener(
      'scroll',
      () => {
        const y = window.scrollY;
        header.classList.toggle('scrolled', y > 28);
        if (heroImg && y < 700) {
          heroImg.style.transform = `scale(1.06) translateY(${y * 0.12}px)`;
        }
      },
      { passive: true }
    );

    const searchInput = $('#searchInput');
    const clearBtn = $('#clearSearchBtn');
    searchInput.addEventListener('input', () => {
      state.search = searchInput.value;
      clearBtn.classList.toggle('hidden', !state.search);
      renderMenu();
    });
    clearBtn.addEventListener('click', () => {
      state.search = '';
      searchInput.value = '';
      clearBtn.classList.add('hidden');
      renderMenu();
    });

    $('#sortSelect').addEventListener('change', (e) => {
      state.sort = e.target.value;
      renderMenu();
    });

    $$('.f-chip', $('#filterChips')).forEach((chip) => {
      chip.addEventListener('click', () => {
        state.filterChip = chip.dataset.filter;
        $$('.f-chip', $('#filterChips')).forEach((c) => c.classList.toggle('active', c === chip));
        renderMenu();
      });
    });

    $('#resetFiltersBtn').addEventListener('click', () => {
      state.categoryId = 'ALL';
      state.filterChip = 'all';
      state.search = '';
      state.sort = 'default';
      searchInput.value = '';
      clearBtn.classList.add('hidden');
      $('#sortSelect').value = 'default';
      $$('.f-chip', $('#filterChips')).forEach((c) => c.classList.toggle('active', c.dataset.filter === 'all'));
      $$('.cat-tab').forEach((t) => {
        const act = t.dataset.catId === 'ALL';
        t.classList.toggle('active', act);
        t.setAttribute('aria-selected', String(act));
      });
      positionTabSlider(false);
      renderMenu();
    });

    const openQr = () => {
      renderQrModal();
      openModal('qrModal');
    };
    ['#openQrBtn', '#heroQrBtn', '#footerQrBtn'].forEach((s) => $(s)?.addEventListener('click', openQr));
    $('#openInfoBtn')?.addEventListener('click', () => renderInfoModal('details'));
    $('#footerInfoBtn')?.addEventListener('click', () => renderInfoModal('details'));
    $('#heroReviewsBtn')?.addEventListener('click', () => renderInfoModal('reviews'));
    $('#statRatingTile')?.addEventListener('click', () => renderInfoModal('reviews'));
    $('#viewAllReviewsBtn')?.addEventListener('click', () => renderInfoModal('reviews'));
    $('#openTrayBtn')?.addEventListener('click', () => { renderTrayModal(); openModal('trayModal'); });

    $$('.im-tab', $('#infoModalTabs')).forEach((b) => {
      b.addEventListener('click', () => switchInfoPane(b.dataset.pane));
    });

    $$('.m-nav-item').forEach((btn) => {
      btn.addEventListener('click', () => {
        const act = btn.dataset.action;
        if (act === 'menu') {
          state.categoryId = 'ALL';
          state.filterChip = 'all';
          $$('.cat-tab').forEach((t) => t.classList.toggle('active', t.dataset.catId === 'ALL'));
          $$('.f-chip', $('#filterChips')).forEach((c) => c.classList.toggle('active', c.dataset.filter === 'all'));
          positionTabSlider(false);
          renderMenu();
          $('#menuAnchor')?.scrollIntoView({ behavior: 'smooth' });
        } else if (act === 'top') {
          state.categoryId = 'ALL';
          state.filterChip = 'toprated';
          $$('.cat-tab').forEach((t) => t.classList.toggle('active', t.dataset.catId === 'ALL'));
          $$('.f-chip', $('#filterChips')).forEach((c) => c.classList.toggle('active', c.dataset.filter === 'toprated'));
          positionTabSlider(false);
          renderMenu();
          $('#menuAnchor')?.scrollIntoView({ behavior: 'smooth' });
        } else if (act === 'qr') {
          openQr();
        } else if (act === 'info') {
          renderInfoModal('reviews');
        } else if (act === 'tray') {
          renderTrayModal();
          openModal('trayModal');
        }
      });
    });

    $$('.modal-backdrop').forEach((bd) => {
      bd.addEventListener('click', (e) => {
        if (e.target === bd) closeModal(bd.id);
      });
    });
    $$('[data-close]').forEach((b) => {
      b.addEventListener('click', () => closeModal(b.dataset.close));
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        $$('.modal-backdrop:not(.hidden)').forEach((m) => closeModal(m.id));
      }
    });
  }

  initVendorMeta();
  renderSpotlight();
  renderCategoryTabs();
  renderMenu();
  updateTrayBadges();
  bindEvents();
  observeSections();
})();
