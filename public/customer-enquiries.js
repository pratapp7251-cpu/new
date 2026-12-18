document.addEventListener('DOMContentLoaded', () => {
  if (location.pathname.endsWith('/product.html')) initProductQuoteRequest();
  else if (location.pathname === '/' || location.pathname.endsWith('/index.html')) initMissingProductRequest();
});

function initProductQuoteRequest() {
  const host = document.getElementById('productContainer');
  if (!host) return;
  const attach = () => {
    if (host.querySelector('#tyProductQuotePanel')) return;
    if (typeof currentProduct === 'undefined' || !currentProduct) return;
    const variants = Array.isArray(currentProduct.variants) && currentProduct.variants.length
      ? currentProduct.variants : [{ size: 'Standard', stock: 'In Stock' }];
    const variant = variants[typeof selectedVariantIdx === 'number' ? selectedVariantIdx : 0] || variants[0];
    const stock = String(variant.stock || 'In Stock').toLowerCase();
    const out = /out\s*of\s*stock|unavailable|\b0\b/.test(stock);
    const cartButton = host.querySelector('button[onclick="addDetailToCart()"]');
    if (out && cartButton) cartButton.classList.add('hidden');
    const panel = document.createElement('section');
    panel.id = 'tyProductQuotePanel';
    panel.className = 'lg:col-span-7 min-w-0 rounded-xl border border-amber-200 bg-amber-50 p-3.5 sm:p-4 space-y-3';
    panel.innerHTML = `
      <div><div class="text-xs font-extrabold uppercase tracking-wide text-amber-800">${out ? 'Currently out of stock' : 'Need a bulk rate or special price?'}</div>
      <h2 class="mt-1 text-lg font-bold text-gray-900">Request a quotation</h2>
      <p class="text-xs text-gray-600">Share your requirement and ToolYard will contact you with availability and pricing.</p></div>
      <form id="tyProductQuoteForm" class="grid gap-2 sm:grid-cols-2">
        <input name="customerName" required placeholder="Your name *" class="w-full min-w-0 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm" />
        <input name="customerPhone" required type="tel" placeholder="Mobile number *" class="w-full min-w-0 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm" />
        <input name="customerEmail" type="email" placeholder="Email address" class="w-full min-w-0 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm" />
        <input name="quantity" type="number" min="1" value="1" required placeholder="Quantity" class="w-full min-w-0 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm" />
        <input name="customerLocation" placeholder="City / delivery location" class="w-full min-w-0 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm sm:col-span-2" />
        <textarea name="message" rows="2" placeholder="Any specifications or additional details" class="w-full min-w-0 rounded-md border border-gray-300 bg-white px-3 py-2 text-sm sm:col-span-2"></textarea>
        <button type="submit" class="rounded-md bg-red-600 px-4 py-3 text-sm font-bold text-white hover:bg-red-700 sm:col-span-2">Send quotation request</button>
        <p id="tyProductQuoteMessage" class="hidden text-sm font-semibold sm:col-span-2"></p>
      </form>`;
    host.appendChild(panel);
    panel.querySelector('form').addEventListener('submit', async event => {
      event.preventDefault();
      const form = event.currentTarget;
      const button = form.querySelector('button[type=submit]');
      button.disabled = true; button.textContent = 'Sending…';
      const data = new FormData(form);
      const payload = {
        enquiryType: 'product_quote', productId: currentProduct.id, productName: currentProduct.name,
        brand: currentProduct.brand || '', variant: variant.size || 'Standard',
        customerName: data.get('customerName'), customerPhone: data.get('customerPhone'),
        customerEmail: data.get('customerEmail'), customerLocation: data.get('customerLocation'),
        quantity: data.get('quantity'), message: data.get('message')
      };
      try {
        const response = await fetch('/api/enquiries', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(payload) });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not submit request.');
        const message = panel.querySelector('#tyProductQuoteMessage');
        message.textContent = 'Thank you. Your enquiry ' + result.enquiryId + ' has been received.';
        message.className = 'text-sm font-semibold text-emerald-700 sm:col-span-2';
        form.reset();
      } catch (error) {
        const message = panel.querySelector('#tyProductQuoteMessage');
        message.textContent = error.message; message.className = 'text-sm font-semibold text-red-700 sm:col-span-2';
      } finally { button.disabled = false; button.textContent = 'Send quotation request'; }
    });
  };
  new MutationObserver(attach).observe(host, { childList: true, subtree: true });
  attach();
}

