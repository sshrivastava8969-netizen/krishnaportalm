'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DATABASE_FILE = path.join(__dirname, '..', 'data', 'krishna.db');
const TABLES = [
  'categories',
  'technicians',
  'customers',
  'complaints',
  'repairs',
  'parts',
  'payments',
  'expenses',
  'price_list',
  'settings',
  'resolution_sms'
];
const ID_TABLES = [
  'categories',
  'technicians',
  'customers',
  'complaints',
  'repairs',
  'parts',
  'payments',
  'expenses',
  'price_list'
];
const OMITTED_SETTINGS = new Set(['login_attempts', 'otp_hits', 'otp_state']);

async function main() {
  if (!process.env.NETLIFY_DB_URL) {
    throw new Error('Set NETLIFY_DB_URL from the linked Netlify Production environment before running this migration.');
  }
  if (!fs.existsSync(DATABASE_FILE)) {
    throw new Error(`Local database not found: ${DATABASE_FILE}`);
  }

  const { getDatabase } = await import('@netlify/database');
  const pool = getDatabase({ connectionString: process.env.NETLIFY_DB_URL }).pool;
  const source = new DatabaseSync(DATABASE_FILE, { readOnly: true });
  let client;
  let transactionStarted = false;
  const migrated = {};

  try {
    client = await pool.connect();
    for (const table of [...TABLES, 'users', 'sessions']) {
      const { rows } = await client.query(`SELECT COUNT(*)::int AS count FROM public."${table}"`);
      if (rows[0].count !== 0) {
        throw new Error(`Target table "${table}" is not empty; refusing to overwrite existing data.`);
      }
    }

    await client.query('BEGIN');
    transactionStarted = true;
    for (const table of TABLES) {
      let rows = source.prepare(`SELECT * FROM "${table}"`).all();
      if (table === 'settings') rows = rows.filter(row => !OMITTED_SETTINGS.has(row.key));
      for (const row of rows) {
        const columns = Object.keys(row);
        const names = columns.map(name => `"${name}"`).join(', ');
        const values = columns.map((_, index) => `$${index + 1}`).join(', ');
        await client.query(
          `INSERT INTO public."${table}" (${names}) VALUES (${values})`,
          columns.map(name => row[name])
        );
      }
      migrated[table] = rows.length;
    }

    for (const table of ID_TABLES) {
      await client.query(
        `SELECT setval(pg_get_serial_sequence('public.${table}', 'id'), COALESCE(MAX(id), 1), MAX(id) IS NOT NULL) FROM public."${table}"`
      );
    }

    await client.query('COMMIT');
    transactionStarted = false;
  } catch (error) {
    if (client && transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        console.error('Database rollback failed:', rollbackError.message);
      }
    }
    throw error;
  } finally {
    if (client) client.release();
    source.close();
    await pool.end();
  }

  console.log(JSON.stringify({
    migrated,
    skipped: ['users (created from the default admin seed)', 'sessions (active login tokens)', 'login_attempts and obsolete OTP settings']
  }, null, 2));
}

main().catch(error => {
  console.error('Local-to-Netlify database migration failed:', error.message);
  process.exitCode = 1;
});
