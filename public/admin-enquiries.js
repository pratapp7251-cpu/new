let ADMIN_ENQUIRIES = [];

async function loadAdminEnquiries() {
  const list = document.getElementById('adminEnquiriesList');
  if (!list || !window.ADMIN || !ADMIN.isUnlocked) return;
  list.innerHTML = '<p class="py-8 text-center text-sm text-slate-400">Loading enquiries…</p>';
  try {
    const response = await fetch('/api/admin/enquiries', { credentials: 'same-origin' });
    if (!response.ok) throw new Error('Unable to load enquiries. Please unlock admin again.');
    const data = await response.json();
    ADMIN_ENQUIRIES = Array.isArray(data.enquiries) ? data.enquiries : [];
    renderAdminEnquiries();
  } catch (error) {
    list.innerHTML = '<p class="py-8 text-center text-sm text-red-300">' + enquiryEscape(error.message) + '</p>';
  }
}

function renderAdminEnquiries() {
  const list = document.getElementById('adminEnquiriesList');
  if (!list) return;
  const count = status => ADMIN_ENQUIRIES.filter(x => x.status === status).length;
  document.getElementById('enquiryTotal').textContent = ADMIN_ENQUIRIES.length;
  document.getElementById('enquiryNew').textContent = count('New');
  document.getElementById('enquiryProgress').textContent = count('In Progress');
  document.getElementById('enquiryQuoted').textContent = count('Quoted');
  const q = (document.getElementById('enquirySearch')?.value || '').trim().toLowerCase();
  const status = document.getElementById('enquiryStatusFilter')?.value || 'ALL';
  const rows = ADMIN_ENQUIRIES.filter(item => (status === 'ALL' || item.status === status) &&
    [item.id,item.product_name,item.customer_name,item.customer_phone,item.customer_email].join(' ').toLowerCase().includes(q));
  if (!rows.length) {
    list.innerHTML = '<p class="rounded-lg border border-slate-800 py-10 text-center text-sm text-slate-400">No matching enquiries yet.</p>';
    return;
  }
  list.innerHTML = rows.map(item => {
    const id = enquiryEscape(item.id);
    const url = item.reference_url ? '<a class="break-all text-amber-300 underline" href="' + enquiryEscape(item.reference_url) + '" target="_blank" rel="noopener noreferrer">Open reference product URL ↗</a>' : '<span class="text-slate-500">No reference URL</span>';
    return `
      <article class="rounded-xl border border-slate-700 bg-slate-950/70 p-4">
        <div class="flex flex-wrap items-start justify-between gap-3">
          <div class="min-w-0"><div class="flex flex-wrap items-center gap-2"><span class="font-mono text-xs font-bold text-amber-300">${id}</span><span class="rounded bg-slate-800 px-2 py-1 text-[10px] uppercase text-slate-300">${item.enquiry_type === 'missing_product' ? 'Missing product' : 'Product quote'}</span></div>
          <h3 class="mt-2 text-base font-bold text-white">${enquiryEscape(item.product_name)}</h3>
          <p class="mt-1 text-xs text-slate-400">${enquiryEscape(item.brand || 'Brand not specified')} · Qty: ${Number(item.quantity) || 1} · ${enquiryEscape(item.variant || 'Standard')}</p></div>
          <span class="rounded-full border border-slate-700 px-3 py-1 text-xs text-slate-200">${enquiryEscape(item.status || 'New')}</span>
        </div>
        <div class="mt-3 grid gap-2 border-t border-slate-800 pt-3 text-xs text-slate-300 sm:grid-cols-2">
          <div><strong class="text-slate-100">Customer:</strong> ${enquiryEscape(item.customer_name)} · ${enquiryEscape(item.customer_phone)}</div>
          <div><strong class="text-slate-100">Email:</strong> ${enquiryEscape(item.customer_email || 'Not provided')}</div>
          <div><strong class="text-slate-100">Location:</strong> ${enquiryEscape(item.customer_location || 'Not provided')}</div>
          <div><strong class="text-slate-100">Received:</strong> ${enquiryEscape(item.created_at || '')}</div>
          <div class="sm:col-span-2">${url}</div>
          <div class="sm:col-span-2"><strong class="text-slate-100">Customer message:</strong> ${enquiryEscape(item.message || 'No message')}</div>
        </div>
        <div class="mt-4 grid gap-2 sm:grid-cols-[150px_150px_1fr]">
          <select id="status-${id}" class="rounded-lg border border-slate-700 bg-slate-900 px-2 py-2 text-sm text-white">
            ${['New','In Progress','Quoted','Closed'].map(s => '<option ' + (item.status === s ? 'selected' : '') + '>' + s + '</option>').join('')}
          </select>
          <input id="price-${id}" type="number" min="0" step="0.01" value="${Number(item.quoted_price) || ''}" placeholder="Quoted price ₹" class="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" />
          <input id="note-${id}" value="${enquiryEscape(item.admin_note || '')}" placeholder="Internal note / availability details" class="rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-sm text-white" />
        </div>
        <button type="button" onclick="saveAdminEnquiry('${id}')" class="mt-3 rounded-lg bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400">Save enquiry update</button>
      </article>`;
  }).join('');
}

async function saveAdminEnquiry(id) {
  const response = await fetch('/api/admin/enquiries/' + encodeURIComponent(id), {
    method: 'PATCH', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      status: document.getElementById('status-' + id).value,
      quotedPrice: document.getElementById('price-' + id).value,
      adminNote: document.getElementById('note-' + id).value
    })
  });
  if (!response.ok) { alert('Could not save enquiry. Please unlock admin again.'); return; }
  await loadAdminEnquiries();
  if (typeof showToast === 'function') showToast('Enquiry updated');
}

function enquiryEscape(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
}
