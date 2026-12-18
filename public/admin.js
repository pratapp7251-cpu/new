// public/admin.js
const DEFAULT_SUBCATEGORIES = {
  'Safety Products': ['Safety Shoes', 'Safety Helmets', 'Hand Gloves', 'Reflective Jackets', 'Eye & Ear Protection'],
  'Construction Material': ['Cement & Concrete', 'Fasteners & Anchors', 'Adhesives & Sealants', 'TMT & Structural', 'Waterproofing'],
  'Spanners & Wrenches': ['Adjustable Wrenches', 'Combination Spanners', 'Ring & Open Spanners', 'Torque Wrenches'],
  'Pliers & Cutters': ['Combination Pliers', 'Circlip Pliers', 'Long Nose Pliers', 'Side Cutters']
};

const DEFAULT_BRANDS = ['Taparia', 'Karam', '3M', 'Bosch', 'Hillson', 'Stanley', 'JK Files'];

const DEFAULT_FINISHES = [
  'Cr-V Satin Chrome',
  'Cr-V Mirror Polished',
  'Black Phosphate Gunmetal',
  'Phosphate Finish',
  'Chrome Plated',
  'PVC Coated',
  'VDE 1000V Insulated',
  'Beryllium-Copper (Be-Cu)',
  'Aluminum-Bronze (Al-Br)',
  'Drop Forged Alloy Steel'
];

const ADMIN = {
  isUnlocked: false,
  currentImageData: '',
  categories: [],
  customSpecColumns: [],
  tools: [],
  productPage: 0,
  productPageSize: 12,
  productTotal: 0,
  productSearchTimer: null
};

document.addEventListener('DOMContentLoaded', () => {
  renderFinishOptions();
  populateCategoryDropdowns();
  renderCategoryDeleteOptions();
  renderSubCategoryDatalist();
  renderBrandDatalist();
  resetUploadForm();
  setupDragAndDrop();
  updateAdminLockUI();
  fetch('/api/admin/session', { credentials: 'same-origin' }).then(r => {
    if (!r.ok) throw new Error('Session expired');
    ADMIN.isUnlocked = true; sessionStorage.setItem('toolyard_admin_unlocked', 'true'); updateAdminLockUI(); fetchProductsFromSQLite();
    if (typeof loadAdminEnquiries === 'function') loadAdminEnquiries();
    if (typeof loadAdminOrders === 'function') loadAdminOrders();
  }).catch(() => { ADMIN.isUnlocked = false; sessionStorage.removeItem('toolyard_admin_unlocked'); updateAdminLockUI(); });
});

// --- PIN AUTH ---
async function verifyAdminPin(e) {
  e.preventDefault();
  const entered = (document.getElementById('adminPinInput').value || '').replace(/\s+/g, '');
  try {
    const response = await fetch('/api/admin/login', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin', body: JSON.stringify({ pin: entered })
    });
    if (!response.ok) throw new Error('Incorrect admin PIN.');
    ADMIN.isUnlocked = true;
    sessionStorage.setItem('toolyard_admin_unlocked', 'true');
    document.getElementById('pinErrorMsg').classList.add('hidden');
    document.getElementById('adminPinInput').value = '';
    updateAdminLockUI();
    fetchProductsFromSQLite();
    if (typeof loadAdminEnquiries === 'function') loadAdminEnquiries();
    showToast('Admin workspace unlocked');
  } catch (_) { document.getElementById('pinErrorMsg').classList.remove('hidden'); }
}

function lockAdminSession() {
  fetch('/api/admin/logout', { method: 'POST', credentials: 'same-origin' }).catch(() => {});
  ADMIN.isUnlocked = false;
  sessionStorage.removeItem('toolyard_admin_unlocked');
  updateAdminLockUI();
}

function updateAdminLockUI() {
  const gate = document.getElementById('pinGateSection');
  const workspace = document.getElementById('adminWorkspace');
  const lockBtn = document.getElementById('lockSessionBtn');

  if (ADMIN.isUnlocked) {
    gate.classList.add('hidden');
    workspace.classList.remove('hidden');
    lockBtn.classList.remove('hidden');
    lockBtn.classList.add('flex');
  } else {
    gate.classList.remove('hidden');
    workspace.classList.add('hidden');
    lockBtn.classList.add('hidden');
    lockBtn.classList.remove('flex');
  }
}

// --- CATEGORIES, SUBCATEGORIES, BRANDS & FINISHES ---
function populateCategoryDropdowns(selected = '') {
  const formSel = document.getElementById('toolCategorySelect');
  const filterSel = document.getElementById('adminCatFilter');
  const previousFilter = filterSel?.value || 'ALL';

  formSel.innerHTML = ADMIN.categories.map(c =>
    `<option value="${escapeHtml(c)}" ${c === selected ? 'selected' : ''}>${escapeHtml(c)}</option>`
  ).join('');

  filterSel.innerHTML = `<option value="ALL">All Categories (${ADMIN.categories.length})</option>` +
    ADMIN.categories.map(c => `<option value="${escapeHtml(c)}" ${c === previousFilter ? 'selected' : ''}>${escapeHtml(c)}</option>`).join('');

  renderSubCategoryDatalist();
}

function renderCategoryDeleteOptions() {
  const source = document.getElementById('deleteCategorySource');
  const target = document.getElementById('deleteCategoryTarget');
  if (!source || !target) return;
  const currentSource = source.value;
  const currentTarget = target.value;
  const options = ADMIN.categories.map(c => '<option value="'+escapeAttr(c)+'">'+escapeHtml(c)+'</option>').join('');
  source.innerHTML = options;
  target.innerHTML = options;
  if (ADMIN.categories.includes(currentSource)) source.value = currentSource;
  if (ADMIN.categories.includes(currentTarget)) target.value = currentTarget;
  if (source.value === target.value && ADMIN.categories.length > 1) {
    target.selectedIndex = source.selectedIndex === 0 ? 1 : 0;
  }
}

async function deleteEmptyMainCategory() {
  const source = document.getElementById('deleteCategorySource')?.value;
  if (!source) return showToast('Choose a category.', true);
  const count = ADMIN.tools.filter(p => (p.category_name || p.category) === source).length;
  if (count > 0) return showToast('This category has ' + count + ' product(s). Merge it or move its products first.', true);
  if (!confirm('Delete the empty main category "' + source + '"?')) return;
  try {
    const response = await fetch('/api/categories/' + encodeURIComponent(source), {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emptyOnly: true })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not delete category.');
    await fetchProductsFromSQLite();
    showToast('Empty category "' + source + '" deleted.');
  } catch (err) {
    showToast(err.message || 'Could not delete category.', true);
  }
}

