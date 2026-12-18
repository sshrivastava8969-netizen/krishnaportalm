'use strict';
const express = require('express');
const crypto = require('crypto');
const path = require('path');
const ExcelJS = require('exceljs');
const D = require('./db');
const { db, getSetting, today } = D;
const setSetting = D.setSetting, tx = D.tx;

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));
// static files first (no database needed)
app.use(express.static(path.join(__dirname, '..', 'public'), { index: 'index.html', maxAge: 0 }));
// open this in the browser to see whether the database is connected:  /api/health
app.use(async (req, res, next) => {
  try { await D.ready(); await D.loadSettings(); next(); } catch (e) { next(e); }
});
app.get('/api/health', (req, res) => res.json({ ok: true, database: D.MODE }));

const STATUSES = ['New Complaint', 'Pending', 'Under Inspection', 'Waiting for Spare Parts', 'In Progress', 'Completed', 'Delivered', 'Cancelled'];
const DONE = ['Completed', 'Delivered'];
const CLOSED = ['Completed', 'Delivered', 'Cancelled'];
const METHODS = ['Cash', 'UPI', 'Bank Transfer', 'Card', 'Other'];
const EXP_CATS = ['Spare Parts Purchase', 'Transportation', 'Technician Payments', 'Shop Expenses', 'Other Expenses'];

// ---------- small helpers ----------
const str = v => (v === undefined || v === null) ? '' : String(v).trim();
const num = v => { const n = parseFloat(v); return Number.isFinite(n) ? n : 0; };
const money = v => Math.round((num(v) + Number.EPSILON) * 100) / 100;
const digits = v => str(v).replace(/\D/g, '');
const isDate = v => /^\d{4}-\d{2}-\d{2}$/.test(v);
const showDemo = () => getSetting('show_demo', '1') === '1';
const dm = a => showDemo() ? '' : ` AND ${a}.is_demo=0`;
const bad = (res, msg, code = 400, extra = {}) => res.status(code).json({ error: msg, ...extra });
const PAY_SQL = `CASE WHEN billed<=0 THEN 'nocharge' WHEN paid>=billed THEN 'paid' WHEN paid>0 THEN 'partial' ELSE 'unpaid' END`;
function monthRange(m) {
  if (!/^\d{4}-\d{2}$/.test(m)) m = today().slice(0, 7);
  const [y, mo] = m.split('-').map(Number);
  const next = mo === 12 ? `${y + 1}-01-01` : `${y}-${String(mo + 1).padStart(2, '0')}-01`;
  return { month: m, from: `${m}-01`, to: next };
}
const wrap = fn => (req, res, next) => { try { const r = fn(req, res, next); if (r && r.catch) r.catch(next); } catch (e) { next(e); } };

// ---------- auth ----------
const SESSION_DAYS = 14;
function clientIp(req) { return String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown'; }
function cookie(req, name) {
  const m = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(name + '='));
  return m ? decodeURIComponent(m.slice(name.length + 1)) : null;
}
async function auth(req, res, next) {
  try {
  const tok = cookie(req, 'ke_session');
  if (tok) {
    const s = (await db.prepare('SELECT s.*, u.username FROM sessions s JOIN users u ON u.id=s.user_id WHERE token=?').get(tok));
    if (s && s.expires > Date.now()) { req.user = { id: s.user_id, username: s.username }; return next(); }
  }
  if (req.path.startsWith('/api/')) return bad(res, 'Please login', 401);
  return res.redirect('/');
  } catch (e) { next(e); }
}
app.post('/api/login', wrap(async (req, res) => {
  const ip = clientIp(req);
  let attempts = {}; try { attempts = JSON.parse(getSetting('login_attempts') || '{}') || {}; } catch { }
  for (const k of Object.keys(attempts)) if ((attempts[k].until || 0) < Date.now() && !attempts[k].n) delete attempts[k];
  const a = attempts[ip] || { n: 0, until: 0 };
  if (a.until > Date.now()) return bad(res, 'Too many wrong attempts. Try again in a few minutes.', 429);
  const u = (await db.prepare('SELECT * FROM users WHERE username=?').get(str(req.body.username).toLowerCase()));
  const ok = u && crypto.timingSafeEqual(Buffer.from(D.hashPassword(str(req.body.password), u.salt).hash), Buffer.from(u.hash));
  if (!ok) {
    a.n++; if (a.n >= 8) { a.until = Date.now() + 5 * 60000; a.n = 0; }
    attempts[ip] = a; await setSetting('login_attempts', JSON.stringify(attempts));
    return bad(res, 'Wrong username or password', 401);
  }
  if (attempts[ip]) { delete attempts[ip]; await setSetting('login_attempts', JSON.stringify(attempts)); }
  const tok = crypto.randomBytes(32).toString('hex');
  (await db.prepare('DELETE FROM sessions WHERE expires<?').run(Date.now()));
  (await db.prepare('INSERT INTO sessions(token,user_id,expires) VALUES(?,?,?)').run(tok, u.id, Date.now() + SESSION_DAYS * 864e5));
  const secure = (req.secure || req.headers['x-forwarded-proto'] === 'https') ? '; Secure' : '';
  res.setHeader('Set-Cookie', `ke_session=${tok}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_DAYS * 86400}${secure}`);
  res.json({ ok: true });
}));
app.post('/api/logout', wrap(async (req, res) => {
  const tok = cookie(req, 'ke_session');
  if (tok) await db.prepare('DELETE FROM sessions WHERE token=?').run(tok);
  res.setHeader('Set-Cookie', 'ke_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0');
  res.json({ ok: true });
}));
app.get('/api/me', wrap(async (req, res) => {
  const tok = cookie(req, 'ke_session');
  const s = tok && (await db.prepare('SELECT s.*, u.username FROM sessions s JOIN users u ON u.id=s.user_id WHERE token=?').get(tok));
  if (!s || s.expires < Date.now()) return res.json({ loggedIn: false, biz_name: getSetting('biz_name', 'Krishna Enterprise') });
  res.json({ loggedIn: true, username: s.username, mustChange: getSetting('must_change_pw') === '1', biz_name: getSetting('biz_name') });
}));

