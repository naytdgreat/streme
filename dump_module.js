const fs = require('fs');
const path = require('path');
const filePath = path.join('node_modules', 'react-native-record-screen', 'android', 'src', 'main', 'java', 'com', 'recordscreen', 'RecordScreenModule.kt');
fs.copyFileSync(filePath, 'RecordScreenModule_dump.txt');
