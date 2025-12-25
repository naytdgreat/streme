const fs = require('fs');
const path = require('path');

const manifestPath = path.join('android', 'app', 'src', 'main', 'AndroidManifest.xml');

if (!fs.existsSync(manifestPath)) {
    console.error('AndroidManifest.xml not found at', manifestPath);
    process.exit(1);
}

let content = fs.readFileSync(manifestPath, 'utf8');
let changed = false;

const permissions = [
    'android.permission.FOREGROUND_SERVICE',
    'android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION',
    'android.permission.POST_NOTIFICATIONS'
];

permissions.forEach(perm => {
    if (!content.includes(perm)) {
        content = content.replace('</manifest>', `  <uses-permission android:name="${perm}"/>\n</manifest>`);
        console.log(`Added permission: ${perm}`);
        changed = true;
    }
});

const serviceFragment = `
    <service
        android:name="com.hbisoft.hbrecorder.ScreenRecordService"
        android:foregroundServiceType="mediaProjection"
        android:exported="false" />`;

if (!content.includes('com.hbisoft.hbrecorder.ScreenRecordService')) {
    content = content.replace('</application>', `${serviceFragment}\n  </application>`);
    console.log('Added ScreenRecordService');
    changed = true;
}

if (changed) {
    fs.writeFileSync(manifestPath, content);
    console.log('Successfully updated AndroidManifest.xml');
} else {
    console.log('No changes needed for AndroidManifest.xml');
}