// ---------- forgot password: OTP by SMS to the owner's mobile ----------
const OTP_PHONE = (process.env.OTP_PHONE || '9343071435').replace(/\D/g, '');
const sha = x => crypto.createHash('sha256').update(x).digest('hex');
async function sendSms(phone, otp) {
  const key = process.env.FAST2SMS_KEY;
  if (!key) { console.log(`[OTP] FAST2SMS_KEY not set, SMS not sent. OTP for ${phone}: ${otp}`); return false; }
  try {
    const r = await fetch('https://www.fast2sms.com/dev/bulkV2', { method: 'POST', headers: { authorization: key, 'content-type': 'application/json' }, body: JSON.stringify({ route: 'otp', variables_values: otp, numbers: phone }) });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || j.return === false) { console.log('[OTP] SMS failed:', JSON.stringify(j)); return false; }
    return true;
  } catch (e) { console.log('[OTP] SMS error:', e.message); return false; }
}
app.post('/api/forgot/request', wrap(async (req, res) => {
  const now = Date.now();
  let otpHits = []; try { otpHits = JSON.parse(getSetting('otp_hits') || '[]') || []; } catch { }
  while (otpHits.length && otpHits[0] < now - 3600e3) otpHits.shift();
  if (otpHits.length && now - otpHits[otpHits.length - 1] < 60e3) return bad(res, 'Please wait one minute before asking for another OTP.', 429);
  if (otpHits.length >= 5) return bad(res, 'Too many OTP requests. Try again after an hour.', 429);
  otpHits.push(now); await setSetting('otp_hits', JSON.stringify(otpHits));
  const otp = String(crypto.randomInt(100000, 1000000)), salt = crypto.randomBytes(8).toString('hex');
  (await setSetting('otp_state', JSON.stringify({ salt, hash: sha(otp + salt), exp: now + 10 * 60e3, tries: 0 })));
  const sent = await sendSms(OTP_PHONE, otp);
  res.json({ ok: true, sent, phone: OTP_PHONE.slice(0, 2) + '******' + OTP_PHONE.slice(-2) });
}));
app.post('/api/forgot/reset', wrap(async (req, res) => {
  let st = null; try { st = JSON.parse(getSetting('otp_state') || 'null'); } catch { }
  if (!st || st.exp < Date.now()) return bad(res, 'OTP expired. Please request a new OTP.');
  if (st.tries >= 5) { (await setSetting('otp_state', '')); return bad(res, 'Too many wrong attempts. Please request a new OTP.'); }
  const given = sha(str(req.body.otp) + st.salt);
  if (!crypto.timingSafeEqual(Buffer.from(given), Buffer.from(st.hash))) { st.tries++; (await setSetting('otp_state', JSON.stringify(st))); return bad(res, 'Wrong OTP'); }
  const pw = str(req.body.password);
  if (pw.length < 6) return bad(res, 'New password must be at least 6 characters');
  const u = (await db.prepare('SELECT id FROM users ORDER BY id LIMIT 1').get());
  const { salt, hash } = D.hashPassword(pw);
  (await db.prepare('UPDATE users SET salt=?,hash=? WHERE id=?').run(salt, hash, u.id));
  (await db.prepare('DELETE FROM sessions').run());
  (await setSetting('otp_state', '')); (await setSetting('must_change_pw', '0'));
  res.json({ ok: true });
}));

// static files (login page is public; everything under /api and receipts needs login)
app.get('/vendor/chart.js', (req, res) => res.sendFile(path.join(__dirname, '..', 'node_modules/chart.js/dist/chart.umd.min.js'),
  err => { if (err && !res.headersSent) res.redirect('https://cdn.jsdelivr.net/npm/chart.js@4.4.7/dist/chart.umd.min.js'); }));
app.use(auth);

app.post('/api/change-password', wrap(async (req, res) => {
  const { current, next } = req.body;
  const u = (await db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id));
  if (D.hashPassword(str(current), u.salt).hash !== u.hash) return bad(res, 'Current password is wrong');
  if (str(next).length < 6) return bad(res, 'New password must be at least 6 characters');
  const { salt, hash } = D.hashPassword(str(next));
  (await db.prepare('UPDATE users SET salt=?,hash=? WHERE id=?').run(salt, hash, u.id));
  (await setSetting('must_change_pw', '0'));
  res.json({ ok: true });
}));

// ---------- meta / settings ----------
app.get('/api/meta', wrap(async (req, res) => {
  res.json({
    statuses: STATUSES, methods: METHODS, expenseCategories: EXP_CATS,
    categories: (await db.prepare('SELECT * FROM categories ORDER BY group_name, name').all()),
    technicians: (await db.prepare('SELECT * FROM technicians ORDER BY active DESC, name').all()),
    priceList: (await db.prepare('SELECT * FROM price_list ORDER BY kind, name').all()),
    settings: { biz_name: getSetting('biz_name'), biz_tagline: getSetting('biz_tagline'), biz_phone: getSetting('biz_phone'), biz_address: getSetting('biz_address'), show_demo: showDemo() },
    demoCount: (await db.prepare('SELECT COUNT(*) n FROM complaints WHERE is_demo=1').get()).n,
    today: today()
  });
}));
app.put('/api/settings', wrap(async (req, res) => {
  for (const k of ['biz_name', 'biz_tagline', 'biz_phone', 'biz_address']) if (k in req.body) (await setSetting(k, str(req.body[k])));
  if ('show_demo' in req.body) (await setSetting('show_demo', req.body.show_demo ? '1' : '0'));
  res.json({ ok: true });
}));
app.post('/api/demo/delete', wrap(async (req, res) => {
  if (!req.body.confirm) return bad(res, 'Confirmation required');
  (await D.deleteDemo()); res.json({ ok: true });
}));
app.post('/api/demo/load', wrap(async (req, res) => { (await setSetting('demo_seeded', '0')); (await D.seedDemo()); (await setSetting('show_demo', '1')); res.json({ ok: true }); }));

app.post('/api/categories', wrap(async (req, res) => {
  const name = str(req.body.name); if (!name) return bad(res, 'Name required');
  const r = (await db.prepare('INSERT OR IGNORE INTO categories(group_name,name,active) VALUES(?,?,1)').run(str(req.body.group_name) || 'Other', name));
  if (!r.changes) (await db.prepare('UPDATE categories SET active=1 WHERE name=?').run(name));
  res.json({ ok: true });
}));
app.delete('/api/categories/:id', wrap(async (req, res) => {
  const c = (await db.prepare('SELECT * FROM categories WHERE id=?').get(req.params.id));
  if (!c) return bad(res, 'Not found', 404);
  const used = (await db.prepare('SELECT COUNT(*) n FROM complaints WHERE category=?').get(c.name)).n;
  if (used) { (await db.prepare('UPDATE categories SET active=0 WHERE id=?').run(c.id)); return res.json({ hidden: true }); }
  (await db.prepare('DELETE FROM categories WHERE id=?').run(c.id)); res.json({ deleted: true });
}));
app.post('/api/categories/:id/restore', wrap(async (req, res) => { (await db.prepare('UPDATE categories SET active=1 WHERE id=?').run(req.params.id)); res.json({ ok: true }); }));

app.post('/api/technicians', wrap(async (req, res) => {
  if (!str(req.body.name)) return bad(res, 'Name required');
  (await db.prepare('INSERT INTO technicians(name,mobile) VALUES(?,?)').run(str(req.body.name), str(req.body.mobile))); res.json({ ok: true });
}));
app.put('/api/technicians/:id', wrap(async (req, res) => {
  (await db.prepare('UPDATE technicians SET name=?, mobile=?, active=? WHERE id=?').run(str(req.body.name), str(req.body.mobile), req.body.active ? 1 : 0, req.params.id)); res.json({ ok: true });
}));

// ---------- price list ----------
function priceBody(b) {
  return [b.kind === 'part' ? 'part' : 'service', str(b.name), b.warranty === 'in' ? 'in' : 'out', money(b.min_price), money(b.max_price) || money(b.min_price),
    ['official', 'market', 'admin'].includes(b.source) ? b.source : 'admin', str(b.note)];
}
app.post('/api/prices', wrap(async (req, res) => {
  const v = priceBody(req.body); if (!v[1]) return bad(res, 'Name required');
  (await db.prepare('INSERT INTO price_list(kind,name,warranty,min_price,max_price,source,note) VALUES(?,?,?,?,?,?,?)').run(...v)); res.json({ ok: true });
}));
app.put('/api/prices/:id', wrap(async (req, res) => {
  const v = priceBody(req.body); if (!v[1]) return bad(res, 'Name required');
  (await db.prepare('UPDATE price_list SET kind=?,name=?,warranty=?,min_price=?,max_price=?,source=?,note=? WHERE id=?').run(...v, req.params.id)); res.json({ ok: true });
}));
app.delete('/api/prices/:id', wrap(async (req, res) => { (await db.prepare('DELETE FROM price_list WHERE id=?').run(req.params.id)); res.json({ ok: true }); }));

