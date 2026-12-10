const { spawn } = require('child_process');
const path = require('path');

console.log('Running chat-related tests...\n');

// Test files to run
const testFiles = [
  'src/routes/messages.test.ts',
  'src/services/chatWebSocket.test.ts',
  'src/middleware/websocketAuth.test.ts',
  'src/middleware/rateLimiterWebSocket.test.ts',
  'src/utils/chatRoomManager.test.ts'
];

// Run each test file
testFiles.forEach((testFile) => {
  console.log(`\n🧪 Running: ${testFile}`);
  
  const testProcess = spawn('npx', [
    'vitest',
    'run',
    testFile,
    '--config',
    path.join(__dirname, '..', 'vitest.config.ts')
  ], {
    stdio: 'inherit',
    cwd: path.join(__dirname, '..')
  });
  
  testProcess.on('close', (code) => {
    if (code === 0) {
      console.log(`✅ ${testFile} passed`);
    } else {
      console.log(`❌ ${testFile} failed with code ${code}`);
    }
  });
  
  testProcess.on('error', (error) => {
    console.error(`❌ Error running ${testFile}:`, error);
  });
});

// Run all tests together at the end
const allTestsProcess = spawn('npx', [
  'vitest',
  'run',
  '--config',
  path.join(__dirname, '..', 'vitest.config.ts')
], {
  stdio: 'inherit',
  cwd: path.join(__dirname, '..')
});

allTestsProcess.on('close', (code) => {
  console.log('\n🎉 All chat tests completed');
  if (code === 0) {
    console.log('✅ All tests passed!');
  } else {
    console.log('❌ Some tests failed');
  }
  
  process.exit(code);
});

allTestsProcess.on('error', (error) => {
  console.error('❌ Error running all tests:', error);
  process.exit(1);
});