import { pool } from '../db/pool';
import { readFileSync } from 'fs';
import { join } from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

async function initDatabase() {
  const client = await pool.connect();
  
  try {
    console.log('Initializing database...');
    
    // Read and execute SQL files
    const sqlFiles = [
      'create-messages-table.sql',
      'create-drivers-table.sql',
      'create-clients-table.sql',
      'create-missions-table.sql',
      'create-vehicles-table.sql'
    ];
    
    for (const sqlFile of sqlFiles) {
      try {
        const sqlPath = join(__dirname, sqlFile);
        const sql = readFileSync(sqlPath, 'utf8');
        
        console.log(`Executing ${sqlFile}...`);
        await client.query(sql);
        console.log(`✅ ${sqlFile} executed successfully`);
      } catch (error) {
        console.error(`❌ Error executing ${sqlFile}:`, error.message);
        
        // Continue with other files if this one fails
        if (sqlFile === 'create-messages-table.sql') {
          console.log('⚠️  Continuing with other tables...');
        }
      }
    }
    
    // Insert test data
    console.log('Inserting test data...');
    
    // Insert test client
    const clientResult = await client.query(
      `INSERT INTO clients (first_name, last_name, email, phone_number, device_token)
       VALUES ('Test', 'Client', 'test@example.com', '1234567890', 'test-client-token')
       RETURNING id`
    );
    const clientId = clientResult.rows[0].id;
    console.log(`✅ Test client inserted with ID: ${clientId}`);
    
    // Insert test driver
    const driverResult = await client.query(
      `INSERT INTO drivers (first_name, last_name, email, phone_number, status, is_available, is_online, device_token)
       VALUES ('Test', 'Driver', 'driver@example.com', '0987654321', 'active', true, true, 'test-driver-token')
       RETURNING id`
    );
    const driverId = driverResult.rows[0].id;
    console.log(`✅ Test driver inserted with ID: ${driverId}`);
    
    // Insert test vehicle
    const vehicleResult = await client.query(
      `INSERT INTO vehicles (driver_id, brand, model, year, type, has_ac, has_wifi, license_plate, photos, is_active)
       VALUES ($1, 'Toyota', 'Corolla', 2020, 'sedan', true, true, 'AB-123-CD', '{}', true)
       RETURNING id`,
      [driverId]
    );
    const vehicleId = vehicleResult.rows[0].id;
    console.log(`✅ Test vehicle inserted with ID: ${vehicleId}`);
    
    // Insert test mission
    const missionResult = await client.query(
      `INSERT INTO missions (client_id, driver_id, vehicle_id, pickup_address, destination_address, price, pickup_time, status)
       VALUES ($1, $2, $3, 'Test Pickup', 'Test Destination', 5000, NOW(), 'pending')
       RETURNING id`,
      [clientId, driverId, vehicleId]
    );
    const missionId = missionResult.rows[0].id;
    console.log(`✅ Test mission inserted with ID: ${missionId}`);
    
    // Insert test messages
    const messages = [
      { content: 'Bonjour, je suis en route pour vous récupérer', sender_id: driverId, sender_type: 'driver', mission_id: missionId },
      { content: 'Parfait, je vous attends', sender_id: clientId, sender_type: 'client', mission_id: missionId }
    ];
    
    for (const message of messages) {
      await client.query(
        `INSERT INTO messages (mission_id, content, sender_id, sender_type)
         VALUES ($1, $2, $3, $4)`,
        [message.mission_id, message.content, message.sender_id, message.sender_type]
      );
    }
    
    console.log(`✅ Test messages inserted`);
    
    console.log('\n🎉 Database initialization completed successfully!');
    console.log('\nTest data created:');
    console.log(`- Client ID: ${clientId}`);
    console.log(`- Driver ID: ${driverId}`);
    console.log(`- Vehicle ID: ${vehicleId}`);
    console.log(`- Mission ID: ${missionId}`);
    
  } catch (error) {
    console.error('❌ Error initializing database:', error);
    process.exit(1);
  } finally {
    client.release();
    await pool.end();
  }
}

initDatabase();