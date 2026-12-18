'use strict';
// Database layer. Works with one async API across Turso, Netlify PostgreSQL, and local SQLite.
process.env.TZ = process.env.TZ || 'Asia/Kolkata';   // business runs on Indian time, Vercel servers run on UTC
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { AsyncLocalStorage } = require('async_hooks');

const TURSO_URL = process.env.TURSO_DATABASE_URL || process.env.LIBSQL_URL || '';
const TURSO_TOKEN = process.env.TURSO_AUTH_TOKEN || process.env.LIBSQL_AUTH_TOKEN || '';
const ON_NETLIFY = process.env.NETLIFY === 'true' || !!process.env.NETLIFY_DB_URL;
const ON_VERCEL = !!process.env.VERCEL;
const MODE = ON_NETLIFY ? 'netlify' : (TURSO_URL ? 'turso' : (ON_VERCEL ? 'missing' : 'local'));
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'krishna.db');

const clean = a => (a || []).map(v => v === undefined ? null : (typeof v === 'boolean' ? (v ? 1 : 0) : v));

// ---------- driver: Turso / libSQL ----------
let libsqlClient = null;
async function getLibsql() {
  if (!libsqlClient) {
    const { createClient } = await import('@libsql/client/web');   // pure-JS build, works on Vercel
    libsqlClient = createClient({ url: TURSO_URL, authToken: TURSO_TOKEN || undefined });
  }
  return libsqlClient;
}
function libsqlExec(ex) {
  const rows = rs => rs.rows.map(r => { const o = {}; rs.columns.forEach((c, i) => { const v = r[i]; o[c] = typeof v === 'bigint' ? Number(v) : v; }); return o; });
  return {
    async all(sql, args) { return rows(await ex.execute({ sql, args: clean(args) })); },
    async run(sql, args) { const rs = await ex.execute({ sql, args: clean(args) }); return { changes: rs.rowsAffected, lastInsertRowid: rs.lastInsertRowid == null ? 0 : Number(rs.lastInsertRowid) }; },
    async exec(sql) { await ex.executeMultiple(sql); }
  };
}
const libsqlDriver = {
  async all(sql, args) { return libsqlExec(await getLibsql()).all(sql, args); },
  async run(sql, args) { return libsqlExec(await getLibsql()).run(sql, args); },
  async exec(sql) { return libsqlExec(await getLibsql()).exec(sql); },
  async batch(list) { const c = await getLibsql(); await c.batch(list.map(([sql, args]) => ({ sql, args: clean(args) })), 'write'); },
  async transaction(fn) {
    const c = await getLibsql();
    const t = await c.transaction('write');
    try { const r = await fn(libsqlExec(t)); await t.commit(); return r; }
    catch (e) { try { await t.rollback(); } catch { } throw e; }
    finally { try { t.close(); } catch { } }
  }
};

// ---------- driver: Netlify Database / PostgreSQL ----------
let netlifyPoolPromise = null;
const RETURNING_ID_TABLES = new Set([
  'categories', 'customers', 'complaints', 'expenses', 'parts', 'payments',
  'price_list', 'repairs', 'technicians', 'users'
]);

async function getNetlifyPool() {
  if (!netlifyPoolPromise) {
    netlifyPoolPromise = import('@netlify/database').then(({ getDatabase }) => {
      return getDatabase().pool;
    }).catch(error => {
      netlifyPoolPromise = null;
      throw error;
    });
  }
  return netlifyPoolPromise;
}

