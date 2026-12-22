/* ═══════════════════════════════════════════════════════════════════════════
   TORD FIT | پنل مدیریت منو (Hardened Local-Only Admin Panel)
   Security:
     - ZERO hardcoded passwords or client-side auth fallbacks
     - Requires hardened local Python server (python sync_snappfood_reviews.py --serve)
     - Salted PBKDF2-HMAC-SHA256 verification & expiring sessions handled server-side
     - Full URL sanitization & HTML escaping against XSS
     - Full Site Info, Branding, Location, Maps, Hours, Delivery & QR editing
   ═══════════════════════════════════════════════════════════════════════════ */

(() => {
  'use strict';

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
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  let serverMode = false;
  let authToken = sessionStorage.getItem('tordfit_admin_token') || '';
  let currentUser = '';
  let dataset = null;
  let editingAlias = null;
  let editingDraft = null;
  let toastTimer = null;

  function showToast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 3000);
  }

  function isLocalhostOrigin() {
    const h = (location.hostname || '').toLowerCase();
    return h === '127.0.0.1' || h === 'localhost';
  }

  async function detectServerMode() {
    if (!isLocalhostOrigin()) {
      serverMode = false;
      return;
    }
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

  async function validateExistingSession() {
    if (!serverMode || !authToken) return false;
    try {
      const r = await fetch('/api/session', {
        headers: { Authorization: `Bearer ${authToken}` },
        cache: 'no-store',
      });
      if (!r.ok) return false;
      const j = await r.json();
      if (j && j.ok) {
        currentUser = j.username || '';
        return true;
      }
    } catch { /* ignore */ }
    return false;
  }

  async function loadDatasetFromDisk() {
    try {
      const r = await fetch('data/menu-data.json', { cache: 'no-store' });
      if (r.ok) {
        const fresh = await r.json();
        if (fresh && Array.isArray(fresh.products) && Array.isArray(fresh.categories)) {
          dataset = fresh;
          return;
        }
      }
    } catch { /* fallback to bundled script */ }
    dataset = JSON.parse(
      JSON.stringify(window.TORDFIT_DATA || { vendor: {}, categories: [], products: [], comments: [], source: {} })
    );
  }

  function updateModeBadge() {
    const el = $('#modeBadge');
    el.textContent = serverMode
      ? `سرور لوکال امن (${currentUser || 'admin'}) — ذخیره مستقیم روی فایل‌ها`
      : 'غیرفعال (نیاز به اجرای سرور لوکال)';
  }

  async function persistDataset(silent = false) {
    if (!serverMode || !authToken) {
      showToast('برای ذخیره تغییرات، ابتدا با سرور لوکال وارد شوید.');
      return false;
    }

    (dataset.products || []).forEach((p) => {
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
      if (r.status === 401) {
        forceLogout('نشست شما منقضی شده است. دوباره وارد شوید.');
        return false;
      }
      if (!r.ok || !j.ok) throw new Error(j.error || 'خطا در ذخیره اطلاعات');
      if (!silent) showToast('تغییرات با موفقیت روی فایل‌های پروژه ذخیره شد.');
      return true;
    } catch (err) {
      showToast('خطا در ذخیره: ' + err.message);
      return false;
    }
  }

  function forceLogout(msg = '') {
    sessionStorage.removeItem('tordfit_admin_token');
    authToken = '';
    currentUser = '';
    $('#adminApp').classList.add('hidden');
    $('#loginView').classList.remove('hidden');
    $('#loginPass').value = '';
    if (msg) {
      const errEl = $('#loginError');
      errEl.textContent = msg;
      errEl.classList.remove('hidden');
    }
  }

  // ─── Login / Logout ───
  async function handleLogin(e) {
    e.preventDefault();
    const errEl = $('#loginError');
    errEl.classList.add('hidden');

    if (!serverMode) {
      errEl.textContent = 'پنل مدیریت روی هاست عمومی غیرفعال است.';
      errEl.classList.remove('hidden');
      return;
    }

    const username = $('#loginUser').value.trim();
    const password = $('#loginPass').value;

    try {
      const r = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const j = await r.json();
      if (!r.ok || !j.ok) {
        errEl.textContent = j.error || 'نام کاربری یا رمز عبور اشتباه است.';
        errEl.classList.remove('hidden');
        return;
      }
      authToken = j.token;
      currentUser = j.username || username;
      sessionStorage.setItem('tordfit_admin_token', authToken);
      $('#loginPass').value = '';
      await enterDashboard();
    } catch {
      errEl.textContent = 'خطا در ارتباط با سرور لوکال.';
      errEl.classList.remove('hidden');
    }
  }

  async function enterDashboard() {
    await loadDatasetFromDisk();
    updateModeBadge();
    $('#loginView').classList.add('hidden');
    $('#adminApp').classList.remove('hidden');
    renderCategoryFilter();
    renderItemsList();
    renderCategoriesTab();
    renderVendorTab();
    renderReviewsTab();
    $('#newUsername').value = currentUser || 'admin';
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

    const currency = esc(dataset.source?.currency || 'تومان');
    wrap.innerHTML = filtered.map((p) => {
      const vars = p.variations || [];
      const minP = vars.length ? Math.min(...vars.map((v) => v.price)) : 0;
      const maxP = vars.length ? Math.max(...vars.map((v) => v.price)) : 0;
      const priceStr = minP === maxP ? `${formatPrice(minP)} ${currency}` : `${formatPrice(minP)} تا ${formatPrice(maxP)} ${currency}`;
      const allOff = vars.length > 0 && vars.every((v) => v.active === false);
      const thumb = safeUrl(p.images?.[0], 'assets/images/snappfood/vendor_cover_hero.jpg');

      return `
        <div class="admin-item-row">
          <img src="${esc(thumb)}" alt="${esc(p.title)}" />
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
    const imgSrc = safeUrl(d.images?.[0], 'assets/images/snappfood/vendor_cover_hero.jpg');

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
                <input id="edImgFile" type="file" accept="image/png,image/jpeg,image/webp" hidden />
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
              <input type="number" class="v-price" dir="ltr" value="${Number(v.price || 0)}" placeholder="قیمت" />
              <label class="check-line"><input type="checkbox" class="v-active" ${v.active !== false ? 'checked' : ''} /> موجود</label>
              <button type="button" class="btn btn-danger-ghost btn-sm v-del">حذف</button>
            </div>
          `).join('')}
        </div>
      </div>
    `;

    $('#edImgUrl').addEventListener('input', (e) => {
      const val = safeUrl(e.target.value.trim());
      if (val) $('#edImgPreview').src = val;
    });

    $('#edImgFile').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const path = await uploadImageFile(file);
      if (path) {
        $('#edImgUrl').value = path;
        $('#edImgPreview').src = path;
      }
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

  async function uploadImageFile(file) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = String(reader.result || '');
        try {
          const r = await fetch('/api/upload-image', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
            body: JSON.stringify({ dataUrl }),
          });
          const j = await r.json();
          if (r.ok && j.ok) {
            showToast('تصویر در پوشه uploads ذخیره شد.');
            resolve(j.path);
            return;
          }
          showToast(j.error || 'خطا در آپلود تصویر.');
        } catch {
          showToast('خطا در ارسال تصویر به سرور.');
        }
        resolve('');
      };
      reader.readAsDataURL(file);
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
    const imgUrl = safeUrl($('#edImgUrl').value.trim(), 'assets/images/snappfood/vendor_cover_hero.jpg');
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

  // ─── Full Site Info, Branding, Location, Maps, Operations & QR Tab ───
  function renderVendorTab() {
    const v = dataset.vendor || {};
    const s = dataset.source || {};
    const sg = (v.scheduleGroups && v.scheduleGroups[0]) || { startHour: '11:30', stopHour: '23:15' };
    const productTypesStr = (v.productTypes || []).join('، ');
    const paymentTypesStr = (v.paymentTypes || []).join('، ');
    const deliveryStr = (v.deliveryServices || []).map((d) => `${d.code}:${d.title}`).join('\n');
    const marqueeStr = (v.marqueeItems || [
      'TORD FIT • سوخاری ترد فیت',
      'مرغ تازه سمین',
      `شعبه ${v.area || 'بنی‌هاشم'}`,
      'سس سیر و چیلی تای دست‌ساز',
      'ترد باکس ۲ و ۴ نفره',
      'بسته‌بندی رایگان',
    ]).join('\n');
    const mapPreview = safeUrl(v.googleMapsUrl) || (v.latitude && v.longitude ? `https://www.google.com/maps?q=${v.latitude},${v.longitude}` : '');

    $('#vendorForm').innerHTML = `
      <h4 style="margin:4px 0 10px;color:var(--gold)">۱. هویت برند و اطلاعات اصلی سایت</h4>
      <div class="form-grid" style="margin-bottom:22px">
        <div class="field"><label>نام فارسی رستوران</label><input id="vfNameFa" value="${esc(v.nameFa || '')}" /></div>
        <div class="field"><label>نام کوتاه فارسی برند</label><input id="vfBrandFa" value="${esc(v.brandFa || '')}" /></div>
        <div class="field"><label>نام انگلیسی برند</label><input id="vfBrandEn" dir="ltr" value="${esc(v.brandEn || '')}" /></div>
        <div class="field"><label>واحد پول نمایش قیمت</label><input id="vfCurrency" value="${esc(s.currency || 'تومان')}" /></div>
        <div class="field full"><label>شعار بالای منو (Tagline)</label><input id="vfTagline" value="${esc(v.tagline || '')}" /></div>
        <div class="field full"><label>توضیحات سایت (Meta Description / SEO)</label><input id="vfSiteDesc" value="${esc(v.siteDescription || '')}" placeholder="منوی دیجیتال سوخاری ترد فیت..." /></div>
        <div class="field full"><label>یادداشت پایین سایت (Footer Note)</label><input id="vfFooterNote" value="${esc(v.footerNote || 'تمامی قیمت‌ها به تومان است.')}" /></div>
        <div class="field">
          <label>مسیر لوگوی اصلی</label>
          <div style="display:flex;gap:8px">
            <input id="vfLogo" dir="ltr" value="${esc(v.logo || 'assets/logo/tordfit-emblem.png')}" />
            <label class="btn btn-glass btn-sm" style="cursor:pointer;white-space:nowrap">آپلود<input id="vfLogoFile" type="file" accept="image/png,image/jpeg,image/webp" hidden /></label>
          </div>
        </div>
        <div class="field">
          <label>مسیر تصویر کاور هیرو</label>
          <div style="display:flex;gap:8px">
            <input id="vfCover" dir="ltr" value="${esc(v.cover || 'assets/images/snappfood/vendor_cover_hero.jpg')}" />
            <label class="btn btn-glass btn-sm" style="cursor:pointer;white-space:nowrap">آپلود<input id="vfCoverFile" type="file" accept="image/png,image/jpeg,image/webp" hidden /></label>
          </div>
        </div>
        <div class="field full">
          <label>متن‌های نوار متحرک بالای منو (هر خط یک عبارت)</label>
          <textarea id="vfMarquee" rows="3">${esc(marqueeStr)}</textarea>
        </div>
      </div>

      <h4 style="margin:4px 0 10px;color:var(--gold)">۲. لوکیشن، آدرس، نقشه و راه‌های ارتباطی</h4>
      <div class="form-grid" style="margin-bottom:22px">
        <div class="field"><label>شهر</label><input id="vfCity" value="${esc(v.city || '')}" /></div>
        <div class="field"><label>محدوده / نام شعبه</label><input id="vfArea" value="${esc(v.area || '')}" /></div>
        <div class="field full"><label>آدرس دقیق پستی</label><input id="vfAddress" value="${esc(v.address || '')}" /></div>
        <div class="field"><label>عرض جغرافیایی (Latitude)</label><input id="vfLat" type="number" step="any" dir="ltr" value="${esc(v.latitude ?? '')}" placeholder="35.744504" /></div>
        <div class="field"><label>طول جغرافیایی (Longitude)</label><input id="vfLng" type="number" step="any" dir="ltr" value="${esc(v.longitude ?? '')}" placeholder="51.467832" /></div>
        <div class="field full">
          <label>لینک مستقیم Google Maps (اختیاری — اگر خالی باشد از مختصات ساخته می‌شود)</label>
          <div style="display:flex;gap:8px">
            <input id="vfGmapsUrl" type="url" dir="ltr" value="${esc(v.googleMapsUrl || '')}" placeholder="https://maps.google.com/..." />
            ${mapPreview ? `<a id="vfMapPreview" href="${esc(mapPreview)}" target="_blank" rel="noopener" class="btn btn-glass btn-sm" style="white-space:nowrap">تست نقشه</a>` : ''}
          </div>
        </div>
        <div class="field"><label>لینک مسیریابی نشان (اختیاری)</label><input id="vfNeshanUrl" type="url" dir="ltr" value="${esc(v.neshanUrl || '')}" placeholder="https://nshn.ir/..." /></div>
        <div class="field"><label>لینک مسیریابی بلد (اختیاری)</label><input id="vfBaladUrl" type="url" dir="ltr" value="${esc(v.baladUrl || '')}" placeholder="https://balad.ir/..." /></div>
        <div class="field"><label>شماره تماس شعبه (اختیاری)</label><input id="vfPhone" type="tel" dir="ltr" value="${esc(v.phone || '')}" placeholder="021-..." /></div>
        <div class="field"><label>لینک اینستاگرام (اختیاری)</label><input id="vfInstagram" type="url" dir="ltr" value="${esc(v.instagram || '')}" placeholder="https://instagram.com/..." /></div>
      </div>

      <h4 style="margin:4px 0 10px;color:var(--gold)">۳. ساعت کاری، ارسال و شرایط سفارش</h4>
      <div class="form-grid" style="margin-bottom:22px">
        <div class="field"><label>ساعت شروع</label><input id="vfStart" dir="ltr" value="${esc(sg.startHour)}" /></div>
        <div class="field"><label>ساعت پایان</label><input id="vfStop" dir="ltr" value="${esc(sg.stopHour)}" /></div>
        <div class="field"><label>حداقل سفارش</label><input id="vfMinOrder" type="number" dir="ltr" value="${Number(v.minOrder || 0)}" /></div>
        <div class="field">
          <label>وضعیت دستی باز/بسته</label>
          <select id="vfOpenMode">
            <option value="" ${!v.manualOpenOverride ? 'selected' : ''}>اتوماتیک (طبق ساعت تهران)</option>
            <option value="open" ${v.manualOpenOverride === 'open' ? 'selected' : ''}>همیشه باز</option>
            <option value="closed" ${v.manualOpenOverride === 'closed' ? 'selected' : ''}>فعلاً بسته</option>
          </select>
        </div>
        <div class="field">
          <label>هزینه بسته‌بندی</label>
          <select id="vfHasPackaging">
            <option value="false" ${!v.hasPackaging ? 'selected' : ''}>رایگان / بدون هزینه</option>
            <option value="true" ${v.hasPackaging ? 'selected' : ''}>دارد</option>
          </select>
        </div>
        <div class="field"><label>توضیح بسته‌بندی (اختیاری)</label><input id="vfPackagingNote" value="${esc(v.packagingNote || '')}" placeholder="مثلاً رایگان / ۲۰,۰۰۰ تومان" /></div>
        <div class="field full"><label>نوع مجموعه (با کاما جدا کنید)</label><input id="vfProductTypes" value="${esc(productTypesStr)}" placeholder="فست فود، سوخاری، نوشیدنی" /></div>
        <div class="field full"><label>روش‌های پرداخت (با کاما جدا کنید)</label><input id="vfPaymentTypes" value="${esc(paymentTypesStr)}" placeholder="آنلاین، اعتباری، حضوری" /></div>
        <div class="field full">
          <label>سرویس‌های تحویل (هر خط به فرمت <code>CODE:عنوان</code>)</label>
          <textarea id="vfDelivery" rows="2" dir="ltr">${esc(deliveryStr)}</textarea>
        </div>
      </div>

      <h4 style="margin:4px 0 10px;color:var(--gold)">۴. تنظیمات QR Code و منبع اسنپ‌فود</h4>
      <div class="form-grid">
        <div class="field full">
          <label>لینک مقصد QR Code (آدرس زنده سایت منو)</label>
          <input id="vfQrUrl" type="url" dir="ltr" value="${esc(s.qrUrl || '')}" placeholder="https://mrahimian4.github.io/tordfit-menu/" />
        </div>
        <div class="field"><label>کد شعبه اسنپ‌فود (vendorCode)</label><input id="vfVendorCode" dir="ltr" value="${esc(s.vendorCode || '')}" /></div>
        <div class="field"><label>لینک منوی اسنپ‌فود (برای مرجع)</label><input id="vfSourceUrl" type="url" dir="ltr" value="${esc(s.url || '')}" /></div>
        <div class="field full"><label>یادداشت منبع دیتا</label><input id="vfSourceNote" value="${esc(s.note || '')}" /></div>
      </div>
    `;

    $('#vfLogoFile').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      const path = await uploadImageFile(f);
      if (path) $('#vfLogo').value = path;
    });
    $('#vfCoverFile').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      const path = await uploadImageFile(f);
      if (path) $('#vfCover').value = path;
    });
  }

  async function saveVendorInfo() {
    const qrUrl = $('#vfQrUrl').value.trim();
    if (qrUrl.includes('snappfood.ir')) {
      showToast('لینک مقصد QR نباید به اسنپ‌فود اشاره کند.');
      return;
    }
    const v = dataset.vendor || (dataset.vendor = {});
    const s = dataset.source || (dataset.source = {});

    v.nameFa = $('#vfNameFa').value.trim();
    v.brandFa = $('#vfBrandFa').value.trim();
    v.brandEn = $('#vfBrandEn').value.trim();
    v.tagline = $('#vfTagline').value.trim();
    v.siteDescription = $('#vfSiteDesc').value.trim();
    v.footerNote = $('#vfFooterNote').value.trim();
    v.logo = safeUrl($('#vfLogo').value.trim(), 'assets/logo/tordfit-emblem.png');
    v.cover = safeUrl($('#vfCover').value.trim(), 'assets/images/snappfood/vendor_cover_hero.jpg');
    v.marqueeItems = $('#vfMarquee').value.split('\n').map((x) => x.trim()).filter(Boolean);

    v.city = $('#vfCity').value.trim();
    v.area = $('#vfArea').value.trim();
    v.address = $('#vfAddress').value.trim();
    const lat = $('#vfLat').value.trim();
    const lng = $('#vfLng').value.trim();
    v.latitude = lat !== '' ? Number(lat) : null;
    v.longitude = lng !== '' ? Number(lng) : null;
    v.googleMapsUrl = safeUrl($('#vfGmapsUrl').value.trim());
    v.neshanUrl = safeUrl($('#vfNeshanUrl').value.trim());
    v.baladUrl = safeUrl($('#vfBaladUrl').value.trim());
    v.phone = $('#vfPhone').value.trim();
    v.instagram = safeUrl($('#vfInstagram').value.trim());

    v.minOrder = Math.max(0, Number($('#vfMinOrder').value || 0));
    v.manualOpenOverride = $('#vfOpenMode').value;
    v.hasPackaging = $('#vfHasPackaging').value === 'true';
    v.packagingNote = $('#vfPackagingNote').value.trim();
    v.scheduleGroups = [{
      startHour: $('#vfStart').value.trim() || '11:30',
      stopHour: $('#vfStop').value.trim() || '23:15',
      weekdays: v.scheduleGroups?.[0]?.weekdays || [],
    }];
    v.productTypes = $('#vfProductTypes').value.replace(/،/g, ',').split(',').map((x) => x.trim()).filter(Boolean);
    v.paymentTypes = $('#vfPaymentTypes').value.replace(/،/g, ',').split(',').map((x) => x.trim()).filter(Boolean);
    v.deliveryServices = $('#vfDelivery').value
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const idx = line.indexOf(':');
        if (idx < 0) return { code: 'CUSTOM', title: line };
        return { code: line.slice(0, idx).trim() || 'CUSTOM', title: line.slice(idx + 1).trim() };
      })
      .filter((d) => d.title);

    s.currency = $('#vfCurrency').value.trim() || 'تومان';
    s.qrUrl = safeUrl(qrUrl);
    s.vendorCode = $('#vfVendorCode').value.trim();
    s.url = safeUrl($('#vfSourceUrl').value.trim());
    s.note = $('#vfSourceNote').value.trim();

    await persistDataset(false);
    renderVendorTab();
    renderItemsList();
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
    const btns = [$('#adminSyncBtn'), $('#topbarSyncBtn')].filter(Boolean);
    btns.forEach((b) => { b.disabled = true; });
    if ($('#adminSyncBtn')) $('#adminSyncBtn').textContent = 'در حال همگام‌سازی...';
    if ($('#topbarSyncBtn')) $('#topbarSyncBtn').textContent = 'در حال سینک...';
    try {
      const r = await fetch('/api/sync-reviews', {
        method: 'POST',
        headers: { Authorization: `Bearer ${authToken}` },
      });
      const j = await r.json();
      if (r.status === 401) {
        forceLogout('نشست شما منقضی شده است.');
        return;
      }
      if (r.ok && j.ok) {
        dataset.vendor.rating = j.rating;
        dataset.comments = j.comments;
        dataset.source.lastReviewsSyncedAt = j.syncedAt;
        renderReviewsTab();
        showToast(`${toFa(j.comments.length)} نظر از اسنپ‌فود همگام‌سازی و ذخیره شد.`);
      } else {
        showToast(j.error || 'خطا در همگام‌سازی نظرات.');
      }
    } catch {
      showToast('خطا در ارتباط با سرور برای همگام‌سازی نظرات.');
    }
    btns.forEach((b) => { b.disabled = false; });
    if ($('#adminSyncBtn')) $('#adminSyncBtn').textContent = '↻ همگام‌سازی الان';
    if ($('#topbarSyncBtn')) $('#topbarSyncBtn').textContent = '↻ همگام‌سازی نظرات اسنپ‌فود';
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
    const currentPassword = $('#currentPassword').value;
    const username = $('#newUsername').value.trim();
    const newPassword = $('#newPassword').value;
    const confirmPassword = $('#confirmPassword').value;

    if (!currentPassword) {
      showToast('رمز عبور فعلی را وارد کنید.');
      return;
    }
    if (username.length < 3 || newPassword.length < 8) {
      showToast('نام کاربری حداقل ۳ و رمز جدید حداقل ۸ کاراکتر باشد.');
      return;
    }
    if (newPassword !== confirmPassword) {
      showToast('رمز عبور جدید و تکرار آن مطابقت ندارند.');
      return;
    }

    try {
      const r = await fetch('/api/change-credentials', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${authToken}` },
        body: JSON.stringify({ currentPassword, username, newPassword }),
      });
      const j = await r.json();
      if (r.ok && j.ok) {
        currentUser = j.username || username;
        if (j.token) {
          authToken = j.token;
          sessionStorage.setItem('tordfit_admin_token', authToken);
        }
        updateModeBadge();
        showToast('نام کاربری و رمز عبور با موفقیت به‌روز شد.');
        $('#currentPassword').value = '';
        $('#newPassword').value = '';
        $('#confirmPassword').value = '';
      } else {
        showToast(j.error || 'خطا در تغییر رمز عبور.');
      }
    } catch {
      showToast('خطا در ارتباط با سرور.');
    }
  }

  // ─── Bind Events & Boot ───
  async function init() {
    await detectServerMode();

    if (!serverMode) {
      $('#serverLockNotice').classList.remove('hidden');
      $('#loginUser').disabled = true;
      $('#loginPass').disabled = true;
      $('#loginSubmitBtn').disabled = true;
      return;
    }

    $('#loginForm').addEventListener('submit', handleLogin);
    $$('.a-tab').forEach((b) => b.addEventListener('click', () => switchTab(b.dataset.tab)));
    $('#itemSearch').addEventListener('input', renderItemsList);
    $('#itemCatFilter').addEventListener('change', renderItemsList);
    $('#addNewItemBtn').addEventListener('click', () => openItemEditor(null));
    $('#saveAllBtn').addEventListener('click', () => persistDataset(false));
    $('#saveVendorBtn').addEventListener('click', saveVendorInfo);
    $('#adminSyncBtn').addEventListener('click', syncReviewsNow);
    $('#topbarSyncBtn').addEventListener('click', syncReviewsNow);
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
    $('#resetDefaultBtn').addEventListener('click', async () => {
      await loadDatasetFromDisk();
      renderCategoryFilter();
      renderItemsList();
      renderCategoriesTab();
      renderVendorTab();
      renderReviewsTab();
      showToast('دیتا دوباره از فایل‌های دیسک خوانده شد.');
    });
    $('#logoutBtn').addEventListener('click', async () => {
      try {
        await fetch('/api/logout', {
          method: 'POST',
          headers: { Authorization: `Bearer ${authToken}` },
        });
      } catch { /* ignore */ }
      forceLogout();
    });

    if (await validateExistingSession()) {
      await enterDashboard();
    }
  }

  init();
})();
