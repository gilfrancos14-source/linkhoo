#!/usr/bin/env node

/**
 * Script to run driver-related migrations
 * This script will create the necessary tables for the driver system
 */

import { spawn } from 'child_process';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const migrationsDir = join(__dirname, '../supabase/migrations');

console.log('Running driver migrations...');

// Run the migrate CLI
const migrateProcess = spawn('tsx', [
  'src/db/migrateCli.ts',
  '--yes'
], {
  cwd: process.cwd(),
  stdio: 'inherit'
});

migrateProcess.on('close', (code) => {
  if (code === 0) {
    console.log('Driver migrations completed successfully!');
    process.exit(0);
  } else {
    console.error(`Migration failed with exit code: ${code}`);
    process.exit(1);
  }
});

migrateProcess.on('error', (error) => {
  console.error('Failed to start migration:', error);
  process.exit(1);
});