// ---------- customers ----------
const CUST_SQL = `SELECT cu.*,
  (SELECT COUNT(*) FROM complaints c WHERE c.customer_id=cu.id) complaints,
  COALESCE((SELECT SUM(m.billed) FROM v_money m JOIN complaints c ON c.id=m.complaint_id WHERE c.customer_id=cu.id),0) billed,
  COALESCE((SELECT SUM(m.paid) FROM v_money m JOIN complaints c ON c.id=m.complaint_id WHERE c.customer_id=cu.id),0) paid
  FROM customers cu`;
const custOut = r => ({ ...r, outstanding: Math.max(money(r.billed - r.paid), 0) });
app.get('/api/customers', wrap(async (req, res) => {
  const q = `%${str(req.query.q)}%`;
  const rows = (await db.prepare(`${CUST_SQL} WHERE (cu.name LIKE ? OR cu.mobile LIKE ? OR cu.alt_mobile LIKE ? OR cu.address LIKE ?) ${dm('cu')} ORDER BY cu.name LIMIT 500`).all(q, q, q, q));
  res.json(rows.map(custOut));
}));
app.get('/api/customers/by-mobile/:m', wrap(async (req, res) => {
  const m = digits(req.params.m); if (m.length < 7) return res.json(null);
  const r = (await db.prepare(`${CUST_SQL} WHERE cu.mobile=? ORDER BY cu.id DESC LIMIT 1`).get(m));
  res.json(r ? custOut(r) : null);
}));
app.get('/api/customers/:id', wrap(async (req, res) => {
  const r = (await db.prepare(`${CUST_SQL} WHERE cu.id=?`).get(req.params.id));
  if (!r) return bad(res, 'Not found', 404);
  const history = (await db.prepare(`SELECT * FROM (SELECT c.id,c.complaint_no,c.reg_date,c.category,c.model,c.warranty,c.status,c.description,m.billed,m.paid,${PAY_SQL} pay_status
    FROM complaints c JOIN v_money m ON m.complaint_id=c.id WHERE c.customer_id=?) ORDER BY reg_date DESC, id DESC`).all(req.params.id));
  res.json({ ...custOut(r), history });
}));
app.put('/api/customers/:id', wrap(async (req, res) => {
  const b = req.body; if (!str(b.name)) return bad(res, 'Name required');
  (await db.prepare('UPDATE customers SET name=?,mobile=?,alt_mobile=?,address=? WHERE id=?').run(str(b.name), digits(b.mobile), digits(b.alt_mobile), str(b.address), req.params.id));
  res.json({ ok: true });
}));

// ---------- complaints ----------
const COMPLAINT_SELECT = `SELECT * FROM (
  SELECT c.*, t.name AS technician_name, m.billed, m.paid, MAX(m.billed-m.paid,0) AS balance, ${PAY_SQL} AS pay_status
  FROM complaints c JOIN v_money m ON m.complaint_id=c.id LEFT JOIN technicians t ON t.id=c.technician_id WHERE 1=1 {DM}) x`;
app.get('/api/complaints', wrap(async (req, res) => {
  const q = req.query, where = [], p = [];
  if (str(q.q)) {
    const s = `%${str(q.q)}%`;
    where.push('(customer_name LIKE ? OR mobile LIKE ? OR alt_mobile LIKE ? OR complaint_no LIKE ? OR crm_id LIKE ? OR model LIKE ? OR serial_no LIKE ?)'); p.push(s, s, s, s, s, s, s);
  }
  if (isDate(q.from)) { where.push('reg_date>=?'); p.push(q.from); }
  if (isDate(q.to)) { where.push('reg_date<=?'); p.push(q.to); }
  if (q.warranty) { where.push('warranty=?'); p.push(q.warranty); }
  if (q.status === 'open') where.push(`status NOT IN ('Completed','Delivered','Cancelled')`);
  else if (q.status) { where.push('status=?'); p.push(q.status); }
  if (q.category) { where.push('category=?'); p.push(q.category); }
  if (q.pay) { where.push('pay_status=?'); p.push(q.pay); }
  if (q.technician) { where.push('technician_id=?'); p.push(q.technician); }
  const base = COMPLAINT_SELECT.replace('{DM}', dm('c')) + (where.length ? ' WHERE ' + where.join(' AND ') : '');
  const limit = Math.min(parseInt(q.limit) || 300, 2000), offset = parseInt(q.offset) || 0;
  const total = (await db.prepare(`SELECT COUNT(*) n FROM (${base})`).get(...p)).n;
  const rows = (await db.prepare(`${base} ORDER BY reg_date DESC, id DESC LIMIT ${limit} OFFSET ${offset}`).all(...p));
  res.json({ total, rows });
}));

async function complaintFull(id) {
  const c = (await db.prepare(COMPLAINT_SELECT.replace('{DM}', '') + ' WHERE id=?').get(id));
  if (!c) return null;
  const repairs = (await db.prepare('SELECT v.*, r.work_performed, r.problem, r.description FROM v_repair v JOIN repairs r ON r.id=v.id WHERE v.complaint_id=? ORDER BY v.work_date, v.id').all(id));
  for (const r of repairs) r.parts = await db.prepare('SELECT * FROM parts WHERE repair_id=? ORDER BY id').all(r.id);
  const payments = (await db.prepare('SELECT * FROM payments WHERE complaint_id=? ORDER BY pay_date, id').all(id));
  return { ...c, repairs, payments };
}
app.get('/api/complaints/:id', wrap(async (req, res) => {
  const c = (await complaintFull(req.params.id)); if (!c) return bad(res, 'Complaint not found', 404); res.json(c);
}));

function complaintFields(b) {
  const w = str(b.warranty);
  return {
    crm_id: str(b.crm_id), reg_date: isDate(str(b.reg_date)) ? str(b.reg_date) : today(),
    customer_name: str(b.customer_name), mobile: digits(b.mobile), alt_mobile: digits(b.alt_mobile), address: str(b.address),
    category: str(b.category), model: str(b.model), serial_no: str(b.serial_no), purchase_date: isDate(str(b.purchase_date)) ? str(b.purchase_date) : '',
    warranty: ['in', 'out'].includes(w) ? w : 'unknown', description: str(b.description), complaint_type: str(b.complaint_type),
    service_type: str(b.service_type), technician_id: b.technician_id ? parseInt(b.technician_id) : null,
    status: STATUSES.includes(b.status) ? b.status : 'New Complaint', remarks: str(b.remarks),
    manual_amount: (b.manual_amount === '' || b.manual_amount == null || isNaN(Number(b.manual_amount)) || Number(b.manual_amount) < 0) ? null : money(Number(b.manual_amount))
  };
}
function validateComplaint(f, res) {
  if (!f.customer_name) { bad(res, 'Please enter customer name'); return false; }
  if (f.mobile.length < 7 || f.mobile.length > 15) { bad(res, 'Please enter a valid mobile number'); return false; }
  if (f.alt_mobile && (f.alt_mobile.length < 7 || f.alt_mobile.length > 15)) { bad(res, 'Alternate mobile number looks wrong'); return false; }
  return true;
}
async function upsertCustomer(f) {
  let cu = (await db.prepare('SELECT * FROM customers WHERE mobile=? ORDER BY id DESC LIMIT 1').get(f.mobile));
  if (!cu) return (await db.prepare('INSERT INTO customers(name,mobile,alt_mobile,address) VALUES(?,?,?,?)').run(f.customer_name, f.mobile, f.alt_mobile, f.address)).lastInsertRowid;
  if (f.address && f.address !== cu.address) (await db.prepare('UPDATE customers SET address=? WHERE id=?').run(f.address, cu.id));
  if (f.alt_mobile && !cu.alt_mobile) (await db.prepare('UPDATE customers SET alt_mobile=? WHERE id=?').run(f.alt_mobile, cu.id));
  return cu.id;
}
async function nextNo() {
  const y = new Date().getFullYear();
  const r = (await db.prepare('SELECT COALESCE(MAX(seq_no),0) m FROM complaints WHERE seq_year=?').get(y));
  const n = r.m + 1; return { y, n, no: `KE-${y}-${String(n).padStart(4, '0')}` };
}
async function applyStatus(id, status) {
  const c = (await db.prepare('SELECT completed_date FROM complaints WHERE id=?').get(id));
  let cd = c.completed_date;
  if (DONE.includes(status)) cd = cd || today(); else cd = null;
  (await db.prepare("UPDATE complaints SET status=?, completed_date=?, updated_at=datetime('now','+330 minutes') WHERE id=?").run(status, cd, id));
}