async function deleteCategoryAndMoveProducts() {
  const source = document.getElementById('deleteCategorySource')?.value;
  const target = document.getElementById('deleteCategoryTarget')?.value;
  if (!source || !target) return showToast('Choose both categories.', true);
  if (source === target) return showToast('Choose a different destination category.', true);
  const count = ADMIN.tools.filter(p => (p.category_name || p.category) === source).length;
  if (!confirm('Move '+count+' product(s) from "'+source+'" to "'+target+'" and delete the category "'+source+'"? No products will be deleted.')) return;
  try {
    const response = await fetch('/api/categories/'+encodeURIComponent(source), {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ moveTo: target })
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not delete category.');
    await fetchProductsFromSQLite();
    showToast('Category deleted. Products moved to "'+target+'".');
  } catch (err) {
    showToast(err.message || 'Could not delete category.', true);
  }
}

function renderSubCategoryDatalist() {
  const cat = document.getElementById('toolCategorySelect')?.value || '';
  const dl = document.getElementById('subCategorySuggestions');
  if (!dl) return;

  const subs = new Set(DEFAULT_SUBCATEGORIES[cat] || []);
  ADMIN.tools.forEach(t => {
    if ((t.category_name || t.category) === cat && t.sub_category) {
      subs.add(t.sub_category);
    }
  });

  dl.innerHTML = Array.from(subs).map(s => `<option value="${escapeAttr(s)}"></option>`).join('');
}

function renderBrandDatalist() {
  const dl = document.getElementById('brandSuggestions');
  if (!dl) return;
  const brands = new Set(DEFAULT_BRANDS);
  ADMIN.tools.forEach(t => {
    if (t.brand) brands.add(t.brand);
  });
  dl.innerHTML = Array.from(brands).sort().map(b => `<option value="${escapeAttr(b)}"></option>`).join('');
}

function toggleCustomCategoryBox() {
  const box = document.getElementById('customCategoryBox');
  box.classList.toggle('hidden');
  if (!box.classList.contains('hidden')) document.getElementById('newCategoryNameInput').focus();
}

function addCustomCategory() {
  const input = document.getElementById('newCategoryNameInput');
  const name = input.value.trim();
  if (!name) return;
  if (!ADMIN.categories.includes(name)) {
    ADMIN.categories.push(name);
    ADMIN.categories.sort();
  }
  populateCategoryDropdowns(name);
  input.value = '';
  document.getElementById('customCategoryBox').classList.add('hidden');
  showToast(`Category "${name}" added`);
}

function getAllFinishes() {
  const custom = JSON.parse(localStorage.getItem('ty_custom_finishes') || '[]');
  return [...DEFAULT_FINISHES, ...custom];
}

function renderFinishOptions(selectedValue = 'Cr-V Satin Chrome') {
  const select = document.getElementById('toolFinishInput');
  const finishes = getAllFinishes();
  select.innerHTML = `<option value="">None / Not Applicable</option>` +
    finishes.map(f => `<option value="${escapeHtml(f)}" ${f === selectedValue ? 'selected' : ''}>${escapeHtml(f)}</option>`).join('');
}

function toggleNewFinishBox() {
  const box = document.getElementById('newFinishBox');
  box.classList.toggle('hidden');
  if (!box.classList.contains('hidden')) document.getElementById('newFinishInput').focus();
}

function savePersonalFinish() {
  const input = document.getElementById('newFinishInput');
  const val = input.value.trim();
  if (!val) return;
  const custom = JSON.parse(localStorage.getItem('ty_custom_finishes') || '[]');
  if (!getAllFinishes().some(f => f.toLowerCase() === val.toLowerCase())) {
    custom.push(val);
    localStorage.setItem('ty_custom_finishes', JSON.stringify(custom));
  }
  renderFinishOptions(val);
  input.value = '';
  document.getElementById('newFinishBox').classList.add('hidden');
  showToast(`Added personal finish "${val}"`);
}

// --- IMAGE UPLOAD & COMPRESSION ---
function setupDragAndDrop() {
  const dz = document.getElementById('dropZone');
  if (!dz) return;
  ['dragenter', 'dragover'].forEach(evt => {
    dz.addEventListener(evt, e => { e.preventDefault(); dz.classList.add('border-amber-500'); });
  });
  ['dragleave', 'drop'].forEach(evt => {
    dz.addEventListener(evt, e => { e.preventDefault(); dz.classList.remove('border-amber-500'); });
  });
  dz.addEventListener('drop', e => {
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) compressAndPreviewImage(file);
  });
}

function handleImageFileSelect(e) {
  const file = e.target.files[0];
  if (file) compressAndPreviewImage(file);
}

function handleImageUrlInput(url) {
  const trimmed = url.trim();
  if (trimmed) {
    ADMIN.currentImageData = trimmed;
    showImagePreview(trimmed);
  } else {
    clearUploadedImage();
  }
}

// Every uploaded image becomes the same 600x600 square (white background,
// image scaled to fit and centred), so all products look identical in size.
function compressAndPreviewImage(file) {
  const reader = new FileReader();
  reader.onload = event => {
    const img = new Image();
    img.onload = () => {
      const SIZE = 600;
      const PAD = 24;
      const canvas = document.createElement('canvas');
      canvas.width = SIZE;
      canvas.height = SIZE;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, SIZE, SIZE);
      ctx.imageSmoothingQuality = 'high';

      const scale = Math.min((SIZE - PAD * 2) / img.width, (SIZE - PAD * 2) / img.height);
      const w = Math.round(img.width * scale);
      const h = Math.round(img.height * scale);
      ctx.drawImage(img, Math.round((SIZE - w) / 2), Math.round((SIZE - h) / 2), w, h);

      ADMIN.currentImageData = canvas.toDataURL('image/jpeg', 0.85);
      document.getElementById('toolImageUrlInput').value = '';
      showImagePreview(ADMIN.currentImageData);
      showToast('Image resized to 600×600 & ready');
    };
    img.src = event.target.result;
  };
  reader.readAsDataURL(file);
}

function showImagePreview(src) {
  document.getElementById('imagePreviewEl').src = src;
  document.getElementById('imagePreviewEl').classList.remove('hidden');
  document.getElementById('imagePlaceholderPrompt').classList.add('hidden');
  document.getElementById('removeImgBtn').classList.remove('hidden');
}

