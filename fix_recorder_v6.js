const fs = require('fs');
const path = require('path');

const filePath = path.join(__dirname, 'android', 'app', 'src', 'main', 'java', 'com', 'anonymous', 'streme', 'recorder', 'StreamRecorderModule.kt');

const fileContent = `package com.anonymous.streme.recorder

import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.media.MediaRecorder
import android.util.Log
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.oney.WebRTCModule.WebRTCModule
import org.webrtc.EglBase
import org.webrtc.MediaStream
import org.webrtc.VideoFrame
import org.webrtc.VideoSink
import org.webrtc.VideoTrack
import org.webrtc.GlRectDrawer
import org.webrtc.RendererCommon
import java.io.File
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap

class StreamRecorderModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    private val TAG = "StreamRecorderModule"
    private var eglBase: EglBase? = null
    private var videoEncoder: MediaCodec? = null
    private var audioEncoder: MediaCodec? = null
    private var mediaMuxer: MediaMuxer? = null
    private var videoTrackIndex: Int = -1
    private var audioTrackIndex: Int = -1
    private var isRecording = false
    private var startTimeUs: Long = -1

    private var videoBufferInfo = MediaCodec.BufferInfo()
    private var audioBufferInfo = MediaCodec.BufferInfo()

    // Video State
    private var activeVideoTrack: VideoTrack? = null
    private var inputSurface: android.view.Surface? = null
    private var videoDrawer: VideoFrameDrawer? = null

    // Audio State (Microphone)
    private var audioRecord: AudioRecord? = null
    private var audioPtsUs: Long = 0
    private var audioThread: Thread? = null
    private val SAMPLE_RATE = 44100
    private val CHANNEL_CONFIG = AudioFormat.CHANNEL_IN_MONO
    private val AUDIO_FORMAT = AudioFormat.ENCODING_PCM_16BIT
    private val BUFFER_SIZE = AudioRecord.getMinBufferSize(SAMPLE_RATE, CHANNEL_CONFIG, AUDIO_FORMAT) * 2

    // Muxer State
    private var isMuxerStarted = false
    private val muxerLock = Object()

    override fun getName(): String {
        return "StreamRecorder"
    }

    override fun initialize() {
        super.initialize()
        eglBase = EglBase.create()
    }

    @Deprecated("Deprecated in Java")
    override fun onCatalystInstanceDestroy() {
        super.onCatalystInstanceDestroy()
        stopRecording(null)
        eglBase?.release()
    }

    @ReactMethod
    fun isRecording(promise: Promise) {
        promise.resolve(isRecording)
    }

    @ReactMethod
    fun startRecording(streamId: String, filePath: String, width: Int, height: Int, promise: Promise) {
        if (isRecording) {
            promise.reject("ERR_BUSY", "Recording already in progress")
            return
        }

        try {
            Log.d(TAG, "Starting recording for stream: $streamId to $filePath")
            
            // 1. Setup Muxer
            mediaMuxer = MediaMuxer(filePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            isMuxerStarted = false
            startTimeUs = -1
            audioPtsUs = 0
            
            // 2. Setup Video
            setupVideoEncoder(width, height)
            
            // 3. Setup Audio (Mic)
            setupAudioRecord()
            setupAudioEncoder()

            // 4. Attach to Stream (Video Only)
            if (!attachToStream(streamId)) {
                cleanup()
                promise.reject("ERR_STREAM_NOT_FOUND", "Could not find stream with ID: $streamId")
                return
            }

            // 5. Start Encoders & Recorder
            Log.d(TAG, "Starting Encoders...")
            videoEncoder?.start()
            audioEncoder?.start()
            audioRecord?.startRecording()

            // 6. Start Audio Thread
            startAudioThread()

            isRecording = true
            Log.d(TAG, "Recording Started Successfully")
            promise.resolve(true)
        } catch (e: Exception) {
            Log.e(TAG, "Failed to start recording", e)
            cleanup()
            promise.reject("ERR_START_FAILED", e.message)
        }
    }

    @ReactMethod
    fun stopRecording(promise: Promise?) {
        Log.d(TAG, "stopRecording() called. IsRecording: $isRecording")
        if (!isRecording) {
            promise?.resolve(false)
            return
        }

        try {
            isRecording = false // Signal threads to stop
            Log.d(TAG, "Set isRecording = false. Detaching Sinks...")
            
            // Detach sinks
            activeVideoTrack?.removeSink(videoSink)
            
            // Stop Audio
            Log.d(TAG, "Stopping AudioRecord...")
            try {
                audioRecord?.stop()
                Log.d(TAG, "AudioRecord stopped.")
            } catch (e: Exception) {
                Log.w(TAG, "Error stopping audio record: " + e.message)
            }
            
            Log.d(TAG, "Joining Audio Thread...")
            try {
                audioThread?.join(1000)
                Log.d(TAG, "Audio Thread joined.")
            } catch (e: Exception) {
                 Log.w(TAG, "Error joining audio thread: " + e.message)
            }

            // Drain Encoders
            Log.d(TAG, "Draining Video Encoder...")
            drainEncoder(videoEncoder, videoBufferInfo, videoTrackIndex, true)
            Log.d(TAG, "Video Encoder Drained. Draining Audio Encoder...")
            drainEncoder(audioEncoder, audioBufferInfo, audioTrackIndex, true)
            Log.d(TAG, "Audio Encoder Drained.")

            // Release Resources
            Log.d(TAG, "Releasing Resources...")
            try { videoEncoder?.stop() } catch (e: Exception) {}
            try { videoEncoder?.release() } catch (e: Exception) {}
            try { audioEncoder?.stop() } catch (e: Exception) {}
            try { audioEncoder?.release() } catch (e: Exception) {}
            try { audioRecord?.release() } catch (e: Exception) {}
            
            synchronized(muxerLock) {
                if (isMuxerStarted) {
                    try { 
                        Log.d(TAG, "Stopping Muxer...")
                        mediaMuxer?.stop() 
                        Log.d(TAG, "Muxer Stopped.")
                    } catch (e: Exception) { Log.e(TAG, "Muxer stop failed", e) }
                }
                try { mediaMuxer?.release() } catch (e: Exception) {}
            }

            cleanup()
            Log.d(TAG, "Cleanup done. stopRecording completed.")
            promise?.resolve(true)
        } catch (e: Exception) {
            Log.e(TAG, "Error stopping recording", e)
            cleanup()
            promise?.reject("ERR_STOP_FAILED", e.message)
        }
    }

    @ReactMethod
    fun switchAudioSource(streamId: String, promise: Promise) {
        // With Mic recording, we don't switch sources at native level anymore.
        // We just always record Mic. 
        promise.resolve(true)
    }

    private fun setupVideoEncoder(width: Int, height: Int) {
        val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height)
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
        format.setInteger(MediaFormat.KEY_BIT_RATE, 2000000) // 2Mbps
        format.setInteger(MediaFormat.KEY_FRAME_RATE, 30)
        format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)

        videoEncoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        videoEncoder?.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        inputSurface = videoEncoder?.createInputSurface()
        
        videoDrawer = VideoFrameDrawer(eglBase!!.eglBaseContext, width, height)
        videoDrawer?.setSurface(inputSurface!!)
    }

    private fun setupAudioRecord() {
        try {
            audioRecord = AudioRecord(
                MediaRecorder.AudioSource.MIC,
                SAMPLE_RATE,
                CHANNEL_CONFIG,
                AUDIO_FORMAT,
                BUFFER_SIZE
            )
        } catch (e: Exception) {
            Log.e(TAG, "Error creating AudioRecord", e)
        }
    }

    private fun setupAudioEncoder() {
        val bitRate = 64000
        val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, SAMPLE_RATE, 1)
        format.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
        format.setInteger(MediaFormat.KEY_BIT_RATE, bitRate)
        format.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16384)

        audioEncoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
        audioEncoder?.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
    }

    private fun attachToStream(streamId: String): Boolean {
        try {
            val webrtcModule = reactApplicationContext.getNativeModule(WebRTCModule::class.java)
            val stream = findStream(webrtcModule, streamId) ?: return false

            if (stream.videoTracks.isNotEmpty()) {
                activeVideoTrack = stream.videoTracks[0]
                activeVideoTrack?.addSink(videoSink)
            }
            return true
        } catch (e: Exception) {
            Log.e(TAG, "Error attaching to stream", e)
            return false
        }
    }

    private fun findStream(webrtcModule: WebRTCModule?, streamId: String): MediaStream? {
        if (webrtcModule == null) return null
        
        val localStreamsField = WebRTCModule::class.java.getDeclaredField("localStreams")
        localStreamsField.isAccessible = true
        val localStreams = localStreamsField.get(webrtcModule) as Map<String, MediaStream>
        
        if (localStreams.containsKey(streamId)) {
            return localStreams[streamId]
        }

        val remoteStreamsField = WebRTCModule::class.java.getDeclaredField("remoteStreams")
        remoteStreamsField.isAccessible = true
        val remoteStreams = remoteStreamsField.get(webrtcModule) as Map<String, MediaStream>

        return remoteStreams[streamId]
    }

    // --- VIDEO SINK ---
    private val videoSink = VideoSink { frame ->
        if (isRecording && videoDrawer != null) {
            handleVideoFrame(frame)
        }
    }

    private fun handleVideoFrame(frame: VideoFrame) {
        if (startTimeUs == -1L) startTimeUs = frame.timestampNs / 1000
        
        // Draw frame to Encoder Surface
        videoDrawer?.drawFrame(frame)
        
        // Drain Video Encoder
        drainEncoder(videoEncoder, videoBufferInfo, videoTrackIndex, false)
    }

    // --- AUDIO THREAD ---
    private fun startAudioThread() {
        audioThread = Thread {
            val buffer = ByteBuffer.allocateDirect(BUFFER_SIZE)
            val readBuffer = ByteArray(BUFFER_SIZE)
            
            Log.d(TAG, "Audio Thread Started")

            while (isRecording) {
                val record = audioRecord ?: break
                val readResult = record.read(readBuffer, 0, BUFFER_SIZE)
                
                if (readResult > 0) {
                    encodeAudio(readBuffer, readResult)
                }
            }
            Log.d(TAG, "Audio Thread Exiting...")
        }
        audioThread?.start()
    }

    private fun encodeAudio(pcmData: ByteArray, length: Int) {
        val encoder = audioEncoder ?: return
        
        try {
            val inputBufferIndex = encoder.dequeueInputBuffer(10000)
            if (inputBufferIndex >= 0) {
                val inputBuffer = encoder.getInputBuffer(inputBufferIndex) ?: return
                inputBuffer.clear()
                inputBuffer.put(pcmData, 0, length)
                
                val numSamples = length / 2
                val durationUs = (numSamples * 1000000L) / SAMPLE_RATE
                
                encoder.queueInputBuffer(inputBufferIndex, 0, length, audioPtsUs, 0)
                audioPtsUs += durationUs
            }
            
            drainEncoder(encoder, audioBufferInfo, audioTrackIndex, false)
        } catch (e: Exception) {
            Log.e(TAG, "Audio encoding error", e)
        }
    }

    // --- SHARED ENCODER DRAIN LOGIC ---
    private fun drainEncoder(encoder: MediaCodec?, bufferInfo: MediaCodec.BufferInfo, trackIndex: Int, endOfStream: Boolean) {
        if (encoder == null) return

        if (endOfStream) {
            try {
                encoder.signalEndOfInputStream()
            } catch (e: Exception) {
                Log.w(TAG, "signalEndOfInputStream failed", e)
            }
        }

        var tryAgainCount = 0
        val MAX_ATTEMPTS = 50 // Avoid infinite loop at EOS

        while (true) {
            val encoderStatus = encoder.dequeueOutputBuffer(bufferInfo, 1000) // 1ms timeout instead of 0
            
            if (encoderStatus == MediaCodec.INFO_TRY_AGAIN_LATER) {
                if (!endOfStream) {
                    break
                } else {
                    tryAgainCount++
                    if (tryAgainCount > MAX_ATTEMPTS) {
                         Log.w(TAG, "Forcing break from drain loop after too many attempts.")
                         break 
                    }
                }
            } else if (encoderStatus == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                if (isMuxerStarted) {
                    Log.w(TAG, "Format changed after muxer started. Ignoring.")
                } else {
                    val newFormat = encoder.outputFormat
                    synchronized(muxerLock) {
                        if (encoder === videoEncoder) {
                            videoTrackIndex = mediaMuxer?.addTrack(newFormat) ?: -1
                            Log.d(TAG, "Video ID: $videoTrackIndex")
                        } else if (encoder === audioEncoder) {
                            audioTrackIndex = mediaMuxer?.addTrack(newFormat) ?: -1
                            Log.d(TAG, "Audio ID: $audioTrackIndex")
                        }
                        
                        if (videoTrackIndex != -1 && audioTrackIndex != -1 && !isMuxerStarted) {
                            mediaMuxer?.start()
                            isMuxerStarted = true
                            Log.d(TAG, "MediaMuxer Started from drainEncoder")
                        }
                    }
                }
            } else if (encoderStatus < 0) {
                // Ignore other codes
            } else {
                val encodedData = encoder.getOutputBuffer(encoderStatus)
                if (encodedData == null) continue

                if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) {
                    bufferInfo.size = 0
                }

                if (bufferInfo.size != 0) {
                    synchronized(muxerLock) {
                        if (isMuxerStarted) {
                            val currentTrackIndex = if (encoder === videoEncoder) videoTrackIndex else audioTrackIndex
                            if (currentTrackIndex != -1) {
                                encodedData.position(bufferInfo.offset)
                                encodedData.limit(bufferInfo.offset + bufferInfo.size)
                                
                                mediaMuxer?.writeSampleData(currentTrackIndex, encodedData, bufferInfo)
                            }
                        }
                    }
                }

                encoder.releaseOutputBuffer(encoderStatus, false)

                if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
                    Log.d(TAG, "EOS Reached for encoder $encoder")
                    break
                }
            }
        }
    }
    
    // --- HELPER CLASSES ---
    private inner class VideoFrameDrawer(private val eglContext: org.webrtc.EglBase.Context, width: Int, height: Int) {
        private val eglBase = EglBase.create(eglContext, EglBase.CONFIG_RECORDABLE)
        private val frameDrawer = org.webrtc.VideoFrameDrawer()
        private val drawer = GlRectDrawer()
        
        init {
            // EglBase surface is set later
        }

        fun setSurface(surface: android.view.Surface) {
            eglBase.createSurface(surface)
            eglBase.makeCurrent()
        }

        fun drawFrame(frame: VideoFrame) {
            frameDrawer.drawFrame(frame, drawer, null)
            eglBase.swapBuffers()
        }
        
        fun release() {
            eglBase.release()
            frameDrawer.release()
            drawer.release()
        }
    }

    private fun cleanup() {
        videoDrawer?.release()
        videoDrawer = null
        activeVideoTrack = null
        inputSurface?.release()
        inputSurface = null
        audioRecord?.release()
        audioRecord = null
        videoTrackIndex = -1
        audioTrackIndex = -1
        mediaMuxer = null
    }
}
`;

try {
    fs.writeFileSync(filePath, fileContent, 'utf8');
    console.log('StreamRecorderModule.kt updated successfully.');
} catch (error) {
    console.error('Error writing file:', error);
}
