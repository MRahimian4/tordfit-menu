/* ═══════════════════════════════════════════════════════════════════════════
   TORD FIT | Live Admin & Super Admin Panel (Vercel + Supabase Auth/Postgres)
   Zero hardcoded passwords • Real server-side RBAC • Live DB persistence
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

  let authToken = sessionStorage.getItem('tordfit_admin_token') || '';
  let currentUser = null;
  let dataset = null;
  let apiAvailable = false;
  let editingAlias = null;
  let editingDraft = null;
  let resetTarget = null;
  let permsTarget = null;
  let allAuditLogs = [];
  let toastTimer = null;

  function showToast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  function authHeaders(extra = {}) {
    const h = { ...extra };
    if (authToken) h.Authorization = `Bearer ${authToken}`;
    return h;
  }

  async function checkApiAndSession() {
    try {
      const r = await fetch('/api/admin/me', { headers: authHeaders(), cache: 'no-store' });
      if (r.status === 404) {
        apiAvailable = false;
        return null;
      }
      apiAvailable = true;
      if (!r.ok) return null;
      const j = await r.json();
      if (j && j.ok && j.user) {
        currentUser = j.user;
        dataset = j.dataset || JSON.parse(JSON.stringify(window.TORDFIT_DATA || { vendor: {}, categories: [], products: [], comments: [], source: {} }));
        return j;
      }
      return null;
    } catch {
      apiAvailable = false;
      return null;
    }
  }

  function updateModeBadge() {
    const isSuper = currentUser?.role === 'super_admin';
    const perms = currentUser?.permissions || {};
    const roleLbl = isSuper ? 'Super Admin' : 'Admin';
    $('#modeBadge').textContent = `${currentUser?.displayName || currentUser?.username || ''} (${roleLbl}) — متصل به دیتابیس زنده`;
    $('#superTabBtn').classList.toggle('hidden', !isSuper);
    // Backup download is STRICTLY Super Admin only
    $('#backupPanel')?.classList.toggle('hidden', !isSuper);
    // Apply granular permissions in UI (also enforced server-side)
    const tabMap = {
      items: isSuper || perms.items !== false,
      categories: isSuper || perms.categories !== false,
      vendor: isSuper || perms.vendor !== false,
      reviews: isSuper || perms.reviews_delete !== false,
      settings: isSuper || perms.change_password !== false,
    };
    Object.entries(tabMap).forEach(([tab, allowed]) => {
      const btn = $(`.a-tab[data-tab="${tab}"]`);
      if (btn) btn.classList.toggle('hidden', !allowed);
    });
    // Snappfood sync is STRICTLY Super Admin only
    $('#topbarSyncBtn')?.classList.toggle('hidden', !isSuper);
    $('#adminSyncBtn')?.classList.toggle('hidden', !isSuper);
    // Ensure active tab is allowed
    const firstAllowed = Object.entries(tabMap).find(([, ok]) => ok)?.[0] || (isSuper ? 'super' : 'items');
    const activeBtn = $('.a-tab.active');
    if (!activeBtn || activeBtn.classList.contains('hidden')) switchTab(firstAllowed);
  }

  function forceLogout(msg = '') {
    sessionStorage.removeItem('tordfit_admin_token');
    authToken = '';
    currentUser = null;
    $('#adminApp').classList.add('hidden');
    $('#loginView').classList.remove('hidden');
    $('#loginPass').value = '';
    if (msg) {
      const errEl = $('#loginError');
      errEl.textContent = msg;
      errEl.classList.remove('hidden');
    }
  }

  async function handleLogin(e) {
    e.preventDefault();
    const errEl = $('#loginError');
    errEl.classList.add('hidden');

    const username = $('#loginUser').value.trim();
    const password = $('#loginPass').value;

    try {
      const r = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      if (r.status === 404) {
        errEl.textContent = 'بک‌اند Vercel روی این دامنه فعال نیست.';
        errEl.classList.remove('hidden');
        return;
      }
      const j = await r.json();
      if (!r.ok || !j.ok) {
        errEl.textContent = j.error || 'نام کاربری یا رمز عبور اشتباه است.';
        errEl.classList.remove('hidden');
        return;
      }
      authToken = j.token || '';
      if (authToken) sessionStorage.setItem('tordfit_admin_token', authToken);
      currentUser = j.user;
      $('#loginPass').value = '';
      await enterDashboard();
    } catch {
      errEl.textContent = 'خطا در ارتباط با سرور.';
      errEl.classList.remove('hidden');
    }
  }

  async function enterDashboard() {
    const me = await checkApiAndSession();
    if (!me) {
      forceLogout('نشست کاربری معتبر نیست.');
      return;
    }
    updateModeBadge();
    $('#loginView').classList.add('hidden');
    $('#adminApp').classList.remove('hidden');
    renderCategoryFilter();
    renderItemsList();
    renderCategoriesTab();
    renderVendorTab();
    renderReviewsTab();
    if (currentUser?.role === 'super_admin') {
      await loadSuperAdminData();
    }
  }

  async function persistDataset(silent = false) {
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
      const r = await fetch('/api/admin/save-menu', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ dataset }),
      });
      if (r.status === 401) {
        forceLogout('نشست شما منقضی شده است.');
        return false;
      }
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(j.error || 'خطا در ذخیره');
      if (!silent) showToast('تغییرات با موفقیت در دیتابیس زنده ذخیره شد.');
      return true;
    } catch (err) {
      showToast('خطا در ذخیره: ' + err.message);
      return false;
    }
  }

  function switchTab(name) {
    $$('.a-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
    $$('.tab-pane').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${name}`));
    if (name === 'super' && currentUser?.role === 'super_admin') {
      loadSuperAdminData();
    }
  }

  // ─── Items Tab ───
  function renderCategoryFilter() {
    const sel = $('#itemCatFilter');
    const cur = sel.value || 'ALL';
    sel.innerHTML =
      '<option value="ALL">همه دسته‌بندی‌ها</option>' +
      (dataset.categories || []).map((c) => `<option value="${esc(c.id)}">${esc(c.title)}</option>`).join('');
    sel.value = cur;
  }

  function renderItemsList() {
    const q = ($('#itemSearch').value || '').trim().toLowerCase();
    const catFilter = $('#itemCatFilter').value || 'ALL';
    const filtered = (dataset.products || []).filter((p) => {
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

  async function uploadImageFile(file) {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = async () => {
        const dataUrl = String(reader.result || '');
        try {
          const r = await fetch('/api/admin/upload-image', {
            method: 'POST',
            headers: authHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ dataUrl }),
          });
          const j = await r.json();
          if (r.ok && j.ok) {
            showToast('تصویر با موفقیت آپلود شد.');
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

  function renderEditorBody() {
    const d = editingDraft;
    const ingStr = (d.ingredients || []).join('، ');
    const imgSrc = safeUrl(d.images?.[0], 'assets/images/snappfood/vendor_cover_hero.jpg');

    $('#editorBody').innerHTML = `
      <div class="form-grid">
        <div class="field"><label>نام غذا</label><input id="edTitle" type="text" value="${esc(d.title)}" /></div>
        <div class="field"><label>دسته‌بندی</label><select id="edCat">${dataset.categories.map((c) => `<option value="${esc(c.id)}" ${String(c.id) === String(d.primaryCategoryId) ? 'selected' : ''}>${esc(c.title)}</option>`).join('')}</select></div>
        <div class="field full"><label>توضیحات کامل</label><textarea id="edDesc">${esc(d.description)}</textarea></div>
        <div class="field full"><label>چیپ‌های ترکیبات (با کاما جدا کنید)</label><input id="edIngs" type="text" value="${esc(ingStr)}" /></div>
        <div class="field"><label>امتیاز (۰ تا ۱۰)</label><input id="edRate" type="number" step="0.1" min="0" max="10" dir="ltr" value="${Number(d.rate || 0)}" /></div>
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
            <label class="btn btn-glass btn-sm" style="cursor:pointer;width:fit-content">آپلود تصویر<input id="edImgFile" type="file" accept="image/png,image/jpeg,image/webp" hidden /></label>
          </div>
        </div>
      </div>

      <div class="field">
        <div style="display:flex;justify-content:space-between;align-items:center">
          <label>قیمت و تنوع‌ها</label>
          <button type="button" id="edAddVarBtn" class="btn btn-glass btn-sm">+ افزودن تنوع</button>
        </div>
        <div id="edVarsWrap" style="display:flex;flex-direction:column;gap:8px;margin-top:6px">
          ${(d.variations || []).map((v, idx) => `
            <div class="var-edit-row" data-vidx="${idx}">
              <input type="text" class="v-title" value="${esc(v.title || '')}" placeholder="عنوان تنوع" />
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
      const f = e.target.files?.[0];
      if (!f) return;
      const path = await uploadImageFile(f);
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
        editingDraft.variations.splice(Number(btn.closest('.var-edit-row').dataset.vidx), 1);
        renderEditorBody();
      });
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
    d.variations = $$('.var-edit-row', $('#edVarsWrap')).map((row, idx) => {
      const prev = d.variations[idx] || {};
      const price = Math.max(0, Number($('.v-price', row).value || 0));
      return { ...prev, id: prev.id || Date.now() + idx, title: $('.v-title', row).value.trim(), price, finalPrice: price, discountAmount: 0, discountRatio: 0, active: $('.v-active', row).checked };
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
    wrap.innerHTML = (dataset.categories || []).map((c, idx) => `
      <div class="cat-row" data-cidx="${idx}">
        <input type="text" class="c-title" value="${esc(c.title)}" />
        <span class="ai-pill">${toFa((c.productAliases || []).length)} آیتم</span>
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
        if ((c.productAliases || []).length > 0) {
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

  // ─── Full Site Info & Location Tab ───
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
        <div class="field full"><label>توضیحات سایت (Meta Description)</label><input id="vfSiteDesc" value="${esc(v.siteDescription || '')}" /></div>
        <div class="field full"><label>یادداشت پایین سایت (Footer Note)</label><input id="vfFooterNote" value="${esc(v.footerNote || 'تمامی قیمت‌ها به تومان است.')}" /></div>
        <div class="field"><label>لوگوی اصلی</label><div style="display:flex;gap:8px"><input id="vfLogo" dir="ltr" value="${esc(v.logo || 'assets/logo/tordfit-emblem.png')}" /><label class="btn btn-glass btn-sm" style="cursor:pointer;white-space:nowrap">آپلود<input id="vfLogoFile" type="file" accept="image/png,image/jpeg,image/webp" hidden /></label></div></div>
        <div class="field"><label>تصویر کاور هیرو</label><div style="display:flex;gap:8px"><input id="vfCover" dir="ltr" value="${esc(v.cover || 'assets/images/snappfood/vendor_cover_hero.jpg')}" /><label class="btn btn-glass btn-sm" style="cursor:pointer;white-space:nowrap">آپلود<input id="vfCoverFile" type="file" accept="image/png,image/jpeg,image/webp" hidden /></label></div></div>
        <div class="field full"><label>متن‌های نوار متحرک بالای منو (هر خط یک عبارت)</label><textarea id="vfMarquee" rows="3">${esc(marqueeStr)}</textarea></div>
      </div>

      <h4 style="margin:4px 0 10px;color:var(--gold)">۲. لوکیشن، آدرس، نقشه و راه‌های ارتباطی</h4>
      <div class="form-grid" style="margin-bottom:22px">
        <div class="field"><label>شهر</label><input id="vfCity" value="${esc(v.city || '')}" /></div>
        <div class="field"><label>محدوده / نام شعبه</label><input id="vfArea" value="${esc(v.area || '')}" /></div>
        <div class="field full"><label>آدرس دقیق</label><input id="vfAddress" value="${esc(v.address || '')}" /></div>
        <div class="field"><label>عرض جغرافیایی (Latitude)</label><input id="vfLat" type="number" step="any" dir="ltr" value="${esc(v.latitude ?? '')}" /></div>
        <div class="field"><label>طول جغرافیایی (Longitude)</label><input id="vfLng" type="number" step="any" dir="ltr" value="${esc(v.longitude ?? '')}" /></div>
        <div class="field full"><label>لینک مستقیم Google Maps (اختیاری)</label><div style="display:flex;gap:8px"><input id="vfGmapsUrl" type="url" dir="ltr" value="${esc(v.googleMapsUrl || '')}" />${mapPreview ? `<a href="${esc(mapPreview)}" target="_blank" rel="noopener noreferrer" class="btn btn-glass btn-sm" style="white-space:nowrap">تست نقشه</a>` : ''}</div></div>
        <div class="field"><label>لینک نشان (اختیاری)</label><input id="vfNeshanUrl" type="url" dir="ltr" value="${esc(v.neshanUrl || '')}" /></div>
        <div class="field"><label>لینک بلد (اختیاری)</label><input id="vfBaladUrl" type="url" dir="ltr" value="${esc(v.baladUrl || '')}" /></div>
        <div class="field"><label>شماره تماس شعبه</label><input id="vfPhone" type="tel" dir="ltr" value="${esc(v.phone || '')}" /></div>
        <div class="field"><label>لینک اینستاگرام</label><input id="vfInstagram" type="url" dir="ltr" value="${esc(v.instagram || '')}" /></div>
      </div>

      <h4 style="margin:4px 0 10px;color:var(--gold)">۳. ساعت کاری، ارسال و شرایط سفارش</h4>
      <div class="form-grid" style="margin-bottom:22px">
        <div class="field"><label>ساعت شروع</label><input id="vfStart" dir="ltr" value="${esc(sg.startHour)}" /></div>
        <div class="field"><label>ساعت پایان</label><input id="vfStop" dir="ltr" value="${esc(sg.stopHour)}" /></div>
        <div class="field"><label>حداقل سفارش</label><input id="vfMinOrder" type="number" dir="ltr" value="${Number(v.minOrder || 0)}" /></div>
        <div class="field"><label>وضعیت دستی باز/بسته</label><select id="vfOpenMode"><option value="" ${!v.manualOpenOverride ? 'selected' : ''}>اتوماتیک (طبق ساعت تهران)</option><option value="open" ${v.manualOpenOverride === 'open' ? 'selected' : ''}>همیشه باز</option><option value="closed" ${v.manualOpenOverride === 'closed' ? 'selected' : ''}>فعلاً بسته</option></select></div>
        <div class="field"><label>هزینه بسته‌بندی</label><select id="vfHasPackaging"><option value="false" ${!v.hasPackaging ? 'selected' : ''}>رایگان / بدون هزینه</option><option value="true" ${v.hasPackaging ? 'selected' : ''}>دارد</option></select></div>
        <div class="field"><label>توضیح بسته‌بندی</label><input id="vfPackagingNote" value="${esc(v.packagingNote || '')}" /></div>
        <div class="field full"><label>نوع مجموعه (با کاما جدا کنید)</label><input id="vfProductTypes" value="${esc(productTypesStr)}" /></div>
        <div class="field full"><label>روش‌های پرداخت (با کاما جدا کنید)</label><input id="vfPaymentTypes" value="${esc(paymentTypesStr)}" /></div>
        <div class="field full"><label>سرویس‌های تحویل (هر خط CODE:عنوان)</label><textarea id="vfDelivery" rows="2" dir="ltr">${esc(deliveryStr)}</textarea></div>
      </div>

      <h4 style="margin:4px 0 10px;color:var(--gold)">۴. تنظیمات QR Code و اسنپ‌فود</h4>
      <div class="form-grid">
        <div class="field full"><label>لینک مقصد QR Code</label><input id="vfQrUrl" type="url" dir="ltr" value="${esc(s.qrUrl || '')}" /></div>
        <div class="field"><label>کد شعبه اسنپ‌فود (vendorCode)</label><input id="vfVendorCode" dir="ltr" value="${esc(s.vendorCode || '')}" /></div>
        <div class="field"><label>لینک سفارش از اسنپ‌فود</label><input id="vfSourceUrl" type="url" dir="ltr" value="${esc(s.url || '')}" /></div>
        <div class="field full"><label>یادداشت منبع دیتا</label><input id="vfSourceNote" value="${esc(s.note || '')}" /></div>
      </div>
    `;

    $('#vfLogoFile').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      const p = await uploadImageFile(f);
      if (p) $('#vfLogo').value = p;
    });
    $('#vfCoverFile').addEventListener('change', async (e) => {
      const f = e.target.files?.[0];
      if (!f) return;
      const p = await uploadImageFile(f);
      if (p) $('#vfCover').value = p;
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
    v.scheduleGroups = [{ startHour: $('#vfStart').value.trim() || '11:30', stopHour: $('#vfStop').value.trim() || '23:15', weekdays: v.scheduleGroups?.[0]?.weekdays || [] }];
    v.productTypes = $('#vfProductTypes').value.replace(/،/g, ',').split(',').map((x) => x.trim()).filter(Boolean);
    v.paymentTypes = $('#vfPaymentTypes').value.replace(/،/g, ',').split(',').map((x) => x.trim()).filter(Boolean);
    v.deliveryServices = $('#vfDelivery').value.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
      const idx = line.indexOf(':');
      return idx < 0 ? { code: 'CUSTOM', title: line } : { code: line.slice(0, idx).trim() || 'CUSTOM', title: line.slice(idx + 1).trim() };
    }).filter((d) => d.title);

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
    $('#adminSyncMeta').textContent = `آخرین همگام‌سازی: ${toFa(last)} | تعداد نظرات: ${toFa((dataset.comments || []).length)} | امتیاز: ${toFa(Number(dataset.vendor?.rating?.scoreOutOf10 || 0).toFixed(1))} از ۱۰`;
    const wrap = $('#adminReviewsList');
    wrap.innerHTML = (dataset.comments || []).map((c, idx) => `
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
        dataset.comments.splice(Number(b.dataset.rdel), 1);
        persistDataset(false);
        renderReviewsTab();
      });
    });
  }

  async function syncReviewsNow() {
    if (currentUser?.role !== 'super_admin') {
      showToast('همگام‌سازی نظرات اسنپ‌فود فقط برای Super Admin مجاز است.');
      return;
    }
    const btns = [$('#adminSyncBtn'), $('#topbarSyncBtn')].filter(Boolean);
    btns.forEach((b) => { b.disabled = true; });
    if ($('#adminSyncBtn')) $('#adminSyncBtn').textContent = 'در حال همگام‌سازی...';
    if ($('#topbarSyncBtn')) $('#topbarSyncBtn').textContent = 'در حال سینک...';
    const isLocal = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
    const syncEndpoint = isLocal ? '/api/sync-reviews' : '/api/admin/sync-reviews';
    try {
      const r = await fetch(syncEndpoint, {
        method: 'POST',
        headers: authHeaders(),
      });
      if (r.status === 401) {
        forceLogout('نشست شما منقضی شده است.');
        return;
      }
      const j = await r.json();
      if (r.ok && j.ok) {
        dataset.vendor.rating = j.rating;
        dataset.comments = j.comments;
        dataset.source.lastReviewsSyncedAt = j.syncedAt;
        renderReviewsTab();
        showToast(`${toFa(j.comments.length)} نظر از اسنپ‌فود همگام‌سازی و ذخیره شد.`);
      } else {
        const rawErr = String(j.error || '');
        const friendlyErr = /[\u0600-\u06FF]/.test(rawErr) && !/HTTP\s*\d+/i.test(rawErr)
          ? rawErr
          : 'اسنپ‌فود اجازه دریافت خودکار نظرات از سرور خارجی را نداد؛ از سیستم خودتان با python sync_snappfood_reviews.py --push-live اجرا کنید.';
        showToast(friendlyErr);
      }
    } catch {
      showToast('خطا در ارتباط با سرور برای همگام‌سازی نظرات.');
    }
    btns.forEach((b) => { b.disabled = false; });
    if ($('#adminSyncBtn')) $('#adminSyncBtn').textContent = '↻ همگام‌سازی الان';
    if ($('#topbarSyncBtn')) $('#topbarSyncBtn').textContent = '↻ همگام‌سازی نظرات اسنپ‌فود';
  }

  // ─── Self Password Change ───
  async function saveCredentials() {
    const currentPassword = $('#currentPassword').value;
    const newPassword = $('#newPassword').value;
    const confirmPassword = $('#confirmPassword').value;
    if (!currentPassword) { showToast('رمز عبور فعلی را وارد کنید.'); return; }
    if (newPassword.length < 8) { showToast('رمز جدید حداقل ۸ کاراکتر باشد.'); return; }
    if (newPassword !== confirmPassword) { showToast('رمز جدید و تکرار آن مطابقت ندارند.'); return; }

    try {
      const r = await fetch('/api/admin/change-password', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const j = await r.json();
      if (r.ok && j.ok) {
        showToast('رمز عبور شما با موفقیت تغییر کرد.');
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

  // ─── Super Admin Tab ───
  function generateStrongPassword(len = 14) {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789!@#$%&*';
    const arr = new Uint32Array(len);
    crypto.getRandomValues(arr);
    return Array.from(arr, (x) => chars[x % chars.length]).join('');
  }

  function formatDiffDetails(action, details) {
    if (!details || typeof details !== 'object') return '';
    const parts = [];
    if (action === 'save_menu' && details.diff) {
      const d = details.diff;
      if (d.itemsAdded?.length) parts.push(`➕ افزودن غذا: ${d.itemsAdded.join('، ')}`);
      if (d.itemsRemoved?.length) parts.push(`➖ حذف غذا: ${d.itemsRemoved.join('، ')}`);
      if (d.itemsUpdated?.length) parts.push(`✏️ ویرایش غذا: ${d.itemsUpdated.join(' | ')}`);
      if (d.categoriesChanged?.length) parts.push(`📂 ${d.categoriesChanged.join('، ')}`);
      if (d.vendorChanged?.length) parts.push(`🏪 اطلاعات سایت/لوکیشن: ${d.vendorChanged.join('، ')}`);
      if (d.sourceChanged?.length) parts.push(`🔗 تنظیمات QR/منبع: ${d.sourceChanged.join('، ')}`);
      if (d.reviewsRemoved) parts.push(`🗑️ حذف ${toFa(d.reviewsRemoved)} نظر`);
      if (!parts.length) parts.push('ذخیره بدون تغییر ساختاری');
    } else if (action === 'login_success' || action === 'login_failed') {
      if (details.ip) parts.push(`IP: ${details.ip}`);
      if (details.reason) parts.push(`دلیل: ${details.reason}`);
    } else if (action === 'sync_reviews') {
      parts.push(`${toFa(details.commentCount || 0)} نظر | امتیاز ${toFa(details.score || 0)}`);
    } else if (details.targetUsername) {
      parts.push(`کاربر هدف: ${details.targetUsername}`);
    } else if (details.createdUsername) {
      parts.push(`کاربر جدید: ${details.createdUsername} (${details.role || 'admin'})`);
    } else if (details.filename) {
      parts.push(`فایل: ${details.filename}`);
    }
    return parts.join(' — ');
  }

  function renderAuditLogs() {
    const actionF = $('#auditActionFilter')?.value || 'ALL';
    const userF = ($('#auditUserFilter')?.value || '').trim().toLowerCase();
    const searchF = ($('#auditSearchFilter')?.value || '').trim().toLowerCase();
    const filtered = allAuditLogs.filter((l) => {
      if (actionF !== 'ALL' && l.action !== actionF) return false;
      if (userF && !String(l.actor_username || '').toLowerCase().includes(userF)) return false;
      if (searchF) {
        const hay = `${l.action} ${l.actor_username || ''} ${formatDiffDetails(l.action, l.details)} ${JSON.stringify(l.details || {})}`.toLowerCase();
        if (!hay.includes(searchF)) return false;
      }
      return true;
    });
    const countEl = $('#auditCountMeta');
    if (countEl) countEl.textContent = `نمایش ${toFa(filtered.length)} از ${toFa(allAuditLogs.length)} رویداد ثبت‌شده`;
    const ACTION_LABELS = {
      save_menu: 'ویرایش منو / سایت',
      login_success: 'ورود موفق',
      login_failed: 'ورود ناموفق',
      logout: 'خروج',
      sync_reviews: 'سینک نظرات',
      upload_image: 'آپلود تصویر',
      change_own_password: 'تغییر رمز خودش',
      change_password_failed: 'خطای تغییر رمز',
      super_reset_password: 'بازنشانی رمز (Super)',
      super_update_admin: 'ویرایش دسترسی/نقش',
      super_create_admin: 'ایجاد کاربر',
      super_delete_admin: 'حذف کاربر',
      super_enable_admin: 'فعال‌سازی کاربر',
      super_disable_admin: 'غیرفعال‌سازی کاربر',
    };
    const auditEl = $('#superAuditList');
    auditEl.innerHTML = filtered.map((l) => {
      const detailTxt = formatDiffDetails(l.action, l.details);
      return `
        <div class="rev-admin-card" style="padding:10px 12px">
          <div style="width:100%">
            <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap">
              <strong>${esc(ACTION_LABELS[l.action] || l.action)}</strong>
              <small style="color:var(--muted)" dir="ltr">${esc(new Date(l.created_at).toLocaleString('fa-IR'))}</small>
            </div>
            <div class="ai-meta">${esc(l.actor_username || '-')} (${esc(l.actor_role || '-')})</div>
            ${detailTxt ? `<div style="margin-top:4px;font-size:0.82rem;color:var(--dim);line-height:1.5">${esc(detailTxt)}</div>` : ''}
          </div>
        </div>
      `;
    }).join('') || '<div class="muted-txt">موردی با این فیلتر یافت نشد.</div>';
  }

  function permBadges(a) {
    if (a.role === 'super_admin') return '<span class="ai-pill">دسترسی کامل</span>';
    const p = a.permissions || {};
    const labels = [
      ['items', 'غذا/قیمت'],
      ['categories', 'دسته‌ها'],
      ['vendor', 'اطلاعات/لوکیشن'],
      ['reviews_delete', 'حذف نظر'],
      ['change_password', 'تغییر رمز'],
    ];
    return labels.filter(([k]) => p[k] !== false).map(([, lbl]) => `<span class="ai-pill">${lbl}</span>`).join(' ');
  }

  async function loadVisitStats() {
    if (currentUser?.role !== 'super_admin') return;
    const days = Number($('#statsRangeSelect')?.value || 14);
    try {
      const r = await fetch(`/api/super/stats?days=${days}`, { headers: authHeaders(), cache: 'no-store' });
      const j = await r.json();
      if (!r.ok || !j.ok) {
        $('#statsMetaTxt').textContent = j.error || 'خطا در دریافت آمار بازدید.';
        return;
      }
      const s = j.summary || {};
      const totalDev = (s.totalMobile || 0) + (s.totalDesktop || 0);
      const mobilePct = totalDev > 0 ? Math.round(((s.totalMobile || 0) / totalDev) * 100) : 0;
      $('#statsKpiGrid').innerHTML = [
        ['بازدید امروز', toFa(s.todayViews || 0), 'var(--gold)'],
        ['۷ روز گذشته', toFa(s.last7Days || 0), '#fff'],
        ['۳۰ روز گذشته', toFa(s.last30Days || 0), '#fff'],
        ['کل بازدیدها', toFa(s.totalViews || 0), '#38bdf8'],
        ['موبایل / دسکتاپ', `${toFa(mobilePct)}٪ / ${toFa(totalDev > 0 ? 100 - mobilePct : 0)}٪`, 'var(--dim)'],
      ].map(([lbl, val, col]) => `
        <div style="padding:12px 14px;border-radius:14px;background:rgba(255,255,255,0.05);border:1px solid rgba(255,255,255,0.1);text-align:center">
          <div style="font-size:0.78rem;color:var(--muted);margin-bottom:4px">${esc(lbl)}</div>
          <div style="font-size:1.35rem;font-weight:800;color:${col}">${esc(val)}</div>
        </div>
      `).join('');

      const series = j.series || [];
      const maxV = Math.max(1, ...series.map((d) => d.views));
      $('#statsChartWrap').innerHTML = series.map((d) => {
        const hPct = Math.max(d.views > 0 ? 10 : 3, Math.round((d.views / maxV) * 100));
        const shortDate = d.date.slice(5);
        return `
          <div title="${esc(`${d.date}: ${d.views} بازدید (موبایل: ${d.mobile}، دسکتاپ: ${d.desktop})`)}" style="flex:1;min-width:22px;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:4px;height:100%">
            <span style="font-size:0.68rem;color:var(--dim)">${d.views > 0 ? toFa(d.views) : ''}</span>
            <div style="width:100%;max-width:28px;height:${hPct}%;border-radius:6px 6px 2px 2px;background:${d.views > 0 ? 'linear-gradient(180deg,#ffc93c,#ff5a1f)' : 'rgba(255,255,255,0.08)'}"></div>
            <span dir="ltr" style="font-size:0.62rem;color:var(--muted);white-space:nowrap">${esc(shortDate)}</span>
          </div>
        `;
      }).join('');
    } catch {
      $('#statsMetaTxt').textContent = 'خطا در ارتباط برای دریافت آمار بازدید.';
    }
  }

  async function loadSuperAdminData() {
    if (currentUser?.role !== 'super_admin') return;
    loadVisitStats();
    try {
      const r = await fetch('/api/super/admins?limit=250', { headers: authHeaders(), cache: 'no-store' });
      const j = await r.json();
      if (!r.ok || !j.ok) {
        showToast(j.error || 'خطا در دریافت لیست کاربران.');
        return;
      }

      const adminsCache = new Map((j.admins || []).map((x) => [x.user_id, x]));
      const listEl = $('#superAdminsList');
      listEl.innerHTML = (j.admins || []).map((a) => {
        const lastLoginStr = a.last_login_at
          ? `${new Date(a.last_login_at).toLocaleString('fa-IR')}${a.last_login_ip ? ` · IP: ${a.last_login_ip}` : ''}`
          : 'هنوز وارد نشده';
        return `
          <div class="rev-admin-card" style="align-items:center;gap:12px;flex-wrap:wrap">
            <div style="flex:1;min-width:240px">
              <strong>${esc(a.display_name || a.username)}</strong>
              <span class="ai-pill" style="margin-inline-start:6px">${a.role === 'super_admin' ? 'Super Admin' : 'Admin'}</span>
              ${!a.active ? '<span class="ai-pill off">غیرفعال</span>' : ''}
              <div class="ai-meta" dir="ltr" style="text-align:right;margin-top:4px">@${esc(a.username)}</div>
              <div class="ai-meta" style="margin-top:4px">آخرین ورود: ${esc(lastLoginStr)}</div>
              <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${permBadges(a)}</div>
            </div>
            <div style="display:flex;gap:8px;flex-wrap:wrap">
              <button type="button" class="btn btn-glass btn-sm" data-sa-perms="${esc(a.user_id)}">دسترسی و نقش</button>
              <button type="button" class="btn btn-primary btn-sm" data-sa-reset="${esc(a.user_id)}" data-sa-name="${esc(a.username)}">بازنشانی رمز</button>
              ${a.user_id !== currentUser.userId ? `<button type="button" class="btn btn-danger-ghost btn-sm" data-sa-del="${esc(a.user_id)}" data-sa-name="${esc(a.username)}">حذف</button>` : ''}
            </div>
          </div>
        `;
      }).join('');

      $$('[data-sa-perms]', listEl).forEach((b) => {
        b.addEventListener('click', () => {
          const u = adminsCache.get(b.dataset.saPerms);
          if (!u) return;
          permsTarget = u;
          const p = u.permissions || {};
          $('#permsModalTitle').textContent = `مدیریت دسترسی و نقش: ${u.username}`;
          $('#pmDisplayName').value = u.display_name || u.username;
          $('#pmRole').value = u.role || 'admin';
          $('#pmActive').checked = u.active !== false;
          $('#pmItems').checked = p.items !== false;
          $('#pmCats').checked = p.categories !== false;
          $('#pmVendor').checked = p.vendor !== false;
          $('#pmRevDel').checked = p.reviews_delete !== false;
          $('#pmChgPw').checked = p.change_password !== false;
          $('#permsModal').classList.remove('hidden');
        });
      });

      $$('[data-sa-reset]', listEl).forEach((b) => {
        b.addEventListener('click', () => {
          resetTarget = { userId: b.dataset.saReset, username: b.dataset.saName };
          $('#resetModalTitle').textContent = `بازنشانی رمز عبور: ${resetTarget.username}`;
          $('#resetModalSub').textContent = `رمز عبور جدید بلافاصله برای حساب «${resetTarget.username}» ثبت می‌شود.`;
          $('#resetNewPass').value = generateStrongPassword(12);
          $('#resetModal').classList.remove('hidden');
        });
      });

      $$('[data-sa-del]', listEl).forEach((b) => {
        b.addEventListener('click', async () => {
          const uname = b.dataset.saName;
          if (!confirm(`آیا از حذف کامل حساب «${uname}» مطمئن هستید؟`)) return;
          const dr = await fetch('/api/super/delete-admin', {
            method: 'POST',
            headers: authHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ targetUserId: b.dataset.saDel }),
          });
          const dj = await dr.json();
          if (dr.ok && dj.ok) {
            showToast(`حساب «${uname}» حذف شد.`);
            loadSuperAdminData();
          } else {
            showToast(dj.error || 'خطا در حذف کاربر.');
          }
        });
      });

      allAuditLogs = j.logs || [];
      renderAuditLogs();
    } catch {
      showToast('خطا در دریافت اطلاعات Super Admin.');
    }
  }

  async function saveUserPermissions() {
    if (!permsTarget) return;
    try {
      const r = await fetch('/api/super/update-admin', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          targetUserId: permsTarget.user_id,
          displayName: $('#pmDisplayName').value.trim(),
          role: $('#pmRole').value,
          active: $('#pmActive').checked,
          permissions: {
            items: $('#pmItems').checked,
            categories: $('#pmCats').checked,
            vendor: $('#pmVendor').checked,
            reviews_sync: false,
            reviews_delete: $('#pmRevDel').checked,
            change_password: $('#pmChgPw').checked,
          },
        }),
      });
      const j = await r.json();
      if (r.ok && j.ok) {
        showToast(`دسترسی‌های «${permsTarget.username}» ذخیره شد.`);
        $('#permsModal').classList.add('hidden');
        loadSuperAdminData();
      } else {
        showToast(j.error || 'خطا در ذخیره دسترسی‌ها.');
      }
    } catch {
      showToast('خطا در ارتباط با سرور.');
    }
  }

  async function confirmSuperResetPassword() {
    if (!resetTarget) return;
    const newPassword = $('#resetNewPass').value.trim();
    if (newPassword.length < 8) {
      showToast('رمز عبور جدید باید حداقل ۸ کاراکتر باشد.');
      return;
    }
    try {
      const r = await fetch('/api/super/reset-password', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ targetUserId: resetTarget.userId, newPassword }),
      });
      const j = await r.json();
      if (r.ok && j.ok) {
        showToast(`رمز جدید برای «${resetTarget.username}» ثبت شد.`);
        $('#resetModal').classList.add('hidden');
        loadSuperAdminData();
      } else {
        showToast(j.error || 'خطا در بازنشانی رمز.');
      }
    } catch {
      showToast('خطا در ارتباط با سرور.');
    }
  }

  async function createNewAdmin() {
    const username = $('#saUsername').value.trim();
    const displayName = $('#saDisplayName').value.trim();
    const role = $('#saRole').value;
    const password = $('#saPassword').value;
    if (!username || password.length < 8) {
      showToast('نام کاربری و رمز حداقل ۸ کاراکتری الزامی است.');
      return;
    }
    try {
      const r = await fetch('/api/super/create-admin', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ username, displayName, role, password }),
      });
      const j = await r.json();
      if (r.ok && j.ok) {
        showToast(`حساب «${username}» ایجاد شد.`);
        $('#saUsername').value = '';
        $('#saDisplayName').value = '';
        $('#saPassword').value = '';
        loadSuperAdminData();
      } else {
        showToast(j.error || 'خطا در ایجاد حساب.');
      }
    } catch {
      showToast('خطا در ارتباط با سرور.');
    }
  }

  function downloadFile(content, filename, mime) {
    const blob = new Blob([content], { type: mime });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    showToast(`فایل ${filename} دانلود شد.`);
  }

  async function init() {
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
    $('#refreshSuperBtn').addEventListener('click', loadSuperAdminData);
    $('#refreshStatsBtn')?.addEventListener('click', loadVisitStats);
    $('#statsRangeSelect')?.addEventListener('change', loadVisitStats);
    $('#saCreateBtn').addEventListener('click', createNewAdmin);
    $('#auditActionFilter')?.addEventListener('change', renderAuditLogs);
    $('#auditUserFilter')?.addEventListener('input', renderAuditLogs);
    $('#auditSearchFilter')?.addEventListener('input', renderAuditLogs);
    $('#closePermsBtn')?.addEventListener('click', () => $('#permsModal').classList.add('hidden'));
    $('#cancelPermsBtn')?.addEventListener('click', () => $('#permsModal').classList.add('hidden'));
    $('#savePermsBtn')?.addEventListener('click', saveUserPermissions);
    $('#closeResetBtn').addEventListener('click', () => $('#resetModal').classList.add('hidden'));
    $('#cancelResetBtn').addEventListener('click', () => $('#resetModal').classList.add('hidden'));
    $('#confirmResetBtn').addEventListener('click', confirmSuperResetPassword);
    $('#genStrongPassBtn').addEventListener('click', () => { $('#resetNewPass').value = generateStrongPassword(12); });
    $('#copyResetPassBtn').addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText($('#resetNewPass').value);
        showToast('رمز در کلیپ‌بورد کپی شد.');
      } catch {
        showToast('کپی خودکار پشتیبانی نشد.');
      }
    });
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
      downloadFile('// Tord Fit digital menu dataset\nwindow.TORDFIT_DATA = ' + JSON.stringify(dataset, null, 2) + ';\n', 'menu-data.js', 'application/javascript;charset=utf-8');
    });
    $('#exportJsonBtn').addEventListener('click', () => {
      downloadFile(JSON.stringify(dataset, null, 2), 'menu-data.json', 'application/json;charset=utf-8');
    });
    $('#resetDefaultBtn').addEventListener('click', async () => {
      await enterDashboard();
      showToast('دیتا از دیتابیس زنده بازخوانی شد.');
    });
    $('#logoutBtn').addEventListener('click', async () => {
      try { await fetch('/api/admin/logout', { method: 'POST', headers: authHeaders() }); } catch { /* ignore */ }
      forceLogout();
    });

    const session = await checkApiAndSession();
    if (!apiAvailable) {
      $('#serverLockNotice').classList.remove('hidden');
      $('#loginUser').disabled = true;
      $('#loginPass').disabled = true;
      $('#loginSubmitBtn').disabled = true;
      return;
    }
    if (session) {
      await enterDashboard();
    }
  }

  init();
})();
