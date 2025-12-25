const fs = require('fs');
const path = require('path');
const content = `sdk.dir=C:\\\\Users\\\\N8\\\\AppData\\\\Local\\\\Android\\\\Sdk\nndk.dir=C:\\\\Users\\\\N8\\\\AppData\\\\Local\\\\Android\\\\Sdk\\\\ndk\\\\27.1.12297006`;
fs.writeFileSync(path.join('android', 'local.properties'), content);
console.log('Restored local.properties with NDK 27.1');
