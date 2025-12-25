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
    private val TAG = "StreamRecorder_v12"
    private val VERSION = "1.0.12"
    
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
    
    private var width = 1280
    private var height = 720
    private var bitrate = 2500000
    private var frameRate = 30
    private var iframeInterval = 5
    
    private var eglBase: EglBase? = null
    private var videoFrameDrawer: VideoFrameDrawer? = null
    
    private var renderThread: HandlerThread? = null
    private var renderHandler: Handler? = null
    private var drainThread: Thread? = null
    
    private val videoSink = object : VideoSink {
        override fun onFrame(frame: VideoFrame) {
            if (!isRecording) return
            
            frameCountSeen++
            
            // CRITICAL: We MUST retain the frame if we are going to use it asynchronously
            // Otherwise, WebRTC will recycle the buffer before our background thread can draw it.
            frame.retain()
            
            renderHandler?.post {
                if (!isRecording) {
                    frame.release()
                    return@post
                }
                try {
                    val egl = eglBase ?: return@post
                    egl.makeCurrent()
                    videoFrameDrawer?.drawFrame(frame, null, null, 0, 0, width, height)
                    
                    // swapBuffers sends the frame to the encoder surface
                    egl.swapBuffers()
                    
                    frameCountDrawn++
                    if (frameCountDrawn % 60 == 0) {
                        Log.i(TAG, "Drawn " + frameCountDrawn + " frames (Seen: " + frameCountSeen + ")")
                    }
                } catch (e: Exception) {
                    Log.e(TAG, "Render error at frame " + frameCountDrawn + ": " + e.message)
                } finally {
                    // CRITICAL: Always release the frame after we are done drawing it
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
        promise.resolve(stats)
    }

    @ReactMethod
    fun isRecording(promise: Promise) {
        promise.resolve(isRecording)
    }

    @ReactMethod
    fun startRecording(streamId: String, filePath: String, promise: Promise) {
        Log.i(TAG, "=== START v12 === Stream: $streamId path: $filePath")
        
        if (isRecording) {
            Log.w(TAG, "Recording already in progress")
            promise.resolve(false)
            return
        }

        try {
            val webrtcModule = reactApplicationContext.getNativeModule(WebRTCModule::class.java)
            if (webrtcModule == null) {
                Log.e(TAG, "WebRTCModule not found")
                promise.reject("ERROR", "WebRTC not found")
                return
            }

            val localStreamsField = WebRTCModule::class.java.getDeclaredField("localStreams")
            localStreamsField.isAccessible = true
            val localStreams = localStreamsField.get(webrtcModule) as? Map<*, *>
            val mediaStream = localStreams?.get(streamId) as? org.webrtc.MediaStream
            
            if (mediaStream == null) {
                Log.e(TAG, "MediaStream $streamId not found in localStreams")
                promise.reject("ERROR", "Stream $streamId not found")
                return
            }

            if (mediaStream.videoTracks.isEmpty()) {
                Log.e(TAG, "Stream $streamId has no video tracks")
                promise.reject("ERROR", "Stream has no video tracks")
                return
            }

            videoTrack = mediaStream.videoTracks[0]
            Log.i(TAG, "Target VideoTrack: " + videoTrack?.id() + " State: " + videoTrack?.state())
            
            val sharedContext = EglUtils.getRootEglBaseContext()
            Log.i(TAG, "Root EGL Context: " + sharedContext)

            prepareEncoder(filePath, sharedContext)
            
            isRecording = true
            isMuxerStarted = false
            frameCountSeen = 0
            frameCountDrawn = 0
            packetCount = 0
            
            videoTrack?.addSink(videoSink)
            Log.i(TAG, "VideoSink added to track")
            
            drainThread = Thread({ drainEncoder() }, "RecorderDrainThread")
            drainThread?.start()
            
            Log.i(TAG, "Recording loop started")
            promise.resolve(true)
        } catch (e: Exception) {
            Log.e(TAG, "Failed to start recording: " + e.message, e)
            promise.reject("ERROR", e.message)
            cleanup()
        }
    }

    private fun prepareEncoder(outputPath: String, sharedContext: EglBase.Context?) {
        Log.i(TAG, "Preparing MediaCodec for $width x $height @ $bitrate bps")
        val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height)
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
        format.setInteger(MediaFormat.KEY_BIT_RATE, bitrate)
        format.setInteger(MediaFormat.KEY_FRAME_RATE, frameRate)
        format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, iframeInterval)

        encoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        encoder?.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        inputSurface = encoder?.createInputSurface()
        encoder?.start()
        Log.i(TAG, "MediaCodec started")

        muxer = MediaMuxer(outputPath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
        Log.i(TAG, "MediaMuxer created for " + outputPath)
        
        // Start Render Thread
        renderThread = HandlerThread("RecorderRenderThread")
        renderThread?.start()
        renderHandler = Handler(renderThread!!.looper)
        
        // We use the render thread to initialize EGL so it's bound to that thread
        val eglSync = java.util.concurrent.CountDownLatch(1)
        renderHandler?.post {
            try {
                eglBase = EglBase.create(sharedContext, EglBase.CONFIG_RECORDABLE)
                eglBase?.createSurface(inputSurface)
                eglBase?.makeCurrent()
                videoFrameDrawer = VideoFrameDrawer()
                Log.i(TAG, "EGL Base and FrameDrawer initialized on RenderThread")
            } catch (e: Exception) {
                Log.e(TAG, "EGL Init failed: " + e.message)
            } finally {
                eglSync.countDown()
            }
        }
        eglSync.await()
    }

    private fun drainEncoder() {
        val bufferInfo = MediaCodec.BufferInfo()
        Log.i(TAG, "Drain loop starting")
        
        while (isRecording) {
            val codec = encoder ?: break
            try {
                val index = codec.dequeueOutputBuffer(bufferInfo, 10000)
                
                if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    val newFormat = codec.outputFormat
                    Log.i(TAG, "Encoder output format changed: " + newFormat)
                    trackIndex = muxer?.addTrack(newFormat) ?: -1
                    if (trackIndex != -1) {
                        muxer?.start()
                        isMuxerStarted = true
                        Log.i(TAG, "Muxer started")
                    }
                } else if (index >= 0) {
                    val data = codec.getOutputBuffer(index)
                    if (data != null && isMuxerStarted) {
                        data.position(bufferInfo.offset)
                        data.limit(bufferInfo.offset + bufferInfo.size)
                        muxer?.writeSampleData(trackIndex, data, bufferInfo)
                        packetCount++
                        if (packetCount % 60 == 0) {
                            Log.i(TAG, "Written " + packetCount + " packets to muxer")
                        }
                    }
                    codec.releaseOutputBuffer(index, false)
                }
            } catch (e: Exception) {
                Log.e(TAG, "Error in drain loop: " + e.message)
            }
        }
        Log.i(TAG, "Drain loop exiting. Total packets written: " + packetCount)
    }

    @ReactMethod
    fun stopRecording(promise: Promise) {
        Log.i(TAG, "=== STOP v12 === Seen: $frameCountSeen, Drawn: $frameCountDrawn, Packets: $packetCount")
        
        if (!isRecording) {
            Log.d(TAG, "Stop called but not recording")
            promise.resolve(null)
            return
        }

        isRecording = false
        videoTrack?.removeSink(videoSink)
        Log.i(TAG, "VideoSink removed from track")
        
        Thread({
            try {
                // Allow some time for final frames to be encoded and drained
                Thread.sleep(800)
                drainThread?.join(2000)
                Log.i(TAG, "Drain thread joined")
                
                val stats = Arguments.createMap()
                stats.putInt("frameCount", frameCountSeen)
                stats.putInt("frameCountDrawn", frameCountDrawn)
                stats.putInt("packetCount", packetCount)
                stats.putBoolean("isMuxerStarted", isMuxerStarted)
                
                cleanup()
                promise.resolve(stats)
            } catch (e: Exception) {
                Log.e(TAG, "Error during stop: " + e.message)
                promise.reject("ERROR", e.message)
            }
        }, "RecorderStopThread").start()
    }

    private fun cleanup() {
        Log.i(TAG, "Starting cleanup")
        isRecording = false
        
        try { 
            encoder?.stop() 
            Log.i(TAG, "Encoder stopped")
        } catch (e: Exception) {
            Log.w(TAG, "Encoder stop failed or not started: " + e.message)
        }
        try { encoder?.release() } catch (e: Exception) {}
        encoder = null

        if (isMuxerStarted) {
            try { 
                muxer?.stop() 
                Log.i(TAG, "Muxer stopped")
            } catch (e: Exception) {
                Log.w(TAG, "Muxer stop failed: " + e.message)
            }
        } else {
            Log.w(TAG, "Muxer was never started. No data written to file. (Packets seen: " + packetCount + ")")
        }
        
        try { muxer?.release() } catch (e: Exception) {}
        muxer = null

        renderHandler?.post {
            try {
                eglBase?.release()
                videoFrameDrawer?.release()
                inputSurface?.release()
                Log.i(TAG, "EGL resources released")
            } catch (e: Exception) {
                Log.e(TAG, "Error releasing EGL resources: " + e.message)
            } finally {
                renderThread?.quitSafely()
            }
        }

        eglBase = null
        videoFrameDrawer = null
        inputSurface = null
        videoTrack = null
        drainThread = null
        renderThread = null
        renderHandler = null
        isMuxerStarted = false
        
        Log.i(TAG, "Cleanup completed")
    }
}
`;

if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
}

fs.writeFileSync(path.join(dir, file), content);
console.log('Successfully updated StreamRecorderModule.kt to version v12 (Frame Retention Fix)');