function postgresStatement(sql, args) {
  let text = sql.replace(
    /datetime\s*\(\s*'now'\s*,\s*'\+330 minutes'\s*\)/gi,
    "to_char(CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI:SS')"
  ).replace(/\bLIKE\b/gi, 'ILIKE');
  const ignoreConflicts = /^\s*INSERT OR IGNORE INTO\b/i.test(text);
  if (ignoreConflicts) text = text.replace(/^\s*INSERT OR IGNORE INTO\b/i, 'INSERT INTO');

  let result = '';
  let parameterCount = 0;
  let quote = '';
  let lineComment = false;
  let blockComment = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i], next = text[i + 1];
    if (lineComment) {
      result += char;
      if (char === '\n') lineComment = false;
      continue;
    }
    if (blockComment) {
      result += char;
      if (char === '*' && next === '/') {
        result += next;
        i++;
        blockComment = false;
      }
      continue;
    }
    if (quote) {
      result += char;
      if (char === quote && next === quote) {
        result += next;
        i++;
      } else if (char === quote) {
        quote = '';
      }
      continue;
    }
    if (char === '-' && next === '-') {
      result += char + next;
      i++;
      lineComment = true;
    } else if (char === '/' && next === '*') {
      result += char + next;
      i++;
      blockComment = true;
    } else if (char === "'" || char === '"' || char === '`') {
      quote = char;
      result += char;
    } else if (char === '?') {
      result += '$' + (++parameterCount);
    } else {
      result += char;
    }
  }

  if (parameterCount !== args.length) {
    throw new Error(`PostgreSQL query expected ${parameterCount} parameters but received ${args.length}.`);
  }
  if (ignoreConflicts && !/\bON\s+CONFLICT\b/i.test(result)) result += ' ON CONFLICT DO NOTHING';

  const insert = result.match(/^\s*INSERT\s+INTO\s+([a-z_][a-z0-9_]*)\b/i);
  if (insert && RETURNING_ID_TABLES.has(insert[1].toLowerCase()) && !/\bRETURNING\b/i.test(result)) {
    result += ' RETURNING id';
  }
  return result;
}

function normalizePostgresRows(result) {
  for (const field of result.fields || []) {
    if (field.dataTypeID !== 20) continue;
    for (const row of result.rows) {
      if (row[field.name] !== null) row[field.name] = Number(row[field.name]);
    }
  }
  return result.rows;
}

function postgresExec(executor) {
  return {
    async all(sql, args = []) {
      return normalizePostgresRows(await executor.query(postgresStatement(sql, args), clean(args)));
    },
    async run(sql, args = []) {
      const result = await executor.query(postgresStatement(sql, args), clean(args));
      const id = result.rows && result.rows[0] ? Number(result.rows[0].id) : 0;
      return { changes: result.rowCount || 0, lastInsertRowid: Number.isFinite(id) ? id : 0 };
    },
    async exec(sql) {
      await executor.query(sql);
    }
  };
}

const netlifyDriver = {
  async all(sql, args) { return postgresExec(await getNetlifyPool()).all(sql, args); },
  async run(sql, args) { return postgresExec(await getNetlifyPool()).run(sql, args); },
  async exec(sql) { return postgresExec(await getNetlifyPool()).exec(sql); },
  async batch(list) {
    return this.transaction(async executor => {
      for (const [sql, args] of list) await executor.run(sql, args);
    });
  },
  async transaction(fn) {
    const pool = await getNetlifyPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(postgresExec(client));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { }
      throw error;
    } finally {
      client.release();
    }
  }
};

// ---------- driver: local SQLite file ----------
let localDriver = null;
function getLocal() {
  if (localDriver) return localDriver;
  const { DatabaseSync } = require('node:sqlite');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const raw = new DatabaseSync(DB_FILE);
  raw.exec('PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;');
  const base = {
    async all(sql, args) { return raw.prepare(sql).all(...clean(args)); },
    async run(sql, args) { const r = raw.prepare(sql).run(...clean(args)); return { changes: Number(r.changes), lastInsertRowid: Number(r.lastInsertRowid) }; },
    async exec(sql) { raw.exec(sql); }
  };
  let chain = Promise.resolve();
  localDriver = {
    ...base,
    async batch(list) { await this.transaction(async t => { for (const [sql, args] of list) await t.run(sql, args); }); },
    transaction(fn) {   // one transaction at a time (single local connection)
      const p = chain.then(async () => {
        raw.exec('BEGIN');
        try { const r = await fn(base); raw.exec('COMMIT'); return r; }
        catch (e) { try { raw.exec('ROLLBACK'); } catch { } throw e; }
      });
      chain = p.catch(() => { });
      return p;
    }
  };
  return localDriver;
}
function driver() {
  if (MODE === 'netlify') return netlifyDriver;
  if (MODE === 'turso') return libsqlDriver;
  if (MODE === 'local') return getLocal();
  throw new Error('Database is not configured. In Vercel -> Project -> Settings -> Environment Variables add TURSO_DATABASE_URL and TURSO_AUTH_TOKEN, then Redeploy.');
}

