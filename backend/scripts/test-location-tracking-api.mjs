#!/usr/bin/env node

/**
 * API tests for the location tracking system
 * These tests verify the API endpoints for driver and client tracking
 */

import { createServer } from 'http';
import { WebSocket } from 'ws';
import { fetch } from 'node-fetch';

const BASE_URL = 'http://localhost:3001';
const WS_URL = 'ws://localhost:3001/api/ws';

// Test data
const testDriverId = 'test-driver-api-1';
const testClientId = 'test-client-api-1';
const testMissionId = 'test-mission-api-1';

console.log('🧪 Testing Location Tracking API');
console.log('=====================================');

// Helper function to make API requests
async function apiRequest(endpoint, options = {}) {
  const url = `${BASE_URL}${endpoint}`;
  const response = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...options.headers,
    },
    ...options,
  });
  
  const data = await response.json();
  return { response, data };
}

// Test 1: Driver registration
async function testDriverRegistration() {
  console.log('\n📝 Testing driver registration...');
  
  const { response, data } = await apiRequest('/api/drivers/register-step-1', {
    method: 'POST',
    body: JSON.stringify({
      firstName: 'Test',
      lastName: 'Driver',
      email: 'testdriver@example.com',
      phoneNumber: '+2250701234567',
      password: 'test1234',
      address: '123 Test Street, Abidjan',
    }),
  });
  
  if (response.ok) {
    console.log('✅ Driver registration successful');
    return data.driver.id;
  } else {
    console.log('❌ Driver registration failed:', data.error);
    return null;
  }
}

// Test 2: Client login
async function testClientLogin() {
  console.log('\n🔐 Testing client login...');
  
  const { response, data } = await apiRequest('/api/clients/login', {
    method: 'POST',
    body: JSON.stringify({
      email: 'client@example.com',
      password: 'test1234',
    }),
  });
  
  if (response.ok) {
    console.log('✅ Client login successful');
    return data.driver?.id || 'test-client-id';
  } else {
    console.log('❌ Client login failed:', data.error);
    return null;
  }
}

// Test 3: Get available vehicles
async function testGetAvailableVehicles(clientId) {
  console.log('\n🚗 Testing get available vehicles...');
  
  const pickupTime = new Date(Date.now() + 3600000).toISOString();
  const { response, data } = await apiRequest(`/api/taxi-bookings/available-vehicles?clientId=${clientId}&pickupTime=${pickupTime}&pickupLocation=Plateau&destinationLocation=Cocody`, {
    method: 'GET',
  });
  
  if (response.ok) {
    console.log('✅ Got available vehicles:', data.availableVehicles.length);
    return data.availableVehicles[0]?.id;
  } else {
    console.log('❌ Failed to get available vehicles:', data.error);
    return null;
  }
}

// Test 4: Create mission
async function testCreateMission(clientId, vehicleId) {
  console.log('\n🎯 Testing create mission...');
  
  const { response, data } = await apiRequest('/api/taxi-bookings/create-mission', {
    method: 'POST',
    body: JSON.stringify({
      clientId,
      vehicleId,
      pickupAddress: 'Plateau, Abidjan',
      destinationAddress: 'Cocody, Abidjan',
      pickupTime: new Date(Date.now() + 3600000).toISOString(),
      clientPhoneNumber: '+2250701234567',
    }),
  });
  
  if (response.ok) {
    console.log('✅ Mission created successfully:', data.missionId);
    return data.missionId;
  } else {
    console.log('❌ Failed to create mission:', data.error);
    return null;
  }
}

// Test 5: Get client missions
async function testGetClientMissions(clientId) {
  console.log('\n📋 Testing get client missions...');
  
  const { response, data } = await apiRequest(`/api/taxi-bookings/client-missions?clientId=${clientId}`, {
    method: 'GET',
  });
  
  if (response.ok) {
    console.log('✅ Got client missions:', data.missions.length);
    return data.missions[0]?.id;
  } else {
    console.log('❌ Failed to get client missions:', data.error);
    return null;
  }
}

// Test 6: Get driver missions
async function testGetDriverMissions(driverId) {
  console.log('\n📋 Testing get driver missions...');
  
  const { response, data } = await apiRequest(`/api/drivers/missions?driverId=${driverId}`, {
    method: 'GET',
  });
  
  if (response.ok) {
    console.log('✅ Got driver missions:', data.missions.length);
    return data.missions[0]?.id;
  } else {
    console.log('❌ Failed to get driver missions:', data.error);
    return null;
  }
}

