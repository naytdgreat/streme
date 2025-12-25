const { execSync } = require('child_process');
const path = require('path');

console.log('Forcing rebuild of native code...');

try {
    // Clean only the app module
    console.log('1. Cleaning app build...');
    execSync('cd android && .\\gradlew :app:clean', {
        stdio: 'inherit',
        cwd: path.join(__dirname)
    });

    // Remove .cxx directory
    console.log('2. Removing .cxx cache...');
    execSync('Remove-Item -Recurse -Force android\\app\\.cxx -ErrorAction SilentlyContinue', {
        stdio: 'inherit',
        shell: 'powershell.exe',
        cwd: path.join(__dirname)
    });

    // Build only the app
    console.log('3. Building app...');
    execSync('cd android && .\\gradlew :app:assembleDebug', {
        stdio: 'inherit',
        cwd: path.join(__dirname)
    });

    console.log('\n✅ Native code rebuilt successfully!');
    console.log('Now run: npm run android');

} catch (error) {
    console.error('❌ Build failed:', error.message);
    process.exit(1);
}
