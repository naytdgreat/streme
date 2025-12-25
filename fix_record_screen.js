const fs = require('fs');
const path = require('path');

const filePath = path.join('node_modules', 'react-native-record-screen', 'android', 'src', 'main', 'java', 'com', 'recordscreen', 'RecordScreenModule.kt');

try {
    let content = fs.readFileSync(filePath, 'utf8');
    console.log('Read file, size:', content.length);

    // Fix 1: Unresolved reference 'currentActivity'
    // Replace "currentActivity.startActivityForResult" with "reactApplicationContext.currentActivity?.startActivityForResult"
    // Also replacing standalone "currentActivity" usage if likely.

    // The error says: 104:5 Unresolved reference 'currentActivity'
    // 104:23 Unresolved reference 'startActivityForResult'

    // Likely:
    // currentActivity.startActivityForResult(intent, SCREEN_RECORD_REQUEST_CODE)

    if (content.includes('currentActivity.startActivityForResult')) {
        console.log('Found currentActivity.startActivityForResult');
        content = content.replace(
            /currentActivity\.startActivityForResult/g,
            'reactApplicationContext.currentActivity?.startActivityForResult'
        );
    } else if (content.includes('currentActivity!!.startActivityForResult')) {
        console.log('Found currentActivity!!.startActivityForResult');
        content = content.replace(
            /currentActivity!!\.startActivityForResult/g,
            'reactApplicationContext.currentActivity?.startActivityForResult'
        );
    } else {
        console.log('Could not find specific string, printing snippet around expected area:');
        // Let's print the area
        const match = content.match(/.{0,50}startActivityForResult.{0,50}/);
        if (match) console.log('Snippet:', match[0]);

        // Try generic replacement
        // If it looks like `activity.startActivityForResult`... no it is currentActivity.
        // Maybe it is `this.currentActivity`?

        // I will attempt a broader replace if simple one fails.
        // Or I can just replace the whole line if I knew it.

    }

    // Another potential fix: "getCurrentActivity()" instead of currentActivity property
    // content = content.replace(/currentActivity/g, 'currentActivity!!'); 

    // Let's write it back if changed
    fs.writeFileSync(filePath, content);
    console.log('Patched RecordScreenModule.kt');

} catch (err) {
    console.error('Error patching:', err);
}