// Test 7: Accept mission
async function testAcceptMission(driverId, missionId) {
  console.log('\n✅ Testing accept mission...');
  
  const { response, data } = await apiRequest(`/api/drivers/missions/${missionId}/accept`, {
    method: 'PATCH',
    body: JSON.stringify({
      driverId,
    }),
  });
  
  if (response.ok) {
    console.log('✅ Mission accepted successfully');
    return true;
  } else {
    console.log('❌ Failed to accept mission:', data.error);
    return false;
  }
}

// Test 8: Complete mission
async function testCompleteMission(driverId, missionId) {
  console.log('\n🏁 Testing complete mission...');
  
  const { response, data } = await apiRequest(`/api/drivers/missions/${missionId}/complete`, {
    method: 'PATCH',
    body: JSON.stringify({
      driverId,
    }),
  });
  
  if (response.ok) {
    console.log('✅ Mission completed successfully');
    return true;
  } else {
    console.log('❌ Failed to complete mission:', data.error);
    return false;
  }
}

// Test 9: WebSocket connection
async function testWebSocketConnection() {
  console.log('\n🔌 Testing WebSocket connection...');
  
  return new Promise((resolve) => {
    const ws = new WebSocket(`${WS_URL}?driverId=${testDriverId}`);
    
    ws.on('open', () => {
      console.log('✅ WebSocket connection established');
      ws.close();
      resolve(true);
    });
    
    ws.on('error', (error) => {
      console.log('❌ WebSocket connection failed:', error.message);
      resolve(false);
    });
    
    // Timeout after 5 seconds
    setTimeout(() => {
      if (ws.readyState !== WebSocket.CLOSED) {
        ws.close();
      }
      resolve(false);
    }, 5000);
  });
}

// Test 10: Location update via WebSocket
async function testLocationUpdate() {
  console.log('\n📍 Testing location update via WebSocket...');
  
  return new Promise((resolve) => {
    const ws = new WebSocket(`${WS_URL}?driverId=${testDriverId}`);
    let messageReceived = false;
    
    ws.on('open', () => {
      // Send location update
      const location = {
        latitude: 5.3277,
        longitude: -4.0331,
        timestamp: new Date().toISOString(),
        accuracy: 10,
        speed: 30,
      };
      
      ws.send(JSON.stringify({
        type: 'location_update',
        location,
      }));
    });
    
    ws.on('message', (data) => {
      const message = JSON.parse(data.toString());
      if (message.type === 'location_update') {
        console.log('✅ Location update received');
        messageReceived = true;
        ws.close();
        resolve(true);
      }
    });
    
    ws.on('error', (error) => {
      console.log('❌ WebSocket error:', error.message);
      resolve(false);
    });
    
    // Timeout after 5 seconds
    setTimeout(() => {
      if (ws.readyState !== WebSocket.CLOSED) {
        ws.close();
      }
      resolve(messageReceived);
    }, 5000);
  });
}

// Main test runner
async function runTests() {
  console.log('🚀 Starting API tests...\n');
  
  // Test driver registration
  const driverId = await testDriverRegistration();
  if (!driverId) {
    console.log('❌ Skipping remaining tests due to driver registration failure');
    return;
  }
  
  // Test client login
  const clientId = await testClientLogin();
  if (!clientId) {
    console.log('❌ Skipping remaining tests due to client login failure');
    return;
  }
  
  // Test get available vehicles
  const vehicleId = await testGetAvailableVehicles(clientId);
  if (!vehicleId) {
    console.log('❌ Skipping remaining tests due to get available vehicles failure');
    return;
  }
  
  // Test create mission
  const missionId = await testCreateMission(clientId, vehicleId);
  if (!missionId) {
    console.log('❌ Skipping remaining tests due to create mission failure');
    return;
  }
  
  // Test get client missions
  await testGetClientMissions(clientId);
  
  // Test get driver missions
  await testGetDriverMissions(driverId);
  
  // Test accept mission
  await testAcceptMission(driverId, missionId);
  
  // Test complete mission
  await testCompleteMission(driverId, missionId);
  
  // Test WebSocket connection
  const wsConnected = await testWebSocketConnection();
  if (!wsConnected) {
    console.log('❌ WebSocket connection failed');
    return;
  }
  
  // Test location update
  const locationUpdated = await testLocationUpdate();
  if (!locationUpdated) {
    console.log('❌ Location update failed');
    return;
  }
  
  console.log('\n🎉 All tests passed successfully!');
}

// Handle script termination
process.on('SIGINT', () => {
  console.log('\n🛑 Stopping tests...');
  process.exit(0);
});

// Run tests
runTests().catch((error) => {
  console.error('❌ Test runner error:', error);
  process.exit(1);
});