// public/admin-import.js
// Adds an "Import mobile file" box to the ToolYard admin page.
// It reads a file exported from the ToolYard Mobile Uploader (JSON, Excel or CSV)
// and saves every product through the same /api/products route the admin form uses.
// Add this line to admin.html, right after <script src="admin.js"></script>:
//   <script src="admin-import.js"></script>
(function () {
  const XLSX_URL = 'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js';

  const notify = (msg, isErr) => {
    if (typeof showToast === 'function') showToast(msg, Boolean(isErr)); // from admin.js
    else alert(msg);
  };

  function loadXlsx() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = XLSX_URL;
      s.onload = () => resolve(window.XLSX);
      s.onerror = () => reject(new Error('Could not load the Excel reader (needs internet). Use the JSON file instead.'));
      document.head.appendChild(s);
    });
  }

  const n = (v) => { const x = parseFloat(v); return Number.isNaN(x) ? 0 : x; };
  const s = (v) => (v === undefined || v === null ? '' : String(v).trim());

  // Excel / CSV: one row per variant, rows with the same product_id belong to one product
  function productsFromRows(rows) {
    const byId = new Map();
    rows.forEach((r, idx) => {
      const name = s(r.name);
      if (!name) return;
      const id = s(r.product_id) || `tool-${Date.now()}-x${idx}`;
      if (!byId.has(id)) {
        const img = s(r.image_url);
        byId.set(id, {
          id,
          category: s(r.category) || 'Uncategorized',
          sub_category: s(r.sub_category),
          brand: s(r.brand) || 'Taparia',
          name,
          series: s(r.series),
          finish: s(r.default_finish),
          discount_percent: n(r.discount_percent),
          gst_percent: r.product_gst_percent === '' || r.product_gst_percent === undefined ? 18 : n(r.product_gst_percent),
          description: s(r.description),
          image: /^(https?:\/\/|\/)/i.test(img) ? img : '',
          image_credit: s(r.image_credit),
          variants: []
        });
      }
      const specs = {};
      Object.keys(r).forEach((k) => {
        if (k.startsWith('spec:') && s(r[k])) specs[k.slice(5)] = s(r[k]);
      });
      byId.get(id).variants.push({
        size: s(r.size) || 'Standard',
        opening: s(r.opening),
        finish: s(r.finish) || s(r.default_finish),
        packaging: s(r.packaging),
        sku: s(r.sku),
        mrp: n(r.mrp_ex_gst),
        discount_percent: n(r.discount_percent),
        gst_percent: r.variant_gst_percent === '' || r.variant_gst_percent === undefined ? 18 : n(r.variant_gst_percent),
        price_tax_mode: s(r.price_tax_mode) === 'inc' ? 'inc' : 'ex',
        price: n(r.rate_ex_gst),
        stock: s(r.stock) || 'In Stock',
        custom_specs: specs
      });
    });
    return [...byId.values()];
  }

  async function readFile(file) {
    if (/\.json$/i.test(file.name)) {
      const data = JSON.parse(await file.text());
      const list = Array.isArray(data) ? data : data.products;
      if (!Array.isArray(list)) throw new Error('This JSON file has no products list.');
      return list;
    }
    const X = await loadXlsx();
    const wb = X.read(await file.arrayBuffer(), { type: 'array' });
    const sheet = wb.Sheets[wb.SheetNames[0]];
    return productsFromRows(X.utils.sheet_to_json(sheet, { defval: '', raw: true }));
  }

  // keep only the fields /api/products understands
  function toPayload(p) {
    return {
      id: p.id,
      category: p.category,
      sub_category: p.sub_category || '',
      brand: p.brand || 'Taparia',
      name: p.name,
      series: p.series || '',
      finish: p.finish || '',
      discount_percent: p.discount_percent || 0,
      gst_percent: p.gst_percent ?? 18,
      description: p.description || '',
      image: p.image || '',
      image_credit: p.image_credit || '',
      variants: (p.variants || []).map((v) => ({
        size: v.size, opening: v.opening, finish: v.finish, packaging: v.packaging, sku: v.sku,
        mrp: v.mrp, discount_percent: v.discount_percent, gst_percent: v.gst_percent,
        price_tax_mode: v.price_tax_mode, price: v.price, stock: v.stock, custom_specs: v.custom_specs || {}
      }))
    };
  }

  async function importFile(file, statusEl) {
    let products;
    try {
      products = (await readFile(file)).filter((p) => p && p.name && Array.isArray(p.variants) && p.variants.length);
    } catch (err) {
      notify(err.message || 'Could not read that file', true);
      return;
    }
    if (!products.length) { notify('No products found in that file', true); return; }

    const photos = products.filter((p) => String(p.image || '').startsWith('data:')).length;
    if (!confirm(
      `Import ${products.length} product(s)` + (photos ? ` (${photos} with camera photos)` : '') +
      '?\n\nProducts with the same ID are replaced, so importing the same file twice is safe.'
    )) return;

    const headers = { 'Content-Type': 'application/json' };
    const token = sessionStorage.getItem('toolyard_admin_token'); // present when the server-side admin check is on
    if (token) headers['x-admin-token'] = token;

    let ok = 0;
    const failed = [];
    for (let i = 0; i < products.length; i++) {
      statusEl.textContent = `Importing ${i + 1} of ${products.length}…`;
      try {
        const res = await fetch('/api/products', { method: 'POST', headers, body: JSON.stringify(toPayload(products[i])) });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          throw new Error(d.error || `Error ${res.status}`);
        }
        ok++;
      } catch (err) {
        failed.push(`${products[i].name}: ${err.message}`);
      }
    }
    statusEl.textContent = failed.length ? `Imported ${ok}. ${failed.length} failed.` : `Imported ${ok} product(s).`;
    if (failed.length) console.warn('Import failures:\n' + failed.join('\n'));
    notify(failed.length ? `Imported ${ok}, failed ${failed.length}. First error: ${failed[0]}` : `Imported ${ok} product(s)`, failed.length > 0);
    if (typeof fetchProductsFromSQLite === 'function') fetchProductsFromSQLite();
  }

  function mount() {
    const section = document.getElementById('inventorySection');
    if (!section || document.getElementById('mobileImportBox')) return;
    const box = document.createElement('div');
    box.id = 'mobileImportBox';
    box.className = 'p-3 rounded-xl surface-subtle border space-y-2';
    box.innerHTML = `
      <div class="text-xs font-bold text-amber-400">Import products from the mobile uploader</div>
      <div class="text-[11px] text-slate-400">Choose the .json (best, keeps photos), .xlsx or .csv file exported from your phone.</div>
      <div class="flex items-center gap-2">
        <button id="mobileImportBtn" type="button"
          class="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold">Import mobile file</button>
        <span id="mobileImportStatus" class="text-[11px] text-slate-300"></span>
      </div>
      <input id="mobileImportFile" type="file" accept=".json,.xlsx,.xls,.csv" class="hidden" />`;
    section.insertBefore(box, section.firstChild);

    const input = box.querySelector('#mobileImportFile');
    const status = box.querySelector('#mobileImportStatus');
    box.querySelector('#mobileImportBtn').addEventListener('click', () => input.click());
    input.addEventListener('change', async () => {
      const f = input.files[0];
      input.value = '';
      if (f) await importFile(f, status);
    });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount);
  else mount();
})();