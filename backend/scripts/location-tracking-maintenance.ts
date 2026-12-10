#!/usr/bin/env node

import { initializeLocationTrackingTables, cleanupOldLocationHistory, getLocationTrackingStats } from '../src/db/initLocationTracking';
import { shutdownPool } from '../src/db/pool';

/**
 * Maintenance script for location tracking system
 * 
 * Usage:
 * - Clean up old location history: npm run location-tracking:cleanup
 * - Get location tracking statistics: npm run location-tracking:stats
 * - Initialize location tracking tables: npm run location-tracking:init
 * - Run all maintenance tasks: npm run location-tracking:maintenance
 */

async function main() {
  const command = process.argv[2] || 'maintenance';

  try {
    switch (command) {
      case 'init':
        console.log('Initializing location tracking tables...');
        await initializeLocationTrackingTables();
        console.log('Location tracking tables initialized successfully');
        break;

      case 'cleanup':
        console.log('Cleaning up old location history...');
        await cleanupOldLocationHistory();
        console.log('Location history cleanup completed');
        break;

      case 'stats':
        console.log('Getting location tracking statistics...');
        const stats = await getLocationTrackingStats();
        console.log('Location Tracking Statistics:');
        console.log(`Total Drivers: ${stats.totalDrivers}`);
        console.log(`Online Drivers: ${stats.onlineDrivers}`);
        console.log(`Active Drivers: ${stats.activeDrivers}`);
        console.log(`Total Location Updates: ${stats.totalLocationUpdates}`);
        break;

      case 'maintenance':
        console.log('Running location tracking maintenance tasks...');
        
        console.log('\n1. Initializing location tracking tables...');
        await initializeLocationTrackingTables();
        
        console.log('\n2. Cleaning up old location history...');
        await cleanupOldLocationHistory();
        
        console.log('\n3. Getting location tracking statistics...');
        const maintenanceStats = await getLocationTrackingStats();
        console.log('\nLocation Tracking Statistics:');
        console.log(`Total Drivers: ${maintenanceStats.totalDrivers}`);
        console.log(`Online Drivers: ${maintenanceStats.onlineDrivers}`);
        console.log(`Active Drivers: ${maintenanceStats.activeDrivers}`);
        console.log(`Total Location Updates: ${maintenanceStats.totalLocationUpdates}`);
        
        console.log('\nMaintenance completed successfully');
        break;

      default:
        console.error(`Unknown command: ${command}`);
        console.log('Available commands: init, cleanup, stats, maintenance');
        process.exit(1);
    }
  } catch (error) {
    console.error('Error running location tracking maintenance:', error);
    process.exit(1);
  } finally {
    await shutdownPool();
  }
}

main();