const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

console.log('Installing chat dependencies...');

// Check if package.json exists
const packageJsonPath = path.join(__dirname, '..', 'package.json');
if (!fs.existsSync(packageJsonPath)) {
  console.error('package.json not found');
  process.exit(1);
}

// Read package.json
const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, 'utf8'));

// Add dependencies if not already present
const dependencies = {
  'ws': '^8.14.2',
  'jsonwebtoken': '^9.0.2'
};

const devDependencies = {
  '@types/ws': '^8.5.10',
  'supertest': '^6.3.3',
  'vitest': '^1.0.4'
};

// Add dependencies
for (const [dep, version] of Object.entries(dependencies)) {
  if (!packageJson.dependencies[dep]) {
    packageJson.dependencies[dep] = version;
    console.log(`Added dependency: ${dep}@${version}`);
  }
}

// Add dev dependencies
for (const [dep, version] of Object.entries(devDependencies)) {
  if (!packageJson.devDependencies[dep]) {
    packageJson.devDependencies[dep] = version;
    console.log(`Added dev dependency: ${dep}@${version}`);
  }
}

// Write package.json back
fs.writeFileSync(packageJsonPath, JSON.stringify(packageJson, null, 2));

// Install dependencies
try {
  console.log('Installing npm dependencies...');
  execSync('npm install', { stdio: 'inherit' });
  
  console.log('Installing development dependencies...');
  execSync('npm install --save-dev', { stdio: 'inherit' });
  
  console.log('Chat dependencies installed successfully!');
} catch (error) {
  console.error('Error installing dependencies:', error);
  process.exit(1);
}

console.log('\nNext steps:');
console.log('1. Run the database initialization script:');
console.log('   node src/scripts/init-messages-table.js');
console.log('\n2. Run the tests to verify the chat functionality:');
console.log('   npm test -- messages.test.ts');
console.log('\n3. Test the WebSocket connection:');
console.log('   node src/scripts/test-chat-websocket.js');