function clearUploadedImage() {
  ADMIN.currentImageData = '';
  document.getElementById('toolImageFile').value = '';
  document.getElementById('toolImageUrlInput').value = '';
  document.getElementById('imagePreviewEl').src = '';
  document.getElementById('imagePreviewEl').classList.add('hidden');
  document.getElementById('imagePlaceholderPrompt').classList.remove('hidden');
  document.getElementById('removeImgBtn').classList.add('hidden');
}

// --- CUSTOM SPEC COLUMNS ---
function addCustomSpecColumn(colNameArg = '') {
  const input = document.getElementById('newCustomColInput');
  const colName = (colNameArg || input.value || '').trim();
  if (!colName) return;

  if (!ADMIN.customSpecColumns.some(c => c.toLowerCase() === colName.toLowerCase())) {
    ADMIN.customSpecColumns.push(colName);
    renderCustomSpecColumnsChips();
    rebuildVariantRowsPreservingValues();
  }
  if (!colNameArg) input.value = '';
}

function removeCustomSpecColumn(colName) {
  ADMIN.customSpecColumns = ADMIN.customSpecColumns.filter(c => c !== colName);
  renderCustomSpecColumnsChips();
  rebuildVariantRowsPreservingValues();
}

function renderCustomSpecColumnsChips() {
  const list = document.getElementById('customSpecColumnsList');
  if (!list) return;
  if (!ADMIN.customSpecColumns.length) {
    list.innerHTML = `<span class="text-[11px] text-slate-500">No custom specification columns added yet.</span>`;
    return;
  }
  list.innerHTML = ADMIN.customSpecColumns.map(col => `
    <span class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-900 border border-amber-500/40 text-xs text-amber-300 font-semibold">
      ${escapeHtml(col)}
      <button type="button" onclick="removeCustomSpecColumn('${escapeAttr(col)}')" class="text-slate-400 hover:text-red-400 font-bold">✕</button>
    </span>
  `).join('');
}

function parseCustomSpecs(raw) {
  if (!raw) return {};
  if (typeof raw === 'object') return raw;
  try {
    const p = JSON.parse(raw);
    return p && typeof p === 'object' ? p : {};
  } catch (_) {
    return {};
  }
}

function formatINR(num) {
  return `₹${Number(num || 0).toLocaleString('en-IN', {
    minimumFractionDigits: Number(num) % 1 === 0 ? 0 : 2,
    maximumFractionDigits: 2
  })}`;
}

/**
 * Pricing rules (single source of truth):
 * - MRP and Rate fields always hold exactly what the admin TYPED, in the mode chosen
 *   in "Tax mode" (Ex-GST or Incl. GST). They are saved as typed and never converted
 *   back into the field, so reopening a product shows the same numbers.
 * - rate_ex_gst / rate_incl_gst are derived values saved alongside.
 */
function computeRowAmounts(row, fallbackDiscPct = 0, fallbackGstPct = 18) {
  const discInput = parseFloat(document.getElementById('toolDiscountInput')?.value);
  const discPct = !isNaN(discInput) ? Math.min(Math.max(discInput, 0), 99.99) : (Number(fallbackDiscPct) || 0);

  const parsedRowGst = parseFloat(row.querySelector('[data-field="gst_percent"]')?.value);
  const gstPct = !isNaN(parsedRowGst) ? Math.max(parsedRowGst, 0) : (Number(fallbackGstPct) || 18);

  const taxMode = row.querySelector('[data-field="price_tax_mode"]')?.value === 'inc' ? 'inc' : 'ex';
  const mrpInput = parseFloat(row.querySelector('[data-field="mrp"]')?.value) || 0;
  const rateInput = parseFloat(row.querySelector('[data-field="price"]')?.value) || 0;
  const gf = 1 + gstPct / 100;

  // Tax mode says how MRP and Rate are typed:
  //  Incl. GST : MRP already has GST  -> price = MRP - discount
  //  Ex-GST    : MRP is without GST   -> price = MRP + GST - discount
  const toEx = x => (taxMode === 'inc' ? x / gf : x);

  const enteredRate = rateInput > 0 ? rateInput : mrpInput * (1 - discPct / 100);
  const rateExGst = Number(toEx(enteredRate).toFixed(2));
  const mrpExGst = Number(toEx(mrpInput).toFixed(2));
  const gstAmount = Number((rateExGst * (gstPct / 100)).toFixed(2));
  // Final prices are whole rupees
  const rateInclGst = Math.round(rateExGst + gstAmount);
  const mrpInclGst = Math.round(mrpExGst * gf);

  return { discPct, gstPct, taxMode, mrpExGst, rateExGst, gstAmount, rateInclGst, mrpInclGst };
}

// trigger: 'mrp' | 'discount' -> auto-fill Rate from MRP (same tax mode, no GST conversion)
//          'rate' / '' / 'gst' / 'mode' -> only refresh the preview, never touch typed values
function recalculateAllVariantPrices(trigger = '') {
  const defaultDisc = parseFloat(document.getElementById('toolDiscountInput')?.value) || 0;
  const defaultGst = parseFloat(document.getElementById('toolGstInput')?.value) || 18;

  document.querySelectorAll('#variantsContainer .variant-row').forEach(row => {
    const mrpVal = parseFloat(row.querySelector('[data-field="mrp"]')?.value) || 0;
    const rateEl = row.querySelector('[data-field="price"]');
    const previewEl = row.querySelector('.var-gst-preview');

    if ((trigger === 'mrp' || trigger === 'discount' || trigger === 'gst' || trigger === 'mode' || trigger === 'all') && mrpVal > 0 && rateEl) {
      // Rate = MRP - discount, kept in the same tax mode as the MRP.
      // Incl. GST rate IS the final price -> whole rupees. Ex-GST rate keeps paise (final is rounded after GST).
      const rowMode = row.querySelector('[data-field="price_tax_mode"]')?.value === 'inc' ? 'inc' : 'ex';
      const autoRate = mrpVal * (1 - defaultDisc / 100);
      rateEl.value = rowMode === 'inc' ? Math.round(autoRate) : Number(autoRate.toFixed(2));
    }

    const calc = computeRowAmounts(row, defaultDisc, defaultGst);
    if (previewEl) {
      const expectedRate = mrpVal * (1 - calc.discPct / 100);
      const expectedFinal = Math.round(expectedRate * (calc.taxMode === 'inc' ? 1 : 1 + calc.gstPct / 100));
      const mismatch = mrpVal > 0 && calc.rateInclGst !== expectedFinal;

      previewEl.textContent = (calc.taxMode === 'inc'
        ? `Incl. GST: Rate ${formatINR(calc.rateInclGst)} (Ex-GST ${formatINR(calc.rateExGst)} + ${calc.gstPct}% GST ${formatINR(calc.gstAmount)})`
        : `Ex-GST: Rate ${formatINR(calc.rateExGst)} + ${calc.gstPct}% GST (${formatINR(calc.gstAmount)}) = Final ${formatINR(calc.rateInclGst)}`)
        + (mismatch
          ? `  ⚠ MRP ${formatINR(mrpVal)} − ${calc.discPct}% disc should be ${formatINR(expectedFinal)} → click "Recalculate Rates from MRP"`
          : `  ✓ = MRP ${formatINR(mrpVal)} − ${calc.discPct}% disc`);
      previewEl.style.color = mismatch ? '#fbbf24' : '';
    }
  });
}