// ---------- public db facade (everything is async) ----------
const als = new AsyncLocalStorage();   // inside tx() all queries automatically use the transaction connection
const cur = () => als.getStore() || driver();
const db = {
  prepare(sql) {
    return {
      all: (...a) => cur().all(sql, a),
      get: async (...a) => (await cur().all(sql, a))[0],
      run: (...a) => cur().run(sql, a)
    };
  },
  exec: sql => cur().exec(sql),
  async batch(list) {
    const s = als.getStore();
    if (s) { for (const [sql, args] of list) await s.run(sql, args); return; }
    return driver().batch(list);
  }
};
async function tx(fn) {
  if (als.getStore()) return fn();
  return driver().transaction(t => als.run(t, fn));
}

// ---------- settings (cached in memory, refreshed at the start of every request) ----------
let SETTINGS = {};
async function loadSettings() {
  const rows = await driver().all('SELECT key,value FROM settings', []);
  SETTINGS = Object.fromEntries(rows.map(r => [r.key, r.value]));
}
function getSetting(k, def = '') { return (k in SETTINGS && SETTINGS[k] !== null) ? SETTINGS[k] : def; }
const SET_SQL = 'INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value';
async function setSetting(k, v) { await db.prepare(SET_SQL).run(k, String(v)); SETTINGS[k] = String(v); }

