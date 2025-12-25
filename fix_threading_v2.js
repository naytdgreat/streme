const fs = require('fs');
const path = require('path');

const filePath = path.join('node_modules', 'react-native-record-screen', 'android', 'src', 'main', 'java', 'com', 'recordscreen', 'RecordScreenModule.kt');

try {
    let content = fs.readFileSync(filePath, 'utf8');

    // Add imports if missing
    if (!content.includes('import android.os.Handler')) {
        // Find existing import
        content = content.replace(/import\s+com\.facebook\.react\.bridge\.ReactMethod/, 'import com.facebook.react.bridge.ReactMethod\nimport android.os.Handler\nimport android.os.Looper');
        console.log('Added Handler/Looper imports');
    }

    // Loose match
    // Search for "fun startRecording" and the following brace
    const index = content.indexOf('fun startRecording');
    if (index !== -1) {
        console.log('Found "fun startRecording" at index', index);

        // Find the opening brace
        const braceIndex = content.indexOf('{', index);
        if (braceIndex !== -1) {
            const before = content.substring(0, index); // "... @ReactMethod \n  "
            const signature = content.substring(index, braceIndex + 1); // "fun startRecording(...) {"
            const after = content.substring(braceIndex + 1);

            // Reconstruct:
            // 1. imports (handled)
            // 2. @ReactMethod (should be in 'before')
            // 3. fun startRecording(...) {
            // 4. Handler(Looper.getMainLooper()).post { _startRecording(...) } }
            // 5. private fun _startRecording(...) {
            // 6. 'after' content

            // Extract argument names just in case they differ? 
            // Assert options and promise are the names
            // "fun startRecording(options: ReadableMap, promise: Promise)"

            console.log('Signature found:', signature);

            const newCode = `fun startRecording(options: ReadableMap, promise: Promise) {
    Handler(Looper.getMainLooper()).post {
      _startRecording(options, promise)
    }
  }

  private fun _startRecording(options: ReadableMap, promise: Promise) {`;

            // Replace the original signature with newCode
            // Note: Use string replace carefully
            content = content.replace(signature, newCode);
            console.log('Applied wrapper patch');
        }
    } else {
        console.error('Could not find "fun startRecording" string');
    }

    fs.writeFileSync(filePath, content);
    console.log('Patch V2 complete');

} catch (err) {
    console.error('Error patching:', err);
}
