#!/usr/bin/env node

/**
 * Script to seed driver data for testing
 * This script will create test drivers, vehicles, and missions
 */

import { pool } from '../src/db/pool.js';
import { hashPassword } from '../src/utils/password.js';

async function seedDrivers() {
  try {
    console.log('Seeding driver data...');

    // Create a test driver
    const hashedPassword = await hashPassword('test1234');
    
    const driverResult = await pool.query(
      `INSERT INTO drivers (
        first_name, last_name, email, phone_number, password, address, 
        status, current_step, balance
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
      RETURNING id`,
      [
        'John',
        'Doe',
        'driver@example.com',
        '+2250701234567',
        hashedPassword,
        '123 Test Street, Abidjan, Côte d\'Ivoire',
        'verified',
        'completed',
        15000.00
      ]
    );

    const driverId = driverResult.rows[0].id;

    // Create a test vehicle
    await pool.query(
      `INSERT INTO vehicles (
        driver_id, brand, model, year, type, has_ac, has_wifi, license_plate, photos
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        driverId,
        'Toyota',
        'Corolla',
        2020,
        'sedan',
        true,
        false,
        'AB123CD',
        ['images/car1.jpg', 'images/car2.jpg']
      ]
    );

    // Create a test client
    const clientResult = await pool.query(
      `INSERT INTO clients (
        first_name, last_name, email, phone_number, password
      ) VALUES ($1, $2, $3, $4, $5)
      RETURNING id`,
      [
        'Alice',
        'Smith',
        'client@example.com',
        '+2250709876543',
        hashedPassword
      ]
    );

    const clientId = clientResult.rows[0].id;

    // Create a test mission
    await pool.query(
      `INSERT INTO missions (
        client_id, driver_id, pickup_address, destination_address, 
        pickup_location, destination_location, price, status
      ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        clientId,
        driverId,
        'Plateau, Abidjan',
        'Cocody, Abidjan',
        '{"address": "Plateau, Abidjan", "lat": 5.3277, "lng": -4.0331}',
        '{"address": "Cocody, Abidjan", "lat": 5.3547, "lng": -3.9846}',
        5000.00,
        'completed'
      ]
    );

    console.log('Driver data seeded successfully!');
    console.log(`Test driver ID: ${driverId}`);
    console.log(`Test client ID: ${clientId}`);
    
    process.exit(0);
    
  } catch (error) {
    console.error('Error seeding driver data:', error);
    process.exit(1);
  } finally {
    await pool.end();
  }
}

seedDrivers();