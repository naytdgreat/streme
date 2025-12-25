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
    private val TAG = "StreamRecorder_v8"
    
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
    
    private var renderThread: HandlerThread? = null
    private var renderHandler: Handler? = null
    private var drainThread: Thread? = null
    
    private var eglBase: EglBase? = null
    private var videoFrameDrawer: VideoFrameDrawer? = null
    
    private val videoSink = object : VideoSink {
        override fun onFrame(frame: VideoFrame) {
            if (!isRecording) return
            
            frameCount++
            if (frameCount % 30 == 0) {
                Log.d(TAG, "Received frame #" + frameCount)
            }
            
            // Post to dedicated render thread to avoid blocking encoder or UI
            renderHandler?.post {
                if (!isRecording) return@post
                try {
                    val egl = eglBase ?: return@post
                    egl.makeCurrent()
                    videoFrameDrawer?.drawFrame(frame, null, null, 0, 0, width, height)
                    egl.swapBuffers()
                } catch (e: Exception) {
                    Log.e(TAG, "Render failed: " + e.message)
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
        Log.d(TAG, "=== START RECORDING ===")
        Log.d(TAG, "Stream ID: " + streamId)
        Log.d(TAG, "File path: " + filePath)
        
        if (isRecording) {
            Log.w(TAG, "Already recording")
            promise.resolve(false)
            return
        }

        try {
            val webrtcModule = reactApplicationContext.getNativeModule(WebRTCModule::class.java)
            if (webrtcModule == null) {
                Log.e(TAG, "WebRTCModule not found")
                promise.reject("WEBRTC_NOT_FOUND", "WebRTCModule not found")
                return
            }

            // Using reflection to get access to localStreams map
            val localStreamsField = WebRTCModule::class.java.getDeclaredField("localStreams")
            localStreamsField.isAccessible = true
            val localStreams = localStreamsField.get(webrtcModule) as? Map<*, *>
            val mediaStream = localStreams?.get(streamId) as? org.webrtc.MediaStream
            
            if (mediaStream == null || mediaStream.videoTracks.isEmpty()) {
                Log.e(TAG, "MediaStream not found or empty")
                promise.reject("STREAM_NOT_FOUND", "MediaStream empty or missing")
                return
            }

            videoTrack = mediaStream.videoTracks[0]
            Log.d(TAG, "Got video track: " + videoTrack)
            
            val sharedContext = EglUtils.getRootEglBaseContext()
            Log.d(TAG, "Got EGL context: " + sharedContext)

            prepareResources(filePath, sharedContext)
            
            videoTrack?.addSink(videoSink)
            Log.d(TAG, "Added video sink")
            
            isRecording = true
            isMuxerStarted = false
            frameCount = 0
            
            // Start background encoder drainage in a NON-BLOCKING thread
            drainThread = Thread {
                drainEncoder()
            }
            drainThread?.start()
            
            Log.d(TAG, "Recording started successfully")
            promise.resolve(true)
        } catch (e: Exception) {
            Log.e(TAG, "Start failed: " + e.message, e)
            promise.reject("START_ERROR", e.message)
            internalCleanup()
        }
    }

    private fun prepareResources(outputPath: String, sharedContext: EglBase.Context?) {
        Log.d(TAG, "Preparing encoder resources")
        
        val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height)
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
        format.setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
        format.setInteger(MediaFormat.KEY_FRAME_RATE, frameRate)
        format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, iframeInterval)

        encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        encoder?.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        inputSurface = encoder?.createInputSurface()
        encoder?.start()
        Log.d(TAG, "Encoder started")

        muxer = MediaMuxer(outputPath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        Log.d(TAG, "Muxer created")
        
        // Rendering resources on a separate HandlerThread
        renderThread = HandlerThread("RecorderRenderThread")
        renderThread?.start()
        renderHandler = Handler(renderThread!!.looper)
        Log.d(TAG, "Render thread started")
        
        eglBase = EglBase.create(sharedContext, EglBase.CONFIG_RECORDABLE)
        eglBase?.createSurface(inputSurface)
        videoFrameDrawer = VideoFrameDrawer()
        Log.d(TAG, "EGL and drawer ready")
    }

    private fun drainEncoder() {
        val bufferInfo = MediaCodec.BufferInfo()
        Log.d(TAG, "=== DRAIN THREAD STARTED ===")
        var packetCount = 0
        
        while (isRecording) {
            val codec = encoder ?: break
            try {
                val outputBufferIndex = codec.dequeueOutputBuffer(bufferInfo, 10000)
                
                if (outputBufferIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    val newFormat = codec.outputFormat
                    Log.d(TAG, "Format changed: " + newFormat)
                    trackIndex = muxer?.addTrack(newFormat) ?: -1
                    if (trackIndex != -1) {
                        muxer?.start()
                        isMuxerStarted = true
                        Log.d(TAG, "=== MUXER STARTED ===")
                    }
                } else if (outputBufferIndex >= 0) {
                    val encodedData = codec.getOutputBuffer(outputBufferIndex)
                    if (encodedData != null && isMuxerStarted) {
                        encodedData.position(bufferInfo.offset)
                        encodedData.limit(bufferInfo.offset + bufferInfo.size)
                        muxer?.writeSampleData(trackIndex, encodedData, bufferInfo)
                        packetCount++
                        if (packetCount % 30 == 0) {
                            Log.d(TAG, "Wrote packet #" + packetCount + " size: " + bufferInfo.size)
                        }
                    }
                    codec.releaseOutputBuffer(outputBufferIndex, false)
                }
            } catch (e: Exception) {
                Log.e(TAG, "Drain error: " + e.message)
            }
        }
        Log.d(TAG, "=== DRAIN THREAD FINISHED === Total packets: " + packetCount)
    }

    @ReactMethod
    fun stopRecording(promise: Promise) {
        Log.d(TAG, "=== STOP RECORDING ===")
        Log.d(TAG, "Total frames received: " + frameCount)
        
        if (!isRecording) {
            Log.d(TAG, "Not recording")
            promise.resolve(true)
            return
        }

        isRecording = false
        videoTrack?.removeSink(videoSink)
        Log.d(TAG, "Removed video sink")
        
        // Give some time for remaining buffers to be drained
        Thread {
            try {
                Thread.sleep(500)
                drainThread?.join(2000)
                Log.d(TAG, "Drain thread joined")
                internalCleanup()
                promise.resolve(true)
            } catch (e: Exception) {
                Log.e(TAG, "Stop error: " + e.message, e)
                promise.reject("STOP_ERROR", e.message)
            }
        }.start()
    }

    private fun internalCleanup() {
        Log.d(TAG, "=== CLEANUP ===")
        isRecording = false
        
        try {
            encoder?.stop()
            Log.d(TAG, "Encoder stopped")
        } catch (e: Exception) {
            Log.w(TAG, "Encoder stop failed: " + e.message)
        }
        
        try {
            encoder?.release()
        } catch (e: Exception) {}
        encoder = null

        if (isMuxerStarted) {
            try {
                muxer?.stop()
                Log.d(TAG, "Muxer stopped")
            } catch (e: Exception) {
                Log.w(TAG, "Muxer stop failed: " + e.message)
            }
        } else {
            Log.w(TAG, "Muxer was never started - no data written!")
        }
        
        try {
            muxer?.release()
        } catch (e: Exception) {}
        muxer = null
        isMuxerStarted = false

        try {
            renderHandler?.post {
                eglBase?.release()
                videoFrameDrawer?.release()
                inputSurface?.release()
                renderThread?.quitSafely()
            }
        } catch (e: Exception) {}

        eglBase = null
        videoFrameDrawer = null
        inputSurface = null
        renderThread = null
        renderHandler = null
        videoTrack = null
        drainThread = null
        
        Log.d(TAG, "=== CLEANUP COMPLETE ===")
    }
}
`;

if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
}

fs.writeFileSync(path.join(dir, file), content);
console.log('Successfully updated StreamRecorderModule.kt to version v8 (with comprehensive logging)');
