const fs = require('fs');
const path = require('path');
const filePath = path.join('node_modules', 'react-native-record-screen', 'android', 'src', 'main', 'java', 'com', 'recordscreen', 'RecordScreenModule.kt');
const content = fs.readFileSync(filePath, 'utf8');
const index = content.indexOf('fun startRecording');
console.log(content.substring(index - 50, index + 200));
