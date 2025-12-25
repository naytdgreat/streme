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
    private val TAG = "StreamRecorder"
    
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
                if (!isRecording) {
                    return@post
                }
                try {
                    if (eglBase == null) return@post
                    eglBase?.makeCurrent()
                    videoFrameDrawer?.drawFrame(frame, null, null, 0, 0, width, height)
                    eglBase?.swapBuffers()
                } catch (e: Exception) {
                    // Log.e(TAG, "Error drawing frame", e)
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
        Log.d(TAG, "startRecording called with streamId: $streamId, path: $filePath")
        if (isRecording) {
            Log.w(TAG, "Recording already in progress, returning false")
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
                Log.e(TAG, "MediaStream $streamId not found or empty")
                promise.reject("STREAM_NOT_FOUND", "MediaStream not found or has no video tracks")
                return
            }

            videoTrack = mediaStream.videoTracks[0]
            val sharedContext = EglUtils.getRootEglBaseContext()

            prepareEncoder(filePath, sharedContext)
            
            videoTrack?.addSink(videoSink)
            isRecording = true
            isMuxerStarted = false
            
            Log.d(TAG, "Recording started successfully")
            promise.resolve(true)
        } catch (e: Exception) {
            Log.e(TAG, "Failed to start recording", e)
            promise.reject("START_ERROR", e.message)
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
            encoder?.let { codec ->
                try {
                    val outputBufferIndex = codec.dequeueOutputBuffer(bufferInfo, 10000)
                    if (outputBufferIndex == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                        val newFormat = codec.outputFormat
                        trackIndex = muxer?.addTrack(newFormat) ?: -1
                        if (trackIndex != -1) {
                            muxer?.start()
                            isMuxerStarted = true
                            Log.d(TAG, "Muxer started")
                        }
                    } else if (outputBufferIndex >= 0) {
                        val encodedData = codec.getOutputBuffer(outputBufferIndex)
                        if (encodedData != null && isMuxerStarted) {
                            encodedData.position(bufferInfo.offset)
                            encodedData.limit(bufferInfo.offset + bufferInfo.size)
                            
                            if (trackIndex != -1) {
                                muxer?.writeSampleData(trackIndex, encodedData, bufferInfo)
                            }
                        }
                        codec.releaseOutputBuffer(outputBufferIndex, false)
                    }
                } catch (e: Exception) {
                    // Log.e(TAG, "Error in drain loop", e)
                }
            }
            if (!isRecording) break
        }
    }

    @ReactMethod
    fun stopRecording(promise: Promise) {
        Log.d(TAG, "stopRecording called")
        if (!isRecording) {
            Log.d(TAG, "Not recording, resolving true")
            promise.resolve(true)
            return
        }

        cleanup(promise)
    }

    private fun cleanup(promise: Promise? = null) {
        val track = videoTrack
        isRecording = false
        track?.removeSink(videoSink)
        
        handler?.post {
            try {
                try {
                    encoder?.stop()
                } catch (e: Exception) {
                    Log.w(TAG, "Encoder stop failed: $e")
                }
                encoder?.release()
                
                if (isMuxerStarted) {
                    try {
                        muxer?.stop()
                    } catch (e: Exception) {
                        Log.w(TAG, "Muxer stop failed: $e")
                    }
                }
                muxer?.release()
                
                eglBase?.release()
                videoFrameDrawer?.release()
                inputSurface?.release()
                handlerThread?.quitSafely()
                
                encoder = null
                muxer = null
                inputSurface = null
                handlerThread = null
                handler = null
                eglBase = null
                videoFrameDrawer = null
                videoTrack = null
                isMuxerStarted = false
                
                promise?.resolve(true)
            } catch (e: Exception) {
                Log.e(TAG, "Cleanup failed", e)
                promise?.reject("STOP_ERROR", e.message)
            }
        }
    }
}
\`;

if (!fs.existsSync(dir)){
    fs.mkdirSync(dir, { recursive: true });
}

fs.writeFileSync(path.join(dir, file), content);
console.log('Successfully updated StreamRecorderModule.kt with muxer state checks');
