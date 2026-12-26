import { Pool, types } from 'pg';
import dotenv from 'dotenv';

dotenv.config();

// DATE columns (item purchase and warranty dates) are calendar days. Return
// them as the stored YYYY-MM-DD text, the same form clients send, instead of
// a timestamp at the server's local midnight.
types.setTypeParser(types.builtins.DATE, (value) => value);

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : false,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
});

pool.on('error', (err) => {
  console.error('Unexpected error on idle client', err);
  process.exit(-1);
});
