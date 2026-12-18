'use strict';
/* Krishna Enterprise Portal - front end (plain JavaScript, no build step) */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const inr = n => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const MONFULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const fdate = s => { if (!s) return ''; const [y, m, d] = s.split('-'); return `${+d} ${MON[+m - 1]} ${y}`; };
const lcls = n => Number(n) < 0 ? 'bad' : '';
let META = null, ME = null;

/* ---------- API ---------- */
async function api(method, url, body) {
  const r = await fetch(url, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  let j = {}; try { j = await r.json(); } catch { }
  if (r.status === 401 && !url.includes('/login')) { showLogin(); throw new Error('Please login'); }
  if (!r.ok) { const e = new Error(j.error || 'Something went wrong'); e.data = j; e.status = r.status; throw e; }
  return j;
}
const get = u => api('GET', u), post = (u, b) => api('POST', u, b || {}), put = (u, b) => api('PUT', u, b), del = u => api('DELETE', u);
const qs = o => Object.entries(o).filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&');
async function loadMeta() { META = await get('/api/meta'); }

/* ---------- UI helpers ---------- */
function toast(msg, type = '') {
  const t = document.createElement('div'); t.className = 't ' + type; t.textContent = msg; $('#toast').appendChild(t);
  setTimeout(() => t.remove(), type === 'err' ? 6000 : 3200);
}
const fail = e => { if (e.message !== 'Please login') toast(e.message, 'err'); };
function modal(title, body, opts = {}) {
  const ov = document.createElement('div'); ov.className = 'ov';
  ov.innerHTML = `<div class="modal ${opts.wide ? 'wide' : ''}"><div class="modal-h"><h2>${esc(title)}</h2>${opts.locked ? '' : '<button class="x" aria-label="Close">×</button>'}</div><div class="modal-b">${body}</div><div class="modal-f"></div></div>`;
  const m = { el: ov, q: s => $(s, ov), close: () => { ov.remove(); if (opts.onClose) opts.onClose(); } };
  const foot = $('.modal-f', ov);
  (opts.buttons || []).forEach(b => {
    const btn = document.createElement('button'); btn.className = 'btn ' + (b.cls || ''); btn.textContent = b.text;
    btn.onclick = async () => { btn.disabled = true; try { await b.onClick(m); } catch (e) { fail(e); } btn.disabled = false; };
    foot.appendChild(btn);
  });
  if (!(opts.buttons || []).length) foot.remove();
  const x = $('.x', ov); if (x) x.onclick = m.close;
  if (!opts.locked) ov.addEventListener('mousedown', e => { if (e.target === ov) m.close(); });
  $('#modal-root').appendChild(ov);
  if (opts.onOpen) opts.onOpen(m);
  const first = $('input:not([type=hidden]),select,textarea', ov); if (first && !opts.noFocus) first.focus();
  return m;
}
function confirmBox(msg, okText = 'Yes, delete', danger = true) {
  return new Promise(res => {
    modal('Please confirm', `<p style="margin:0;font-size:15.5px">${msg}</p>`, {
      onClose: () => res(false), noFocus: true,
      buttons: [{ text: 'Cancel', cls: 'sec', onClick: m => m.close() }, { text: okText, cls: danger ? 'acc' : '', onClick: m => { res(true); m.close(); } }]
    });
  });
}
function icon(name) {
  const P = {
    dashboard: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>',
    plus: '<circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.5 3-6 6.5-6s6.5 2.5 6.5 6"/><path d="M16 4.5a3.5 3.5 0 010 7M18 14c2.5.6 4 2.6 4 6"/>',
    wrench: '<path d="M14.7 6.3a4 4 0 005.4 5.4L12 19.8a2.1 2.1 0 01-3-3z"/><path d="M14.7 6.3a4 4 0 00-5.4-1.6l2.4 2.4-2.6 2.6-2.4-2.4"/>',
    rupee: '<path d="M7 5h10M7 9.5h10M10 5c5 0 6 4.5 0 4.5L16 19"/>',
    wallet: '<path d="M3 7h16a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z"/><path d="M3 7l12-3v3M17 14h.01"/>',
    chart: '<path d="M4 20V10M10 20V4M16 20v-8M22 20H2"/>',
    tag: '<path d="M3 12V4h8l10 10-8 8z"/><circle cx="7.5" cy="8.5" r="1.2"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z"/>'
  };
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${P[name] || ''}</svg>`;
}

/* ---------- small shared widgets ---------- */
const STATUS_CLS = { 'New Complaint': 's-new', 'Pending': 's-pend', 'Under Inspection': 's-insp', 'Waiting for Spare Parts': 's-wait', 'In Progress': 's-prog', 'Completed': 's-done', 'Delivered': 's-deliv', 'Cancelled': 's-canc' };
const statusSelect = (c, extra = '') => `<select class="status-sel ${STATUS_CLS[c.status] || ''}" data-status="${c.id}" ${extra}>${META.statuses.map(s => `<option ${s === c.status ? 'selected' : ''}>${s}</option>`).join('')}</select>`;
const warrBadge = w => w === 'in' ? '<span class="badge b-in">In Warranty</span>' : w === 'out' ? '<span class="badge b-out">Out of Warranty</span>' : '<span class="badge b-unknown">Not checked</span>';
const PAYTXT = { paid: 'Paid', partial: 'Partial', unpaid: 'Unpaid', nocharge: 'No charge' };
const payBadge = s => `<span class="badge b-${s}">${PAYTXT[s] || s}</span>`;
const demoTag = c => c.is_demo ? ' <span class="badge b-demo">DEMO</span>' : '';
function bindStatus(root, after) {
  $$('select[data-status]', root).forEach(sel => {
    sel.addEventListener('click', e => e.stopPropagation());
    sel.addEventListener('change', async () => {
      sel.className = 'status-sel ' + (STATUS_CLS[sel.value] || '');
      try { await api('PATCH', `/api/complaints/${sel.dataset.status}/status`, { status: sel.value }); toast('Status updated: ' + sel.value, 'ok'); if (after) after(); } catch (e) { fail(e); }
    });
  });
}
function monthPicker(id, value) {
  const [y, m] = value.split('-').map(Number), cy = new Date().getFullYear();
  let ys = ''; for (let i = 2024; i <= cy + 1; i++) ys += `<option ${i === y ? 'selected' : ''}>${i}</option>`;
  return `<span class="actions" style="gap:6px"><select id="${id}-m" style="width:auto">${MONFULL.map((n, i) => `<option value="${i + 1}" ${i + 1 === m ? 'selected' : ''}>${n}</option>`).join('')}</select><select id="${id}-y" style="width:auto">${ys}</select></span>`;
}
const getMonth = id => `${$('#' + id + '-y').value}-${String($('#' + id + '-m').value).padStart(2, '0')}`;
const curMonth = () => META.today.slice(0, 7);
function seg(name, options, value) {
  return `<div class="seg" data-seg="${name}">${options.map(([v, l, c]) => `<button type="button" data-v="${v}" class="${c || ''} ${v === value ? 'on' : ''}">${l}</button>`).join('')}</div>`;
}
function bindSeg(root, onChange) {
  $$('.seg', root).forEach(s => s.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    $$('button', s).forEach(x => x.classList.remove('on')); b.classList.add('on');
    if (onChange) onChange(s.dataset.seg, b.dataset.v);
  }));
}
const segVal = (root, name) => { const b = $(`.seg[data-seg="${name}"] button.on`, root); return b ? b.dataset.v : ''; };
const debounce = (fn, ms = 250) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
function emptyRow(cols, msg) { return `<tr><td colspan="${cols}" class="empty">${msg}</td></tr>`; }
function categoryOptions(sel, withBlank = true, blankText = 'Select appliance…') {
  const groups = {};
  META.categories.filter(c => c.active || c.name === sel).forEach(c => (groups[c.group_name] = groups[c.group_name] || []).push(c.name));
  return (withBlank ? `<option value="">${blankText}</option>` : '') + Object.entries(groups).map(([g, l]) => `<optgroup label="${esc(g)}">${l.map(n => `<option ${n === sel ? 'selected' : ''}>${esc(n)}</option>`).join('')}</optgroup>`).join('');
}
const techOptions = (sel, blank = 'Not assigned') => `<option value="">${blank}</option>` + META.technicians.filter(t => t.active || t.id == sel).map(t => `<option value="${t.id}" ${t.id == sel ? 'selected' : ''}>${esc(t.name)}</option>`).join('');

/* ---------- router ---------- */
const NAV = [['dashboard', 'Dashboard', 'dashboard'], ['new', 'New Complaint', 'plus'], ['complaints', 'All Complaints', 'list'], ['customers', 'Customers', 'users'], ['repairs', 'Repair & Parts', 'wrench'],
['payments', 'Payments', 'rupee'], ['expenses', 'Expenses', 'wallet'], ['reports', 'Monthly Reports', 'chart'], ['prices', 'Price List', 'tag'], ['settings', 'Settings', 'gear']];
let navSeq = 0, charts = [];
function parseHash() {
  const h = location.hash.replace(/^#\/?/, ''); const [path, q] = h.split('?');
  const params = Object.fromEntries(new URLSearchParams(q || ''));
  const [page, arg] = (path || 'dashboard').split('/');
  return { page: page || 'dashboard', arg, params };
}
function setPage(html, seq) {
  if (seq !== navSeq) return null;
  const main = $('#main'); main.innerHTML = `<div class="page">${html}</div>`;
  window.scrollTo(0, 0); return main.firstChild;
}
const go = h => { location.hash = h; };
async function route() {
  if (!ME) return;
  const seq = ++navSeq; charts.forEach(c => c.destroy()); charts = [];
  const { page, arg, params } = parseHash();
  const active = page === 'complaint' || page === 'edit' ? 'complaints' : page;
  $('#nav').innerHTML = NAV.map(([k, l, i]) => `<a href="#/${k}" class="${k === active ? 'active' : ''}">${icon(i)}${l}</a>`).join('');
  $('#side').classList.remove('open');
  const pages = { dashboard: pageDashboard, new: pageForm, edit: pageForm, complaints: pageComplaints, complaint: pageDetail, customers: pageCustomers, repairs: pageRepairs, payments: pagePayments, expenses: pageExpenses, reports: pageReports, prices: pagePrices, settings: pageSettings };
  try { await (pages[page] || pageDashboard)(seq, arg, params); } catch (e) { if (e.message !== 'Please login') { setPage(`<div class="errbox">${esc(e.message)}</div>`, seq); } }
}
const head = (title, sub, right = '') => `<div class="page-head"><div><h1>${title}</h1>${sub ? `<div class="sub">${sub}</div>` : ''}</div><div class="actions noprint">${right}</div></div>`;
function demoBanner() {
  if (!META.settings.show_demo || !META.demoCount) return '';
  return `<div class="demo-banner noprint"><span>🧪 <b>Demo data is switched on</b> — records marked DEMO are samples for practice. They are included in totals.</span><a href="#/settings" class="btn sm sec">Remove demo data</a></div>`;
}

/* ---------- DASHBOARD ---------- */
const PAL = ['#2b3a8f', '#f08a24', '#1a9e8f', '#d6455d', '#8a63d2', '#6b7385', '#2a6fdb', '#c2a100'];
function mkChart(id, cfg) { const el = $('#' + id); if (!el) return; charts.push(new Chart(el, { ...cfg, options: { responsive: true, maintainAspectRatio: false, ...cfg.options } })); }
async function pageDashboard(seq) {
  const [d, recent] = await Promise.all([get('/api/dashboard'), get('/api/complaints?limit=8')]);
  const c = d.cards, ch = d.charts;
  const stat = (l, v, s, tone = '', href = '') => `<${href ? `a href="${href}"` : 'div'} class="stat ${tone}"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${s || '&nbsp;'}</div></${href ? 'a' : 'div'}>`;
  const root = setPage(`${head('Dashboard', `Welcome to ${esc(META.settings.biz_name)} — here is your business at a glance`, '<a href="#/new" class="btn acc">+ New Complaint</a>')}
  ${demoBanner()}
  <div class="section-title" style="margin-top:0">Complaints</div>
  <div class="grid g6">
    ${stat('Total Complaints', c.total, 'all time', '', '#/complaints')}
    ${stat("Today's Complaints", c.today, 'registered today', 't-info', '#/complaints?from=' + META.today + '&to=' + META.today)}
    ${stat('Pending', c.pending, 'not finished yet', 't-warn', '#/complaints?status=open')}
    ${stat('Completed', c.completed, 'completed + delivered', 't-ok', '#/complaints?status=Completed')}
    ${stat('In Warranty', c.inWarranty, '', '', '#/complaints?warranty=in')}
    ${stat('Out of Warranty', c.outWarranty, '', '', '#/complaints?warranty=out')}
  </div>
  <div class="section-title">Money (all time)</div>
  <div class="grid g5">
    ${stat('Total Revenue (Billed)', inr(c.revenue), 'work billed to customers')}
    ${stat('Amount Received', inr(c.received), 'actually collected', 't-ok')}
    ${stat('Pending Payments', inr(c.pendingPayments), 'customers still owe', 't-bad', '#/payments?tab=dues')}
    ${stat('Total Expenses', inr(c.expenses), 'recorded expenses', 't-warn', '#/expenses')}
    ${stat('Profit – ' + MON[+META.today.slice(5, 7) - 1], `<span class="${lcls(c.monthProfit)}">${inr(c.monthProfit)}</span>`, `Net cash this month: ${inr(c.monthNetCash)}`, 't-info', '#/reports')}
  </div>
  <div class="section-title">Charts</div>
  <div class="grid g2">
    <div class="card"><div class="card-h"><h3>Monthly Complaints</h3></div><div class="chart-box"><canvas id="c1"></canvas></div></div>
    <div class="card"><div class="card-h"><h3>Monthly Revenue — billed vs received</h3></div><div class="chart-box"><canvas id="c2"></canvas></div></div>
    <div class="card"><div class="card-h"><h3>Warranty vs Out-of-Warranty</h3></div><div class="chart-box"><canvas id="c3"></canvas></div></div>
    <div class="card"><div class="card-h"><h3>Payment Methods</h3></div><div class="chart-box"><canvas id="c4"></canvas></div></div>
  </div>
  <div class="card" style="margin-top:14px"><div class="card-h"><h3>Appliance Category Breakdown (top 8)</h3></div><div class="chart-box"><canvas id="c5"></canvas></div></div>
  <div class="card" style="margin-top:16px"><div class="card-h"><h3>Recent Complaints</h3><a href="#/complaints">View all →</a></div>
  <div class="tw"><table class="rt"><thead><tr><th>No.</th><th>Customer</th><th>Appliance</th><th>Status</th><th class="num">Balance</th></tr></thead><tbody>
  ${recent.rows.map(r => `<tr class="click" data-open="${r.id}"><td data-l="No.">${esc(r.complaint_no)}${demoTag(r)}<div class="small muted">${fdate(r.reg_date)}</div></td><td data-l="Customer">${esc(r.customer_name)}<div class="small muted">${esc(r.mobile)}</div></td><td data-l="Appliance">${esc(r.category)}</td><td data-l="Status">${statusSelect(r)}</td><td class="num" data-l="Balance">${r.balance > 0 ? `<span class="bad">${inr(r.balance)}</span>` : '—'}</td></tr>`).join('') || emptyRow(5, 'No complaints yet. Click “+ New Complaint” to add the first one.')}
  </tbody></table></div></div>`, seq);
  if (!root) return;
  root.addEventListener('click', e => { const r = e.target.closest('[data-open]'); if (r && !e.target.closest('select')) go('#/complaint/' + r.dataset.open); });
  bindStatus(root, route);
  const grid = { color: '#eef0f6' };
  mkChart('c1', { type: 'bar', data: { labels: ch.months.map(m => MON[+m.slice(5) - 1] + " '" + m.slice(2, 4)), datasets: [{ label: 'Complaints', data: ch.complaints, backgroundColor: PAL[0], borderRadius: 5 }] }, options: { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 }, grid } } } });
  mkChart('c2', { type: 'line', data: { labels: ch.months.map(m => MON[+m.slice(5) - 1] + " '" + m.slice(2, 4)), datasets: [{ label: 'Billed', data: ch.billed, borderColor: PAL[0], backgroundColor: PAL[0], tension: .3 }, { label: 'Received', data: ch.collected, borderColor: PAL[2], backgroundColor: PAL[2], tension: .3 }] }, options: { scales: { y: { beginAtZero: true, grid } } } });
  mkChart('c3', { type: 'doughnut', data: { labels: ['In Warranty', 'Out of Warranty', 'Not checked'], datasets: [{ data: [ch.warranty.in, ch.warranty.out, ch.warranty.unknown], backgroundColor: [PAL[2], PAL[1], '#c9cfdd'] }] }, options: { plugins: { legend: { position: 'bottom' } } } });
  mkChart('c4', { type: 'doughnut', data: { labels: ch.methods.map(x => x.label), datasets: [{ data: ch.methods.map(x => x.v), backgroundColor: PAL }] }, options: { plugins: { legend: { position: 'bottom' } } } });
  mkChart('c5', { type: 'bar', data: { labels: ch.categories.map(x => x.label), datasets: [{ label: 'Complaints', data: ch.categories.map(x => x.v), backgroundColor: PAL[1], borderRadius: 5 }] }, options: { indexAxis: 'y', plugins: { legend: { display: false } }, scales: { x: { beginAtZero: true, ticks: { precision: 0 }, grid } } } });
}

/* ---------- COMPLAINT FORM (new + edit) ---------- */
async function pageForm(seq, id, params) {
  const edit = parseHash().page === 'edit';
  const c = edit ? await get('/api/complaints/' + id) : { reg_date: META.today, warranty: 'unknown', service_type: 'Walk-in', status: 'New Complaint', mobile: params.mobile || '' };
  const typeList = ['Repair', 'Installation', 'Uninstallation', 'Cleaning / Service', 'Inspection', 'Spare part request', 'Other'];
  const more = `<div class="row r3">
      <div class="f"><label>Prestige CRM Complaint ID <span class="opt">(optional)</span></label><input name="crm_id" value="${esc(c.crm_id)}"></div>
      <div class="f"><label>Registration Date</label><input type="date" name="reg_date" value="${esc(c.reg_date)}"></div>
      <div class="f"><label>Complaint Type</label><input name="complaint_type" list="ctypes" value="${esc(c.complaint_type)}" placeholder="Repair, Installation…"><datalist id="ctypes">${typeList.map(t => `<option>${t}</option>`).join('')}</datalist></div>
    </div><div class="row r3">
      <div class="f"><label>Assigned Technician</label><select name="technician_id">${techOptions(c.technician_id)}</select></div>
      <div class="f"><label>Complaint Status</label><select name="status">${META.statuses.map(s => `<option ${s === c.status ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
      <div class="f"><label>Alternate Mobile</label><input name="alt_mobile" inputmode="numeric" value="${esc(c.alt_mobile)}"></div>
    </div><div class="f"><label>Remarks</label><textarea name="remarks" rows="2">${esc(c.remarks)}</textarea></div>`;
  const root = setPage(`${head(edit ? 'Edit Complaint ' + esc(c.complaint_no) : 'New Complaint', edit ? 'Change any detail and save' : 'Only name and mobile are needed — fill the rest if you have it', edit ? `<a class="btn sec" href="#/complaint/${c.id}">Cancel</a>` : '')}
  <form id="cform" class="card" autocomplete="off" style="max-width:900px">
    <div class="muted small" style="margin-bottom:10px">Complaint No: <b>${edit ? esc(c.complaint_no) : 'auto-generated when you save'}</b></div>
    <div id="found" class="found hidden"></div>
    <div class="row r2 big">
      <div class="f"><label>Mobile Number</label><input name="mobile" inputmode="numeric" maxlength="15" placeholder="10-digit mobile" value="${esc(c.mobile)}" ${edit ? '' : 'autofocus'}><div class="hint">Type an old customer's number to fill their details automatically</div></div>
      <div class="f"><label>Customer Name</label><input name="customer_name" placeholder="Customer name" value="${esc(c.customer_name)}"></div>
    </div>
    <div class="f"><label>Customer Address <span class="opt">(optional)</span></label><textarea name="address" rows="2">${esc(c.address)}</textarea></div>
    <div class="row r3">
      <div class="f"><label>Appliance Type</label><select name="category">${categoryOptions(c.category)}<option value="__new">＋ Add new appliance type…</option></select></div>
      <div class="f"><label>Model <span class="opt">(optional)</span></label><input name="model" value="${esc(c.model)}"></div>
      <div class="f"><label>Serial Number <span class="opt">(optional)</span></label><input name="serial_no" value="${esc(c.serial_no)}"></div>
    </div>
    <div class="row r3">
      <div class="f"><label>Warranty</label>${seg('warranty', [['in', 'In Warranty', 'in'], ['out', 'Out of Warranty', 'out'], ['unknown', 'Not sure']], c.warranty)}</div>
      <div class="f"><label>Service Type</label>${seg('service_type', [['Walk-in', 'Walk-in'], ['Home Visit', 'Home Visit']], c.service_type || 'Walk-in')}</div>
      <div class="f"><label>Purchase Date <span class="opt">(optional)</span></label><input type="date" name="purchase_date" value="${esc(c.purchase_date)}"></div>
    </div>
    <div class="f"><label>Complaint / Problem <span class="opt">(optional)</span></label><textarea name="description" rows="3" placeholder="What is the customer's problem?">${esc(c.description)}</textarea></div>

    <div class="f"><label>Total Amount (₹) <span class="opt">(optional)</span></label><input name="manual_amount" type="number" min="0" step="any" inputmode="decimal" value="${c.manual_amount == null ? '' : c.manual_amount}" placeholder="Empty = automatic"><div class="hint">If you type an amount here, it is used as this complaint's total bill. Empty = calculated automatically from repair entries.</div></div>
    ${edit ? more : `<details class="more"><summary>More details (CRM ID, technician, status, remarks…)</summary>${more}</details>`}
    <div id="ferr" class="errbox hidden" style="margin-bottom:12px"></div>
    <div class="actions">
      ${edit ? '<button class="btn lg" data-go="open">Save Changes</button>' : '<button class="btn lg acc" data-go="new">Quick Save &amp; New</button><button class="btn lg" data-go="open">Save &amp; Open</button>'}
    </div>
  </form>`, seq);
  if (!root) return;
  const form = $('#cform', root), F = n => $(`[name="${n}"]`, form);
  bindSeg(form);
  // category: add new
  F('category').addEventListener('change', async () => {
    if (F('category').value !== '__new') return;
    F('category').value = '';
    const groups = [...new Set(META.categories.map(x => x.group_name))];
    modal('Add new appliance type', `<div class="f"><label>Appliance / service name</label><input id="nc-name" placeholder="e.g. Induction Cooktop 2000W"></div>
      <div class="f"><label>Group</label><input id="nc-group" list="nc-groups" value="Other"><datalist id="nc-groups">${groups.map(g => `<option>${esc(g)}</option>`).join('')}</datalist></div>`, {
      buttons: [{ text: 'Cancel', cls: 'sec', onClick: m => m.close() }, {
        text: 'Add', onClick: async m => {
          const name = m.q('#nc-name').value.trim(); if (!name) return toast('Enter a name', 'err');
          await post('/api/categories', { name, group_name: m.q('#nc-group').value.trim() }); await loadMeta();
          F('category').innerHTML = categoryOptions(name) + '<option value="__new">＋ Add new appliance type…</option>'; F('category').value = name; m.close(); toast('Added', 'ok');
        }
      }]
    });
  });
  // customer lookup by mobile
  if (!edit) {
    const lookup = debounce(async () => {
      const m = F('mobile').value.replace(/\D/g, ''); const box = $('#found', root);
      if (m.length < 10) { box.classList.add('hidden'); return; }
      try {
        const cu = await get('/api/customers/by-mobile/' + m);
        if (!cu) { box.classList.add('hidden'); return; }
        F('customer_name').value = cu.name; if (cu.address) F('address').value = cu.address; if (cu.alt_mobile) F('alt_mobile').value = cu.alt_mobile;
        box.innerHTML = `✔ Existing customer: <b>${esc(cu.name)}</b> — ${cu.complaints} earlier complaint(s)${cu.outstanding > 0 ? `, <b class="bad">${inr(cu.outstanding)} still unpaid</b>` : ''}. Details filled in.`;
        box.classList.remove('hidden');
      } catch { }
    }, 300);
    F('mobile').addEventListener('input', lookup);
    if (c.mobile) lookup();
  }
  let goMode = 'open';
  $$('[data-go]', form).forEach(b => b.addEventListener('click', () => goMode = b.dataset.go));
  async function save(force) {
    const data = {};
    $$('[name]', form).forEach(el => data[el.name] = el.value);
    data.warranty = segVal(form, 'warranty'); data.service_type = segVal(form, 'service_type');
    if (data.category === '__new') data.category = '';
    const err = $('#ferr', root); err.classList.add('hidden');
    if (!data.customer_name.trim()) { err.textContent = 'Please enter the customer name.'; err.classList.remove('hidden'); F('customer_name').focus(); return; }
    if (data.mobile.replace(/\D/g, '').length < 7) { err.textContent = 'Please enter a valid mobile number.'; err.classList.remove('hidden'); F('mobile').focus(); return; }
    if (force) data.force = true;
    const btns = $$('button', form); btns.forEach(b => b.disabled = true);
    try {
      const r = edit ? await put('/api/complaints/' + id, data) : await post('/api/complaints', data);
      if (edit) { toast('Changes saved', 'ok'); return go('#/complaint/' + id); }
      if (goMode === 'new') {
        toast(`Saved ${r.complaint_no}`, 'ok'); await route(); const ml = $('[name=mobile]'); if (ml) ml.focus();
      } else { toast(`Saved ${r.complaint_no}`, 'ok'); go('#/complaint/' + r.id); }
    } catch (e) {
      if (e.status === 409 && e.data.duplicate && !e.data.hard) {
        if (await confirmBox(esc(e.message) + '<br><br>Do you still want to save it as a new complaint?', 'Yes, save anyway', false)) return save(true);
      } else { err.innerHTML = esc(e.message) + (e.data && e.data.id ? ` — <a href="#/complaint/${e.data.id}">open it</a>` : ''); err.classList.remove('hidden'); }
    } finally { btns.forEach(b => b.disabled = false); }
  }
  form.addEventListener('submit', e => { e.preventDefault(); save(false); });
}

/* ---------- ALL COMPLAINTS ---------- */
let CF = {};
async function pageComplaints(seq, arg, params) {
  if (Object.keys(params).length) CF = { ...params };
  const root = setPage(`${head('All Complaints', 'Search, filter and update status quickly', '<a href="#/new" class="btn acc">+ New Complaint</a>')}
  ${demoBanner()}
  <div class="card"><div class="filters noprint">
    <input id="f-q" placeholder="Search name, mobile, complaint no, CRM ID, model, serial…" value="${esc(CF.q || '')}">
    <input id="f-from" type="date" title="From date" value="${esc(CF.from || '')}"><input id="f-to" type="date" title="To date" value="${esc(CF.to || '')}">
    <select id="f-warranty"><option value="">Any warranty</option><option value="in">In Warranty</option><option value="out">Out of Warranty</option></select>
    <select id="f-status"><option value="">Any status</option><option value="open">All open (not finished)</option>${META.statuses.map(s => `<option>${s}</option>`).join('')}</select>
    <select id="f-category">${categoryOptions('', true, 'Any appliance')}</select>
    <select id="f-pay"><option value="">Any payment</option><option value="paid">Paid</option><option value="partial">Partial</option><option value="unpaid">Unpaid</option><option value="nocharge">No charge</option></select>
  </div>
  <div class="actions noprint" style="margin-bottom:10px"><span id="f-count" class="muted small"></span><button class="btn sm sec" id="f-clear">Clear filters</button></div>
  <div class="tw"><table class="rt"><thead><tr><th>Complaint</th><th>Customer</th><th>Appliance</th><th>Warranty</th><th>Status</th><th class="num">Bill</th><th class="num">Balance</th><th></th></tr></thead><tbody id="clist"></tbody></table></div></div>`, seq);
  if (!root) return;
  ['warranty', 'status', 'category', 'pay'].forEach(k => { $('#f-' + k, root).value = CF[k] || ''; });
  const read = () => { CF = { q: $('#f-q').value.trim(), from: $('#f-from').value, to: $('#f-to').value, warranty: $('#f-warranty').value, status: $('#f-status').value, category: $('#f-category').value, pay: $('#f-pay').value }; };
  async function load() {
    read();
    const r = await get('/api/complaints?' + qs({ ...CF, limit: 500 }));
    if (!root.isConnected) return;
    $('#f-count').textContent = `${r.total} complaint(s)` + (r.total > 500 ? ' — showing the latest 500, narrow your search' : '');
    $('#clist').innerHTML = r.rows.map(x => `<tr class="click" data-open="${x.id}">
      <td data-l="Complaint"><b>${esc(x.complaint_no)}</b>${demoTag(x)}<div class="small muted">${fdate(x.reg_date)}${x.crm_id ? ' · CRM ' + esc(x.crm_id) : ''}</div></td>
      <td data-l="Customer">${esc(x.customer_name)}<div class="small muted">${esc(x.mobile)}</div></td>
      <td data-l="Appliance">${esc(x.category) || '—'}<div class="small muted">${esc(x.model)}</div></td>
      <td data-l="Warranty">${warrBadge(x.warranty)}</td><td data-l="Status">${statusSelect(x)}</td>
      <td class="num" data-l="Bill">${x.billed > 0 ? inr(x.billed) : '—'}</td>
      <td class="num" data-l="Balance">${x.billed > 0 ? (x.balance > 0 ? `<span class="bad b">${inr(x.balance)}</span>` : '<span class="ok">Paid</span>') : '—'}</td>
      <td><a class="btn sm sec" href="#/complaint/${x.id}">Open</a></td></tr>`).join('') || emptyRow(8, 'No complaints match. Try clearing the filters.');
    bindStatus($('#clist'));
  }
  const dl = debounce(load, 250);
  $$('input,select', $('.filters', root)).forEach(el => el.addEventListener(el.tagName === 'INPUT' && el.type === 'text' ? 'input' : 'change', dl));
  $('#f-clear').onclick = () => { CF = {}; route(); };
  root.addEventListener('click', e => { const r = e.target.closest('[data-open]'); if (r && !e.target.closest('select,a')) go('#/complaint/' + r.dataset.open); });
  load();
}

/* ---------- COMPLAINT DETAIL ---------- */
async function pageDetail(seq, id) {
  const c = await get('/api/complaints/' + id);
  const repairHtml = c.repairs.map(r => `<div class="repair"><div class="top"><div><b>${esc(r.work_performed) || 'Work done'}</b> <span class="muted small">· ${fdate(r.work_date)}</span>
      ${r.problem ? `<div class="small"><span class="muted">Problem:</span> ${esc(r.problem)}</div>` : ''}${r.description ? `<div class="small muted">${esc(r.description)}</div>` : ''}</div>
      <div class="actions noprint"><b style="font-size:17px">${inr(r.total)}</b><button class="btn sm sec" data-act="editRepair" data-id="${r.id}">Edit</button><button class="btn sm danger" data-act="delRepair" data-id="${r.id}">Delete</button></div></div>
      ${r.parts.length ? `<table class="subtable"><thead><tr><th>Spare part</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th></tr></thead><tbody>${r.parts.map(p => `<tr><td>${esc(p.name)}</td><td class="num">${p.qty}</td><td class="num">${inr(p.price)}</td><td class="num">${inr(p.qty * p.price)}</td></tr>`).join('')}</tbody></table>` : ''}
      <div class="small muted" style="margin-top:6px">Parts ${inr(r.parts_total)} · Labour ${inr(r.labour)}${r.additional ? ' · Additional ' + inr(r.additional) : ''}${r.discount ? ' · Discount −' + inr(r.discount) : ''}</div></div>`).join('') || '<div class="empty">No repair work added yet. Click “Add Repair / Work Done”.</div>';
  const payHtml = c.payments.map(p => `<tr><td data-l="Date">${fdate(p.pay_date)}</td><td data-l="Method">${esc(p.method)}${p.txn_id ? `<div class="small muted">Txn ${esc(p.txn_id)}</div>` : ''}</td><td class="num b" data-l="Amount">${inr(p.amount)}</td><td data-l="Note" class="small muted">${esc(p.note)}</td>
      <td class="nowrap noprint"><a class="btn sm sec" target="_blank" href="/receipt/${p.id}">Receipt</a> <button class="btn sm sec" data-act="editPay" data-id="${p.id}">Edit</button> <button class="btn sm danger" data-act="delPay" data-id="${p.id}">Delete</button></td></tr>`).join('') || emptyRow(5, 'No payment recorded yet.');
  const root = setPage(`${head(`${esc(c.complaint_no)}${demoTag(c)}`, `Registered ${fdate(c.reg_date)}${c.crm_id ? ' · Prestige CRM ID ' + esc(c.crm_id) : ''}`,
    `${statusSelect(c)}<a class="btn sec" href="#/edit/${c.id}">Edit Details</a><button class="btn danger" data-act="delComplaint">Delete</button>`)}
  <div class="grid g2" style="align-items:start">
    <div class="card"><div class="card-h"><h3>Customer</h3></div><dl class="kv"><dt>Name</dt><dd><b>${esc(c.customer_name)}</b></dd><dt>Mobile</dt><dd>${esc(c.mobile)} ${c.mobile ? `<a class="small noprint" href="tel:${esc(c.mobile)}">call</a>` : ''}</dd>${c.alt_mobile ? `<dt>Alt. mobile</dt><dd>${esc(c.alt_mobile)}</dd>` : ''}<dt>Address</dt><dd>${esc(c.address) || '—'}</dd><dt>History</dt><dd><a href="#/customers?q=${esc(c.mobile)}">View all complaints of this customer</a></dd></dl></div>
    <div class="card"><div class="card-h"><h3>Appliance & Complaint</h3>${warrBadge(c.warranty)}</div><dl class="kv"><dt>Appliance</dt><dd><b>${esc(c.category) || '—'}</b></dd><dt>Model</dt><dd>${esc(c.model) || '—'}</dd><dt>Serial No.</dt><dd>${esc(c.serial_no) || '—'}</dd><dt>Purchase date</dt><dd>${fdate(c.purchase_date) || '—'}</dd>
    <dt>Problem</dt><dd>${esc(c.description) || '—'}</dd><dt>Type / Service</dt><dd>${esc(c.complaint_type) || '—'} · ${esc(c.service_type) || '—'}</dd><dt>Technician</dt><dd>${esc(c.technician_name) || 'Not assigned'}</dd>${c.remarks ? `<dt>Remarks</dt><dd>${esc(c.remarks)}</dd>` : ''}</dl></div>
  </div>
  <div class="card"><div class="card-h"><h2>Repair Work & Spare Parts</h2><button class="btn acc noprint" data-act="addRepair">+ Add Repair / Work Done</button></div>${repairHtml}
    ${c.warranty === 'in' ? '<div class="hint">This complaint is In Warranty. Use the “Warranty covered” button inside the repair form to make covered parts and labour ₹0.</div>' : ''}</div>
  <div class="card"><div class="card-h"><h2>Payments</h2><button class="btn noprint" data-act="addPay">+ Add Payment</button></div>
    <div class="moneybar" style="margin-bottom:12px"><div><div class="l">Total bill${c.manual_amount != null ? ' (manual)' : ''}</div><div class="v">${inr(c.billed)}</div></div><div><div class="l">Amount received</div><div class="v ok">${inr(c.paid)}</div></div><div><div class="l">Balance due</div><div class="v ${c.balance > 0 ? 'bad' : ''}">${inr(c.balance)}</div></div><div><div class="l">Payment status</div><div class="v" style="font-size:16px;padding-top:4px">${payBadge(c.pay_status)}</div></div></div>
    <div class="tw"><table class="rt"><thead><tr><th>Date</th><th>Method</th><th class="num">Amount</th><th>Note</th><th class="noprint"></th></tr></thead><tbody>${payHtml}</tbody></table></div></div>`, seq);
  if (!root) return;
  bindStatus(root, route);
  const reload = () => route();
  root.addEventListener('click', async e => {
    const b = e.target.closest('[data-act]'); if (!b) return; const act = b.dataset.act, rid = +b.dataset.id;
    try {
      if (act === 'addRepair') repairModal(c, null, reload);
      else if (act === 'editRepair') repairModal(c, c.repairs.find(r => r.id === rid), reload);
      else if (act === 'delRepair') { if (await confirmBox('Delete this repair entry and its parts? The bill total will change.')) { await del(`/api/repairs/${rid}?confirm=1`); toast('Repair deleted', 'ok'); reload(); } }
      else if (act === 'addPay') paymentModal(c, null, reload);
      else if (act === 'editPay') paymentModal(c, c.payments.find(p => p.id === rid), reload);
      else if (act === 'delPay') { if (await confirmBox('Delete this payment record? The balance due will increase.')) { await del(`/api/payments/${rid}?confirm=1`); toast('Payment deleted', 'ok'); reload(); } }
      else if (act === 'delComplaint') {
        const extra = c.payments.length || c.repairs.length ? `<br><b class="bad">It has ${c.repairs.length} repair entr${c.repairs.length === 1 ? 'y' : 'ies'} and ${c.payments.length} payment(s) (${inr(c.paid)} received) which will also be deleted.</b>` : '';
        if (await confirmBox(`Delete complaint <b>${esc(c.complaint_no)}</b> permanently?${extra}<br>This cannot be undone.`)) { await del(`/api/complaints/${c.id}?confirm=1`); toast('Complaint deleted', 'ok'); go('#/complaints'); }
      }
    } catch (er) { fail(er); }
  });
}

function repairModal(c, r, done) {
  const parts = r ? r.parts : [];
  const partNames = META.priceList.filter(p => p.kind === 'part');
  const svc = META.priceList.filter(p => p.kind === 'service');
  const partRow = (p = {}) => `<div class="partrow"><input class="pn" list="partlist" placeholder="Spare part name" value="${esc(p.name)}"><input class="pq" type="number" min="0" step="any" value="${p.qty ?? 1}" title="Quantity"><input class="pp" type="number" min="0" step="any" placeholder="Price ₹" value="${p.price ?? ''}" title="Price per piece"><input class="pc" type="number" min="0" step="any" placeholder="My cost ₹" value="${p.cost || ''}" title="What you paid for it (optional, used for profit)"><button type="button" class="btn sm danger rm" title="Remove">×</button></div>`;
  const body = `<datalist id="partlist">${partNames.map(p => `<option value="${esc(p.name)}">${inr(p.min_price)}–${inr(p.max_price)}</option>`).join('')}</datalist>
  <div class="row r2"><div class="f"><label>Work Date</label><input type="date" id="r-date" value="${esc(r ? r.work_date : META.today)}"></div><div class="f"><label>Work Performed</label><input id="r-work" placeholder="e.g. Motor replacement" value="${esc(r && r.work_performed)}"></div></div>
  <div class="f"><label>Problem Identified <span class="opt">(optional)</span></label><input id="r-prob" value="${esc(r && r.problem)}" placeholder="e.g. Motor burnt"></div>
  <div class="f"><label>Repair Description <span class="opt">(optional, free text)</span></label><textarea id="r-desc" rows="2">${esc(r && r.description)}</textarea></div>
  <label>Spare Parts Used <span class="opt">(price = what customer pays; “My cost” is optional, for profit)</span></label><div id="parts">${(parts.length ? parts : [{}]).map(partRow).join('')}</div>
  <button type="button" class="btn sm sec" id="addpart">+ Add another part</button>
  <div class="row r3" style="margin-top:14px"><div class="f"><label>Labour Charges ₹</label><input id="r-lab" type="number" min="0" step="any" value="${r ? r.labour : ''}" placeholder="0"></div>
    <div class="f"><label>Additional Charges ₹</label><input id="r-add" type="number" min="0" step="any" value="${r ? r.additional : ''}" placeholder="0"></div>
    <div class="f"><label>Discount ₹</label><input id="r-dis" type="number" min="0" step="any" value="${r ? r.discount : ''}" placeholder="0"></div></div>
  <div class="hint" style="margin-top:-4px">Quick labour price (tap to fill):</div><div class="chips" style="margin-bottom:10px">${svc.map(s => `<span class="chip" data-lab="${s.min_price}" title="${inr(s.min_price)}–${inr(s.max_price)}">${esc(s.name)} ${inr(s.min_price)}</span>`).join('')}</div>
  ${c.warranty === 'in' ? '<button type="button" class="btn sm ok" id="warr">✔ Warranty covered — make parts &amp; labour ₹0</button>' : ''}
  <div class="totalbox"><span>Total for this work</span><span id="r-total">₹0</span></div>`;
  modal(r ? 'Edit Repair / Work Done' : 'Add Repair / Work Done', body, {
    wide: true, noFocus: false,
    buttons: [{ text: 'Cancel', cls: 'sec', onClick: m => m.close() }, {
      text: r ? 'Save Changes' : 'Save Repair', cls: 'acc', onClick: async m => {
        const data = {
          work_date: m.q('#r-date').value, work_performed: m.q('#r-work').value, problem: m.q('#r-prob').value, description: m.q('#r-desc').value,
          labour: m.q('#r-lab').value, additional: m.q('#r-add').value, discount: m.q('#r-dis').value,
          parts: $$('.partrow', m.el).map(x => ({ name: $('.pn', x).value, qty: $('.pq', x).value, price: $('.pp', x).value, cost: $('.pc', x).value }))
        };
        if (r) await put('/api/repairs/' + r.id, data); else await post(`/api/complaints/${c.id}/repairs`, data);
        m.close(); toast('Repair saved', 'ok'); done();
      }
    }],
    onOpen: m => {
      const calc = () => {
        let t = 0; $$('.partrow', m.el).forEach(x => t += (+$('.pq', x).value || 0) * (+$('.pp', x).value || 0));
        t += (+m.q('#r-lab').value || 0) + (+m.q('#r-add').value || 0) - (+m.q('#r-dis').value || 0); m.q('#r-total').textContent = inr(t);
      };
      m.el.addEventListener('input', e => {
        if (e.target.classList.contains('pn')) { const hit = partNames.find(p => p.name.toLowerCase() === e.target.value.toLowerCase()); const pp = $('.pp', e.target.parentElement); if (hit && !pp.value) pp.value = hit.min_price; }
        calc();
      });
      m.q('#addpart').onclick = () => { m.q('#parts').insertAdjacentHTML('beforeend', partRow()); $$('.pn', m.el).pop().focus(); };
      m.el.addEventListener('click', e => {
        if (e.target.classList.contains('rm')) { e.target.parentElement.remove(); if (!$$('.partrow', m.el).length) m.q('#parts').insertAdjacentHTML('beforeend', partRow()); calc(); }
        const ch = e.target.closest('[data-lab]'); if (ch) { m.q('#r-lab').value = ch.dataset.lab; calc(); }
      });
      const w = m.q('#warr'); if (w) w.onclick = () => { $$('.pp', m.el).forEach(i => i.value = 0); m.q('#r-lab').value = 0; m.q('#r-add').value = 0; m.q('#r-dis').value = 0; calc(); toast('Parts & labour set to ₹0 (warranty)'); };
      calc();
    }
  });
}

function paymentModal(c, p, done) {
  const methods = META.methods;
  modal(p ? 'Edit Payment' : 'Add Payment', `<div class="muted small" style="margin-bottom:10px">${esc(c.complaint_no)} · ${esc(c.customer_name)} · Bill ${inr(c.billed)} · Already received ${inr(c.paid - (p ? p.amount : 0))}</div>
   <div class="f big"><label>Amount Received ₹</label><input id="p-amt" type="number" min="0" step="any" value="${p ? p.amount : (c.balance > 0 ? c.balance : '')}"><div class="chips"><span class="chip" id="p-full">Full balance: ${inr(c.balance + (p ? p.amount : 0))}</span></div></div>
   <div class="f"><label>Payment Method</label>${seg('method', methods.map(m => [m, m]), p ? p.method : 'Cash')}</div>
   <div class="row r2"><div class="f"><label>Payment Date</label><input type="date" id="p-date" value="${esc(p ? p.pay_date : META.today)}"></div><div class="f"><label>Transaction ID <span class="opt">(optional)</span></label><input id="p-txn" value="${esc(p && p.txn_id)}"></div></div>
   <div class="f"><label>Note <span class="opt">(optional)</span></label><input id="p-note" value="${esc(p && p.note)}"></div>`, {
    buttons: [{ text: 'Cancel', cls: 'sec', onClick: m => m.close() }, {
      text: 'Save Payment', cls: 'acc', onClick: async m => {
        const amount = +m.q('#p-amt').value; if (!(amount > 0)) return toast('Enter the amount received', 'err');
        const data = { amount, method: segVal(m.el, 'method'), pay_date: m.q('#p-date').value, txn_id: m.q('#p-txn').value, note: m.q('#p-note').value };
        if (p) await put('/api/payments/' + p.id, data); else await post(`/api/complaints/${c.id}/payments`, data);
        m.close(); toast('Payment saved', 'ok'); done();
      }
    }],
    onOpen: m => { bindSeg(m.el); m.q('#p-full').onclick = () => m.q('#p-amt').value = c.balance + (p ? p.amount : 0); }
  });
}

/* ---------- CUSTOMERS ---------- */
async function pageCustomers(seq, arg, params) {
  const root = setPage(`${head('Customers', 'Everyone who has brought an appliance to you')}${demoBanner()}
  <div class="card"><div class="filters" style="grid-template-columns:1fr"><input id="cq" placeholder="Search by name, mobile or address…" value="${esc(params.q || '')}"></div>
  <div class="tw"><table class="rt"><thead><tr><th>Customer</th><th>Address</th><th class="num">Complaints</th><th class="num">Total Billed</th><th class="num">Paid</th><th class="num">Outstanding</th></tr></thead><tbody id="cl"></tbody></table></div></div>`, seq);
  if (!root) return;
  async function load() {
    const rows = await get('/api/customers?q=' + encodeURIComponent($('#cq').value));
    $('#cl').innerHTML = rows.map(r => `<tr class="click" data-id="${r.id}"><td data-l="Customer"><b>${esc(r.name)}</b>${demoTag(r)}<div class="small muted">${esc(r.mobile)}</div></td><td data-l="Address" class="small">${esc(r.address)}</td><td class="num" data-l="Complaints">${r.complaints}</td><td class="num" data-l="Billed">${inr(r.billed)}</td><td class="num" data-l="Paid">${inr(r.paid)}</td><td class="num" data-l="Outstanding">${r.outstanding > 0 ? `<b class="bad">${inr(r.outstanding)}</b>` : '—'}</td></tr>`).join('') || emptyRow(6, 'No customers found.');
  }
  $('#cq').addEventListener('input', debounce(load)); await load();
  root.addEventListener('click', async e => { const r = e.target.closest('[data-id]'); if (r) customerModal(r.dataset.id, load); });
  if (params.q && /^\d{7,}$/.test(params.q)) { const rows = await get('/api/customers?q=' + params.q); if (rows.length === 1) customerModal(rows[0].id, load); }
}
async function customerModal(id, done) {
  const c = await get('/api/customers/' + id);
  modal('Customer: ' + c.name, `<div class="row r2"><div class="f"><label>Name</label><input id="cu-name" value="${esc(c.name)}"></div><div class="f"><label>Mobile</label><input id="cu-mob" value="${esc(c.mobile)}"></div></div>
  <div class="row r2"><div class="f"><label>Alternate mobile</label><input id="cu-alt" value="${esc(c.alt_mobile)}"></div><div class="f"><label>Address</label><input id="cu-addr" value="${esc(c.address)}"></div></div>
  <div class="moneybar" style="margin:6px 0 14px"><div><div class="l">Complaints</div><div class="v">${c.complaints}</div></div><div><div class="l">Total billed</div><div class="v">${inr(c.billed)}</div></div><div><div class="l">Total paid</div><div class="v ok">${inr(c.paid)}</div></div><div><div class="l">Outstanding</div><div class="v ${c.outstanding > 0 ? 'bad' : ''}">${inr(c.outstanding)}</div></div></div>
  <h3 style="margin-bottom:6px">Repair history</h3><div class="tw"><table><thead><tr><th>Complaint</th><th>Appliance</th><th>Status</th><th class="num">Bill</th><th class="num">Paid</th></tr></thead><tbody>${c.history.map(h => `<tr class="click" onclick="document.querySelector('.ov').remove();location.hash='#/complaint/${h.id}'"><td>${esc(h.complaint_no)}<div class="small muted">${fdate(h.reg_date)}</div></td><td>${esc(h.category)}<div class="small muted">${esc(h.description)}</div></td><td><span class="badge ${STATUS_CLS[h.status]}">${esc(h.status)}</span></td><td class="num">${inr(h.billed)}</td><td class="num">${inr(h.paid)}</td></tr>`).join('') || emptyRow(5, 'No complaints')}</tbody></table></div>`, {
    wide: true, buttons: [{ text: 'New complaint for this customer', cls: 'sec', onClick: m => { m.close(); go('#/new?mobile=' + c.mobile); } }, {
      text: 'Save details', onClick: async m => {
        await put('/api/customers/' + id, { name: m.q('#cu-name').value, mobile: m.q('#cu-mob').value, alt_mobile: m.q('#cu-alt').value, address: m.q('#cu-addr').value }); m.close(); toast('Customer updated', 'ok'); done();
      }
    }]
  });
}

/* ---------- REPAIR & PARTS ---------- */
async function pageRepairs(seq, arg, params) {
  const month = params.month || curMonth();
  const [reps, parts] = await Promise.all([get('/api/repairs?month=' + month), get('/api/parts?month=' + month)]);
  const tab = params.tab || 'repairs';
  const totalRep = reps.reduce((a, r) => a + r.total, 0), totalParts = parts.reduce((a, p) => a + p.amount, 0);
  const root = setPage(`${head('Repair & Parts', 'All work done and spare parts used — to add work, open a complaint', monthPicker('mp', month))}${demoBanner()}
  <div class="grid g4" style="margin-bottom:14px"><div class="stat"><div class="l">Repair entries</div><div class="v">${reps.length}</div></div><div class="stat"><div class="l">Total billed</div><div class="v">${inr(totalRep)}</div></div><div class="stat"><div class="l">Parts used</div><div class="v">${parts.reduce((a, p) => a + p.qty, 0)}</div><div class="s">${parts.length} line(s)</div></div><div class="stat"><div class="l">Parts sold value</div><div class="v">${inr(totalParts)}</div></div></div>
  <div class="card"><div class="tabs"><button data-t="repairs" class="${tab === 'repairs' ? 'on' : ''}">Repairs / Work done</button><button data-t="parts" class="${tab === 'parts' ? 'on' : ''}">Spare parts used</button></div>
  ${tab === 'repairs' ? `<div class="tw"><table class="rt"><thead><tr><th>Date</th><th>Complaint</th><th>Work</th><th>Parts</th><th class="num">Labour</th><th class="num">Total</th></tr></thead><tbody>${reps.map(r => `<tr class="click" data-open="${r.cid}"><td data-l="Date">${fdate(r.work_date)}</td><td data-l="Complaint"><b>${esc(r.complaint_no)}</b><div class="small muted">${esc(r.customer_name)} · ${esc(r.category)}</div></td><td data-l="Work">${esc(r.work_performed) || '—'}<div class="small muted">${esc(r.problem)}</div></td><td data-l="Parts" class="small">${r.parts.map(p => `${esc(p.name)} ×${p.qty}`).join(', ') || '—'}</td><td class="num" data-l="Labour">${inr(r.labour + r.additional - r.discount)}</td><td class="num b" data-l="Total">${inr(r.total)}</td></tr>`).join('') || emptyRow(6, 'No repair work recorded in this month.')}</tbody></table></div>`
      : `<div class="tw"><table class="rt"><thead><tr><th>Date</th><th>Part</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Amount</th><th>Complaint</th></tr></thead><tbody>${parts.map(p => `<tr class="click" data-open="${p.cid}"><td data-l="Date">${fdate(p.work_date)}</td><td data-l="Part"><b>${esc(p.name)}</b></td><td class="num" data-l="Qty">${p.qty}</td><td class="num" data-l="Price">${inr(p.price)}</td><td class="num" data-l="Amount">${inr(p.amount)}</td><td data-l="Complaint">${esc(p.complaint_no)}<div class="small muted">${esc(p.customer_name)}</div></td></tr>`).join('') || emptyRow(6, 'No parts used in this month.')}</tbody></table></div>`}</div>`, seq);
  if (!root) return;
  const nav = (o = {}) => go('#/repairs?' + qs({ month: getMonth('mp'), tab, ...o }));
  $('#mp-m').onchange = $('#mp-y').onchange = () => nav();
  $$('.tabs button', root).forEach(b => b.onclick = () => nav({ tab: b.dataset.t }));
  root.addEventListener('click', e => { const r = e.target.closest('[data-open]'); if (r) go('#/complaint/' + r.dataset.open); });
}

/* ---------- PAYMENTS ---------- */
async function pagePayments(seq, arg, params) {
  const tab = params.tab || 'received', month = params.month || curMonth(), method = params.method || '';
  let body = '';
  if (tab === 'received') {
    const rows = await get('/api/payments?' + qs({ month, method })); const tot = rows.reduce((a, r) => a + r.amount, 0);
    body = `<div class="actions" style="margin-bottom:12px"><div class="stat" style="min-width:200px"><div class="l">Received in selected month</div><div class="v ok">${inr(tot)}</div><div class="s">${rows.length} payment(s)</div></div>
      <select id="pm" style="width:auto"><option value="">All methods</option>${META.methods.map(m => `<option ${m === method ? 'selected' : ''}>${m}</option>`).join('')}</select></div>
      <div class="tw"><table class="rt"><thead><tr><th>Date</th><th>Complaint / Customer</th><th>Method</th><th class="num">Amount</th><th></th></tr></thead><tbody>${rows.map(r => `<tr><td data-l="Date">${fdate(r.pay_date)}</td><td data-l="Complaint"><a href="#/complaint/${r.complaint_id}"><b>${esc(r.complaint_no)}</b></a><div class="small muted">${esc(r.customer_name)} · ${esc(r.mobile)}</div></td><td data-l="Method">${esc(r.method)}${r.txn_id ? `<div class="small muted">Txn ${esc(r.txn_id)}</div>` : ''}</td><td class="num b" data-l="Amount">${inr(r.amount)}</td><td><a class="btn sm sec" target="_blank" href="/receipt/${r.id}">Receipt</a></td></tr>`).join('') || emptyRow(5, 'No payments received in this month.')}</tbody></table></div>`;
  } else {
    const rows = await get('/api/dues'); const tot = rows.reduce((a, r) => a + r.balance, 0);
    body = `<div class="stat t-bad" style="max-width:260px;margin-bottom:12px"><div class="l">Total pending from customers</div><div class="v bad">${inr(tot)}</div><div class="s">${rows.length} complaint(s) with balance</div></div>
      <div class="tw"><table class="rt"><thead><tr><th>Complaint</th><th>Customer</th><th class="num">Bill</th><th class="num">Paid</th><th class="num">Balance</th><th></th></tr></thead><tbody>${rows.map(r => `<tr><td data-l="Complaint"><a href="#/complaint/${r.id}"><b>${esc(r.complaint_no)}</b></a><div class="small muted">${fdate(r.reg_date)} · ${esc(r.category)}</div></td><td data-l="Customer">${esc(r.customer_name)}<div class="small muted">${esc(r.mobile)}</div></td><td class="num" data-l="Bill">${inr(r.billed)}</td><td class="num" data-l="Paid">${inr(r.paid)}</td><td class="num bad b" data-l="Balance">${inr(r.balance)}</td><td><button class="btn sm" data-pay="${r.id}">Add Payment</button></td></tr>`).join('') || emptyRow(6, '🎉 No pending payments. Everyone has paid.')}</tbody></table></div>`;
  }
  const root = setPage(`${head('Payments', 'Money received and money still to collect', tab === 'received' ? monthPicker('mp', month) : '')}${demoBanner()}
  <div class="card"><div class="tabs"><button data-t="received" class="${tab === 'received' ? 'on' : ''}">Payments Received</button><button data-t="dues" class="${tab === 'dues' ? 'on' : ''}">Pending Dues</button></div>${body}</div>`, seq);
  if (!root) return;
  $$('.tabs button', root).forEach(b => b.onclick = () => go('#/payments?tab=' + b.dataset.t));
  if (tab === 'received') { $('#mp-m').onchange = $('#mp-y').onchange = $('#pm').onchange = () => go('#/payments?' + qs({ tab, month: getMonth('mp'), method: $('#pm').value })); }
  root.addEventListener('click', async e => { const b = e.target.closest('[data-pay]'); if (b) { const c = await get('/api/complaints/' + b.dataset.pay); paymentModal(c, null, route); } });
}

/* ---------- EXPENSES ---------- */
async function pageExpenses(seq, arg, params) {
  const month = params.month || curMonth(); const rows = await get('/api/expenses?month=' + month);
  const tot = rows.reduce((a, r) => a + r.amount, 0); const bycat = {}; rows.forEach(r => bycat[r.category] = (bycat[r.category] || 0) + r.amount);
  const cats = [...new Set([...META.expenseCategories, ...Object.keys(bycat)])];
  const root = setPage(`${head('Expenses', 'Record every rupee you spend on the business', monthPicker('mp', month))}${demoBanner()}
  <div class="card noprint"><h3 style="margin-bottom:10px">Add expense</h3><form id="eform"><div class="row expense-fields">
    <div class="f"><label>Date</label><input type="date" id="e-date" value="${META.today}"></div>
    <div class="f"><label>Category</label><select id="e-cat">${cats.map(c => `<option>${esc(c)}</option>`).join('')}</select></div>
    <div class="f expense-description"><label>Description</label><input id="e-desc" placeholder="What was it for?"></div>
    <div class="f"><label>Amount ₹</label><input id="e-amt" type="number" min="0" step="any" required></div>
    <div class="f"><label>Paid by</label><select id="e-m"><option>Cash</option><option>UPI</option><option>Bank Transfer</option><option>Card</option><option>Other</option></select></div></div>
    <div class="row expense-notes"><div class="f"><label>Notes <span class="opt">(optional)</span></label><input id="e-notes"></div><div class="f"><button class="btn acc">Add Expense</button></div></div></form></div>
  <div class="grid g4" style="margin:16px 0"><div class="stat t-warn"><div class="l">Total expenses this month</div><div class="v">${inr(tot)}</div><div class="s">${rows.length} entr${rows.length === 1 ? 'y' : 'ies'}</div></div>
    ${Object.entries(bycat).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `<div class="stat"><div class="l">${esc(k)}</div><div class="v" style="font-size:20px">${inr(v)}</div></div>`).join('')}</div>
  <div class="card"><div class="tw"><table class="rt"><thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Paid by</th><th class="num">Amount</th><th class="noprint"></th></tr></thead><tbody>${rows.map(r => `<tr><td data-l="Date">${fdate(r.exp_date)}</td><td data-l="Category">${esc(r.category)}${demoTag(r)}</td><td data-l="Description">${esc(r.description)}<div class="small muted">${esc(r.notes)}</div></td><td data-l="Paid by">${esc(r.method)}</td><td class="num b" data-l="Amount">${inr(r.amount)}</td><td class="nowrap noprint"><button class="btn sm sec" data-edit="${r.id}">Edit</button> <button class="btn sm danger" data-del="${r.id}">Delete</button></td></tr>`).join('') || emptyRow(6, 'No expenses recorded in this month.')}</tbody></table></div></div>`, seq);
  if (!root) return;
  $('#mp-m').onchange = $('#mp-y').onchange = () => go('#/expenses?month=' + getMonth('mp'));
  $('#eform').onsubmit = async e => {
    e.preventDefault();
    try { await post('/api/expenses', { exp_date: $('#e-date').value, category: $('#e-cat').value, description: $('#e-desc').value, amount: $('#e-amt').value, method: $('#e-m').value, notes: $('#e-notes').value }); toast('Expense added', 'ok'); route(); } catch (er) { fail(er); }
  };
  root.addEventListener('click', async e => {
    const d = e.target.closest('[data-del]'), ed = e.target.closest('[data-edit]');
    if (d && await confirmBox('Delete this expense record?')) { try { await del(`/api/expenses/${d.dataset.del}?confirm=1`); toast('Deleted', 'ok'); route(); } catch (er) { fail(er); } }
    if (ed) {
      const r = rows.find(x => x.id == ed.dataset.edit);
      modal('Edit expense', `<div class="row r2"><div class="f"><label>Date</label><input type="date" id="x-date" value="${r.exp_date}"></div><div class="f"><label>Amount ₹</label><input id="x-amt" type="number" step="any" value="${r.amount}"></div></div>
        <div class="row r2"><div class="f"><label>Category</label><select id="x-cat">${cats.map(c => `<option ${c === r.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></div><div class="f"><label>Paid by</label><select id="x-m">${META.methods.map(c => `<option ${c === r.method ? 'selected' : ''}>${c}</option>`).join('')}</select></div></div>
        <div class="f"><label>Description</label><input id="x-desc" value="${esc(r.description)}"></div><div class="f"><label>Notes</label><input id="x-notes" value="${esc(r.notes)}"></div>`, {
        buttons: [{ text: 'Cancel', cls: 'sec', onClick: m => m.close() }, { text: 'Save', onClick: async m => { await put('/api/expenses/' + r.id, { exp_date: m.q('#x-date').value, category: m.q('#x-cat').value, description: m.q('#x-desc').value, amount: m.q('#x-amt').value, method: m.q('#x-m').value, notes: m.q('#x-notes').value }); m.close(); toast('Saved', 'ok'); route(); } }]
      });
    }
  });
}

/* ---------- MONTHLY REPORTS ---------- */
async function pageReports(seq, arg, params) {
  const month = params.month || curMonth(); const r = await get('/api/report?month=' + month); const s = r.summary;
  const [yy, mm] = month.split('-');
  const t = (title, cols, rows, foot = '') => `<div class="card"><div class="card-h"><h3>${title}</h3></div><div class="tw"><table class="rt"><thead><tr>${cols.map(c => `<th class="${c[2] || ''}">${c[0]}</th>`).join('')}</tr></thead><tbody>${rows.length ? rows.join('') : emptyRow(cols.length, 'No records for this month.')}</tbody>${foot}</table></div></div>`;
  const card = (l, v, sub, tone = '') => `<div class="stat ${tone}"><div class="l">${l}</div><div class="v">${v}</div><div class="s">${sub || '&nbsp;'}</div></div>`;
  const root = setPage(`${head(`Monthly Report — ${MONFULL[+mm - 1]} ${yy}`, 'Everything that happened in your business this month, from your saved records', `${monthPicker('mp', month)}<a class="btn sec" href="/api/report/excel?month=${month}">⬇ Excel</a><button class="btn" id="pdf">🖨 PDF / Print</button>`)}${demoBanner()}
  <div class="section-title" style="margin-top:0">Complaints</div>
  <div class="grid g5">${card('Received', s.received, 'registered this month')}${card('Completed', s.completed, 'finished this month', 't-ok')}${card('Still pending', s.pending, 'received this month, not finished', 't-warn')}${card('In warranty', s.inWarranty, '')}${card('Out of warranty', s.outWarranty, '')}</div>
  <div class="section-title">Billed — work done this month (not the same as money received)</div>
  <div class="grid g6">${card('Spare parts', inr(s.parts))}${card('Labour', inr(s.labour))}${card('Additional charges', inr(s.additional))}${card('Discount given', '−' + inr(s.discount))}${card('Service charges', inr(s.serviceCharges), 'labour + additional − discount')}${card('Total billed', inr(s.billed), 'parts + service charges', 't-info')}</div>
  <div class="section-title">Money</div>
  <div class="grid g3">${card('Actually collected', inr(s.collected), 'payments received this month', 't-ok')}${card('Still unpaid', inr(s.outstanding), 'on jobs worked this month', 't-bad')}${card('Total expenses', inr(s.expenses), 'recorded this month', 't-warn')}</div>
  <div class="grid g2" style="margin-top:14px">
    <div class="card" style="border-left:4px solid var(--ok)"><div class="small muted">NET CASH SURPLUS</div><div style="font-size:28px;font-weight:700" class="${lcls(s.netCash)}">${inr(s.netCash)}</div><div class="hint">Money collected − all expenses. Unpaid bills are <b>not</b> counted.</div></div>
    <div class="card" style="border-left:4px solid var(--info)"><div class="small muted">SERVICE PROFIT (on billed work)</div><div style="font-size:28px;font-weight:700" class="${lcls(s.serviceProfit)}">${inr(s.serviceProfit)}</div><div class="hint">Billed ${inr(s.billed)} − parts cost ${inr(s.partsCost)} − running expenses ${inr(s.operatingExpenses)}. (Parts-purchase expenses are left out here because parts cost is already counted.)</div></div></div>
  <div class="section-title">Details</div>
  ${t('Complaint-wise earnings (work done this month)', [['Complaint'], ['Customer'], ['Appliance'], ['Parts', 'num'], ['Service', 'num'], ['Billed', 'num'], ['Collected', 'num'], ['Balance now', 'num']], r.complaintWise.map(x => `<tr class="click" data-open="${x.id}"><td data-l="Complaint"><b>${esc(x.complaint_no)}</b><div class="small muted">${fdate(x.reg_date)} · ${x.warranty === 'in' ? 'In warranty' : x.warranty === 'out' ? 'Out of warranty' : ''}</div></td><td data-l="Customer">${esc(x.customer_name)}</td><td data-l="Appliance">${esc(x.category)}</td><td class="num" data-l="Parts">${inr(x.parts)}</td><td class="num" data-l="Service">${inr(x.service)}</td><td class="num b" data-l="Billed">${inr(x.billed)}</td><td class="num" data-l="Collected">${inr(x.collected)}</td><td class="num ${x.balance > 0 ? 'bad' : ''}" data-l="Balance">${inr(x.balance)}</td></tr>`),
    r.complaintWise.length ? `<tfoot><tr><td colspan="3">Total</td><td class="num">${inr(r.complaintWise.reduce((a, x) => a + x.parts, 0))}</td><td class="num">${inr(r.complaintWise.reduce((a, x) => a + x.service, 0))}</td><td class="num">${inr(s.billed)}</td><td class="num">${inr(r.complaintWise.reduce((a, x) => a + x.collected, 0))}</td><td></td></tr></tfoot>` : '')}
  <div class="grid g2" style="margin-top:16px;align-items:start">
  ${t('Appliance-wise service breakdown', [['Appliance'], ['Jobs', 'num'], ['Parts', 'num'], ['Service', 'num'], ['Billed', 'num']], r.applianceWise.map(x => `<tr><td data-l="Appliance">${esc(x.category)}</td><td class="num" data-l="Jobs">${x.jobs}</td><td class="num" data-l="Parts">${inr(x.parts)}</td><td class="num" data-l="Service">${inr(x.service)}</td><td class="num b" data-l="Billed">${inr(x.billed)}</td></tr>`))}
  ${t('Payment-wise (money received)', [['Method'], ['Payments', 'num'], ['Amount', 'num']], r.paymentWise.map(x => `<tr><td data-l="Method">${esc(x.method)}</td><td class="num" data-l="Payments">${x.n}</td><td class="num b" data-l="Amount">${inr(x.amount)}</td></tr>`))}
  ${t('Date-wise collection', [['Date'], ['Payments', 'num'], ['Collected', 'num']], r.dateWise.map(x => `<tr><td data-l="Date">${fdate(x.date)}</td><td class="num" data-l="Payments">${x.n}</td><td class="num b" data-l="Collected">${inr(x.amount)}</td></tr>`))}
  ${t('Technician-wise work', [['Technician'], ['Received', 'num'], ['Completed', 'num'], ['Billed', 'num']], r.technicianWise.map(x => `<tr><td data-l="Technician">${esc(x.technician)}</td><td class="num" data-l="Received">${x.received}</td><td class="num" data-l="Completed">${x.completed}</td><td class="num b" data-l="Billed">${inr(x.billed)}</td></tr>`))}
  ${t('Expenses by category', [['Category'], ['Entries', 'num'], ['Amount', 'num']], r.expenseWise.map(x => `<tr><td data-l="Category">${esc(x.category)}</td><td class="num" data-l="Entries">${x.n}</td><td class="num b" data-l="Amount">${inr(x.amount)}</td></tr>`))}
  </div>
  <div style="margin-top:16px">${t('All parts used this month', [['Date'], ['Part'], ['Qty', 'num'], ['Price', 'num'], ['Amount', 'num'], ['Complaint']], r.partsUsed.map(x => `<tr><td data-l="Date">${fdate(x.work_date)}</td><td data-l="Part">${esc(x.name)}</td><td class="num" data-l="Qty">${x.qty}</td><td class="num" data-l="Price">${inr(x.price)}</td><td class="num" data-l="Amount">${inr(x.amount)}</td><td data-l="Complaint">${esc(x.complaint_no)} <span class="small muted">${esc(x.customer_name)}</span></td></tr>`))}</div>`, seq);
  if (!root) return;
  $('#mp-m').onchange = $('#mp-y').onchange = () => go('#/reports?month=' + getMonth('mp'));
  $('#pdf').onclick = () => { toast('In the print window choose “Save as PDF”'); setTimeout(() => window.print(), 400); };
  root.addEventListener('click', e => { const x = e.target.closest('[data-open]'); if (x) go('#/complaint/' + x.dataset.open); });
}

/* ---------- PRICE LIST ---------- */
const SRC = { official: 'Officially verified', market: 'Local market estimate', admin: 'Admin entered' };
async function pagePrices(seq, arg, params) {
  const tab = params.tab || 'part'; await loadMeta();
  const rows = META.priceList.filter(p => p.kind === tab);
  const root = setPage(`${head('Price List', 'Reference prices for parts and services — every price can be edited', '<button class="btn acc" id="addp">+ Add Price</button>')}
  <div class="warnbox" style="margin-bottom:14px">⚠️ These are <b>indicative reference prices</b>, not confirmed official TTK Prestige tariffs. Each row is labelled <span class="badge b-official">Officially verified</span> <span class="badge b-market">Local market estimate</span> or <span class="badge b-admin">Admin entered</span>. Nothing is treated as official until <b>you</b> mark it so after checking with TTK Prestige.</div>
  <div class="card"><div class="tabs"><button data-t="part" class="${tab === 'part' ? 'on' : ''}">Spare Parts</button><button data-t="service" class="${tab === 'service' ? 'on' : ''}">Services / Labour</button></div>
  <div class="tw"><table class="rt"><thead><tr><th>Name</th><th>Applies to</th><th class="num">Min ₹</th><th class="num">Max ₹</th><th>Price type</th><th>Note</th><th></th></tr></thead><tbody>${rows.map(p => `<tr><td data-l="Name"><b>${esc(p.name)}</b></td><td data-l="Applies to">${p.warranty === 'in' ? '<span class="badge b-in">In Warranty</span>' : '<span class="badge b-out">Out of Warranty</span>'}</td><td class="num" data-l="Min">${inr(p.min_price)}</td><td class="num" data-l="Max">${inr(p.max_price)}</td><td data-l="Type"><span class="badge b-${p.source}">${SRC[p.source]}</span></td><td class="small muted" data-l="Note">${esc(p.note)}</td><td class="nowrap"><button class="btn sm sec" data-e="${p.id}">Edit</button> <button class="btn sm danger" data-d="${p.id}">Delete</button></td></tr>`).join('') || emptyRow(7, 'Nothing here yet.')}</tbody></table></div></div>
  <div class="card"><h3>About in-warranty charges</h3><p class="muted" style="margin:6px 0 0">Manufacturing-defect repairs covered under warranty: covered parts ₹0 and covered technician labour ₹0 (use the “Warranty covered” button when adding repair work). Consumable spares can be chargeable at MRP as per the warranty policy — enter those prices yourself on the repair.</p></div>`, seq);
  if (!root) return;
  $$('.tabs button', root).forEach(b => b.onclick = () => go('#/prices?tab=' + b.dataset.t));
  const edit = (p) => {
    p = p || { kind: tab, warranty: tab === 'part' ? 'in' : 'out', source: 'admin', min_price: '', max_price: '' };
    modal(p.id ? 'Edit price' : 'Add price', `<div class="f"><label>Name</label><input id="pl-name" value="${esc(p.name)}"></div>
     <div class="row r2"><div class="f"><label>Type</label><select id="pl-kind"><option value="part" ${p.kind === 'part' ? 'selected' : ''}>Spare part</option><option value="service" ${p.kind === 'service' ? 'selected' : ''}>Service / labour</option></select></div><div class="f"><label>Applies to</label><select id="pl-w"><option value="in" ${p.warranty === 'in' ? 'selected' : ''}>In Warranty</option><option value="out" ${p.warranty === 'out' ? 'selected' : ''}>Out of Warranty</option></select></div></div>
     <div class="row r2"><div class="f"><label>Minimum ₹</label><input id="pl-min" type="number" step="any" value="${p.min_price}"></div><div class="f"><label>Maximum ₹</label><input id="pl-max" type="number" step="any" value="${p.max_price}"></div></div>
     <div class="f"><label>Price type</label><select id="pl-src">${Object.entries(SRC).map(([k, v]) => `<option value="${k}" ${p.source === k ? 'selected' : ''}>${v}</option>`).join('')}</select><div class="hint">Choose “Officially verified” only after confirming with TTK Prestige.</div></div>
     <div class="f"><label>Note</label><input id="pl-note" value="${esc(p.note)}"></div>`, {
      buttons: [{ text: 'Cancel', cls: 'sec', onClick: m => m.close() }, {
        text: 'Save', onClick: async m => {
          const d = { kind: m.q('#pl-kind').value, name: m.q('#pl-name').value, warranty: m.q('#pl-w').value, min_price: m.q('#pl-min').value, max_price: m.q('#pl-max').value, source: m.q('#pl-src').value, note: m.q('#pl-note').value };
          if (p.id) await put('/api/prices/' + p.id, d); else await post('/api/prices', d); m.close(); toast('Saved', 'ok'); route();
        }
      }]
    });
  };
  $('#addp').onclick = () => edit();
  root.addEventListener('click', async e => {
    const ed = e.target.closest('[data-e]'), d = e.target.closest('[data-d]');
    if (ed) edit(rows.find(p => p.id == ed.dataset.e));
    if (d && await confirmBox('Delete this price entry?')) { await del('/api/prices/' + d.dataset.d); route(); }
  });
}

/* ---------- SETTINGS ---------- */
async function pageSettings(seq) {
  await loadMeta(); const S = META.settings;
  const groups = {}; META.categories.forEach(c => (groups[c.group_name] = groups[c.group_name] || []).push(c));
  const root = setPage(`${head('Settings', 'Business details, appliance types, technicians, security and backup')}
  <div class="grid g2" style="align-items:start">
  <div class="card"><h3 style="margin-bottom:10px">Business details <span class="muted small">(shown on receipts)</span></h3>
    <div class="f"><label>Business name</label><input id="s-name" value="${esc(S.biz_name)}"></div><div class="f"><label>Tagline</label><input id="s-tag" value="${esc(S.biz_tagline)}"></div>
    <div class="row r2"><div class="f"><label>Phone</label><input id="s-phone" value="${esc(S.biz_phone)}"></div><div class="f"><label>Address</label><input id="s-addr" value="${esc(S.biz_address)}"></div></div><button class="btn" id="s-save">Save</button></div>
  <div class="card"><h3 style="margin-bottom:10px">Technicians</h3>
    ${META.technicians.map(t => `<div class="actions" style="margin-bottom:6px;justify-content:space-between"><span>${esc(t.name)} ${t.mobile ? `<span class="muted small">${esc(t.mobile)}</span>` : ''} ${t.active ? '' : '<span class="badge b-unknown">inactive</span>'}</span><button class="btn sm sec" data-tech="${t.id}">${t.active ? 'Deactivate' : 'Activate'}</button></div>`).join('') || '<div class="muted">No technicians added yet.</div>'}
    <div class="actions" style="margin-top:10px"><input id="t-name" placeholder="Technician name" style="flex:1"><button class="btn" id="t-add">Add</button></div></div>
  <div class="card"><h3 style="margin-bottom:10px">Security</h3><div class="f"><label>Current password</label><input id="pw0" type="password"></div><div class="f"><label>New password <span class="opt">(min 6 characters)</span></label><input id="pw1" type="password"></div><button class="btn" id="pw-save">Change Password</button></div>
  <div class="card"><h3 style="margin-bottom:10px">Backup & Export</h3><p class="muted" style="margin-top:0">Download a backup regularly and keep it safe (e.g. on Google Drive or a pen drive).</p>
    <div class="actions"><a class="btn" href="/api/backup">⬇ Full backup (JSON file)</a><a class="btn sec" href="/api/export/all">⬇ Export all data to Excel</a></div></div>
  <div class="card"><h3 style="margin-bottom:10px">Demo data</h3><p class="muted" style="margin-top:0">${META.demoCount ? `${META.demoCount} sample complaints (marked DEMO) are in the system for practice.` : 'No demo data in the system.'}</p>
    <div class="actions">${META.demoCount ? `<label style="display:flex;gap:8px;align-items:center;margin:0"><input type="checkbox" id="s-demo" style="width:auto" ${S.show_demo ? 'checked' : ''}> Show demo data</label><button class="btn danger" id="demo-del">Delete all demo data</button>` : '<button class="btn sec" id="demo-load">Load demo data again</button>'}</div></div>
  </div>
  <div class="card" style="margin-top:16px"><div class="card-h"><h3>Appliance types & services</h3><button class="btn sm" id="c-add">+ Add new</button></div>
    ${Object.entries(groups).map(([g, l]) => `<div class="section-title" style="margin:12px 0 6px">${esc(g)}</div><div class="chips">${l.map(c => `<span class="chip" style="${c.active ? '' : 'opacity:.5;text-decoration:line-through'}">${esc(c.name)} <a href="#" data-cd="${c.id}" data-on="${c.active}" title="${c.active ? 'Remove' : 'Restore'}">${c.active ? '×' : '↺'}</a></span>`).join('')}</div>`).join('')}
    <div class="hint">Removing a type that already has complaints only hides it from the form; old records are kept.</div></div>`, seq);
  if (!root) return;
  const refresh = async () => { await loadMeta(); route(); };
  $('#s-save').onclick = async () => { await put('/api/settings', { biz_name: $('#s-name').value, biz_tagline: $('#s-tag').value, biz_phone: $('#s-phone').value, biz_address: $('#s-addr').value }); $('#bizName').textContent = $('#s-name').value; toast('Saved', 'ok'); refresh(); };
  $('#t-add').onclick = async () => { if (!$('#t-name').value.trim()) return; await post('/api/technicians', { name: $('#t-name').value }); refresh(); };
  $$('[data-tech]', root).forEach(b => b.onclick = async () => { const t = META.technicians.find(x => x.id == b.dataset.tech); await put('/api/technicians/' + t.id, { name: t.name, mobile: t.mobile, active: !t.active }); refresh(); });
  $('#pw-save').onclick = async () => { try { await post('/api/change-password', { current: $('#pw0').value, next: $('#pw1').value }); toast('Password changed', 'ok'); $('#pw0').value = $('#pw1').value = ''; } catch (e) { fail(e); } };
  $('#c-add').onclick = () => { const g = [...new Set(META.categories.map(x => x.group_name))]; modal('Add appliance type / service', `<div class="f"><label>Name</label><input id="nc-name"></div><div class="f"><label>Group</label><input id="nc-group" list="gg" value="Other"><datalist id="gg">${g.map(x => `<option>${esc(x)}</option>`).join('')}</datalist></div>`, { buttons: [{ text: 'Cancel', cls: 'sec', onClick: m => m.close() }, { text: 'Add', onClick: async m => { if (!m.q('#nc-name').value.trim()) return; await post('/api/categories', { name: m.q('#nc-name').value, group_name: m.q('#nc-group').value }); m.close(); refresh(); } }] }); };
  root.addEventListener('click', async e => {
    const a = e.target.closest('[data-cd]'); if (!a) return; e.preventDefault();
    if (a.dataset.on === '1') await del('/api/categories/' + a.dataset.cd); else await post(`/api/categories/${a.dataset.cd}/restore`); refresh();
  });
  const dd = $('#demo-del'); if (dd) dd.onclick = async () => { if (await confirmBox('Delete <b>all demo complaints, payments and expenses</b>? Your real records are not touched.', 'Yes, delete demo data')) { await post('/api/demo/delete', { confirm: true }); toast('Demo data deleted', 'ok'); refresh(); } };
  const ds = $('#s-demo'); if (ds) ds.onchange = async () => { await put('/api/settings', { show_demo: ds.checked }); toast(ds.checked ? 'Demo data shown' : 'Demo data hidden', 'ok'); refresh(); };
  const dl = $('#demo-load'); if (dl) dl.onclick = async () => { await post('/api/demo/load'); refresh(); };
}

/* ---------- login / boot ---------- */
function showLogin() {
  ME = null; $('#app').classList.add('hidden'); $('#login').classList.remove('hidden'); $('#lp').value = ''; setTimeout(() => ($('#lu').value ? $('#lp') : $('#lu')).focus(), 50);
}
async function startApp(me) {
  ME = me; await loadMeta();
  $('#login').classList.add('hidden'); $('#app').classList.remove('hidden');
  $('#bizName').textContent = META.settings.biz_name; $('#who').textContent = 'Logged in as ' + me.username;
  if (me.mustChange) forcePasswordChange();
  if (!location.hash) location.hash = '#/dashboard'; else route();
}
function forcePasswordChange() {
  modal('Set a new password', `<div class="warnbox" style="margin-bottom:12px">You are using the default password. Please choose your own password to keep customer data safe.</div>
   <div class="f"><label>Current password</label><input id="fp0" type="password" value="admin123"></div><div class="f"><label>New password <span class="opt">(min 6 characters)</span></label><input id="fp1" type="password"></div>`, {
    locked: true, buttons: [{ text: 'Change Password', cls: 'acc', onClick: async m => { await post('/api/change-password', { current: m.q('#fp0').value, next: m.q('#fp1').value }); m.close(); toast('Password changed. Welcome!', 'ok'); } }]
  });
}
$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault(); const err = $('#lerr'); err.classList.add('hidden');
  try { await post('/api/login', { username: $('#lu').value, password: $('#lp').value }); startApp(await get('/api/me')); } catch (er) { err.textContent = er.message; err.classList.remove('hidden'); }
});
$('#forgot').addEventListener('click', e => {
  e.preventDefault(); let step = 1;
  modal('Forgot password', `<div id="fg1" class="muted">A 6-digit OTP will be sent by SMS to the owner's registered mobile number.</div>
    <div id="fg2" class="hidden"><div class="muted small" id="fgmsg" style="margin-bottom:10px"></div>
    <div class="f"><label>OTP</label><input id="fo" inputmode="numeric" maxlength="6" autocomplete="one-time-code"></div>
    <div class="f"><label>New password <span class="opt">(min 6 characters)</span></label><input id="fn" type="password" autocomplete="new-password"></div></div>`, {
    buttons: [{ text: 'Send OTP', cls: 'acc', onClick: async m => {
      const btn = m.el.querySelector('.modal-f button');
      if (step === 1) {
        const r = await post('/api/forgot/request');
        $('#fg1', m.el).classList.add('hidden'); $('#fg2', m.el).classList.remove('hidden');
        $('#fgmsg', m.el).textContent = r.sent ? `OTP sent to ${r.phone}. It is valid for 10 minutes.` : 'SMS could not be sent. Check the SMS setup on the server (see DEPLOY.md).';
        btn.textContent = 'Change Password'; step = 2;
      } else {
        await post('/api/forgot/reset', { otp: m.q('#fo').value.trim(), password: m.q('#fn').value });
        m.close(); toast('Password changed. Please login.', 'ok');
      }
    } }]
  });
});
$('#logout').onclick = async () => { await post('/api/logout'); location.hash = ''; showLogin(); };
$('#nav').addEventListener('click', e => { if (e.target.closest('a[href="#/complaints"]')) CF = {}; });
$('#burger').onclick = () => $('#side').classList.toggle('open');
window.addEventListener('hashchange', route);
(async () => {
  try { const me = await get('/api/me'); if (me.loggedIn) startApp(me); else showLogin(); } catch { showLogin(); }
})();
