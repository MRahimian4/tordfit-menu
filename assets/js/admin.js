/* ═══════════════════════════════════════════════════════════════════════════
   TORD FIT | پنل مدیریت منو (Admin Panel)
   Dual mode:
     1. Server Mode (python sync_snappfood_reviews.py --serve): real auth + saves to disk
     2. Static/Browser Mode: localStorage live preview + 1-click export menu-data.js/json
   Default static credentials: admin / tordfit123 (changeable in Security tab)
   ═══════════════════════════════════════════════════════════════════════════ */

(() => {
  'use strict';

  const DEFAULT_AUTH = {
    username: 'admin',
    // SHA-256('tordfit123') computed lazily on boot
    passwordPlainFallback: 'tordfit123',
    passwordHash: '',
  };

  const FA = ['۰', '۱', '۲', '۳', '۴', '۵', '۶', '۷', '۸', '۹'];
  const toFa = (v) => String(v ?? '').replace(/\d/g, (d) => FA[d]);
  const formatPrice = (n) => toFa(Number(n || 0).toLocaleString('en-US'));
  const esc = (s) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  let serverMode = false;
  let authToken = sessionStorage.getItem('tordfit_admin_token') || '';
  let dataset = null;
  let editingAlias = null;
  let editingDraft = null;
  let toastTimer = null;

  function showToast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 2800);
  }

  async function sha256(str) {
    const buf = new TextEncoder().encode(str);
    const hash = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hash))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }

  async function getLocalAuth() {
    try {
      const saved = JSON.parse(localStorage.getItem('tordfit_admin_auth_v1') || 'null');
      if (saved && saved.username && saved.passwordHash) return saved;
    } catch { /* ignore */ }
    if (!DEFAULT_AUTH.passwordHash) {
      DEFAULT_AUTH.passwordHash = await sha256(DEFAULT_AUTH.passwordPlainFallback);
    }
    return { username: DEFAULT_AUTH.username, passwordHash: DEFAULT_AUTH.passwordHash };
  }

  function loadDataset() {
    let base = JSON.parse(JSON.stringify(window.TORDFIT_DATA || { vendor: {}, categories: [], products: [], comments: [], source: {} }));
    if (!serverMode) {
      try {
        const ov = JSON.parse(localStorage.getItem('tordfit_menu_override_v1') || 'null');
        if (ov && Array.isArray(ov.products) && Array.isArray(ov.categories)) base = ov;
      } catch { /* ignore */ }
    }
    try {
      const synced = JSON.parse(localStorage.getItem('tordfit_reviews_sync_v1') || 'null');
      if (!serverMode && synced && Array.isArray(synced.comments) && synced.rating) {
        base.comments = synced.comments;
        base.vendor.rating = synced.rating;
        base.source = base.source || {};
        base.source.lastReviewsSyncedAt = synced.syncedAt;
      }
    } catch { /* ignore */ }
    dataset = base;
  }

  async function detectServerMode() {
    try {
      const r = await fetch('/api/health', { cache: 'no-store' });
      if (r.ok) {
        const j = await r.json();
        serverMode = Boolean(j && j.ok && j.mode === 'server');
      }
    } catch {
      serverMode = false;
    }
  }

  function updateModeBadge() {
    const el = $('#modeBadge');
    if (serverMode) {
      el.textContent = 'حالت سرور لوکال (ذخیره دائمی روی فایل‌ها)';
    } else {
      el.textContent = 'حالت مرورگر (ذخیره در مرورگر + خروجی فایل)';
    }
  }

  async function persistDataset(silent = false) {
    // Keep minFinalPrice/maxFinalPrice in sync with base prices
    dataset.products.forEach((p) => {
      (p.variations || []).forEach((v) => {
        v.price = Math.max(0, Number(v.price || 0));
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

    if (serverMode) {
      try {
        const r = await fetch('/api/save-menu', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authToken}`,
          },
          body: JSON.stringify({ dataset }),
        });
        const j = await r.json();
        if (!r.ok || !j.ok) throw new Error(j.error || 'Save failed');
        try { localStorage.removeItem('tordfit_menu_override_v1'); } catch { /* ignore */ }
        if (!silent) showToast('تغییرات با موفقیت روی فایل‌های پروژه ذخیره شد.');
        return true;
      } catch (err) {
        showToast('خطا در ذخیره روی سرور: ' + err.message);
        return false;
      }
    } else {
      try {
        localStorage.setItem('tordfit_menu_override_v1', JSON.stringify(dataset));
        if (!silent) showToast('تغییرات در مرورگر ذخیره شد و فوراً در منو اعمال است.');
        return true;
      } catch {
        showToast('حافظه مرورگر پر است (تصویر کوچک‌تر آپلود کنید یا از خروجی فایل استفاده کنید).');
        return false;
      }
    }
  }

  // ─── Login / Logout ───
  async function handleLogin(e) {
    e.preventDefault();
    const errEl = $('#loginError');
    errEl.classList.add('hidden');
    const username = $('#loginUser').value.trim();
    const password = $('#loginPass').value;
    const pwHash = await sha256(password);

    if (serverMode) {
      try {
        const r = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, passwordHash: pwHash }),
        });
        const j = await r.json();
        if (!r.ok || !j.ok) {
          errEl.textContent = j.error || 'نام کاربری یا رمز عبور اشتباه است.';
          errEl.classList.remove('hidden');
          return;
        }
        authToken = j.token;
        sessionStorage.setItem('tordfit_admin_token', authToken);
        sessionStorage.setItem('tordfit_admin_logged_in', '1');
        enterDashboard();
      } catch {
        errEl.textContent = 'خطا در ارتباط با سرور لوکال.';
        errEl.classList.remove('hidden');
      }
    } else {
      const auth = await getLocalAuth();
      if (username !== auth.username || pwHash !== auth.passwordHash) {
        errEl.textContent = 'نام کاربری یا رمز عبور اشتباه است.';
        errEl.classList.remove('hidden');
        return;
      }
      sessionStorage.setItem('tordfit_admin_logged_in', '1');
      enterDashboard();
    }
  }

  function enterDashboard() {
    loadDataset();
    updateModeBadge();
    $('#loginView').classList.add('hidden');
    $('#adminApp').classList.remove('hidden');
    renderCategoryFilter();
    renderItemsList();
    renderCategoriesTab();
    renderVendorTab();
    renderReviewsTab();
    $('#newUsername').value = serverMode ? 'admin' : (JSON.parse(localStorage.getItem('tordfit_admin_auth_v1') || 'null')?.username || 'admin');
  }

  // ─── Tabs ───
  function switchTab(name) {
    $$('.a-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    $$('.tab-pane').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${name}`));
  }

  // ─── Items Tab ───
  function renderCategoryFilter() {
    const sel = $('#itemCatFilter');
    const cur = sel.value || 'ALL';
    sel.innerHTML =
      '<option value="ALL">همه دسته‌بندی‌ها</option>' +
      dataset.categories.map((c) => `<option value="${esc(c.id)}">${esc(c.title)}</option>`).join('');
    sel.value = cur;
  }

  function renderItemsList() {
    const q = ($('#itemSearch').value || '').trim().toLowerCase();
    const catFilter = $('#itemCatFilter').value || 'ALL';
    const filtered = dataset.products.filter((p) => {
      if (catFilter !== 'ALL' && String(p.primaryCategoryId) !== String(catFilter)) return false;
      if (q) {
        const hay = `${p.title} ${p.description} ${(p.ingredients || []).join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const wrap = $('#itemsList');
    if (!filtered.length) {
      wrap.innerHTML = '<div class="glass panel-box" style="text-align:center;color:var(--dim)">آیتمی یافت نشد.</div>';
      return;
    }

    wrap.innerHTML = filtered.map((p) => {
      const vars = p.variations || [];
      const minP = vars.length ? Math.min(...vars.map((v) => v.price)) : 0;
      const maxP = vars.length ? Math.max(...vars.map((v) => v.price)) : 0;
      const priceStr = minP === maxP ? `${formatPrice(minP)} تومان` : `${formatPrice(minP)} تا ${formatPrice(maxP)} تومان`;
      const allOff = vars.length > 0 && vars.every((v) => v.active === false);

      return `
        <div class="admin-item-row">
          <img src="${esc(p.images?.[0] || 'assets/images/snappfood/vendor_cover_hero.jpg')}" alt="${esc(p.title)}" />
          <div class="ai-info">
            <div class="ai-title">
              <span>${esc(p.title)}</span>
              <span class="ai-pill">${esc(p.primaryCategoryTitle || '')}</span>
              ${allOff ? '<span class="ai-pill off">ناموجود</span>' : ''}
            </div>
            <div class="ai-meta">${priceStr} · ${toFa(vars.length)} تنوع</div>
          </div>
          <div class="ai-actions">
            <button type="button" class="btn btn-glass btn-sm" data-move-up="${esc(p.alias)}" title="بالا">↑</button>
            <button type="button" class="btn btn-glass btn-sm" data-move-dn="${esc(p.alias)}" title="پایین">↓</button>
            <button type="button" class="btn btn-glass btn-sm" data-toggle-avail="${esc(p.alias)}">${allOff ? 'موجود کردن' : 'ناموجود'}</button>
            <button type="button" class="btn btn-primary btn-sm" data-edit="${esc(p.alias)}">ویرایش</button>
            <button type="button" class="btn btn-danger-ghost btn-sm" data-del="${esc(p.alias)}">حذف</button>
          </div>
        </div>
      `;
    }).join('');

    $$('[data-edit]', wrap).forEach((b) => b.addEventListener('click', () => openItemEditor(b.dataset.edit)));
    $$('[data-del]', wrap).forEach((b) => b.addEventListener('click', () => deleteItem(b.dataset.del)));
    $$('[data-toggle-avail]', wrap).forEach((b) => b.addEventListener('click', () => toggleItemAvailability(b.dataset.toggleAvail)));
    $$('[data-move-up]', wrap).forEach((b) => b.addEventListener('click', () => moveItem(b.dataset.moveUp, -1)));
    $$('[data-move-dn]', wrap).forEach((b) => b.addEventListener('click', () => moveItem(b.dataset.moveDn, 1)));
  }

  function moveItem(alias, dir) {
    const idx = dataset.products.findIndex((p) => p.alias === alias);
    const target = idx + dir;
    if (idx < 0 || target < 0 || target >= dataset.products.length) return;
    const [item] = dataset.products.splice(idx, 1);
    dataset.products.splice(target, 0, item);
    // Sync order inside its primary category too
    const cat = dataset.categories.find((c) => String(c.id) === String(item.primaryCategoryId));
    if (cat) {
      const ci = cat.productAliases.indexOf(alias);
      const ct = ci + dir;
      if (ci >= 0 && ct >= 0 && ct < cat.productAliases.length) {
        const [a] = cat.productAliases.splice(ci, 1);
        cat.productAliases.splice(ct, 0, a);
      }
    }
    persistDataset(true);
    renderItemsList();
  }

  function toggleItemAvailability(alias) {
    const p = dataset.products.find((x) => x.alias === alias);
    if (!p) return;
    const allOff = p.variations.every((v) => v.active === false);
    p.variations.forEach((v) => { v.active = allOff; });
    persistDataset(false);
    renderItemsList();
  }

  function deleteItem(alias) {
    const p = dataset.products.find((x) => x.alias === alias);
    if (!p) return;
    if (!confirm(`آیا از حذف «${p.title}» مطمئن هستید؟`)) return;
    dataset.products = dataset.products.filter((x) => x.alias !== alias);
    dataset.categories.forEach((c) => {
      c.productAliases = c.productAliases.filter((a) => a !== alias);
      c.count = c.productAliases.length;
    });
    persistDataset(false);
    renderItemsList();
  }

  // ─── Item Editor Modal ───
  function openItemEditor(alias = null) {
    editingAlias = alias;
    if (alias) {
      const src = dataset.products.find((p) => p.alias === alias);
      if (!src) return;
      editingDraft = JSON.parse(JSON.stringify(src));
      $('#editorTitle').textContent = `ویرایش: ${src.title}`;
    } else {
      const firstCat = dataset.categories[0] || { id: 1, title: 'سوخاری' };
      editingDraft = {
        alias: `custom:${Date.now()}`,
        id: null,
        title: '',
        snappfoodTitle: '',
        description: '',
        ingredients: [],
        primaryCategoryId: firstCat.id,
        primaryCategoryTitle: firstCat.title,
        categoryIds: [firstCat.id],
        images: ['assets/images/snappfood/vendor_cover_hero.jpg'],
        isRepresentativeImage: false,
        rate: 0,
        isWeighted: false,
        isCombo: false,
        isBox: false,
        variations: [{ id: Date.now(), title: '', price: 0, discountAmount: 0, discountRatio: 0, finalPrice: 0, active: true, rate: 0 }],
      };
      $('#editorTitle').textContent = 'افزودن غذای جدید';
    }
    renderEditorBody();
    $('#editorModal').classList.remove('hidden');
  }

  function renderEditorBody() {
    const d = editingDraft;
    const ingStr = (d.ingredients || []).join('، ');
    const imgSrc = d.images?.[0] || 'assets/images/snappfood/vendor_cover_hero.jpg';

    $('#editorBody').innerHTML = `
      <div class="form-grid">
        <div class="field">
          <label>نام غذا</label>
          <input id="edTitle" type="text" value="${esc(d.title)}" placeholder="مثلاً فیله استریپس ۳ تکه" />
        </div>
        <div class="field">
          <label>دسته‌بندی</label>
          <select id="edCat">
            ${dataset.categories.map((c) => `<option value="${esc(c.id)}" ${String(c.id) === String(d.primaryCategoryId) ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}
          </select>
        </div>
        <div class="field full">
          <label>توضیحات کامل</label>
          <textarea id="edDesc" placeholder="توضیحات و محتویات غذا...">${esc(d.description)}</textarea>
        </div>
        <div class="field full">
          <label>چیپ‌های ترکیبات (با کاما فارسی یا انگلیسی جدا کنید)</label>
          <input id="edIngs" type="text" value="${esc(ingStr)}" placeholder="۳ تکه فیله، سیب زمینی، سالاد کلم، سس سیر" />
        </div>
        <div class="field">
          <label>امتیاز (۰ تا ۱۰)</label>
          <input id="edRate" type="number" step="0.1" min="0" max="10" dir="ltr" value="${Number(d.rate || 0)}" />
        </div>
        <div class="field" style="justify-content:flex-end">
          <div style="display:flex;gap:14px;flex-wrap:wrap">
            <label class="check-line"><input id="edBox" type="checkbox" ${d.isBox ? 'checked' : ''} /> باکس اشتراکی</label>
            <label class="check-line"><input id="edCombo" type="checkbox" ${d.isCombo ? 'checked' : ''} /> دورچین کامل</label>
            <label class="check-line"><input id="edWeighted" type="checkbox" ${d.isWeighted ? 'checked' : ''} /> وزنی</label>
          </div>
        </div>
      </div>

      <div class="field">
        <label>تصویر غذا</label>
        <div class="img-preview-row">
          <img id="edImgPreview" src="${esc(imgSrc)}" alt="" />
          <div style="flex:1;min-width:220px;display:flex;flex-direction:column;gap:8px">
            <input id="edImgUrl" type="text" dir="ltr" value="${esc(d.images?.[0] || '')}" placeholder="آدرس تصویر یا مسیر assets/..." />
            <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
              <label class="btn btn-glass btn-sm" style="cursor:pointer">
                آپلود تصویر از دستگاه
                <input id="edImgFile" type="file" accept="image/*" hidden />
              </label>
              <label class="check-line" style="display:none"><input id="edRepImg" type="checkbox" ${d.isRepresentativeImage ? 'checked' : ''} /></label>
            </div>
          </div>
        </div>
      </div>

      <div class="field">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <label>قیمت و تنوع‌ها (وزن / تعداد / طعم)</label>
          <button type="button" id="edAddVarBtn" class="btn btn-glass btn-sm">+ افزودن تنوع</button>
        </div>
        <div id="edVarsWrap" style="display:flex;flex-direction:column;gap:8px;margin-top:6px">
          ${(d.variations || []).map((v, idx) => `
            <div class="var-edit-row" data-vidx="${idx}">
              <input type="text" class="v-title" value="${esc(v.title || '')}" placeholder="عنوان (مثلاً ۵۰۰ گرم یا خالی)" />
              <input type="number" class="v-price" dir="ltr" value="${Number(v.price || 0)}" placeholder="قیمت (تومان)" />
              <label class="check-line"><input type="checkbox" class="v-active" ${v.active !== false ? 'checked' : ''} /> موجود</label>
              <button type="button" class="btn btn-danger-ghost btn-sm v-del">حذف</button>
            </div>
          `).join('')}
        </div>
      </div>
    `;

    $('#edImgUrl').addEventListener('input', (e) => {
      const val = e.target.value.trim();
      if (val) $('#edImgPreview').src = val;
    });

    $('#edImgFile').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = String(reader.result || '');
        if (serverMode) {
          try {
            const r = await fetch('/api/upload-image', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
              body: JSON.stringify({ dataUrl }),
            });
            const j = await r.json();
            if (r.ok && j.ok) {
              $('#edImgUrl').value = j.path;
              $('#edImgPreview').src = j.path;
              showToast('تصویر در پوشه uploads ذخیره شد.');
              return;
            }
          } catch { /* fallback to base64 */ }
        }
        // Static browser mode: compress to JPEG dataURL so localStorage stays light
        const compressed = await compressImageDataUrl(dataUrl, 720, 0.8);
        $('#edImgUrl').value = compressed;
        $('#edImgPreview').src = compressed;
        showToast('تصویر بارگذاری شد.');
      };
      reader.readAsDataURL(file);
    });

    $('#edAddVarBtn').addEventListener('click', () => {
      syncDraftFromInputs();
      editingDraft.variations.push({ id: Date.now(), title: '', price: 0, discountAmount: 0, discountRatio: 0, finalPrice: 0, active: true, rate: 0 });
      renderEditorBody();
    });

    $$('.v-del', $('#edVarsWrap')).forEach((btn) => {
      btn.addEventListener('click', () => {
        syncDraftFromInputs();
        if (editingDraft.variations.length <= 1) {
          showToast('حداقل یک قیمت باید باقی بماند.');
          return;
        }
        const idx = Number(btn.closest('.var-edit-row').dataset.vidx);
        editingDraft.variations.splice(idx, 1);
        renderEditorBody();
      });
    });
  }

  function compressImageDataUrl(dataUrl, maxDim = 720, quality = 0.8) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * scale);
        c.height = Math.round(img.height * scale);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        resolve(c.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  }

  function syncDraftFromInputs() {
    const d = editingDraft;
    d.title = $('#edTitle').value.trim();
    const catId = Number($('#edCat').value);
    const cat = dataset.categories.find((c) => Number(c.id) === catId) || dataset.categories[0];
    d.primaryCategoryId = cat.id;
    d.primaryCategoryTitle = cat.title;
    d.categoryIds = [cat.id];
    d.description = $('#edDesc').value.trim();
    d.ingredients = $('#edIngs').value.replace(/،/g, ',').split(',').map((s) => s.trim()).filter(Boolean);
    d.rate = Math.max(0, Math.min(10, Number($('#edRate').value || 0)));
    d.isBox = $('#edBox').checked;
    d.isCombo = $('#edCombo').checked;
    d.isWeighted = $('#edWeighted').checked;
    const imgUrl = $('#edImgUrl').value.trim() || 'assets/images/snappfood/vendor_cover_hero.jpg';
    d.images = [imgUrl, ...(d.images?.slice(1) || [])];
    d.isRepresentativeImage = $('#edRepImg').checked;
    d.variations = $$('.var-edit-row', $('#edVarsWrap')).map((row, idx) => {
      const prev = d.variations[idx] || {};
      const price = Math.max(0, Number($('.v-price', row).value || 0));
      return {
        ...prev,
        id: prev.id || Date.now() + idx,
        title: $('.v-title', row).value.trim(),
        price,
        finalPrice: price,
        discountAmount: 0,
        discountRatio: 0,
        active: $('.v-active', row).checked,
      };
    });
  }

  async function saveEditedItem() {
    syncDraftFromInputs();
    if (!editingDraft.title) {
      showToast('نام غذا نمی‌تواند خالی باشد.');
      return;
    }

    if (editingAlias) {
      const idx = dataset.products.findIndex((p) => p.alias === editingAlias);
      const oldCatId = dataset.products[idx]?.primaryCategoryId;
      if (idx >= 0) dataset.products[idx] = editingDraft;
      if (String(oldCatId) !== String(editingDraft.primaryCategoryId)) {
        const oldCat = dataset.categories.find((c) => String(c.id) === String(oldCatId));
        if (oldCat) oldCat.productAliases = oldCat.productAliases.filter((a) => a !== editingAlias);
        const newCat = dataset.categories.find((c) => String(c.id) === String(editingDraft.primaryCategoryId));
        if (newCat && !newCat.productAliases.includes(editingAlias)) newCat.productAliases.push(editingAlias);
      }
    } else {
      dataset.products.unshift(editingDraft);
      const cat = dataset.categories.find((c) => String(c.id) === String(editingDraft.primaryCategoryId));
      if (cat) cat.productAliases.unshift(editingDraft.alias);
    }

    dataset.categories.forEach((c) => {
      c.count = c.productAliases.filter((a) => dataset.products.some((p) => p.alias === a)).length;
    });

    await persistDataset(false);
    $('#editorModal').classList.add('hidden');
    renderCategoryFilter();
    renderItemsList();
    renderCategoriesTab();
  }

  // ─── Categories Tab ───
  function renderCategoriesTab() {
    const wrap = $('#categoriesList');
    wrap.innerHTML = dataset.categories.map((c, idx) => `
      <div class="cat-row" data-cidx="${idx}">
        <input type="text" class="c-title" value="${esc(c.title)}" />
        <span class="ai-pill">${toFa(c.productAliases.length)} آیتم</span>
        <button type="button" class="btn btn-glass btn-sm c-up">↑</button>
        <button type="button" class="btn btn-glass btn-sm c-dn">↓</button>
        <button type="button" class="btn btn-danger-ghost btn-sm c-del">حذف</button>
      </div>
    `).join('');

    $$('.cat-row', wrap).forEach((row) => {
      const idx = Number(row.dataset.cidx);
      $('.c-title', row).addEventListener('change', (e) => {
        const val = e.target.value.trim();
        if (!val) return;
        dataset.categories[idx].title = val;
        dataset.products.forEach((p) => {
          if (String(p.primaryCategoryId) === String(dataset.categories[idx].id)) p.primaryCategoryTitle = val;
        });
        persistDataset(false);
        renderCategoryFilter();
        renderItemsList();
      });
      $('.c-up', row).addEventListener('click', () => {
        if (idx <= 0) return;
        const [c] = dataset.categories.splice(idx, 1);
        dataset.categories.splice(idx - 1, 0, c);
        persistDataset(true);
        renderCategoriesTab();
      });
      $('.c-dn', row).addEventListener('click', () => {
        if (idx >= dataset.categories.length - 1) return;
        const [c] = dataset.categories.splice(idx, 1);
        dataset.categories.splice(idx + 1, 0, c);
        persistDataset(true);
        renderCategoriesTab();
      });
      $('.c-del', row).addEventListener('click', () => {
        const c = dataset.categories[idx];
        if (c.productAliases.length > 0) {
          showToast('ابتدا غذاهای داخل این دسته‌بندی را منتقل یا حذف کنید.');
          return;
        }
        dataset.categories.splice(idx, 1);
        persistDataset(false);
        renderCategoriesTab();
        renderCategoryFilter();
      });
    });
  }

  // ─── Vendor Info & QR Tab ───
  function renderVendorTab() {
    const v = dataset.vendor || {};
    const sg = (v.scheduleGroups && v.scheduleGroups[0]) || { startHour: '11:30', stopHour: '23:15' };
    $('#vendorForm').innerHTML = `
      <div class="field"><label>نام فارسی رستوران</label><input id="vfNameFa" value="${esc(v.nameFa || '')}" /></div>
      <div class="field"><label>نام انگلیسی برند</label><input id="vfBrandEn" dir="ltr" value="${esc(v.brandEn || '')}" /></div>
      <div class="field full"><label>شعار بالای منو</label><input id="vfTagline" value="${esc(v.tagline || '')}" /></div>
      <div class="field"><label>شهر</label><input id="vfCity" value="${esc(v.city || '')}" /></div>
      <div class="field"><label>محدوده</label><input id="vfArea" value="${esc(v.area || '')}" /></div>
      <div class="field full"><label>آدرس دقیق</label><input id="vfAddress" value="${esc(v.address || '')}" /></div>
      <div class="field"><label>ساعت شروع</label><input id="vfStart" dir="ltr" value="${esc(sg.startHour)}" /></div>
      <div class="field"><label>ساعت پایان</label><input id="vfStop" dir="ltr" value="${esc(sg.stopHour)}" /></div>
      <div class="field"><label>حداقل سفارش (تومان)</label><input id="vfMinOrder" type="number" dir="ltr" value="${Number(v.minOrder || 0)}" /></div>
      <div class="field">
        <label>وضعیت دستی باز/بسته</label>
        <select id="vfOpenMode">
          <option value="" ${!v.manualOpenOverride ? 'selected' : ''}>اتوماتیک (طبق ساعت تهران)</option>
          <option value="open" ${v.manualOpenOverride === 'open' ? 'selected' : ''}>همیشه باز</option>
          <option value="closed" ${v.manualOpenOverride === 'closed' ? 'selected' : ''}>فعلاً بسته</option>
        </select>
      </div>
      <div class="field full">
        <label>لینک مقصد QR Code (آدرس سایت منو)</label>
        <input id="vfQrUrl" type="url" dir="ltr" value="${esc(dataset.source?.qrUrl || '')}" placeholder="https://your-site.netlify.app/" />
      </div>
    `;
  }

  async function saveVendorInfo() {
    const qrUrl = $('#vfQrUrl').value.trim();
    if (qrUrl.includes('snappfood.ir')) {
      showToast('لینک مقصد QR نباید به اسنپ‌فود اشاره کند.');
      return;
    }
    const v = dataset.vendor;
    v.nameFa = $('#vfNameFa').value.trim();
    v.brandEn = $('#vfBrandEn').value.trim();
    v.tagline = $('#vfTagline').value.trim();
    v.city = $('#vfCity').value.trim();
    v.area = $('#vfArea').value.trim();
    v.address = $('#vfAddress').value.trim();
    v.minOrder = Number($('#vfMinOrder').value || 0);
    v.manualOpenOverride = $('#vfOpenMode').value;
    v.scheduleGroups = [{ startHour: $('#vfStart').value.trim() || '11:30', stopHour: $('#vfStop').value.trim() || '23:15', weekdays: v.scheduleGroups?.[0]?.weekdays || [] }];
    dataset.source = dataset.source || {};
    dataset.source.qrUrl = qrUrl;
    await persistDataset(false);
  }

  // ─── Reviews Sync Tab ───
  function renderReviewsTab() {
    const last = dataset.source?.lastReviewsSyncedAt || dataset.source?.extractedAt || '-';
    $('#adminSyncMeta').textContent = `آخرین همگام‌سازی: ${toFa(last)} | تعداد نظرات: ${toFa(dataset.comments.length)} | امتیاز: ${toFa(Number(dataset.vendor.rating?.scoreOutOf10 || 0).toFixed(1))} از ۱۰`;
    const wrap = $('#adminReviewsList');
    wrap.innerHTML = dataset.comments.map((c, idx) => `
      <div class="rev-admin-card">
        <div>
          <strong>${esc(c.sender)}</strong> · <span style="color:var(--gold)">★ ${toFa(c.rate)}/۱۰</span> · <small style="color:var(--muted)">${esc(c.date)}</small>
          <p style="margin:4px 0 0;color:var(--dim)">${esc(c.commentText || 'امتیاز بدون متن')}</p>
        </div>
        <button type="button" class="btn btn-danger-ghost btn-sm" data-rdel="${idx}">حذف</button>
      </div>
    `).join('');

    $$('[data-rdel]', wrap).forEach((b) => {
      b.addEventListener('click', () => {
        const i = Number(b.dataset.rdel);
        dataset.comments.splice(i, 1);
        persistDataset(false);
        renderReviewsTab();
      });
    });
  }

  async function syncReviewsNow() {
    const btn = $('#adminSyncBtn');
    btn.disabled = true;
    btn.textContent = 'در حال همگام‌سازی...';
    try {
      const r = await fetch('/api/sync-reviews', { method: 'POST' });
      if (r.ok) {
        const j = await r.json();
        if (j.ok) {
          dataset.vendor.rating = j.rating;
          dataset.comments = j.comments;
          dataset.source.lastReviewsSyncedAt = j.syncedAt;
          renderReviewsTab();
          showToast(`${toFa(j.comments.length)} نظر از اسنپ‌فود همگام‌سازی و ذخیره شد.`);
          btn.disabled = false;
          btn.textContent = '↻ همگام‌سازی الان';
          return;
        }
      }
    } catch { /* try direct fetch */ }

    try {
      const code = dataset.source?.vendorCode || 'xd8vrw';
      const q = 'client=WEBSITE&optionalClient=WEBSITE&deviceType=WEBSITE&appVersion=8.1.1';
      const rv = (await (await fetch(`https://apigw.snappfood.ir/menu-read-model/vendor-review/${code}?${q}`)).json()).data || {};
      const rating = {
        scoreOutOf10: Number((rv.rate || 0).toFixed(2)),
        scoreOutOf5: Number(((rv.rate || 0) / 2).toFixed(2)),
        rateCount: Number(rv.rateCount || 0),
        reviewCount: Number(rv.reviewCount || 0),
        diversity: rv.rateDiversity || {},
      };
      const raw = [];
      for (let page = 0; page < 50; page++) {
        const batch = (await (await fetch(`https://snappfood.ir/mobile/v1/restaurant/vendor-comment?vendorCode=${code}&page=${page}&${q}`)).json()).data?.comments || [];
        if (!batch.length) break;
        raw.push(...batch);
      }
      dataset.comments = raw.map((c) => ({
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
        replies: (c.replies || []).map((rp) => ({ sender: 'مدیریت سوخاری تردفیت', text: (rp.commentText || rp.text || '').trim(), date: (rp.timestamp || rp.date || '').trim() })).filter((rp) => rp.text),
      }));
      dataset.vendor.rating = rating;
      dataset.source.lastReviewsSyncedAt = new Date().toLocaleString('fa-IR');
      await persistDataset(false);
      renderReviewsTab();
    } catch {
      showToast('به‌دلیل محدودیت CORS مرورگر، برای همگام‌سازی واقعی `python sync_snappfood_reviews.py` را اجرا کنید.');
    }
    btn.disabled = false;
    btn.textContent = '↻ همگام‌سازی الان';
  }

  // ─── Exports & Credentials ───
  function downloadFile(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    showToast(`فایل ${filename} دانلود شد.`);
  }

  async function saveCredentials() {
    const username = $('#newUsername').value.trim();
    const pass = $('#newPassword').value;
    if (username.length < 3 || pass.length < 4) {
      showToast('نام کاربری حداقل ۳ و رمز عبور حداقل ۴ کاراکتر باشد.');
      return;
    }
    const passwordHash = await sha256(pass);
    if (serverMode) {
      const r = await fetch('/api/change-credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ username, passwordHash }),
      });
      if (r.ok) {
        showToast('نام کاربری و رمز عبور روی سرور به‌روز شد.');
      } else {
        showToast('خطا در تغییر رمز عبور.');
      }
    } else {
      localStorage.setItem('tordfit_admin_auth_v1', JSON.stringify({ username, passwordHash }));
      showToast('نام کاربری و رمز عبور جدید در مرورگر ذخیره شد.');
    }
    $('#newPassword').value = '';
  }

  // ─── Bind Events & Boot ───
  async function init() {
    await detectServerMode();
    $('#loginForm').addEventListener('submit', handleLogin);
    $$('.a-tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
    $('#itemSearch').addEventListener('input', renderItemsList);
    $('#itemCatFilter').addEventListener('change', renderItemsList);
    $('#addNewItemBtn').addEventListener('click', () => openItemEditor(null));
    $('#saveAllBtn').addEventListener('click', () => persistDataset(false));
    $('#saveVendorBtn').addEventListener('click', saveVendorInfo);
    $('#adminSyncBtn').addEventListener('click', syncReviewsNow);
    $('#saveCredsBtn').addEventListener('click', saveCredentials);
    $('#saveItemBtn').addEventListener('click', saveEditedItem);
    $('#closeEditorBtn').addEventListener('click', () => $('#editorModal').classList.add('hidden'));
    $('#cancelEditorBtn').addEventListener('click', () => $('#editorModal').classList.add('hidden'));
    $('#addCatBtn').addEventListener('click', () => {
      const title = $('#newCatInput').value.trim();
      if (!title) return;
      dataset.categories.push({ id: Date.now(), title, productAliases: [], count: 0 });
      $('#newCatInput').value = '';
      persistDataset(false);
      renderCategoriesTab();
      renderCategoryFilter();
    });
    $('#exportJsBtn').addEventListener('click', () => {
      const content = '// Tord Fit digital menu dataset\nwindow.TORDFIT_DATA = ' + JSON.stringify(dataset, null, 2) + ';\n';
      downloadFile(content, 'menu-data.js', 'application/javascript;charset=utf-8');
    });
    $('#exportJsonBtn').addEventListener('click', () => {
      downloadFile(JSON.stringify(dataset, null, 2), 'menu-data.json', 'application/json;charset=utf-8');
    });
    $('#resetDefaultBtn').addEventListener('click', () => {
      if (!confirm('تمام تغییرات ذخیره شده در مرورگر پاک و فایل اصلی بارگذاری شود؟')) return;
      localStorage.removeItem('tordfit_menu_override_v1');
      localStorage.removeItem('tordfit_reviews_sync_v1');
      loadDataset();
      renderCategoryFilter();
      renderItemsList();
      renderCategoriesTab();
      renderVendorTab();
      renderReviewsTab();
      showToast('دیتای اولیه بازیابی شد.');
    });
    $('#logoutBtn').addEventListener('click', () => {
      sessionStorage.removeItem('tordfit_admin_logged_in');
      sessionStorage.removeItem('tordfit_admin_token');
      authToken = '';
      $('#adminApp').classList.add('hidden');
      $('#loginView').classList.remove('hidden');
      $('#loginPass').value = '';
    });

    if (sessionStorage.getItem('tordfit_admin_logged_in') === '1' && (!serverMode || authToken)) {
      enterDashboard();
    }
  }

  init();
})();