function extractVariantsFromDom() {
  const defaultDisc = parseFloat(document.getElementById('toolDiscountInput')?.value) || 0;
  const defaultGst = parseFloat(document.getElementById('toolGstInput')?.value) || 18;

  return Array.from(document.querySelectorAll('#variantsContainer .variant-row')).map(row => {
    const getVal = f => (row.querySelector(`[data-field="${f}"]`)?.value || '').trim();
    const custom_specs = {};
    row.querySelectorAll('[data-custom-spec]').forEach(inp => {
      const key = inp.getAttribute('data-custom-spec');
      if (key) custom_specs[key] = inp.value.trim();
    });

    const calc = computeRowAmounts(row, defaultDisc, defaultGst);
    const mrpRaw = getVal('mrp');
    const rateRaw = getVal('price');

    return {
      size: getVal('size'),
      opening: getVal('opening'),
      finish: getVal('finish'),
      packaging: getVal('packaging'),
      sku: getVal('sku'),
      mrpRaw,
      enteredRateRaw: rateRaw,
      price_tax_mode: calc.taxMode,
      gst_percent: calc.gstPct,
      discount_percent: calc.discPct,
      // saved exactly as typed (in the chosen tax mode) so editing never shifts the price
      mrp: mrpRaw !== '' ? Number(mrpRaw) : 0,
      price: rateRaw !== '' ? Number(rateRaw) : (calc.rateExGst && calc.taxMode === 'inc' ? calc.rateInclGst : calc.rateExGst),
      rate_ex_gst: calc.rateExGst,
      rate_incl_gst: calc.rateInclGst,
      stock: getVal('stock') || 'In Stock',
      custom_specs
    };
  });
}