app.post('/api/complaints', wrap(async (req, res) => {
  const f = complaintFields(req.body);
  if (!validateComplaint(f, res)) return;
  if (f.crm_id) {
    const d = (await db.prepare('SELECT complaint_no, id FROM complaints WHERE crm_id=?').get(f.crm_id));
    if (d) return bad(res, `Prestige CRM ID ${f.crm_id} is already saved as ${d.complaint_no}`, 409, { duplicate: true, hard: true, id: d.id });
  }
  if (!req.body.force) {
    const d = (await db.prepare(`SELECT complaint_no,id FROM complaints WHERE mobile=? AND reg_date=? AND model=? AND description=? AND status NOT IN ('Cancelled')`).get(f.mobile, f.reg_date, f.model, f.description));
    if (d) return bad(res, `Looks like a duplicate of ${d.complaint_no} (same customer, date and problem).`, 409, { duplicate: true, id: d.id });
  }
  const id = (await tx(async () => {
    const cid = (await upsertCustomer(f)); const n = (await nextNo());
    const cols = Object.keys(f);
    const r = await db.prepare(`INSERT INTO complaints(complaint_no,seq_year,seq_no,customer_id,${cols.join(',')}) VALUES(?,?,?,?,${cols.map(() => '?').join(',')})`)
      .run(n.no, n.y, n.n, cid, ...cols.map(k => f[k]));
    if (DONE.includes(f.status)) (await db.prepare('UPDATE complaints SET completed_date=? WHERE id=?').run(today(), r.lastInsertRowid));
    return r.lastInsertRowid;
  }));
  res.json({ id, complaint_no: (await db.prepare('SELECT complaint_no FROM complaints WHERE id=?').get(id)).complaint_no });
}));
app.put('/api/complaints/:id', wrap(async (req, res) => {
  const old = (await db.prepare('SELECT * FROM complaints WHERE id=?').get(req.params.id)); if (!old) return bad(res, 'Not found', 404);
  const f = complaintFields(req.body);
  if (!validateComplaint(f, res)) return;
  if (f.crm_id) {
    const d = (await db.prepare('SELECT complaint_no FROM complaints WHERE crm_id=? AND id<>?').get(f.crm_id, old.id));
    if (d) return bad(res, `Prestige CRM ID ${f.crm_id} is already used in ${d.complaint_no}`, 409);
  }
  (await tx(async () => {
    const cid = (await upsertCustomer(f));
    const cols = Object.keys(f).filter(k => k !== 'status');
    (await db.prepare(`UPDATE complaints SET customer_id=?, ${cols.map(k => k + '=?').join(',')} WHERE id=?`).run(cid, ...cols.map(k => f[k]), old.id));
    (await applyStatus(old.id, f.status));
  }));
  res.json({ ok: true });
}));
app.patch('/api/complaints/:id/status', wrap(async (req, res) => {
  if (!STATUSES.includes(req.body.status)) return bad(res, 'Invalid status');
  (await applyStatus(req.params.id, req.body.status)); res.json({ ok: true });
}));
app.delete('/api/complaints/:id', wrap(async (req, res) => {
  if (req.query.confirm !== '1') return bad(res, 'Confirmation required');
  await tx(async () => {
    await db.prepare('DELETE FROM parts WHERE repair_id IN (SELECT id FROM repairs WHERE complaint_id=?)').run(req.params.id);
    await db.prepare('DELETE FROM repairs WHERE complaint_id=?').run(req.params.id);
    await db.prepare('DELETE FROM payments WHERE complaint_id=?').run(req.params.id);
    await db.prepare('DELETE FROM complaints WHERE id=?').run(req.params.id);
  });
  res.json({ ok: true });
}));

// ---------- repairs & parts ----------
function repairBody(b) {
  const parts = (Array.isArray(b.parts) ? b.parts : []).map(p => ({ name: str(p.name), qty: num(p.qty) || 1, price: Math.max(money(p.price), 0), cost: Math.max(money(p.cost), 0) })).filter(p => p.name);
  return {
    work_date: isDate(str(b.work_date)) ? str(b.work_date) : today(), work_performed: str(b.work_performed), problem: str(b.problem), description: str(b.description),
    labour: Math.max(money(b.labour), 0), additional: Math.max(money(b.additional), 0), discount: Math.max(money(b.discount), 0), parts
  };
}
async function saveParts(rid, parts) {
  (await db.prepare('DELETE FROM parts WHERE repair_id=?').run(rid));
  for (const p of parts) await db.prepare('INSERT INTO parts(repair_id,name,qty,price,cost) VALUES(?,?,?,?,?)').run(rid, p.name, p.qty, p.price, p.cost);
}
app.post('/api/complaints/:id/repairs', wrap(async (req, res) => {
  if (!(await db.prepare('SELECT 1 FROM complaints WHERE id=?').get(req.params.id))) return bad(res, 'Complaint not found', 404);
  const r = repairBody(req.body);
  if (!r.work_performed && !r.problem && !r.description && !r.parts.length && !r.labour && !r.additional) return bad(res, 'Please enter some work details');
  const id = (await tx(async () => {
    const x = (await db.prepare('INSERT INTO repairs(complaint_id,work_date,work_performed,problem,description,labour,additional,discount) VALUES(?,?,?,?,?,?,?,?)')
      .run(req.params.id, r.work_date, r.work_performed, r.problem, r.description, r.labour, r.additional, r.discount)).lastInsertRowid;
    (await saveParts(x, r.parts)); return x;
  }));
  res.json({ id });
}));
app.put('/api/repairs/:id', wrap(async (req, res) => {
  const r = repairBody(req.body);
  (await tx(async () => {
    await db.prepare('UPDATE repairs SET work_date=?,work_performed=?,problem=?,description=?,labour=?,additional=?,discount=? WHERE id=?')
      .run(r.work_date, r.work_performed, r.problem, r.description, r.labour, r.additional, r.discount, req.params.id);
    (await saveParts(req.params.id, r.parts));
  }));
  res.json({ ok: true });
}));
app.delete('/api/repairs/:id', wrap(async (req, res) => {
  if (req.query.confirm !== '1') return bad(res, 'Confirmation required');
  await tx(async () => {
    await db.prepare('DELETE FROM parts WHERE repair_id=?').run(req.params.id);
    await db.prepare('DELETE FROM repairs WHERE id=?').run(req.params.id);
  });
  res.json({ ok: true });
}));
app.get('/api/repairs', wrap(async (req, res) => {
  const { from, to } = monthRange(str(req.query.month));
  const rows = (await db.prepare(`SELECT v.*, r.work_performed, r.problem, c.complaint_no, c.customer_name, c.mobile, c.category, c.model, c.warranty, c.id AS cid
    FROM v_repair v JOIN repairs r ON r.id=v.id JOIN complaints c ON c.id=v.complaint_id
    WHERE v.work_date>=? AND v.work_date<? ${dm('c')} ORDER BY v.work_date DESC, v.id DESC`).all(from, to));
  for (const r of rows) r.parts = await db.prepare('SELECT name,qty,price FROM parts WHERE repair_id=?').all(r.id);
  res.json(rows);
}));
app.get('/api/parts', wrap(async (req, res) => {
  const { from, to } = monthRange(str(req.query.month));
  res.json((await db.prepare(`SELECT p.name, p.qty, p.price, p.cost, p.qty*p.price AS amount, r.work_date, c.complaint_no, c.id AS cid, c.customer_name, c.category
    FROM parts p JOIN repairs r ON r.id=p.repair_id JOIN complaints c ON c.id=r.complaint_id WHERE r.work_date>=? AND r.work_date<? ${dm('c')} ORDER BY r.work_date DESC, p.id DESC`).all(from, to)));
}));

