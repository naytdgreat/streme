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
    private val TAG = "StreamRecorder_v6"
    
    private var encoder: MediaCodec? = null
    private var muxer: MediaMuxer? = null
    private var inputSurface: Surface? = null
    private var trackIndex = -1
    private var isRecording = false
    private var isMuxerStarted = false
    private var videoTrack: VideoTrack? = null
    
    private var width = 1280
    private var height = 720
    private var bitrate = 2500000
    private var frameRate = 30
    private var iframeInterval = 5
    
    private var handlerThread: HandlerThread? = null
    private var handler: Handler? = null
    
    private var eglBase: EglBase? = null
    private var videoFrameDrawer: VideoFrameDrawer? = null
    
    private val videoSink = object : VideoSink {
        override fun onFrame(frame: VideoFrame) {
            if (!isRecording) return
            
            handler?.post {
                if (!isRecording) return@post
                try {
                    val egl = eglBase ?: return@post
                    egl.makeCurrent()
                    videoFrameDrawer?.drawFrame(frame, null, null, 0, 0, width, height)
                    egl.swapBuffers()
                } catch (e: Exception) {
                    // Suppress frame drawing errors during shutdown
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
        Log.d(TAG, "startRecording: " + streamId + " -> " + filePath)
        if (isRecording) {
            promise.resolve(false)
            return
        }

        try {
            val webrtcModule = reactApplicationContext.getNativeModule(WebRTCModule::class.java)
            if (webrtcModule == null) {
                promise.reject("WEBRTC_MODULE_NOT_FOUND", "WebRTCModule not found")
                return
            }

            val localStreamsField = WebRTCModule::class.java.getDeclaredField("localStreams")
            localStreamsField.isAccessible = true
            val localStreams = localStreamsField.get(webrtcModule) as? Map<*, *>
            
            var mediaStream = localStreams?.get(streamId) as? org.webrtc.MediaStream
            
            if (mediaStream == null || mediaStream.videoTracks.isEmpty()) {
                promise.reject("STREAM_NOT_FOUND", "MediaStream not found or has no video tracks")
                return
            }

            videoTrack = mediaStream.videoTracks[0]
            val sharedContext = EglUtils.getRootEglBaseContext()

            prepareEncoder(filePath, sharedContext)
            
            videoTrack?.addSink(videoSink)
            isRecording = true
            isMuxerStarted = false
            
            promise.resolve(true)
        } catch (e: Exception) {
            Log.e(TAG, "Start failed: " + e)
            promise.reject("START_ERROR", e.message)
            internalCleanup()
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
        
        handlerThread = HandlerThread("StreamRecorder")
        handlerThread?.start()
        handler = Handler(handlerThread!!.looper)
        
        eglBase = EglBase.create(sharedContext, EglBase.CONFIG_RECORDABLE)
        eglBase?.createSurface(inputSurface)
        videoFrameDrawer = VideoFrameDrawer()
        
        handler?.post {
            drainEncoder()
        }
    }

    private fun drainEncoder() {
        val bufferInfo = MediaCodec.BufferInfo()
        while (isRecording) {
            val codec = encoder ?: break
            try {
                val outputBufferIndex = codec.dequeueOutputBuffer(bufferInfo, 10000)
                if (outputBufferIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    val newFormat = codec.outputFormat
                    Log.d(TAG, "Encoder format changed, starting muxer")
                    trackIndex = muxer?.addTrack(newFormat) ?: -1
                    if (trackIndex != -1) {
                        muxer?.start()
                        isMuxerStarted = true
                    }
                } else if (outputBufferIndex >= 0) {
                    val encodedData = codec.getOutputBuffer(outputBufferIndex)
                    if (encodedData != null && isMuxerStarted) {
                        encodedData.position(bufferInfo.offset)
                        encodedData.limit(bufferInfo.offset + bufferInfo.size)
                        muxer?.writeSampleData(trackIndex, encodedData, bufferInfo)
                    }
                    codec.releaseOutputBuffer(outputBufferIndex, false)
                }
            } catch (e: Exception) {
                // Log.d(TAG, "Drain error: " + e)
            }
            if (!isRecording) break
        }
    }

    @ReactMethod
    fun stopRecording(promise: Promise) {
        Log.d(TAG, "stopRecording")
        if (!isRecording) {
            promise.resolve(true)
            return
        }

        isRecording = false
        videoTrack?.removeSink(videoSink)
        
        handler?.post {
            try {
                internalCleanup()
                promise.resolve(true)
            } catch (e: Exception) {
                Log.e(TAG, "Stop failed: " + e)
                promise.reject("STOP_ERROR", e.message)
            }
        }
    }

    private fun internalCleanup() {
        Log.d(TAG, "internalCleanup: isMuxerStarted=" + isMuxerStarted)
        
        try {
            encoder?.stop()
        } catch (e: Exception) {
            Log.w(TAG, "Encoder stop err: " + e)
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
                Log.w(TAG, "Muxer stop err: " + e)
            }
        }
        try {
            muxer?.release()
        } catch (e: Exception) {}
        muxer = null
        isMuxerStarted = false

        try {
            eglBase?.release()
            videoFrameDrawer?.release()
            inputSurface?.release()
            handlerThread?.quitSafely()
        } catch (e: Exception) {}

        eglBase = null
        videoFrameDrawer = null
        inputSurface = null
        handlerThread = null
        handler = null
        videoTrack = null
    }
}
`;

if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
}

fs.writeFileSync(path.join(dir, file), content);
console.log('Successfully updated StreamRecorderModule.kt to version v6 (fixed interpolation)');
