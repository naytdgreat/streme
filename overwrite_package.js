const fs = require('fs');
const path = require('path');

const filePath = path.join('node_modules', 'react-native-record-screen', 'android', 'src', 'main', 'java', 'com', 'recordscreen', 'RecordScreenPackage.kt');

const newContent = `package com.recordscreen

import com.facebook.react.ReactPackage
import com.facebook.react.bridge.NativeModule
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.uimanager.ViewManager
import java.util.Arrays
import java.util.Collections

class RecordScreenPackage : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext): List<NativeModule> {
    return Arrays.asList<NativeModule>(RecordScreenModule(reactContext))
  }

  override fun createViewManagers(reactContext: ReactApplicationContext): List<ViewManager<*, *>> {
    return emptyList<ViewManager<*, *>>()
  }
}
`;

fs.writeFileSync(filePath, newContent, 'utf8');
console.log('Patched RecordScreenPackage.kt');
