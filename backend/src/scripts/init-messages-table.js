import { pool } from '../db/pool';
import { readFileSync } from 'fs';
import { join } from 'path';

async function initMessagesTable() {
  try {
    // Read the SQL file
    const sqlPath = join(__dirname, 'create-messages-table.sql');
    const sql = readFileSync(sqlPath, 'utf8');
    
    // Execute the SQL
    await pool.query(sql);
    
    console.log('Messages table initialized successfully');
  } catch (error) {
    console.error('Error initializing messages table:', error);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

initMessagesTable();