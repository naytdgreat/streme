const fs = require('fs');
const path = require('path');

const dir = 'android/app/src/main/java/com/anonymous/streme/recorder';
const file = 'StreamRecorderModule.kt';
const content = `package com.anonymous.streme.recorder

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.view.Surface
import com.facebook.react.bridge.*
import com.oney.WebRTCModule.WebRTCModule
import com.oney.WebRTCModule.EglUtils
import org.webrtc.EglBase
import org.webrtc.VideoFrame
import org.webrtc.VideoFrameDrawer
import org.webrtc.VideoSink
import org.webrtc.VideoTrack
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer

class StreamRecorderModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {
    private val TAG = "StreamRecorder_v9"
    
    private var encoder: MediaCodec? = null
    private var muxer: MediaMuxer? = null
    private var inputSurface: Surface? = null
    private var trackIndex = -1
    private var isRecording = false
    private var isMuxerStarted = false
    private var videoTrack: VideoTrack? = null
    private var frameCount = 0
    
    private var width = 1280
    private var height = 720
    private var bitrate = 2500000
    private var frameRate = 30
    private var iframeInterval = 5
    
    private var eglBase: EglBase? = null
    private var videoFrameDrawer: VideoFrameDrawer? = null
    
    // CRITICAL FIX: Use main thread for rendering to avoid EGL context issues
    private val mainHandler = Handler(android.os.Looper.getMainLooper())
    private var drainThread: Thread? = null
    
    private val videoSink = object : VideoSink {
        override fun onFrame(frame: VideoFrame) {
            if (!isRecording) return
            
            frameCount++
            
            // Render on main thread where EGL context is valid
            mainHandler.post {
                if (!isRecording) return@post
                try {
                    val egl = eglBase ?: return@post
                    egl.makeCurrent()
                    videoFrameDrawer?.drawFrame(frame, null, null, 0, 0, width, height)
                    egl.swapBuffers()
                    
                    if (frameCount % 30 == 0) {
                        Log.d(TAG, "Drew frame #" + frameCount)
                    }
                } catch (e: Exception) {
                    Log.e(TAG, "Render error: " + e.message)
                }
            }
        }
    }

    override fun getName(): String {
        return "StreamRecorder"
    }

    @ReactMethod
    fun isRecording(promise: Promise) {
        promise.resolve(isRecording)
    }

    @ReactMethod
    fun startRecording(streamId: String, filePath: String, promise: Promise) {
        Log.d(TAG, "=== START v9 ===")
        
        if (isRecording) {
            promise.resolve(false)
            return
        }

        try {
            val webrtcModule = reactApplicationContext.getNativeModule(WebRTCModule::class.java)
            if (webrtcModule == null) {
                promise.reject("ERROR", "WebRTC not found")
                return
            }

            val localStreamsField = WebRTCModule::class.java.getDeclaredField("localStreams")
            localStreamsField.isAccessible = true
            val localStreams = localStreamsField.get(webrtcModule) as? Map<*, *>
            val mediaStream = localStreams?.get(streamId) as? org.webrtc.MediaStream
            
            if (mediaStream == null || mediaStream.videoTracks.isEmpty()) {
                promise.reject("ERROR", "Stream not found")
                return
            }

            videoTrack = mediaStream.videoTracks[0]
            val sharedContext = EglUtils.getRootEglBaseContext()

            prepareEncoder(filePath, sharedContext)
            
            videoTrack?.addSink(videoSink)
            isRecording = true
            isMuxerStarted = false
            frameCount = 0
            
            drainThread = Thread { drainEncoder() }
            drainThread?.start()
            
            Log.d(TAG, "Started successfully")
            promise.resolve(true)
        } catch (e: Exception) {
            Log.e(TAG, "Start failed", e)
            promise.reject("ERROR", e.message)
            cleanup()
        }
    }

    private fun prepareEncoder(outputPath: String, sharedContext: EglBase.Context?) {
        val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height)
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
        format.setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
        format.setInteger(MediaFormat.KEY_FRAME_RATE, frameRate)
        format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, iframeInterval)

        encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        encoder?.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        inputSurface = encoder?.createInputSurface()
        encoder?.start()

        muxer = MediaMuxer(outputPath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        
        eglBase = EglBase.create(sharedContext, EglBase.CONFIG_RECORDABLE)
        eglBase?.createSurface(inputSurface)
        videoFrameDrawer = VideoFrameDrawer()
        
        Log.d(TAG, "Encoder ready")
    }

    private fun drainEncoder() {
        val bufferInfo = MediaCodec.BufferInfo()
        var packetCount = 0
        
        while (isRecording) {
            val codec = encoder ?: break
            try {
                val index = codec.dequeueOutputBuffer(bufferInfo, 10000)
                
                if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    trackIndex = muxer?.addTrack(codec.outputFormat) ?: -1
                    if (trackIndex != -1) {
                        muxer?.start()
                        isMuxerStarted = true
                        Log.d(TAG, "Muxer started")
                    }
                } else if (index >= 0) {
                    val data = codec.getOutputBuffer(index)
                    if (data != null && isMuxerStarted) {
                        data.position(bufferInfo.offset)
                        data.limit(bufferInfo.offset + bufferInfo.size)
                        muxer?.writeSampleData(trackIndex, data, bufferInfo)
                        packetCount++
                    }
                    codec.releaseOutputBuffer(index, false)
                }
            } catch (e: Exception) {
                Log.e(TAG, "Drain error: " + e.message)
            }
        }
        Log.d(TAG, "Drain done. Packets: " + packetCount)
    }

    @ReactMethod
    fun stopRecording(promise: Promise) {
        Log.d(TAG, "=== STOP === Frames: " + frameCount)
        
        if (!isRecording) {
            promise.resolve(true)
            return
        }

        isRecording = false
        videoTrack?.removeSink(videoSink)
        
        Thread {
            try {
                Thread.sleep(500)
                drainThread?.join(2000)
                cleanup()
                promise.resolve(true)
            } catch (e: Exception) {
                promise.reject("ERROR", e.message)
            }
        }.start()
    }

    private fun cleanup() {
        try { encoder?.stop() } catch (e: Exception) {}
        try { encoder?.release() } catch (e: Exception) {}
        encoder = null

        if (isMuxerStarted) {
            try { muxer?.stop() } catch (e: Exception) {}
        } else {
            Log.w(TAG, "Muxer never started!")
        }
        
        try { muxer?.release() } catch (e: Exception) {}
        muxer = null

        mainHandler.post {
            try {
                eglBase?.release()
                videoFrameDrawer?.release()
                inputSurface?.release()
            } catch (e: Exception) {}
        }

        eglBase = null
        videoFrameDrawer = null
        inputSurface = null
        videoTrack = null
        drainThread = null
        
        Log.d(TAG, "Cleanup done")
    }
}
`;

if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
}

fs.writeFileSync(path.join(dir, file), content);
console.log('Successfully updated StreamRecorderModule.kt to v9 (main thread rendering)');