// ---------- helpers ----------
function hashPassword(pw, salt) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(pw, salt, 64).toString('hex');
  return { salt, hash };
}
function pad(n) { return String(n).padStart(2, '0'); }
function ymd(d) { return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; }
function today() { return ymd(new Date()); }

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY, username TEXT UNIQUE NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS categories (
  id INTEGER PRIMARY KEY, group_name TEXT NOT NULL, name TEXT NOT NULL UNIQUE, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS technicians (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, mobile TEXT, active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, mobile TEXT, alt_mobile TEXT, address TEXT,
  is_demo INTEGER NOT NULL DEFAULT 0, created_at TEXT DEFAULT (datetime('now','+330 minutes'))
);
CREATE INDEX IF NOT EXISTS idx_cust_mobile ON customers(mobile);
CREATE TABLE IF NOT EXISTS complaints (
  id INTEGER PRIMARY KEY,
  complaint_no TEXT UNIQUE NOT NULL, seq_year INTEGER, seq_no INTEGER,
  crm_id TEXT, reg_date TEXT NOT NULL,
  customer_id INTEGER REFERENCES customers(id),
  customer_name TEXT, mobile TEXT, alt_mobile TEXT, address TEXT,
  category TEXT, model TEXT, serial_no TEXT, purchase_date TEXT,
  warranty TEXT NOT NULL DEFAULT 'unknown',          -- in | out | unknown
  description TEXT, complaint_type TEXT, service_type TEXT,
  technician_id INTEGER REFERENCES technicians(id),
  status TEXT NOT NULL DEFAULT 'New Complaint',
  remarks TEXT, completed_date TEXT, manual_amount REAL,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','+330 minutes')), updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_c_date ON complaints(reg_date);
CREATE INDEX IF NOT EXISTS idx_c_mobile ON complaints(mobile);
CREATE INDEX IF NOT EXISTS idx_c_crm ON complaints(crm_id);
CREATE INDEX IF NOT EXISTS idx_c_status ON complaints(status);
CREATE TABLE IF NOT EXISTS repairs (
  id INTEGER PRIMARY KEY, complaint_id INTEGER NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  work_date TEXT NOT NULL, work_performed TEXT, problem TEXT, description TEXT,
  labour REAL NOT NULL DEFAULT 0, additional REAL NOT NULL DEFAULT 0, discount REAL NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','+330 minutes'))
);
CREATE INDEX IF NOT EXISTS idx_r_complaint ON repairs(complaint_id);
CREATE TABLE IF NOT EXISTS parts (
  id INTEGER PRIMARY KEY, repair_id INTEGER NOT NULL REFERENCES repairs(id) ON DELETE CASCADE,
  name TEXT NOT NULL, qty REAL NOT NULL DEFAULT 1, price REAL NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_p_repair ON parts(repair_id);
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY, complaint_id INTEGER NOT NULL REFERENCES complaints(id) ON DELETE CASCADE,
  amount REAL NOT NULL, method TEXT NOT NULL DEFAULT 'Cash', pay_date TEXT NOT NULL, txn_id TEXT, note TEXT,
  created_at TEXT DEFAULT (datetime('now','+330 minutes'))
);
CREATE INDEX IF NOT EXISTS idx_pay_complaint ON payments(complaint_id);
CREATE INDEX IF NOT EXISTS idx_pay_date ON payments(pay_date);
CREATE TABLE IF NOT EXISTS expenses (
  id INTEGER PRIMARY KEY, exp_date TEXT NOT NULL, category TEXT, description TEXT,
  amount REAL NOT NULL, method TEXT, notes TEXT, is_demo INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now','+330 minutes'))
);
CREATE INDEX IF NOT EXISTS idx_e_date ON expenses(exp_date);
CREATE TABLE IF NOT EXISTS price_list (
  id INTEGER PRIMARY KEY, kind TEXT NOT NULL,           -- part | service
  name TEXT NOT NULL, warranty TEXT NOT NULL DEFAULT 'out', -- in | out
  min_price REAL NOT NULL DEFAULT 0, max_price REAL NOT NULL DEFAULT 0,
  source TEXT NOT NULL DEFAULT 'market',                -- official | market | admin
  note TEXT
);
DROP VIEW IF EXISTS v_repair;
CREATE VIEW v_repair AS
SELECT r.id, r.complaint_id, r.work_date, r.labour, r.additional, r.discount,
  COALESCE((SELECT SUM(qty*price) FROM parts WHERE repair_id=r.id),0) AS parts_total,
  COALESCE((SELECT SUM(qty*cost)  FROM parts WHERE repair_id=r.id),0) AS parts_cost,
  COALESCE((SELECT SUM(qty*price) FROM parts WHERE repair_id=r.id),0) + r.labour + r.additional - r.discount AS total
FROM repairs r;
DROP VIEW IF EXISTS v_money;
CREATE VIEW v_money AS
SELECT c.id AS complaint_id,
  COALESCE(c.manual_amount, (SELECT SUM(total) FROM v_repair WHERE complaint_id=c.id), 0) AS billed,
  COALESCE((SELECT SUM(amount) FROM payments WHERE complaint_id=c.id),0) AS paid
FROM complaints c;
`;

// ---------- first-run defaults ----------
const GROUPS = {
  'Cooking & Heating': ['Pressure Cooker - Inner Lid', 'Pressure Cooker - Outer Lid', 'Pressure Cooker - Clip-On', 'Pressure Cooker - Flip-On', 'Pressure Cooker - Svachh', 'Pressure Cooker - Aluminium', 'Pressure Cooker - Stainless Steel', 'Pressure Cooker - Hard Anodised', 'Pressure Cooker - Tri-Ply',
    'Gas Stove - 2 Burner', 'Gas Stove - 3 Burner', 'Gas Stove - 4 Burner', 'Glass Top Gas Stove', 'Stainless Steel Gas Stove', 'Built-in Gas Hob', 'Induction Cooktop', 'Infrared Cooktop', 'Microwave Oven', 'OTG Oven', 'Air Fryer', 'Sandwich Maker', 'Toaster', 'Electric Kettle', 'Coffee Maker', 'Waffle Maker', 'Rice Cooker', 'Multi-Cooker'],
  'Food Preparation': ['Mixer Grinder', 'Juicer Mixer Grinder', 'Cold Press Juicer', 'Hand Blender', 'Electric Chopper', 'Food Processor', 'Wet Grinder'],
  'Chimney & Water Care': ['Wall-Mounted Chimney', 'Island Chimney', 'Auto-Clean Chimney', 'RO Water Purifier', 'UV Water Purifier', 'Gravity-Based Water Purifier'],
  'Home & Cleaning': ['Wet & Dry Vacuum Cleaner', 'Handheld Vacuum Cleaner', 'Robotic Vacuum Cleaner', 'Dry Iron', 'Steam Iron', 'Garment Steamer', 'Air Cooler', 'Room Heater']
};

async function seedDefaults() {
  const c = await db.prepare(`SELECT (SELECT COUNT(*) FROM users) users, (SELECT COUNT(*) FROM categories) cats,
    (SELECT COUNT(*) FROM price_list) prices, (SELECT COUNT(*) FROM complaints) complaints`).get();
  const list = [];
  const S = (k, v) => list.push([SET_SQL, [k, String(v)]]);
  if (!c.users) {
    const pw = process.env.ADMIN_PASSWORD || 'Krishna@123';
    const { salt, hash } = hashPassword(pw);
    list.push(['INSERT OR IGNORE INTO users(username,salt,hash) VALUES(?,?,?)', ['krishna', salt, hash]]);
    S('must_change_pw', '0');
  }
  if (getSetting('biz_name') === '') {
    S('biz_name', 'Krishna Enterprise'); S('biz_tagline', 'TTK Prestige Appliance Repair & Service Center');
    S('biz_phone', ''); S('biz_address', ''); S('show_demo', '1');
  }
  if (!c.cats) {
    for (const [g, names] of Object.entries(GROUPS)) for (const n of names) list.push(['INSERT OR IGNORE INTO categories(group_name,name) VALUES(?,?)', [g, n]]);
  }
  if (!c.prices) {
    const ins = 'INSERT INTO price_list(kind,name,warranty,min_price,max_price,source,note) VALUES(?,?,?,?,?,?,?)';
    const N = 'Indicative local estimate - not an official TTK Prestige tariff. Verify and edit.';
    [['Pressure Cooker Gasket', 70, 125], ['Safety Valve / MSP', 25, 40], ['Pressure Regulator / Whistle', 120, 180], ['Cooker Handles', 100, 250], ['Mixer Coupler / Blade Assembly', 80, 250]]
      .forEach(([n, a, b]) => list.push([ins, ['part', n, 'in', a, b, 'market', N]]));
    [['Walk-in Inspection', 100, 250], ['Basic Repair Labour', 100, 250], ['Home Visit / Inspection', 150, 350], ['Chimney Installation', 500, 850], ['Chimney Uninstallation', 350, 500],
      ['Chimney Basic Cleaning', 500, 650], ['Chimney Deep Cleaning', 1100, 1400], ['Chimney Installation Kit', 1200, 1499]]
      .forEach(([n, a, b]) => list.push([ins, ['service', n, 'out', a, b, 'market', N]]));
  }
  if (list.length) { await db.batch(list); await loadSettings(); }
  return c;
}

// ---------- demo data (flagged is_demo=1, can be removed in one click) ----------
async function seedDemo() {
  if (getSetting('demo_seeded') === '1') return;
  await setSetting('demo_seeded', '1');
  let seed = 7;
  const rnd = () => { seed = (seed * 9301 + 49297) % 233280; return seed / 233280; };
  const pick = a => a[Math.floor(rnd() * a.length)];
  const names = ['Rahul Sharma', 'Priya Verma', 'Amit Patel', 'Sunita Yadav', 'Mohan Lal', 'Neha Singh', 'Ravi Kumar', 'Anita Joshi', 'Deepak Mishra', 'Kavita Rao', 'Suresh Gupta', 'Pooja Tiwari'];
  const L = [];   // all statements, sent to the database in ONE batch (fast on Turso)
  const custs = names.map((n, i) => ({ name: n, mobile: '98' + String(10000000 + i * 777123).slice(0, 8), address: 'Demo address ' + (i + 1) + ', Main Road' }));
  custs.forEach(c => L.push(['INSERT INTO customers(name,mobile,address,is_demo) VALUES(?,?,?,1)', [c.name, c.mobile, c.address]]));
  const techs = ['Ramesh', 'Sanjay'];
  techs.forEach(n => L.push(['INSERT INTO technicians(name) VALUES(?)', [n]]));
  const jobs = [
    ['Mixer Grinder', 'Motor not working', 'Motor replacement', [['Motor', 1, 450, 350], ['Coupler', 1, 100, 60]], 150],
    ['Pressure Cooker - Outer Lid', 'Steam leaking', 'Gasket replaced', [['Pressure Cooker Gasket', 1, 110, 70]], 0],
    ['Induction Cooktop', 'Not heating', 'Coil checked and PCB repaired', [['Control PCB', 1, 650, 480]], 250],
    ['Wall-Mounted Chimney', 'Heavy noise', 'Deep cleaning', [], 1250],
    ['Gas Stove - 3 Burner', 'Burner flame low', 'Burner cleaned, nozzle replaced', [['Nozzle', 2, 40, 20]], 150],
    ['Juicer Mixer Grinder', 'Jar leaking', 'Jar seal replaced', [['Jar Seal', 1, 80, 40]], 100],
    ['Electric Kettle', 'Switch not working', 'Switch replaced', [['Switch', 1, 90, 50]], 100],
    ['RO Water Purifier', 'Low water flow', 'Filter and pump check', [['Pump', 1, 900, 700]], 200]
  ];
  const stat = ['Completed', 'Delivered', 'In Progress', 'Waiting for Spare Parts', 'Pending', 'New Complaint', 'Under Inspection'];
  const methods = ['Cash', 'UPI', 'Cash', 'Cash', 'UPI', 'Bank Transfer', 'Card'];
  const now = new Date();
  const year = now.getFullYear();
  let count = 0;
  const CID = '(SELECT id FROM complaints WHERE complaint_no=?)';
  for (let back = 3; back >= 0; back--) {
    const n = back === 0 ? 9 : 11;
    for (let i = 0; i < n; i++) {
      const d = new Date(now.getFullYear(), now.getMonth() - back, 1 + Math.floor(rnd() * 27));
      if (d > now) d.setTime(now.getTime());
      const date = ymd(d);
      const ci = Math.floor(rnd() * names.length);
      const cust = custs[ci];
      const job = pick(jobs);
      const warranty = rnd() < 0.3 ? 'in' : 'out';
      let status = back > 0 ? pick(['Completed', 'Delivered', 'Delivered', 'Completed', 'Cancelled']) : pick(stat);
      const done = ['Completed', 'Delivered'].includes(status);
      count++;
      const no = `DEMO-${year}-${String(count).padStart(4, '0')}`;
      const walkin = rnd() < 0.7 ? 'Walk-in' : 'Home Visit';
      const tech = pick(techs);
      L.push([`INSERT INTO complaints(complaint_no,seq_year,seq_no,crm_id,reg_date,customer_id,customer_name,mobile,address,category,model,warranty,description,complaint_type,service_type,technician_id,status,completed_date,is_demo)
        VALUES(?,?,?,?,?,(SELECT id FROM customers WHERE is_demo=1 AND mobile=? ORDER BY id DESC LIMIT 1),?,?,?,?,?,?,?,?,?,(SELECT id FROM technicians WHERE name=? ORDER BY id DESC LIMIT 1),?,?,1)`,
        [no, 0, count, 'DEMO' + (900000 + count), date, cust.mobile, cust.name, cust.mobile, cust.address, job[0], 'Prestige ' + job[0].split(' ')[0], warranty, job[1], 'Repair', walkin, tech, status, done ? date : null]]);
      if (status === 'Cancelled' || status === 'New Complaint') continue;
      const labour = warranty === 'in' ? 0 : job[4];
      L.push([`INSERT INTO repairs(complaint_id,work_date,work_performed,problem,description,labour,additional,discount) VALUES(${CID},?,?,?,?,?,?,?)`,
        [no, date, job[2], job[1], '', labour, 0, 0]]);
      let bill = labour;
      for (const p of job[3]) {
        const price = warranty === 'in' ? 0 : p[2];
        bill += p[1] * price;
        L.push([`INSERT INTO parts(repair_id,name,qty,price,cost) VALUES((SELECT id FROM repairs WHERE complaint_id=${CID}),?,?,?,?)`, [no, p[0], p[1], price, p[3]]]);
      }
      if (bill > 0 && (done || rnd() < 0.4)) {
        const full = done && rnd() < 0.8;
        const amt = full ? bill : Math.round(bill / 2);
        L.push([`INSERT INTO payments(complaint_id,amount,method,pay_date) VALUES(${CID},?,?,?)`, [no, amt, pick(methods), date]]);
      }
    }
    const first = new Date(now.getFullYear(), now.getMonth() - back, 1);
    [['Spare Parts Purchase', 'Demo - bought spares', 700], ['Transportation', 'Demo - fuel / transport', 250], ['Shop Expenses', 'Demo - shop expenses', 400], ['Technician Payments', 'Demo - technician', 500]]
      .forEach(([c, d, a], k) => L.push(['INSERT INTO expenses(exp_date,category,description,amount,method,is_demo) VALUES(?,?,?,?,?,1)', [ymd(new Date(first.getFullYear(), first.getMonth(), 3 + k * 6)), c, d, a, 'Cash']]));
  }
  try { await db.batch(L); }
  catch (e) { await setSetting('demo_seeded', '0'); throw e; }
}

async function deleteDemo() {
  await tx(async () => {
    const DC = '(SELECT id FROM complaints WHERE is_demo=1)';
    await db.prepare(`DELETE FROM parts WHERE repair_id IN (SELECT id FROM repairs WHERE complaint_id IN ${DC})`).run();
    await db.prepare(`DELETE FROM repairs WHERE complaint_id IN ${DC}`).run();
    await db.prepare(`DELETE FROM payments WHERE complaint_id IN ${DC}`).run();
    await db.prepare('DELETE FROM complaints WHERE is_demo=1').run();
    await db.prepare('DELETE FROM expenses WHERE is_demo=1').run();
    await db.prepare('DELETE FROM customers WHERE is_demo=1 AND id NOT IN (SELECT customer_id FROM complaints WHERE customer_id IS NOT NULL)').run();
    await db.prepare("DELETE FROM technicians WHERE name IN ('Ramesh','Sanjay') AND id NOT IN (SELECT technician_id FROM complaints WHERE technician_id IS NOT NULL)").run();
  });
  await setSetting('show_demo', '0');
}

// ---------- start-up (runs once per server instance; retried automatically if it fails) ----------
let readyP = null;
async function init() {
  const d = driver();
  if (MODE === 'netlify') {
    const [row] = await d.all("SELECT to_regclass('public.v_money') AS view_name", []);
    if (!row || !row.view_name) throw new Error('Netlify Database migrations have not been applied.');
  } else {
    const has = await d.all("SELECT name FROM sqlite_master WHERE type='view' AND name='v_money'", []);
    if (!has.length) await d.exec(SCHEMA);
    else { try { await d.all('SELECT manual_amount FROM complaints LIMIT 1', []); } catch { await d.exec('ALTER TABLE complaints ADD COLUMN manual_amount REAL'); } }
  }
  await loadSettings();
  const c = await seedDefaults();
  if (getSetting('demo_seeded') !== '1' && !c.complaints) { try { await seedDemo(); } catch (e) { console.error('demo seed failed:', e.message); } }
}
function ready() {
  if (!readyP) readyP = init().catch(e => { readyP = null; throw e; });
  return readyP;
}

module.exports = { db, MODE, DB_FILE, DATA_DIR, hashPassword, getSetting, setSetting, loadSettings, today, ymd, tx, seedDemo, deleteDemo, ready };
