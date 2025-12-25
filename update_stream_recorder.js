const fs = require('fs');
const path = require('path');

const filePath = path.join(__dirname, 'android', 'app', 'src', 'main', 'java', 'com', 'anonymous', 'streme', 'recorder', 'StreamRecorderModule.kt');

let content = fs.readFileSync(filePath, 'utf8');

// Add isRecording and getModuleVersion methods before startRecording
const methodsToAdd = `
    @ReactMethod
    fun isRecording(promise: Promise) {
        promise.resolve(isRecording)
    }

    @ReactMethod
    fun getModuleVersion(promise: Promise) {
        promise.resolve("v14-GlDrawerFix")
    }

`;

// Find the startRecording method (handle both Unix and Windows line endings)
let startRecordingIndex = content.indexOf('    @ReactMethod\n    fun startRecording');
if (startRecordingIndex === -1) {
    startRecordingIndex = content.indexOf('    @ReactMethod\r\n    fun startRecording');
}

if (startRecordingIndex === -1) {
    console.error('Could not find startRecording method');
    process.exit(1);
}

// Check if methods already exist
if (content.includes('fun isRecording(promise: Promise)')) {
    console.log('isRecording method already exists');
} else {
    // Insert the new methods before startRecording
    content = content.slice(0, startRecordingIndex) + methodsToAdd + content.slice(startRecordingIndex);
    fs.writeFileSync(filePath, content, 'utf8');
    console.log('Successfully added isRecording and getModuleVersion methods');
}
