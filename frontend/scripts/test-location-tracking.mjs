#!/usr/bin/env node

/**
 * Script to test the location tracking system
 * This script simulates a driver and a client to test the WebSocket connection
 */

import WebSocket from 'ws';
import { randomUUID } from 'crypto';

// Configuration
const WS_URL = 'ws://localhost:3001/api/ws';
const DRIVER_ID = `driver-${randomUUID()}`;
const CLIENT_ID = `client-${randomUUID()}`;

console.log('🚗 Testing Location Tracking System');
console.log(`Driver ID: ${DRIVER_ID}`);
console.log(`Client ID: ${CLIENT_ID}`);
console.log('=====================================');

// Test driver WebSocket connection
console.log('\n📡 Connecting driver WebSocket...');
const driverWs = new WebSocket(`${WS_URL}?driverId=${DRIVER_ID}`);

driverWs.on('open', () => {
  console.log('✅ Driver connected to WebSocket');
  
  // Simulate location updates
  console.log('\n📍 Simulating location updates...');
  let counter = 0;
  
  const locationInterval = setInterval(() => {
    const location = {
      latitude: 5.3277 + (Math.random() - 0.5) * 0.01,
      longitude: -4.0331 + (Math.random() - 0.5) * 0.01,
      accuracy: Math.random() * 20,
      speed: Math.random() * 60
    };
    
    driverWs.send(JSON.stringify({
      type: 'location_update',
      location
    }));
    
    counter++;
    console.log(`📍 Location update #${counter}: ${location.latitude.toFixed(6)}, ${location.longitude.toFixed(6)}`);
    
    if (counter >= 5) {
      clearInterval(locationInterval);
      testClientConnection();
    }
  }, 2000);
});

driverWs.on('message', (data) => {
  const message = JSON.parse(data.toString());
  console.log(`📥 Driver received: ${message.type}`);
});

driverWs.on('error', (error) => {
  console.error('❌ Driver WebSocket error:', error);
});

driverWs.on('close', () => {
  console.log('🔌 Driver disconnected');
});

// Test client WebSocket connection
function testClientConnection() {
  console.log('\n📱 Connecting client WebSocket...');
  const clientWs = new WebSocket(`${WS_URL}?clientId=${CLIENT_ID}`);

  clientWs.on('open', () => {
    console.log('✅ Client connected to WebSocket');
    
    // Request to track the driver
    clientWs.send(JSON.stringify({
      type: 'track_driver',
      driverId: DRIVER_ID
    }));
    
    console.log('🔍 Client requested to track driver');
    
    // Listen for location updates
    clientWs.on('message', (data) => {
      const message = JSON.parse(data.toString());
      
      if (message.type === 'driver_location_update') {
        const location = message.location;
        console.log(`📡 Client received location update: ${location.latitude.toFixed(6)}, ${location.longitude.toFixed(6)}`);
      } else {
        console.log(`📥 Client received: ${message.type}`);
      }
    });
    
    // Close connections after a while
    setTimeout(() => {
      console.log('\n🔌 Closing connections...');
      clientWs.close();
      driverWs.close();
      console.log('✅ Test completed');
    }, 10000);
  });

  clientWs.on('error', (error) => {
    console.error('❌ Client WebSocket error:', error);
  });

  clientWs.on('close', () => {
    console.log('🔌 Client disconnected');
  });
}

// Handle script termination
process.on('SIGINT', () => {
  console.log('\n🛑 Stopping test...');
  driverWs.close();
  process.exit(0);
});