// ---------- payments ----------
function payBody(b) {
  return { amount: money(b.amount), method: METHODS.includes(b.method) ? b.method : 'Cash', pay_date: isDate(str(b.pay_date)) ? str(b.pay_date) : today(), txn_id: str(b.txn_id), note: str(b.note) };
}
app.post('/api/complaints/:id/payments', wrap(async (req, res) => {
  const p = payBody(req.body); if (p.amount <= 0) return bad(res, 'Enter the amount received');
  if (!(await db.prepare('SELECT 1 FROM complaints WHERE id=?').get(req.params.id))) return bad(res, 'Complaint not found', 404);
  const id = (await db.prepare('INSERT INTO payments(complaint_id,amount,method,pay_date,txn_id,note) VALUES(?,?,?,?,?,?)').run(req.params.id, p.amount, p.method, p.pay_date, p.txn_id, p.note)).lastInsertRowid;
  res.json({ id });
}));
app.put('/api/payments/:id', wrap(async (req, res) => {
  const p = payBody(req.body); if (p.amount <= 0) return bad(res, 'Enter the amount received');
  (await db.prepare('UPDATE payments SET amount=?,method=?,pay_date=?,txn_id=?,note=? WHERE id=?').run(p.amount, p.method, p.pay_date, p.txn_id, p.note, req.params.id)); res.json({ ok: true });
}));
app.delete('/api/payments/:id', wrap(async (req, res) => {
  if (req.query.confirm !== '1') return bad(res, 'Confirmation required');
  (await db.prepare('DELETE FROM payments WHERE id=?').run(req.params.id)); res.json({ ok: true });
}));
app.get('/api/payments', wrap(async (req, res) => {
  const { from, to } = monthRange(str(req.query.month));
  const p = [from, to]; let extra = '';
  if (req.query.method) { extra += ' AND p.method=?'; p.push(req.query.method); }
  res.json((await db.prepare(`SELECT p.*, c.complaint_no, c.customer_name, c.mobile, c.category FROM payments p JOIN complaints c ON c.id=p.complaint_id
    WHERE p.pay_date>=? AND p.pay_date<? ${dm('c')} ${extra} ORDER BY p.pay_date DESC, p.id DESC`).all(...p)));
}));
app.get('/api/dues', wrap(async (req, res) => {
  res.json((await db.prepare(`${COMPLAINT_SELECT.replace('{DM}', dm('c'))} WHERE balance>0 ORDER BY reg_date`).all()));
}));

