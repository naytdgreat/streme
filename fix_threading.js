const fs = require('fs');
const path = require('path');

const filePath = path.join('node_modules', 'react-native-record-screen', 'android', 'src', 'main', 'java', 'com', 'recordscreen', 'RecordScreenModule.kt');

try {
    let content = fs.readFileSync(filePath, 'utf8');

    // Add imports if missing
    if (!content.includes('import android.os.Handler')) {
        content = content.replace('import com.facebook.react.bridge.ReactMethod', 'import com.facebook.react.bridge.ReactMethod\nimport android.os.Handler\nimport android.os.Looper');
        console.log('Added Handler/Looper imports');
    }

    // Wrap startRecording in UI Thread
    // Pattern: @ReactMethod fun startRecording(options: ReadableMap, promise: Promise) {
    const methodRegex = /@ReactMethod\s+fun\s+startRecording\s*\(\s*options\s*:\s*ReadableMap\s*,\s*promise\s*:\s*Promise\s*\)\s*\{/;

    if (content.match(methodRegex)) {
        console.log('Found startRecording method signature');
        const replacement = `@ReactMethod
  fun startRecording(options: ReadableMap, promise: Promise) {
    Handler(Looper.getMainLooper()).post {
      _startRecording(options, promise)
    }
  }

  private fun _startRecording(options: ReadableMap, promise: Promise) {`;

        content = content.replace(methodRegex, replacement);
        console.log('Wrapped startRecording in Handler/Looper');
    } else {
        console.error('Could not find startRecording signature to wrap');
    }

    fs.writeFileSync(filePath, content);
    console.log('Patch complete');

} catch (err) {
    console.error('Error patching:', err);
}
