#!/usr/bin/env node

/**
 * Script to run all tests for the location tracking system
 * This script runs unit tests, integration tests, and API tests
 */

import { exec } from 'child_process';
import { promisify } from 'util';

const execAsync = promisify(exec);

console.log('🧪 Running all location tracking tests...');
console.log('=====================================');

async function runCommand(command, description) {
  console.log(`\n📋 ${description}...`);
  try {
    const { stdout, stderr } = await execAsync(command);
    if (stderr) {
      console.log('⚠️  Warnings:', stderr);
    }
    console.log('✅ Success');
    return true;
  } catch (error) {
    console.log('❌ Failed:', error.message);
    return false;
  }
}

async function main() {
  let allTestsPassed = true;
  
  // Run unit tests
  allTestsPassed = await runCommand(
    'npm test -- --testNamePattern="LocationTracking"',
    'Running unit tests'
  ) && allTestsPassed;
  
  // Run integration tests
  allTestsPassed = await runCommand(
    'npm run test:integration',
    'Running integration tests'
  ) && allTestsPassed;
  
  // Run API tests
  allTestsPassed = await runCommand(
    'node scripts/test-location-tracking-api.mjs',
    'Running API tests'
  ) && allTestsPassed;
  
  // Run E2E tests
  console.log('\n📱 Running E2E tests...');
  try {
    // Start the server in the background
    console.log('🚀 Starting server...');
    const serverProcess = exec('npm run dev');
    
    // Wait for server to start
    await new Promise(resolve => setTimeout(resolve, 5000));
    
    // Run E2E tests
    const { stdout, stderr } = await execAsync('npm run test:e2e -- --project=chromium --headed --grep="Location tracking"');
    
    // Stop the server
    serverProcess.kill();
    
    if (stderr) {
      console.log('⚠️  Warnings:', stderr);
    }
    console.log('✅ E2E tests success');
  } catch (error) {
    console.log('❌ E2E tests failed:', error.message);
    allTestsPassed = false;
  }
  
  // Summary
  console.log('\n📊 Test Summary');
  console.log('===============');
  
  if (allTestsPassed) {
    console.log('🎉 All tests passed successfully!');
    process.exit(0);
  } else {
    console.log('❌ Some tests failed!');
    process.exit(1);
  }
}

// Handle script termination
process.on('SIGINT', () => {
  console.log('\n🛑 Stopping tests...');
  process.exit(0);
});

// Run tests
main().catch((error) => {
  console.error('❌ Test runner error:', error);
  process.exit(1);
});