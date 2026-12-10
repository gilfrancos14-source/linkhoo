const WebSocket = require('ws');
const jwt = require('jsonwebtoken');

// Configuration
const serverUrl = 'ws://localhost:3001/api/chat/ws';
const testUserId = 'test-user-123';
const testUserType = 'client';
const testMissionId = 'test-mission-456';

// Create a JWT token for testing
const token = jwt.sign(
  { id: testUserId, role: testUserType },
  process.env.ADMIN_JWT_SECRET || 'fallback-secret',
  { expiresIn: '1h' }
);

console.log(`Connecting to WebSocket server: ${serverUrl}`);
console.log(`User ID: ${testUserId}`);
console.log(`User Type: ${testUserType}`);
console.log(`Mission ID: ${testMissionId}`);
console.log(`Token: ${token}`);

// Create WebSocket connection
const ws = new WebSocket(`${serverUrl}?token=${token}&missionId=${testMissionId}`);

ws.on('open', () => {
  console.log('WebSocket connection established');
  
  // Send authentication message
  ws.send(JSON.stringify({
    type: 'auth',
    userId: testUserId,
    userType: testUserType,
    missionId: testMissionId
  }));
  
  // Send a test message
  setTimeout(() => {
    ws.send(JSON.stringify({
      type: 'chat_message',
      missionId: testMissionId,
      senderId: testUserId,
      senderType: testUserType,
      content: 'Hello, this is a test message!'
    }));
  }, 1000);
  
  // Send typing indicator
  setTimeout(() => {
    ws.send(JSON.stringify({
      type: 'typing_start',
      missionId: testMissionId,
      senderId: testUserId,
      senderType: testUserType
    }));
  }, 2000);
  
  // Send read receipt
  setTimeout(() => {
    ws.send(JSON.stringify({
      type: 'message_read',
      missionId: testMissionId,
      messageId: 'test-message-789',
      readerId: testUserId,
      readerType: testUserType
    }));
  }, 3000);
});

ws.on('message', (data) => {
  try {
    const message = JSON.parse(data.toString());
    console.log('Received message:', message);
    
    // Handle authentication success
    if (message.type === 'auth_success') {
      console.log('Authentication successful');
    }
  } catch (error) {
    console.error('Error parsing message:', error);
  }
});

ws.on('error', (error) => {
  console.error('WebSocket error:', error);
});

ws.on('close', (code, reason) => {
  console.log(`WebSocket connection closed with code ${code} and reason: ${reason}`);
  
  // Test with another user
  setTimeout(() => {
    testWithDriver();
  }, 2000);
});

function testWithDriver() {
  const driverToken = jwt.sign(
    { id: 'driver-test-123', role: 'driver' },
    process.env.ADMIN_JWT_SECRET || 'fallback-secret',
    { expiresIn: '1h' }
  );
  
  console.log('\nTesting with driver...');
  console.log(`Driver Token: ${driverToken}`);
  
  const driverWs = new WebSocket(`${serverUrl}?token=${driverToken}&missionId=${testMissionId}`);
  
  driverWs.on('open', () => {
    console.log('Driver WebSocket connection established');
    
    driverWs.send(JSON.stringify({
      type: 'auth',
      userId: 'driver-test-123',
      userType: 'driver',
      missionId: testMissionId
    }));
    
    // Send a response message
    setTimeout(() => {
      driverWs.send(JSON.stringify({
        type: 'chat_message',
        missionId: testMissionId,
        senderId: 'driver-test-123',
        senderType: 'driver',
        content: 'Hello client! I received your message.'
      }));
    }, 1000);
  });
  
  driverWs.on('message', (data) => {
    try {
      const message = JSON.parse(data.toString());
      console.log('Driver received message:', message);
    } catch (error) {
      console.error('Error parsing driver message:', error);
    }
  });
  
  driverWs.on('close', () => {
    console.log('Driver WebSocket connection closed');
    console.log('Test completed');
  });
}