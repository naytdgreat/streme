const fs = require('fs');
const path = require('path');

const dir = 'android/app/src/main/java/com/anonymous/streme/recorder';
const file = 'StreamRecorderModule.kt';
const content = \`package com.anonymous.streme.recorder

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
import org.webrtc.GlRectDrawer
import org.webrtc.RendererCommon
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer

class StreamRecorderModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {
    private val TAG = "StreamRecorder_v15"
    private val VERSION = "1.0.15"
    
    private var encoder: MediaCodec? = null
    private var muxer: MediaMuxer? = null
    private var inputSurface: Surface? = null
    private var trackIndex = -1
    private var isRecording = false
    private var isMuxerStarted = false
    private var videoTrack: VideoTrack? = null
    
    private var frameCountSeen = 0
    private var frameCountDrawn = 0
    private var packetCount = 0
    private var lastError: String? = null
    
    private var width = 1280
    private var height = 720
    private var bitrate = 2500000
    private var frameRate = 30
    private var iframeInterval = 5
    
    private var eglBase: EglBase? = null
    private var videoFrameDrawer: VideoFrameDrawer? = null
    private var glDrawer: RendererCommon.GlDrawer? = null
    
    private var renderThread: HandlerThread? = null
    private var renderHandler: Handler? = null
    private var drainThread: Thread? = null
    
    private val videoSink = object : VideoSink {
        override fun onFrame(frame: VideoFrame) {
            if (!isRecording) return
            
            frameCountSeen++
            frame.retain()
            
            renderHandler?.post {
                if (!isRecording) {
                    frame.release()
                    return@post
                }
                try {
                    val egl = eglBase
                    val drawer = glDrawer
                    if (egl == null || drawer == null) return@post
                    
                    egl.makeCurrent()
                    videoFrameDrawer?.drawFrame(frame, drawer, null, 0, 0, width, height)
                    egl.swapBuffers()
                    
                    frameCountDrawn++
                } catch (e: Exception) {
                    Log.e(TAG, "Render error: " + e.message)
                } finally {
                    frame.release()
                }
            }
        }
    }

    override fun getName(): String {
        return "StreamRecorder"
    }

    @ReactMethod
    fun getModuleVersion(promise: Promise) {
        promise.resolve(VERSION)
    }

    @ReactMethod
    fun getStats(promise: Promise) {
        val stats = Arguments.createMap()
        stats.putInt("frameCount", frameCountSeen)
        stats.putInt("frameCountDrawn", frameCountDrawn)
        stats.putInt("packetCount", packetCount)
        stats.putBoolean("isMuxerStarted", isMuxerStarted)
        stats.putBoolean("isRecording", isRecording)
        stats.putString("lastError", lastError)
        promise.resolve(stats)
    }

    @ReactMethod
    fun isRecording(promise: Promise) {
        promise.resolve(isRecording)
    }

    @ReactMethod
    fun startRecording(streamId: String, filePath: String, recordingWidth: Int, recordingHeight: Int, promise: Promise) {
        Log.i(TAG, "=== START v15 === Stream ID: " + streamId + " Path: " + filePath)
        lastError = null
        
        if (isRecording) {
            promise.resolve(false)
            return
        }

        this.width = recordingWidth
        this.height = recordingHeight

        try {
            val webrtcModule = reactApplicationContext.getNativeModule(WebRTCModule::class.java)
            if (webrtcModule == null) {
                promise.reject("ERROR", "WebRTCModule not found")
                return
            }

            val localStreamsField = WebRTCModule::class.java.getDeclaredField("localStreams")
            localStreamsField.isAccessible = true
            val localStreams = localStreamsField.get(webrtcModule) as? Map<*, *>
            val mediaStream = localStreams?.get(streamId) as? org.webrtc.MediaStream
            
            if (mediaStream == null) {
                promise.reject("ERROR", "MediaStream $streamId not found")
                return
            }

            if (mediaStream.videoTracks.isEmpty()) {
                promise.reject("ERROR", "Stream has no video tracks")
                return
            }

            videoTrack = mediaStream.videoTracks[0]
            val sharedContext = EglUtils.getRootEglBaseContext()

            prepareEncoder(filePath, sharedContext)
            
            if (eglBase == null) {
                promise.reject("ERROR", "Initialization failed")
                cleanup()
                return
            }
            
            isRecording = true
            isMuxerStarted = false
            frameCountSeen = 0
            frameCountDrawn = 0
            packetCount = 0
            
            videoTrack?.addSink(videoSink)
            drainThread = Thread({ drainEncoder() }, "RecorderDrainThread")
            drainThread?.start()
            
            promise.resolve(true)
        } catch (e: Exception) {
            Log.e(TAG, "Start failed: " + e.message)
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
        
        renderThread = HandlerThread("RecorderRenderThread")
        renderThread?.start()
        renderHandler = Handler(renderThread!!.looper)
        
        val eglSync = java.util.concurrent.CountDownLatch(1)
        renderHandler?.post {
            try {
                eglBase = EglBase.create(sharedContext, EglBase.CONFIG_RECORDABLE)
                eglBase?.createSurface(inputSurface)
                eglBase?.makeCurrent()
                videoFrameDrawer = VideoFrameDrawer()
                glDrawer = GlRectDrawer()
            } catch (e: Exception) {
                Log.e(TAG, "EGL Init failed: " + e.message)
            } finally {
                eglSync.countDown()
            }
        }
        
        try { eglSync.await(5, java.util.concurrent.TimeUnit.SECONDS) } catch (e: Exception) {}
    }

    private fun drainEncoder() {
        val bufferInfo = MediaCodec.BufferInfo()
        while (isRecording) {
            val codec = encoder ?: break
            try {
                val index = codec.dequeueOutputBuffer(bufferInfo, 10000)
                if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    val newFormat = codec.outputFormat
                    trackIndex = muxer?.addTrack(newFormat) ?: -1
                    if (trackIndex != -1) {
                        muxer?.start()
                        isMuxerStarted = true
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
            } catch (e: Exception) {}
        }
    }

    @ReactMethod
    fun stopRecording(promise: Promise) {
        if (!isRecording) {
            promise.resolve(null)
            return
        }

        isRecording = false
        videoTrack?.removeSink(videoSink)
        
        Thread({
            try {
                Thread.sleep(800)
                drainThread?.join(2000)
                val stats = Arguments.createMap()
                stats.putInt("frameCount", frameCountSeen)
                stats.putInt("frameCountDrawn", frameCountDrawn)
                stats.putInt("packetCount", packetCount)
                cleanup()
                promise.resolve(stats)
            } catch (e: Exception) {
                promise.reject("ERROR", e.message)
            }
        }, "RecorderStopThread").start()
    }

    private fun cleanup() {
        isRecording = false
        try { encoder?.stop() } catch (e: Exception) {}
        try { encoder?.release() } catch (e: Exception) {}
        encoder = null
        if (isMuxerStarted) { try { muxer?.stop() } catch (e: Exception) {} }
        try { muxer?.release() } catch (e: Exception) {}
        muxer = null
        renderHandler?.post {
            try {
                glDrawer?.release()
                videoFrameDrawer?.release()
                eglBase?.release()
                inputSurface?.release()
            } catch (e: Exception) {} finally {
                renderThread?.quitSafely()
            }
        }
        eglBase = null
        glDrawer = null
        videoFrameDrawer = null
        inputSurface = null
        videoTrack = null
        drainThread = null
        renderThread = null
        renderHandler = null
        isMuxerStarted = false
    }
}
\`;

if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
}

fs.writeFileSync(path.join(dir, file), content);
console.log('Successfully updated StreamRecorderModule.kt to version v15');