app.get('/receipt/:id', wrap(async (req, res) => {
  const p = (await db.prepare('SELECT * FROM payments WHERE id=?').get(req.params.id));
  if (!p) return res.status(404).send('Receipt not found');
  const c = (await complaintFull(p.complaint_id));
  const e = s => String(s ?? '').replace(/[&<>"]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]));
  const inr = n => '₹' + Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const paidUpTo = c.payments.filter(x => x.pay_date < p.pay_date || (x.pay_date === p.pay_date && x.id <= p.id)).reduce((a, x) => a + x.amount, 0);
  res.send(`<!doctype html><html><head><meta charset="utf-8"><title>Receipt RCT-${p.id}</title><style>
  body{font-family:system-ui,Segoe UI,Arial,sans-serif;max-width:680px;margin:20px auto;color:#1a1a2e;padding:0 16px}
  h1{margin:0;font-size:24px}.sub{color:#555;font-size:13px}.box{border:2px solid #1a1a2e;border-radius:10px;padding:20px}
  .head{display:flex;justify-content:space-between;border-bottom:1px solid #ccc;padding-bottom:12px;margin-bottom:12px}
  table{width:100%;border-collapse:collapse;margin:10px 0}td{padding:6px 0;font-size:14px;vertical-align:top}td:first-child{color:#555;width:38%}
  .amt{font-size:26px;font-weight:700;margin:8px 0}.sig{margin-top:50px;display:flex;justify-content:space-between;font-size:13px;color:#555}
  button{margin:14px 0;padding:10px 20px;font-size:15px;background:#1a1a2e;color:#fff;border:0;border-radius:8px;cursor:pointer}
  @media print{button{display:none}body{margin:0}}</style></head><body>
  <button onclick="window.print()">🖨 Print / Save as PDF</button>
  <div class="box"><div class="head"><div><h1>${e(getSetting('biz_name'))}</h1><div class="sub">${e(getSetting('biz_tagline'))}</div><div class="sub">${e(getSetting('biz_address'))} ${getSetting('biz_phone') ? '· Ph: ' + e(getSetting('biz_phone')) : ''}</div></div>
  <div style="text-align:right"><b>PAYMENT RECEIPT</b><div class="sub">Receipt No: RCT-${String(p.id).padStart(5, '0')}</div><div class="sub">Date: ${e(p.pay_date)}</div></div></div>
  <table><tr><td>Received from</td><td><b>${e(c.customer_name)}</b> ${c.mobile ? '(' + e(c.mobile) + ')' : ''}</td></tr>
  <tr><td>Complaint No</td><td>${e(c.complaint_no)} ${c.crm_id ? '· CRM ' + e(c.crm_id) : ''}</td></tr>
  <tr><td>Appliance</td><td>${e(c.category)} ${e(c.model)}</td></tr>
  <tr><td>Payment mode</td><td>${e(p.method)} ${p.txn_id ? '· Txn ' + e(p.txn_id) : ''}</td></tr></table>
  <div class="sub">Amount received</div><div class="amt">${inr(p.amount)}</div>
  <table><tr><td>Total bill</td><td>${inr(c.billed)}</td></tr><tr><td>Paid till this receipt</td><td>${inr(paidUpTo)}</td></tr>
  <tr><td>Balance due</td><td><b>${inr(Math.max(c.billed - paidUpTo, 0))}</b></td></tr></table>
  ${p.note ? `<div class="sub">Note: ${e(p.note)}</div>` : ''}
  <div class="sig"><span>Customer signature</span><span>For ${e(getSetting('biz_name'))}</span></div></div></body></html>`);
}));

// ---------- expenses ----------
function expBody(b) {
  return [isDate(str(b.exp_date)) ? str(b.exp_date) : today(), str(b.category) || 'Other Expenses', str(b.description), money(b.amount), str(b.method), str(b.notes)];
}
app.get('/api/expenses', wrap(async (req, res) => {
  const { from, to } = monthRange(str(req.query.month));
  res.json((await db.prepare(`SELECT e.* FROM expenses e WHERE exp_date>=? AND exp_date<? ${dm('e')} ORDER BY exp_date DESC, id DESC`).all(from, to)));
}));
app.post('/api/expenses', wrap(async (req, res) => {
  const v = expBody(req.body); if (v[3] <= 0) return bad(res, 'Enter the amount');
  (await db.prepare('INSERT INTO expenses(exp_date,category,description,amount,method,notes) VALUES(?,?,?,?,?,?)').run(...v)); res.json({ ok: true });
}));
app.put('/api/expenses/:id', wrap(async (req, res) => {
  const v = expBody(req.body); if (v[3] <= 0) return bad(res, 'Enter the amount');
  (await db.prepare('UPDATE expenses SET exp_date=?,category=?,description=?,amount=?,method=?,notes=? WHERE id=?').run(...v, req.params.id)); res.json({ ok: true });
}));
app.delete('/api/expenses/:id', wrap(async (req, res) => {
  if (req.query.confirm !== '1') return bad(res, 'Confirmation required');
  (await db.prepare('DELETE FROM expenses WHERE id=?').run(req.params.id)); res.json({ ok: true });
}));

// ---------- dashboard ----------
function lastMonths(n) {
  const out = [], d = new Date(); d.setDate(1);
  for (let i = n - 1; i >= 0; i--) { const x = new Date(d.getFullYear(), d.getMonth() - i, 1); out.push(`${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}`); }
  return out;
}
const OPEN_SQL = `status NOT IN ('Completed','Delivered','Cancelled')`;
async function serviceProfitFor(from, to) {
  const b = (await db.prepare(`SELECT COALESCE(SUM(total),0) billed, COALESCE(SUM(parts_cost),0) pcost FROM v_repair r JOIN complaints c ON c.id=r.complaint_id WHERE r.work_date>=? AND r.work_date<? ${dm('c')}`).get(from, to));
  const op = (await db.prepare(`SELECT COALESCE(SUM(amount),0) s FROM expenses e WHERE exp_date>=? AND exp_date<? AND category<>'Spare Parts Purchase' ${dm('e')}`).get(from, to)).s;
  return money(b.billed - b.pcost - op);
}
app.get('/api/dashboard', wrap(async (req, res) => {
  const d = dm('c'), t = today(), cm = monthRange(t.slice(0, 7));
  const one = async (sql, ...p) => (await db.prepare(sql).get(...p));
  const cnt = (await one(`SELECT COUNT(*) total, SUM(reg_date=?) today, SUM(${OPEN_SQL}) pending, SUM(status IN ('Completed','Delivered')) completed,
    SUM(warranty='in') inw, SUM(warranty='out') outw FROM complaints c WHERE 1=1 ${d}`, t));
  const bill = (await one(`SELECT COALESCE(SUM(m.billed),0) s FROM v_money m JOIN complaints c ON c.id=m.complaint_id WHERE 1=1 ${d}`)).s;
  const rec = (await one(`SELECT COALESCE(SUM(p.amount),0) s FROM payments p JOIN complaints c ON c.id=p.complaint_id WHERE 1=1 ${d}`)).s;
  const due = (await one(`SELECT COALESCE(SUM(MAX(m.billed-m.paid,0)),0) s FROM v_money m JOIN complaints c ON c.id=m.complaint_id WHERE 1=1 ${d}`)).s;
  const exp = (await one(`SELECT COALESCE(SUM(amount),0) s FROM expenses e WHERE 1=1 ${dm('e')}`)).s;
  const monthCollected = (await one(`SELECT COALESCE(SUM(p.amount),0) s FROM payments p JOIN complaints c ON c.id=p.complaint_id WHERE p.pay_date>=? AND p.pay_date<? ${d}`, cm.from, cm.to)).s;
  const monthExp = (await one(`SELECT COALESCE(SUM(amount),0) s FROM expenses e WHERE exp_date>=? AND exp_date<? ${dm('e')}`, cm.from, cm.to)).s;
  const months = lastMonths(12);
  const byMonth = async (sql, ...p) => Object.fromEntries((await db.prepare(sql).all(...p)).map(r => [r.m, r.v]));
  const mc = (await byMonth(`SELECT substr(reg_date,1,7) m, COUNT(*) v FROM complaints c WHERE 1=1 ${d} GROUP BY m`));
  const mb = (await byMonth(`SELECT substr(v.work_date,1,7) m, SUM(v.total) v FROM v_repair v JOIN complaints c ON c.id=v.complaint_id WHERE 1=1 ${d} GROUP BY m`));
  const mp = (await byMonth(`SELECT substr(p.pay_date,1,7) m, SUM(p.amount) v FROM payments p JOIN complaints c ON c.id=p.complaint_id WHERE 1=1 ${d} GROUP BY m`));
  res.json({
    cards: {
      total: cnt.total || 0, today: cnt.today || 0, pending: cnt.pending || 0, completed: cnt.completed || 0, inWarranty: cnt.inw || 0, outWarranty: cnt.outw || 0,
      revenue: money(bill), received: money(rec), pendingPayments: money(due), expenses: money(exp),
      monthProfit: (await serviceProfitFor(cm.from, cm.to)), monthNetCash: money(monthCollected - monthExp), monthCollected: money(monthCollected), monthExpenses: money(monthExp)
    },
    charts: {
      months, complaints: months.map(m => mc[m] || 0), billed: months.map(m => money(mb[m] || 0)), collected: months.map(m => money(mp[m] || 0)),
      warranty: { in: cnt.inw || 0, out: cnt.outw || 0, unknown: (cnt.total || 0) - (cnt.inw || 0) - (cnt.outw || 0) },
      methods: (await db.prepare(`SELECT p.method label, SUM(p.amount) v FROM payments p JOIN complaints c ON c.id=p.complaint_id WHERE 1=1 ${d} GROUP BY p.method ORDER BY v DESC`).all()),
      categories: (await db.prepare(`SELECT COALESCE(NULLIF(category,''),'Not set') label, COUNT(*) v FROM complaints c WHERE 1=1 ${d} GROUP BY label ORDER BY v DESC LIMIT 8`).all())
    }
  });
}));

// ---------- monthly report ----------
async function buildReport(monthIn) {
  const { month, from, to } = monthRange(monthIn);
  const d = dm('c');
  const g = async (sql, ...p) => (await db.prepare(sql).get(...p));
  const rec = (await g(`SELECT COUNT(*) n, COALESCE(SUM(warranty='in'),0) inw, COALESCE(SUM(warranty='out'),0) outw, COALESCE(SUM(${OPEN_SQL}),0) pending FROM complaints c WHERE reg_date>=? AND reg_date<? ${d}`, from, to));
  const completed = (await g(`SELECT COUNT(*) n FROM complaints c WHERE completed_date>=? AND completed_date<? AND status IN ('Completed','Delivered') ${d}`, from, to)).n;
  const bill = (await g(`SELECT COALESCE(SUM(parts_total),0) parts, COALESCE(SUM(labour),0) labour, COALESCE(SUM(additional),0) additional, COALESCE(SUM(discount),0) discount, COALESCE(SUM(total),0) total, COALESCE(SUM(parts_cost),0) pcost
    FROM v_repair r JOIN complaints c ON c.id=r.complaint_id WHERE r.work_date>=? AND r.work_date<? ${d}`, from, to));
  const collected = (await g(`SELECT COALESCE(SUM(p.amount),0) s FROM payments p JOIN complaints c ON c.id=p.complaint_id WHERE p.pay_date>=? AND p.pay_date<? ${d}`, from, to)).s;
  const outstanding = (await g(`SELECT COALESCE(SUM(MAX(m.billed-m.paid,0)),0) s FROM v_money m JOIN complaints c ON c.id=m.complaint_id
    WHERE m.complaint_id IN (SELECT complaint_id FROM repairs WHERE work_date>=? AND work_date<?) ${d}`, from, to)).s;
  const expTotal = (await g(`SELECT COALESCE(SUM(amount),0) s FROM expenses e WHERE exp_date>=? AND exp_date<? ${dm('e')}`, from, to)).s;
  const opExp = (await g(`SELECT COALESCE(SUM(amount),0) s FROM expenses e WHERE exp_date>=? AND exp_date<? AND category<>'Spare Parts Purchase' ${dm('e')}`, from, to)).s;
  const serviceCharges = bill.labour + bill.additional - bill.discount;
  const summary = {
    received: rec.n, completed, pending: rec.pending, inWarranty: rec.inw, outWarranty: rec.outw,
    parts: money(bill.parts), labour: money(bill.labour), additional: money(bill.additional), discount: money(bill.discount), serviceCharges: money(serviceCharges),
    billed: money(bill.total), partsCost: money(bill.pcost), collected: money(collected), outstanding: money(outstanding),
    expenses: money(expTotal), operatingExpenses: money(opExp),
    netCash: money(collected - expTotal), serviceProfit: money(bill.total - bill.pcost - opExp)
  };
  const complaintWise = (await db.prepare(`SELECT c.id, c.complaint_no, c.reg_date, c.customer_name, c.category, c.model, c.warranty, c.status,
    SUM(v.parts_total) parts, SUM(v.labour+v.additional-v.discount) service, SUM(v.total) billed,
    COALESCE((SELECT SUM(amount) FROM payments p WHERE p.complaint_id=c.id AND p.pay_date>=? AND p.pay_date<?),0) collected,
    (SELECT MAX(billed-paid,0) FROM v_money WHERE complaint_id=c.id) balance
    FROM v_repair v JOIN complaints c ON c.id=v.complaint_id WHERE v.work_date>=? AND v.work_date<? ${d} GROUP BY c.id ORDER BY c.reg_date, c.id`).all(from, to, from, to));
  const applianceWise = (await db.prepare(`SELECT COALESCE(NULLIF(c.category,''),'Not set') category, COUNT(DISTINCT c.id) jobs, SUM(v.parts_total) parts, SUM(v.labour+v.additional-v.discount) service, SUM(v.total) billed
    FROM v_repair v JOIN complaints c ON c.id=v.complaint_id WHERE v.work_date>=? AND v.work_date<? ${d} GROUP BY 1 ORDER BY billed DESC`).all(from, to));
  const paymentWise = (await db.prepare(`SELECT p.method, COUNT(*) n, SUM(p.amount) amount FROM payments p JOIN complaints c ON c.id=p.complaint_id WHERE p.pay_date>=? AND p.pay_date<? ${d} GROUP BY p.method ORDER BY amount DESC`).all(from, to));
  const dateWise = (await db.prepare(`SELECT p.pay_date date, COUNT(*) n, SUM(p.amount) amount FROM payments p JOIN complaints c ON c.id=p.complaint_id WHERE p.pay_date>=? AND p.pay_date<? ${d} GROUP BY p.pay_date ORDER BY p.pay_date`).all(from, to));
  const techMap = {};
  const T = n => techMap[n] || (techMap[n] = { technician: n, received: 0, completed: 0, billed: 0 });
  (await db.prepare(`SELECT COALESCE(t.name,'Not assigned') n, COUNT(*) v FROM complaints c LEFT JOIN technicians t ON t.id=c.technician_id WHERE reg_date>=? AND reg_date<? ${d} GROUP BY n`).all(from, to)).forEach(r => T(r.n).received = r.v);
  (await db.prepare(`SELECT COALESCE(t.name,'Not assigned') n, COUNT(*) v FROM complaints c LEFT JOIN technicians t ON t.id=c.technician_id WHERE completed_date>=? AND completed_date<? AND status IN ('Completed','Delivered') ${d} GROUP BY n`).all(from, to)).forEach(r => T(r.n).completed = r.v);
  (await db.prepare(`SELECT COALESCE(t.name,'Not assigned') n, SUM(v.total) v FROM v_repair v JOIN complaints c ON c.id=v.complaint_id LEFT JOIN technicians t ON t.id=c.technician_id WHERE v.work_date>=? AND v.work_date<? ${d} GROUP BY n`).all(from, to)).forEach(r => T(r.n).billed = money(r.v));
  const partsUsed = (await db.prepare(`SELECT p.name, p.qty, p.price, p.qty*p.price amount, p.cost, r.work_date, c.complaint_no, c.customer_name FROM parts p JOIN repairs r ON r.id=p.repair_id JOIN complaints c ON c.id=r.complaint_id
    WHERE r.work_date>=? AND r.work_date<? ${d} ORDER BY r.work_date, p.id`).all(from, to));
  const expenseWise = (await db.prepare(`SELECT category, COUNT(*) n, SUM(amount) amount FROM expenses e WHERE exp_date>=? AND exp_date<? ${dm('e')} GROUP BY category ORDER BY amount DESC`).all(from, to));
  const expenses = (await db.prepare(`SELECT * FROM expenses e WHERE exp_date>=? AND exp_date<? ${dm('e')} ORDER BY exp_date`).all(from, to));
  return { month, summary, complaintWise, applianceWise, paymentWise, dateWise, technicianWise: Object.values(techMap), partsUsed, expenseWise, expenses, demo: showDemo() && (await db.prepare('SELECT 1 FROM complaints WHERE is_demo=1').get()) ? true : false };
}
app.get('/api/report', wrap(async (req, res) => res.json((await buildReport(str(req.query.month))))));

function sheet(wb, name, cols, rows) {
  const ws = wb.addWorksheet(name);
  ws.columns = cols.map(c => ({ header: c[0], key: c[1], width: c[2] || 16 }));
  rows.forEach(r => ws.addRow(r));
  ws.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  ws.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E2A5A' } };
  ws.views = [{ state: 'frozen', ySplit: 1 }];
  cols.forEach((c, i) => { if (c[3] === 'money') ws.getColumn(i + 1).numFmt = '#,##0.00'; });
  return ws;
}
app.get('/api/report/excel', wrap(async (req, res) => {
  const r = (await buildReport(str(req.query.month))), s = r.summary;
  const wb = new ExcelJS.Workbook(); wb.creator = getSetting('biz_name');
  const rows = [
    ['COMPLAINTS', ''], ['Complaints received', s.received], ['Complaints completed', s.completed], ['Still pending (received this month)', s.pending], ['In-warranty complaints', s.inWarranty], ['Out-of-warranty complaints', s.outWarranty],
    ['', ''], ['BILLED (work done this month)', ''], ['Spare parts', s.parts], ['Labour', s.labour], ['Additional charges', s.additional], ['Discount given', -s.discount], ['Service charges (labour + additional - discount)', s.serviceCharges], ['Total billed', s.billed],
    ['', ''], ['MONEY', ''], ['Actually collected (payments received this month)', s.collected], ['Still unpaid on this month\'s jobs', s.outstanding], ['Total expenses', s.expenses],
    ['', ''], ['RESULT', ''], ['Net cash surplus (collected - expenses)', s.netCash], ['Service profit (billed - parts cost - operating expenses)', s.serviceProfit]
  ];
  const ws = sheet(wb, 'Summary', [['Item', 'k', 55], ['Amount / Count', 'v', 18, 'money']], rows.map(([k, v]) => ({ k, v })));
  ws.insertRow(1, [`${getSetting('biz_name')} - Monthly Report ${r.month}`]); ws.getRow(1).font = { bold: true, size: 14 };
  sheet(wb, 'Complaint-wise', [['Complaint', 'complaint_no', 16], ['Date', 'reg_date', 12], ['Customer', 'customer_name', 22], ['Appliance', 'category', 26], ['Model', 'model', 16], ['Warranty', 'warranty', 10], ['Status', 'status', 16], ['Parts', 'parts', 12, 'money'], ['Service', 'service', 12, 'money'], ['Billed', 'billed', 12, 'money'], ['Collected (this month)', 'collected', 18, 'money'], ['Balance now', 'balance', 14, 'money']], r.complaintWise);
  sheet(wb, 'Appliance-wise', [['Appliance', 'category', 30], ['Jobs', 'jobs', 8], ['Parts', 'parts', 14, 'money'], ['Service', 'service', 14, 'money'], ['Billed', 'billed', 14, 'money']], r.applianceWise);
  sheet(wb, 'Payments', [['Method', 'method', 18], ['Count', 'n', 8], ['Amount', 'amount', 14, 'money']], r.paymentWise);
  sheet(wb, 'Date-wise collection', [['Date', 'date', 14], ['Payments', 'n', 10], ['Amount', 'amount', 14, 'money']], r.dateWise);
  sheet(wb, 'Technicians', [['Technician', 'technician', 22], ['Received', 'received', 10], ['Completed', 'completed', 10], ['Billed', 'billed', 14, 'money']], r.technicianWise);
  sheet(wb, 'Parts used', [['Date', 'work_date', 12], ['Part', 'name', 28], ['Qty', 'qty', 6], ['Price', 'price', 10, 'money'], ['Amount', 'amount', 12, 'money'], ['Complaint', 'complaint_no', 16], ['Customer', 'customer_name', 22]], r.partsUsed);
  sheet(wb, 'Expenses', [['Date', 'exp_date', 12], ['Category', 'category', 22], ['Description', 'description', 30], ['Amount', 'amount', 12, 'money'], ['Method', 'method', 12], ['Notes', 'notes', 24]], r.expenses);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="Krishna-Enterprise-Report-${r.month}.xlsx"`);
  await wb.xlsx.write(res); res.end();
}));

// ---------- backup & full export ----------
app.get('/api/backup', wrap(async (req, res) => {
  const out = { app: 'Krishna Enterprise Portal', exported_at: new Date().toISOString(), tables: {} };
  for (const t of ['categories', 'technicians', 'customers', 'complaints', 'repairs', 'parts', 'payments', 'expenses', 'price_list', 'settings'])
    out.tables[t] = await db.prepare(`SELECT * FROM ${t}`).all();
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="Krishna-Enterprise-backup-${today()}.json"`);
  res.send(JSON.stringify(out));
}));
app.get('/api/export/all', wrap(async (req, res) => {
  const wb = new ExcelJS.Workbook();
  const A = async (sql) => (await db.prepare(sql).all());
  sheet(wb, 'Complaints', [['Complaint', 'complaint_no', 16], ['CRM ID', 'crm_id', 14], ['Date', 'reg_date', 12], ['Customer', 'customer_name', 22], ['Mobile', 'mobile', 14], ['Address', 'address', 30], ['Appliance', 'category', 26], ['Model', 'model', 16], ['Serial', 'serial_no', 16], ['Warranty', 'warranty', 10], ['Problem', 'description', 30], ['Status', 'status', 16], ['Billed', 'billed', 12, 'money'], ['Paid', 'paid', 12, 'money'], ['Balance', 'balance', 12, 'money']],
    (await db.prepare(COMPLAINT_SELECT.replace('{DM}', dm('c')) + ' ORDER BY reg_date, id').all()));
  sheet(wb, 'Repairs', [['Date', 'work_date', 12], ['Complaint', 'complaint_no', 16], ['Work', 'work_performed', 28], ['Problem', 'problem', 24], ['Parts', 'parts_total', 12, 'money'], ['Labour', 'labour', 12, 'money'], ['Additional', 'additional', 12, 'money'], ['Discount', 'discount', 12, 'money'], ['Total', 'total', 12, 'money']],
    (await A(`SELECT v.*, r.work_performed, r.problem, c.complaint_no FROM v_repair v JOIN repairs r ON r.id=v.id JOIN complaints c ON c.id=v.complaint_id WHERE 1=1 ${dm('c')} ORDER BY v.work_date`)));
  sheet(wb, 'Parts', [['Date', 'work_date', 12], ['Complaint', 'complaint_no', 16], ['Part', 'name', 28], ['Qty', 'qty', 6], ['Price', 'price', 10, 'money'], ['Cost', 'cost', 10, 'money']],
    (await A(`SELECT p.*, r.work_date, c.complaint_no FROM parts p JOIN repairs r ON r.id=p.repair_id JOIN complaints c ON c.id=r.complaint_id WHERE 1=1 ${dm('c')} ORDER BY r.work_date`)));
  sheet(wb, 'Payments', [['Date', 'pay_date', 12], ['Complaint', 'complaint_no', 16], ['Customer', 'customer_name', 22], ['Amount', 'amount', 12, 'money'], ['Method', 'method', 14], ['Txn ID', 'txn_id', 18], ['Note', 'note', 20]],
    (await A(`SELECT p.*, c.complaint_no, c.customer_name FROM payments p JOIN complaints c ON c.id=p.complaint_id WHERE 1=1 ${dm('c')} ORDER BY p.pay_date`)));
  sheet(wb, 'Expenses', [['Date', 'exp_date', 12], ['Category', 'category', 22], ['Description', 'description', 30], ['Amount', 'amount', 12, 'money'], ['Method', 'method', 12], ['Notes', 'notes', 24]], (await A(`SELECT * FROM expenses e WHERE 1=1 ${dm('e')} ORDER BY exp_date`)));
  sheet(wb, 'Customers', [['Name', 'name', 24], ['Mobile', 'mobile', 14], ['Alt mobile', 'alt_mobile', 14], ['Address', 'address', 36], ['Complaints', 'complaints', 10], ['Billed', 'billed', 12, 'money'], ['Paid', 'paid', 12, 'money']], (await db.prepare(`${CUST_SQL} WHERE 1=1 ${dm('cu')} ORDER BY cu.name`).all()));
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="Krishna-Enterprise-all-data-${today()}.xlsx"`);
  await wb.xlsx.write(res); res.end();
}));

// ---------- errors ----------
app.use('/api', (req, res) => bad(res, 'Not found', 404));
app.use((err, req, res, next) => {
  console.error(err);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Something went wrong: ' + (err.message || err) });
});

module.exports = app;