async function saveToolEntry(e) {
  e.preventDefault();
  const editId = document.getElementById('editingToolId').value;
  const defaultFinish = document.getElementById('toolFinishInput').value;
  const discountPct = parseFloat(document.getElementById('toolDiscountInput').value) || 0;
  const defaultGstPct = parseFloat(document.getElementById('toolGstInput').value) || 0;

  const variants = extractVariantsFromDom()
    .map((v, idx) => {
      const hasAnyInput = v.size || v.opening || v.sku || v.mrpRaw !== '' || v.enteredRateRaw !== '';
      if (!hasAnyInput) return null;

      return {
        size: v.size || 'Standard',
        opening: v.opening || '',
        finish: v.finish || defaultFinish,
        packaging: v.packaging || '',
        sku: v.sku || `SKU-${Date.now().toString().slice(-4)}-${idx + 1}`,
        mrp: v.mrp,
        discount_percent: discountPct,
        gst_percent: v.gst_percent,
        price_tax_mode: v.price_tax_mode,
        price: v.price,
        rate_ex_gst: v.rate_ex_gst,
        rate_incl_gst: v.rate_incl_gst,
        stock: v.stock || 'In Stock',
        custom_specs: v.custom_specs || {}
      };
    })
    .filter(Boolean);

  if (variants.length === 0) {
    showToast('Add at least one variant with size, SKU, or price.', true);
    return;
  }

  const payload = {
    id: editId || `tool-${Date.now()}`,
    category: document.getElementById('toolCategorySelect').value,
    sub_category: document.getElementById('toolSubCategoryInput').value.trim(),
    type_name: document.getElementById('toolTypeName').value.trim(),
    brand: document.getElementById('toolBrandInput').value.trim(),
    name: document.getElementById('toolNameInput').value.trim(),
    series: document.getElementById('toolSeriesInput').value.trim(),
    finish: defaultFinish,
    discount_percent: discountPct,
    gst_percent: defaultGstPct,
    description: document.getElementById('toolDescInput').value.trim(),
    image: ADMIN.currentImageData,
    variants
  };

  try {
    const res = await fetch('/api/products', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
    const text = await res.text();
    let parsed = {};
    try { parsed = JSON.parse(text); } catch (_) {}

    if (!res.ok) {
      throw new Error(parsed.error || parsed.message || `HTTP ${res.status}: ${text.slice(0, 120)}`);
    }

    resetUploadForm();
    await fetchProductsFromSQLite();
    showToast(editId ? `Updated "${payload.name}" in SQLite` : `Saved "${payload.name}" to SQLite & Storefront!`);
  } catch (err) {
    console.error('Save error:', err);
    showToast(err.message, true);
  }
}

function rebuildVariantRowsPreservingValues() {
  const existing = extractVariantsFromDom().map(v => ({
    ...v,
    mrp: v.mrpRaw !== '' ? v.mrpRaw : '',
    price: v.enteredRateRaw !== '' ? v.enteredRateRaw : ''
  }));
  const container = document.getElementById('variantsContainer');
  container.innerHTML = '';
  if (existing.length) {
    existing.forEach(v => addVariantRow(v));
  } else {
    addVariantRow();
  }
}

// --- VARIANT ROWS & BULK GENERATOR ---
function addVariantRow(vOrSize = {}, skuArg = '', priceArg = '', stockArg = 'In Stock') {
  const v = typeof vOrSize === 'object' && vOrSize !== null
    ? vOrSize
    : { size: vOrSize, sku: skuArg, price: priceArg, stock: stockArg };

  const customMap = parseCustomSpecs(v.custom_specs);
  const defaultGst = parseFloat(document.getElementById('toolGstInput')?.value) || 18;
  const rowGst = v.gst_percent !== undefined && v.gst_percent !== '' ? v.gst_percent : defaultGst;
  const taxMode = v.price_tax_mode === 'inc' ? 'inc' : 'ex';

  const customInputsHtml = ADMIN.customSpecColumns.map(col => `
    <input type="text" data-custom-spec="${escapeAttr(col)}" value="${escapeAttr(customMap[col] || '')}"
      placeholder="${escapeAttr(col)}"
      class="px-2 py-1.5 rounded border border-amber-500/40 bg-slate-900 text-amber-200 placeholder-slate-500" />
  `).join('');

  const displayRate = v.price !== undefined && v.price !== '' ? v.price : '';
  const displayMrp = v.mrp !== undefined && v.mrp !== '' ? v.mrp : '';

  const container = document.getElementById('variantsContainer');
  const row = document.createElement('div');
  row.className = 'variant-row p-3 rounded-xl border border-slate-700 surface-subtle text-xs space-y-2';
  row.innerHTML = `
    <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
      <input type="text" data-field="size" value="${escapeAttr(v.size || '')}" placeholder="Size / Length (e.g. 150mm)"
        class="var-size px-2 py-1.5 rounded border border-slate-700 bg-slate-900 text-white" />
      <input type="text" data-field="opening" value="${escapeAttr(v.opening || '')}" placeholder="Opening / Cap. (e.g. 19mm)"
        class="var-opening px-2 py-1.5 rounded border border-slate-700 bg-slate-900 text-white" />
      <input type="text" data-field="finish" value="${escapeAttr(v.finish || '')}" placeholder="Finish (Phosphate/Chrome)"
        class="var-finish px-2 py-1.5 rounded border border-slate-700 bg-slate-900 text-white" />
      <input type="text" data-field="packaging" value="${escapeAttr(v.packaging || '')}" placeholder="Pkg (Blister/Bag/Std 10)"
        class="var-packaging px-2 py-1.5 rounded border border-slate-700 bg-slate-900 text-white" />
    </div>

    ${customInputsHtml ? `<div class="grid grid-cols-2 sm:grid-cols-3 gap-2">${customInputsHtml}</div>` : ''}

    <div class="grid grid-cols-2 sm:grid-cols-6 gap-2 items-center">
      <input type="text" data-field="sku" value="${escapeAttr(v.sku || '')}" placeholder="Product No. / SKU"
        class="var-sku px-2 py-1.5 rounded border border-slate-700 bg-slate-900 text-white font-mono" />
      <input type="number" step="any" inputmode="decimal" data-field="mrp" value="${escapeAttr(displayMrp)}" placeholder="MRP ₹"
        oninput="recalculateAllVariantPrices('mrp')"
        class="px-2 py-1.5 rounded border border-slate-700 bg-slate-900 text-white font-mono" />
      <input type="number" step="any" inputmode="decimal" data-field="price" value="${escapeAttr(displayRate)}" placeholder="Rate ₹"
        oninput="recalculateAllVariantPrices('rate')"
        class="var-price px-2 py-1.5 rounded border border-slate-700 bg-slate-900 text-amber-300 font-mono" />
      <select data-field="price_tax_mode" onchange="recalculateAllVariantPrices('mode')"
        class="px-1.5 py-1.5 rounded border border-slate-700 bg-slate-900 text-amber-200 font-semibold">
        <option value="ex" ${taxMode === 'ex' ? 'selected' : ''}>Ex-GST (+GST)</option>
        <option value="inc" ${taxMode === 'inc' ? 'selected' : ''}>Incl. GST (No +GST)</option>
      </select>
      <div class="flex items-center gap-1">
        <input type="number" step="any" inputmode="decimal" min="0" max="100" data-field="gst_percent" value="${escapeAttr(rowGst)}" placeholder="GST %"
          oninput="recalculateAllVariantPrices('gst')" title="GST %"
          class="w-full px-2 py-1.5 rounded border border-slate-700 bg-slate-900 text-emerald-300 font-mono" />
        <span class="text-slate-400 font-bold">%</span>
      </div>
      <div class="flex items-center gap-1">
        <select data-field="stock" class="var-stock flex-1 px-1.5 py-1.5 rounded border border-slate-700 bg-slate-900 text-white">
          <option value="In Stock" ${v.stock !== 'Out of Stock' ? 'selected' : ''}>In Stock</option>
          <option value="Out of Stock" ${v.stock === 'Out of Stock' ? 'selected' : ''}>Out of Stock</option>
        </select>
        <button type="button" onclick="removeVariantRow(this)" title="Remove"
          class="var-remove px-2 py-1.5 rounded bg-red-950/60 text-red-300 hover:bg-red-900 font-bold">✕</button>
      </div>
    </div>

    <div class="var-gst-preview text-[11px] font-mono text-slate-400"></div>
  `;
  addFieldLabels(row);
  container.appendChild(row);
  recalculateAllVariantPrices();
}

function removeVariantRow(btn) {
  const container = document.getElementById('variantsContainer');
  if (container.children.length <= 1) {
    showToast('At least one variant row is required', true);
    return;
  }
  btn.closest('.variant-row').remove();
}

function extractFirstRowTemplate() {
  const firstRow = document.querySelector('#variantsContainer .variant-row');
  const defaultFinish = document.getElementById('toolFinishInput')?.value || '';
  const defaultGst = parseFloat(document.getElementById('toolGstInput')?.value) || 18;

  if (!firstRow) {
    return {
      firstSize: '',
      sku: '',
      mrp: '',
      price: '',
      price_tax_mode: 'ex',
      gst_percent: defaultGst,
      opening: '',
      finish: defaultFinish,
      packaging: '',
      stock: 'In Stock',
      custom_specs: {}
    };
  }

  const getVal = f => (firstRow.querySelector(`[data-field="${f}"]`)?.value ?? '').trim();
  const custom_specs = {};
  firstRow.querySelectorAll('[data-custom-spec]').forEach(inp => {
    const key = inp.getAttribute('data-custom-spec');
    if (key) custom_specs[key] = inp.value.trim();
  });

  return {
    firstSize: getVal('size'),
    sku: getVal('sku'),
    mrp: getVal('mrp'),
    price: getVal('price'),
    price_tax_mode: getVal('price_tax_mode') === 'inc' ? 'inc' : 'ex',
    gst_percent: getVal('gst_percent') !== '' ? getVal('gst_percent') : defaultGst,
    opening: getVal('opening'),
    finish: getVal('finish') || defaultFinish,
    packaging: getVal('packaging'),
    stock: getVal('stock') || 'In Stock',
    custom_specs
  };
}

// Adds a caption above each variant field (visible on phones)
function addFieldLabels(row) {
  const names = {
    size: 'Size', opening: 'Opening / Capacity', finish: 'Finish', packaging: 'Packaging',
    sku: 'SKU', mrp: 'MRP ₹', price: 'Rate ₹', price_tax_mode: 'Tax mode',
    gst_percent: 'GST %', stock: 'Stock'
  };

  row.querySelectorAll('[data-field], [data-custom-spec]').forEach(input => {
    const caption = input.dataset.customSpec || names[input.dataset.field];
    // GST and stock sit inside a small wrapper together with "%" or the remove button
    const target = ['gst_percent', 'stock'].includes(input.dataset.field) ? input.parentElement : input;

    const field = document.createElement('div');
    field.className = input.dataset.field === 'stock' ? 'vfield vfield-wide' : 'vfield';
    const label = document.createElement('span');
    label.className = 'vlabel';
    label.textContent = caption;
    input.setAttribute('aria-label', caption);

    target.before(field);
    field.append(label, target);
  });
}

// Phone view: switch between the form and the product list
function showAdminTab(tab) {
  document.getElementById('adminWorkspace').dataset.tab = tab;
  document.getElementById('tabForm').classList.toggle('active', tab === 'form');
  document.getElementById('tabList').classList.toggle('active', tab === 'list');
  window.scrollTo({ top: 0 });
}

function syncBulkGstToggleButton() {
  const btn = document.getElementById('bulkToggleGstModeBtn');
  if (!btn) return;

  const selects = Array.from(document.querySelectorAll('#variantsContainer [data-field="price_tax_mode"]'));
  if (!selects.length) {
    btn.textContent = 'Set All Sizes: Incl. GST';
    return;
  }

  // If every variant is already Incl. GST, offer switching all to Ex-GST; otherwise switch all to Incl. GST
  const allInc = selects.every(sel => sel.value === 'inc');
  btn.textContent = allInc ? 'Set All Sizes: Ex-GST' : 'Set All Sizes: Incl. GST';
}

function toggleAllVariantsTaxMode() {
  const selects = Array.from(document.querySelectorAll('#variantsContainer [data-field="price_tax_mode"]'));
  if (!selects.length) return;

  const allInc = selects.every(sel => sel.value === 'inc');
  const nextMode = allInc ? 'ex' : 'inc';

  selects.forEach(sel => {
    sel.value = nextMode;
  });

  recalculateAllVariantPrices('mode');
  syncBulkGstToggleButton();
  showToast(
    nextMode === 'inc'
      ? `All ${selects.length} size variants set to Incl. GST`
      : `All ${selects.length} size variants set to Ex-GST`
  );
}

function buildPatternSku(templateSku, firstSize, newSize, brandPrefix) {
  const cleanFirstSize = String(firstSize || '').trim();
  const cleanNewSize = String(newSize || '').trim();

  if (templateSku) {
    // 1. If the first row's SKU contains the first row's size (e.g. "DEP 6*7" or "DEP 6 * 7"), replace it
    if (cleanFirstSize) {
      const escapedSize = cleanFirstSize.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
      const sizeRegex = new RegExp(escapedSize, 'i');
      if (sizeRegex.test(templateSku)) {
        return templateSku.replace(sizeRegex, cleanNewSize);
      }
    }

    // 2. If the first row's SKU ends with a size/number pattern (e.g. "DEP 6*7" or "AK-2"), replace trailing size token
    const trailingTokenMatch = templateSku.match(/^(.*?)([a-zA-Z0-9]+(?:\s*[*xX]\s*[a-zA-Z0-9.]+)?)\s*$/);
    if (trailingTokenMatch) {
      const prefix = trailingTokenMatch[1];
      return `${prefix}${cleanNewSize}`;
    }

    // 3. Otherwise append the new size to the template SKU
    return `${templateSku} ${cleanNewSize}`.trim();
  }

  // Fallback if first row SKU was blank
  return `${brandPrefix}-${cleanNewSize.replace(/[^a-zA-Z0-9*xX]/g, '')}`;
}

function bulkGenerateSizeRows() {
  const input = document.getElementById('bulkSizesInput');
  const raw = (input?.value || '').trim();
  if (!raw) return;

  const sizes = raw.split(',').map(s => s.trim()).filter(Boolean);
  if (!sizes.length) return;

  const template = extractFirstRowTemplate();
  const brandPrefix = (document.getElementById('toolBrandInput')?.value || 'TY')
    .trim()
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase()
    .slice(0, 4) || 'TY';

  const container = document.getElementById('variantsContainer');
  container.innerHTML = '';

  sizes.forEach((sz, idx) => {
    const generatedSku =
      idx === 0 && template.sku
        ? template.sku
        : buildPatternSku(template.sku, template.firstSize, sz, brandPrefix);

    addVariantRow({
      size: sz,
      opening: template.opening,
      finish: template.finish,
      packaging: template.packaging,
      sku: generatedSku,
      mrp: template.mrp,
      price: template.price,
      price_tax_mode: template.price_tax_mode,
      gst_percent: template.gst_percent,
      stock: template.stock,
      custom_specs: { ...template.custom_specs }
    });
  });

  input.value = '';
  recalculateAllVariantPrices();
  showToast(`Generated ${sizes.length} variants using row 1 pattern`);
}

// --- SQLITE API OPERATIONS ---
async function fetchProductsFromSQLite(options = {}) {
  try {
    if (Number.isInteger(options.page)) ADMIN.productPage = Math.max(0, options.page);
    const search = (document.getElementById('adminSearchInput')?.value || '').trim();
    const category = document.getElementById('adminCatFilter')?.value || 'ALL';
    const params = new URLSearchParams({
      limit: String(ADMIN.productPageSize),
      offset: String(ADMIN.productPage * ADMIN.productPageSize),
      sort: 'recent'
    });
    if (search) params.set('search', search);
    if (category !== 'ALL') params.set('category', category);

    const [prodRes, catRes] = await Promise.all([
      fetch('/api/products?' + params.toString()),
      fetch('/api/categories')
    ]);
    if (!prodRes.ok || !catRes.ok) throw new Error('Unable to load catalogue');
    const prodData = await prodRes.json();
    const catData = await catRes.json();

    ADMIN.tools = Array.isArray(prodData.products) ? prodData.products : [];
    ADMIN.productTotal = Number(prodData.total) || 0;
    (catData.categories || []).forEach(categoryName => {
      if (!ADMIN.categories.includes(categoryName)) ADMIN.categories.push(categoryName);
    });
    ADMIN.categories.sort();

    document.getElementById('storeCountBadge').textContent = ADMIN.productTotal;
    populateCategoryDropdowns();
    renderCategoryDeleteOptions();
    renderBrandDatalist();
    renderAdminInventory();
  } catch (err) {
    showToast('Could not fetch products from SQLite server', true);
  }
}

function scheduleAdminProductSearch() {
  clearTimeout(ADMIN.productSearchTimer);
  ADMIN.productPage = 0;
  ADMIN.productSearchTimer = setTimeout(() => fetchProductsFromSQLite({ page: 0 }), 300);
}

function changeAdminProductPage(direction) {
  const lastPage = Math.max(0, Math.ceil(ADMIN.productTotal / ADMIN.productPageSize) - 1);
  const nextPage = Math.min(lastPage, Math.max(0, ADMIN.productPage + direction));
  if (nextPage !== ADMIN.productPage) fetchProductsFromSQLite({ page: nextPage });
}

function editToolEntry(toolId) {
  const tool = ADMIN.tools.find(t => t.id === toolId);
  if (!tool) return;

  document.getElementById('editingToolId').value = tool.id;
  document.getElementById('formModeBadge').textContent = 'Editing Existing Tool';
  document.getElementById('formHeading').textContent = 'Edit Tool & Variants';
  document.getElementById('submitBtnText').textContent = 'Update Tool in SQLite';
  document.getElementById('cancelEditBtn').classList.remove('hidden');

  // Category dropdowns are sourced only from the categories table.
  populateCategoryDropdowns(tool.category_name);
  document.getElementById('toolSubCategoryInput').value = tool.sub_category || '';
  document.getElementById('toolTypeName').value = tool.type_name || '';
  document.getElementById('toolBrandInput').value = tool.brand || '';
  renderFinishOptions(tool.finish || '');
  document.getElementById('toolDiscountInput').value = tool.discount_percent ?? 0;
  document.getElementById('toolGstInput').value = tool.gst_percent ?? 18;

  document.getElementById('toolNameInput').value = tool.name;
  document.getElementById('toolSeriesInput').value = tool.series || '';
  document.getElementById('toolDescInput').value = tool.description || '';

  if (tool.image) {
    ADMIN.currentImageData = tool.image;
    showImagePreview(tool.image);
  } else {
    clearUploadedImage();
  }

  const discoveredCols = new Set();
  (tool.variants || []).forEach(v => {
    const map = parseCustomSpecs(v.custom_specs);
    Object.keys(map).forEach(k => discoveredCols.add(k));
  });
  ADMIN.customSpecColumns = Array.from(discoveredCols);
  renderCustomSpecColumnsChips();

  const container = document.getElementById('variantsContainer');
  container.innerHTML = '';
  if (Array.isArray(tool.variants) && tool.variants.length) {
    tool.variants.forEach(v => addVariantRow({
      ...v,
      price_tax_mode: v.price_tax_mode === 'inc' ? 'inc' : 'ex'
    }));
  } else {
    addVariantRow();
  }
  showAdminTab('form');
}

async function deleteToolEntry(toolId) {
  const name = ADMIN.tools.find(t => t.id === toolId)?.name || 'this product';
  if (!confirm(`Delete "${name}"?`)) return;
  await fetch(`/api/products/${encodeURIComponent(toolId)}`, { method: 'DELETE' });
  await fetchProductsFromSQLite();
  showToast('Deleted from SQLite');
}

function resetUploadForm() {
  document.getElementById('toolUploadForm').reset();
  document.getElementById('toolTypeName').value = '';
  document.getElementById('editingToolId').value = '';
  document.getElementById('formModeBadge').textContent = 'New Product Entry';
  document.getElementById('formHeading').textContent = 'Upload Tool to Catalogue';
  document.getElementById('submitBtnText').textContent = 'Save Tool & Publish to Storefront';
  document.getElementById('cancelEditBtn').classList.add('hidden');
  document.getElementById('toolBrandInput').value = 'Taparia';
  document.getElementById('toolDiscountInput').value = '0';
  document.getElementById('toolGstInput').value = '18';
  ADMIN.customSpecColumns = [];
  renderCustomSpecColumnsChips();
  clearUploadedImage();
  renderFinishOptions();

  const container = document.getElementById('variantsContainer');
  container.innerHTML = '';
  addVariantRow();
}

async function importFromWebsiteUrl() {
  const urlInput = document.getElementById('scrapeUrlInput');
  const btn = document.getElementById('scrapeBtn');
  const url = urlInput.value.trim();
  if (!url) {
    showToast('Paste a product URL first', true);
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Fetching...';

  try {
    const res = await fetch('/api/scrape', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not extract data');

    if (data.name) document.getElementById('toolNameInput').value = data.name;
    if (data.brand) document.getElementById('toolBrandInput').value = data.brand;
    if (data.description) document.getElementById('toolDescInput').value = data.description;
    if (data.image) {
      ADMIN.currentImageData = data.image;
      document.getElementById('toolImageUrlInput').value = data.image;
      showImagePreview(data.image);
    }

    const container = document.getElementById('variantsContainer');
    container.innerHTML = '';
    addVariantRow({
      size: 'Standard',
      opening: '',
      finish: document.getElementById('toolFinishInput').value || '',
      packaging: '',
      sku: data.sku || '',
      mrp: data.price || '',
      price: data.price || '',
      price_tax_mode: 'ex',
      gst_percent: parseFloat(document.getElementById('toolGstInput')?.value) || 18,
      stock: 'In Stock',
      custom_specs: data.specs || {}
    });

    urlInput.value = '';
    showToast('Product details extracted! Review and click Save.');
  } catch (err) {
    showToast(err.message, true);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Fetch Details';
  }
}

function renderAdminInventory() {
  const tbody = document.getElementById('adminInventoryBody');
  const filtered = ADMIN.tools;

  if (filtered.length === 0) {
    tbody.innerHTML = `<tr><td colspan="4" class="py-10 text-center text-slate-400">No matching products found. Try another search or category.</td></tr>`;
    const summary = document.getElementById('adminProductPageSummary');
    if (summary) summary.textContent = 'Showing 0 of ' + ADMIN.productTotal + ' products';
    const prev = document.getElementById('adminProductPrev');
    const next = document.getElementById('adminProductNext');
    if (prev) prev.disabled = true;
    if (next) next.disabled = true;
    return;
  }

  tbody.innerHTML = filtered.map(tool => {
    const variants = tool.variants || [];
    const discPct = Number(tool.discount_percent ?? 0) || 0;

    const shownRates = variants.map(v => {
      const ex = Number(v.price) || 0;
      const g = Number(v.gst_percent ?? tool.gst_percent ?? 18) || 0;
      const mode = v.price_tax_mode === 'inc' ? 'inc' : 'ex';
      return Math.round(mode === 'inc' ? ex : ex * (1 + g / 100));
    });

    const minR = shownRates.length ? Math.min(...shownRates) : 0;
    const maxR = shownRates.length ? Math.max(...shownRates) : 0;
    const rangeText = minR === maxR ? formatINR(minR) : `${formatINR(minR)} – ${formatINR(maxR)}`;

    const imgHtml = tool.image
      ? `<img src="${escapeAttr(tool.image)}" alt="" class="w-12 h-12 rounded-lg object-contain border border-slate-700/50 bg-white shrink-0" />`
      : `<div class="w-12 h-12 rounded-lg border border-slate-800 blueprint-bg flex items-center justify-center text-[10px] text-slate-500 shrink-0">No Img</div>`;

    return `
      <tr class="hover:bg-slate-500/5 transition">
        <td class="py-3 px-3">
          <div class="flex items-center gap-3">
            ${imgHtml}
            <div class="min-w-0">
              <div class="font-bold text-xs sm:text-sm truncate max-w-[210px]">${escapeHtml(tool.name)}</div>
              <div class="text-[11px] font-mono text-amber-400">${escapeHtml([tool.brand, tool.series].filter(Boolean).join(' • '))}</div>
            </div>
          </div>
        </td>
        <td class="py-3 px-3">
          <div class="px-2 py-1 rounded-md text-[11px] font-semibold surface-subtle border inline-block">${escapeHtml(tool.category_name)}</div>
          ${tool.sub_category ? `<div class="text-[11px] text-slate-400 mt-1">${escapeHtml(tool.sub_category)}</div>` : ''}
        </td>
        <td class="py-3 px-3">
          <div class="font-mono font-bold text-amber-400">${rangeText}</div>
          <div class="text-[11px] text-slate-400 mt-0.5">${variants.length} var${discPct > 0 ? ` • ${discPct}% off Ex-GST` : ''}</div>
        </td>
        <td class="py-3 px-3 text-right">
          <div class="inline-flex items-center gap-1.5">
            <button type="button" onclick="editToolEntry('${escapeAttr(tool.id)}')" class="px-2.5 py-1.5 rounded-lg border surface-subtle hover:border-amber-500 text-xs font-semibold transition">Edit</button>
            <button type="button" onclick="deleteToolEntry('${escapeAttr(tool.id)}')" class="px-2.5 py-1.5 rounded-lg border surface-subtle hover:border-red-500 text-red-400 text-xs font-semibold transition">Delete</button>
          </div>
        </td>
      </tr>
    `;
  }).join('');
  const start = ADMIN.productTotal ? ADMIN.productPage * ADMIN.productPageSize + 1 : 0;
  const end = Math.min((ADMIN.productPage + 1) * ADMIN.productPageSize, ADMIN.productTotal);
  const summary = document.getElementById('adminProductPageSummary');
  if (summary) summary.textContent = `Showing ${start}–${end} of ${ADMIN.productTotal} products`;
  const prev = document.getElementById('adminProductPrev');
  const next = document.getElementById('adminProductNext');
  if (prev) prev.disabled = ADMIN.productPage === 0;
  if (next) next.disabled = end >= ADMIN.productTotal;
}

function escapeHtml(str) {
  return String(str || '').replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
}

function escapeAttr(str) {
  return escapeHtml(str).replace(/'/g, '&#39;');
}

function showToast(msg, isError = false) {
  const container = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `px-4 py-2.5 rounded-xl text-xs font-bold shadow-lg border flex items-center gap-2 transition-opacity ${
    isError ? 'bg-red-950 text-red-200 border-red-700' : 'bg-slate-900 text-white border-slate-700'
  }`;
  el.innerHTML = `<span class="w-2 h-2 rounded-full ${isError ? 'bg-red-500' : 'bg-amber-500'}"></span><span>${escapeHtml(msg)}</span>`;
  container.appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; setTimeout(() => el.remove(), 220); }, 2500);
}
async function loadAdminOrders() {
  const box=document.getElementById('adminOrdersList'); if(!box)return;
  try {
    const response=await fetch('/api/admin/orders',{credentials:'same-origin'});
    if(!response.ok)throw new Error('Could not load orders. Unlock admin again if your session expired.');
    const data=await response.json(); const orders=data.orders||[];
    if(!orders.length){box.innerHTML='<p class="py-8 text-center text-sm text-slate-400">No customer orders yet.</p>';return;}
    const statuses=['New','Confirmed','Processing','Shipped','Out for Delivery','Delivered','Cancelled'];
    box.innerHTML=orders.map(o=>'<article class="rounded-xl border border-slate-800 bg-slate-950 p-4"><div class="flex flex-wrap justify-between gap-3"><div><b class="text-white">'+escapeHtml(o.id)+'</b><p class="text-xs text-slate-400 mt-1">'+escapeHtml(o.created_at||'')+'</p></div><strong class="text-amber-400">'+formatINR(Number(o.total)||0)+'</strong></div><div class="grid sm:grid-cols-2 gap-2 mt-3 text-sm text-slate-300"><div><b>'+escapeHtml(o.customer_name)+'</b><br>'+escapeHtml(o.phone)+'<br>'+escapeHtml(o.email||'')+'</div><div>'+escapeHtml(o.address)+', '+escapeHtml(o.city)+' - '+escapeHtml(o.pincode)+'<br>Payment: '+escapeHtml(o.payment_method)+'</div></div><div class="mt-3 text-xs text-slate-400">'+(o.items||[]).map(i=>escapeHtml(i.name)+' × '+Number(i.qty||0)).join(' • ')+'</div><div class="mt-3 flex flex-wrap items-center gap-2"><label class="text-xs text-slate-400">Order status</label><select onchange="updateAdminOrderStatus(\''+escapeAttr(o.id)+'\',this.value)" class="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white">'+statuses.map(s=>'<option '+(s===o.status?'selected':'')+'>'+s+'</option>').join('')+'</select></div></article>').join('');
  } catch(e){box.innerHTML='<p class="text-sm text-red-400">'+escapeHtml(e.message)+'</p>';}
}
async function updateAdminOrderStatus(id,status){
  try{const r=await fetch('/api/admin/orders/'+encodeURIComponent(id),{method:'PATCH',headers:{'Content-Type':'application/json'},credentials:'same-origin',body:JSON.stringify({status})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Could not update status.');showToast('Order status updated.');}
  catch(e){showToast(e.message,true);loadAdminOrders();}
}