function initMissingProductRequest() {
  if (document.getElementById('tyMissingProductSection')) return;
  const header = document.querySelector('body > header');
  const main = document.querySelector('body > main');
  if (!header || !main) return;
  const section = document.createElement('section');
  section.id = 'tyMissingProductSection';
  section.className = 'mx-auto mt-4 w-full max-w-[1440px] px-3 sm:px-6';
  section.innerHTML = `
    <div class="rounded-lg border border-red-100 bg-white p-3.5 sm:p-4 shadow-sm sm:flex sm:items-center sm:justify-between sm:gap-5">
      <div class="min-w-0"><div class="text-xs font-extrabold uppercase tracking-wide text-red-600">Can't find what you need?</div><h2 class="mt-1 text-base font-bold text-gray-900">Request a product or ask for its price</h2><p class="mt-1 text-xs text-gray-500"></p></div>
      <button id="tyOpenMissingForm" type="button" class="mt-3 w-full sm:w-auto shrink-0 rounded-md bg-red-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-red-700 sm:mt-0 whitespace-nowrap">Request a product</button>
    </div>
    <form id="tyMissingProductForm" class="mt-3 hidden rounded-lg border border-gray-200 bg-white p-3.5 sm:p-4 shadow-sm">
      <div class="grid gap-3 sm:grid-cols-2">
        <input name="productName" required placeholder="Product name / description *" class="w-full min-w-0 rounded-md border border-gray-300 px-3 py-2 text-sm" />
        <input name="brand" placeholder="Brand (if known)" class="w-full min-w-0 rounded-md border border-gray-300 px-3 py-2 text-sm" />
        <input name="referenceUrl" type="url" placeholder="Reference product URL (Moglix, IndiaMART etc.)" class="w-full min-w-0 rounded-md border border-gray-300 px-3 py-2 text-sm sm:col-span-2" />
        <input name="quantity" type="number" min="1" value="1" required placeholder="Required quantity" class="w-full min-w-0 rounded-md border border-gray-300 px-3 py-2 text-sm" />
        <input name="customerName" required placeholder="Your name *" class="w-full min-w-0 rounded-md border border-gray-300 px-3 py-2 text-sm" />
        <input name="customerPhone" required type="tel" placeholder="Mobile number *" class="w-full min-w-0 rounded-md border border-gray-300 px-3 py-2 text-sm" />
        <input name="customerEmail" type="email" placeholder="Email address" class="w-full min-w-0 rounded-md border border-gray-300 px-3 py-2 text-sm" />
        <input name="customerLocation" placeholder="City / delivery location" class="w-full min-w-0 rounded-md border border-gray-300 px-3 py-2 text-sm" />
        <textarea name="message" rows="2" placeholder="Additional details" class="w-full min-w-0 rounded-md border border-gray-300 px-3 py-2 text-sm sm:col-span-2"></textarea>
      </div>
      <div class="mt-3 flex flex-wrap items-center gap-3"><button type="submit" class="rounded-md bg-red-600 px-5 py-2.5 text-sm font-bold text-white">Submit product request</button><button id="tyCancelMissingForm" type="button" class="rounded-md border border-gray-300 px-4 py-2.5 text-sm font-semibold text-gray-700">Cancel</button><p id="tyMissingFormMessage" class="text-sm font-semibold"></p></div>
    </form>`;
  header.insertAdjacentElement('afterend', section);
  const form = section.querySelector('#tyMissingProductForm');
  section.querySelector('#tyOpenMissingForm').addEventListener('click', () => form.classList.toggle('hidden'));
  section.querySelector('#tyCancelMissingForm').addEventListener('click', () => form.classList.add('hidden'));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const button = form.querySelector('button[type=submit]');
    button.disabled = true; button.textContent = 'Submitting…';
    const values = Object.fromEntries(new FormData(form).entries());
    try {
      const response = await fetch('/api/enquiries', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify({...values, enquiryType:'missing_product'}) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not submit request.');
      section.querySelector('#tyMissingFormMessage').textContent = 'Request received. Reference: ' + result.enquiryId;
      section.querySelector('#tyMissingFormMessage').className = 'text-sm font-semibold text-emerald-700';
      form.reset();
    } catch (error) {
      section.querySelector('#tyMissingFormMessage').textContent = error.message;
      section.querySelector('#tyMissingFormMessage').className = 'text-sm font-semibold text-red-700';
    } finally { button.disabled = false; button.textContent = 'Submit product request'; }
  });
}
