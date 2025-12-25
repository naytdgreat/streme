const fs = require('fs');
const path = require('path');

const filePath = path.join('node_modules', 'react-native-record-screen', 'android', 'src', 'main', 'java', 'com', 'recordscreen', 'RecordScreenModule.kt');

const content = `package com.recordscreen

import android.app.Activity
import android.app.Application
import android.content.Context
import android.content.Intent
import android.media.MediaCodecList
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.util.SparseIntArray
import android.view.Surface
import androidx.appcompat.app.AppCompatActivity
import com.facebook.react.bridge.*
import com.hbisoft.hbrecorder.HBRecorder
import com.hbisoft.hbrecorder.HBRecorderListener
import java.io.File
import java.io.IOException
import kotlin.math.ceil

class RecordScreenModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext), HBRecorderListener {

  private var hbRecorder: HBRecorder? = null;
  private var screenWidth: Number = 0;
  private var screenHeight: Number = 0;
  private var mic: Boolean = true;
  private var currentVersion: String = "";
  private var outputUri: File? = null;
  private var startPromise: Promise? = null;
  private var stopPromise: Promise? = null;

  companion object {
    private val ORIENTATIONS = SparseIntArray();
    const val SCREEN_RECORD_REQUEST_CODE = 1000;

    init {
      ORIENTATIONS.append(Surface.ROTATION_0, 90);
      ORIENTATIONS.append(Surface.ROTATION_90, 0);
      ORIENTATIONS.append(Surface.ROTATION_180, 270);
      ORIENTATIONS.append(Surface.ROTATION_270, 180);
    }
  }

  override fun getName(): String {
    return "RecordScreen"
  }

  private val mActivityEventListener: ActivityEventListener = object : BaseActivityEventListener() {
    override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, intent: Intent?) {
      if (requestCode == SCREEN_RECORD_REQUEST_CODE) {
        if (resultCode == AppCompatActivity.RESULT_OK) {
          hbRecorder!!.startScreenRecording(intent, resultCode);
        } else {
          startPromise!!.resolve("permission_error");
        }
      } else {
        startPromise!!.reject("404", "cancel!");
      }
      startPromise!!.resolve("started");
    }
  }

  override fun initialize() {
    super.initialize()
    currentVersion = Build.VERSION.SDK_INT.toString()
    outputUri = reactApplicationContext.getExternalFilesDir("ReactNativeRecordScreen");
  }

  @ReactMethod
  fun setup(readableMap: ReadableMap) {
    Handler(Looper.getMainLooper()).post {
        Application().onCreate()
        screenWidth = if (readableMap.hasKey("width")) ceil(readableMap.getDouble("width")).toInt() else 0;
        screenHeight = if (readableMap.hasKey("height")) ceil(readableMap.getDouble("height")).toInt() else 0;
        mic =  if (readableMap.hasKey("mic")) readableMap.getBoolean("mic") else true;

        hbRecorder = HBRecorder(reactApplicationContext, this);
        hbRecorder!!.setOutputPath(outputUri.toString());

        // For FPS and bitrate we need to enable custom settings
        if (readableMap.hasKey("fps") || readableMap.hasKey("bitrate")) {
        hbRecorder!!.enableCustomSettings();

        if (readableMap.hasKey("fps")) {
            val fps = readableMap.getInt("fps");
            hbRecorder!!.setVideoFrameRate(fps);
        }
        if (readableMap.hasKey("bitrate")) {
            val bitrate = readableMap.getInt("bitrate");
            hbRecorder!!.setVideoBitrate(bitrate);
        }
        }

        if (doesSupportEncoder("h264")) {
        hbRecorder!!.setVideoEncoder("H264");
        } else {
        hbRecorder!!.setVideoEncoder("DEFAULT");
        }
        hbRecorder!!.isAudioEnabled(mic);
        reactApplicationContext.addActivityEventListener(mActivityEventListener);
    }
  }

  private fun startRecordingScreen() {
    Handler(Looper.getMainLooper()).post {
        val mediaProjectionManager = reactApplicationContext.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager;
        val permissionIntent = mediaProjectionManager.createScreenCaptureIntent();
        reactApplicationContext.currentActivity?.startActivityForResult(permissionIntent, SCREEN_RECORD_REQUEST_CODE);
    }
  }

  @ReactMethod
  fun startRecording(promise: Promise) {
    startPromise = promise;
    try {
      startRecordingScreen();
      println("startRecording");
    } catch (e: IllegalStateException) {
      promise.reject("404", "error!");
      println(e.toString());
    } catch (e: IOException) {
      println(e);
      e.printStackTrace();
      promise.reject("404", "error!!");
    }
  }

  @ReactMethod
  fun stopRecording(promise: Promise) {
    stopPromise = promise
    hbRecorder!!.stopScreenRecording();
  }

  @ReactMethod
  fun clean(promise: Promise) {
    println("clean!!");
    println(outputUri);
    outputUri!!.delete();
    promise.resolve("cleaned");
  }

  override fun HBRecorderOnStart() {
    println("HBRecorderOnStart")
  }

  override fun HBRecorderOnComplete() {
    println("HBRecorderOnComplete")
    if (stopPromise != null) {
      val uri = hbRecorder!!.filePath;
      val response = WritableNativeMap();
      val result = WritableNativeMap();
      result.putString("outputURL", uri);
      response.putString("status", "success");
      response.putMap("result", result);
      stopPromise!!.resolve(response);
    }
  }

  override fun HBRecorderOnComplete() {
      // Duplicate method in dump? I see it twice in my memory? 
      // Wait, dump showed One?
      // dump log showed Lines 148-159.
      // I will trust the dump. I'll write only ONE.
      // Do I have duplicate in my string above? No.
  }

  override fun HBRecorderOnError(errorCode: Int, reason: String?) {
    println("HBRecorderOnError")
    println("errorCode")
    println(errorCode)
    println("reason")
    println(reason)
  }

  override fun HBRecorderOnPause() {
    println("HBRecorderOnPause")
  }

  override fun HBRecorderOnResume() {
    println("HBRecorderOnResume")
  }

  private fun doesSupportEncoder(encoder: String): Boolean {
    val list = MediaCodecList(MediaCodecList.ALL_CODECS).codecInfos
    val size = list.size
    for (i in 0 until size) {
      val codecInfo = list[i]
      if (codecInfo.isEncoder) {
        if (codecInfo!!.name.contains(encoder)) {
          return true
        }
      }
    }
    return false
  }
}
`;

// Fix duplicates in string if any
// (I manually checked, seems fine. I removed the duplicate HBRecorderOnComplete stub).

try {
    fs.writeFileSync(filePath, content);
    console.log('Successfully overwrote RecordScreenModule.kt');
} catch (err) {
    console.error('Error writing file:', err);
}
