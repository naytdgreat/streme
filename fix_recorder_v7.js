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
import com.facebook.react.bridge.*
import com.oney.WebRTCModule.WebRTCModule
import org.webrtc.*
import java.io.File
import java.nio.ByteBuffer
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicInteger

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

    // Stats
    private val frameCount = AtomicInteger(0)
    private val packetCount = AtomicInteger(0)
    private val audioPacketCount = AtomicInteger(0)
    private var lastError: String? = null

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
            
            // Reset Stats
            frameCount.set(0)
            packetCount.set(0)
            audioPacketCount.set(0)
            lastError = null
            
            // 1. Setup Muxer
            mediaMuxer = MediaMuxer(filePath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)
            isMuxerStarted = false
            startTimeUs = -1
            audioPtsUs = 0
            videoTrackIndex = -1
            audioTrackIndex = -1
            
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
            videoEncoder?.start()
            audioEncoder?.start()
            audioRecord?.startRecording()

            // 6. Start Audio Thread
            startAudioThread()

            isRecording = true
            promise.resolve(true)
        } catch (e: Exception) {
            Log.e(TAG, "Failed to start recording", e)
            cleanup()
            promise.reject("ERR_START_FAILED", e.message)
        }
    }

    @ReactMethod
    fun stopRecording(promise: Promise?) {
        if (!isRecording) {
            promise?.resolve(null)
            return
        }

        try {
            isRecording = false
            
            // Detach sinks
            activeVideoTrack?.removeSink(videoSink)
            
            // Stop Audio
            try { audioRecord?.stop() } catch (e: Exception) {}
            try { audioThread?.join(1000) } catch (e: Exception) {}

            // Drain Encoders (with EOS)
            drainEncoder(videoEncoder, videoBufferInfo, true)
            drainEncoder(audioEncoder, audioBufferInfo, true)

            // Release Resources
            try { videoEncoder?.stop() } catch (e: Exception) {}
            try { videoEncoder?.release() } catch (e: Exception) {}
            try { audioEncoder?.stop() } catch (e: Exception) {}
            try { audioEncoder?.release() } catch (e: Exception) {}
            try { audioRecord?.release() } catch (e: Exception) {}
            
            synchronized(muxerLock) {
                if (isMuxerStarted) {
                    try { mediaMuxer?.stop() } catch (e: Exception) { lastError = "Muxer stop failed: " + e.message }
                }
                try { mediaMuxer?.release() } catch (e: Exception) {}
            }

            // Return stats
            val stats = Arguments.createMap()
            stats.putInt("frameCount", frameCount.get())
            stats.putInt("videoPacketCount", packetCount.get())
            stats.putInt("audioPacketCount", audioPacketCount.get())
            stats.putBoolean("isMuxerStarted", isMuxerStarted)
            stats.putString("lastError", lastError)
            
            cleanup()
            promise?.resolve(stats)
        } catch (e: Exception) {
            Log.e(TAG, "Error stopping recording", e)
            cleanup()
            promise?.reject("ERR_STOP_FAILED", e.message)
        }
    }

    @ReactMethod
    fun switchAudioSource(streamId: String, promise: Promise) {
        promise.resolve(true)
    }

    private fun setupVideoEncoder(width: Int, height: Int) {
        val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height)
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
        format.setInteger(MediaFormat.KEY_BIT_RATE, 3000000) // 3Mbps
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
        val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, SAMPLE_RATE, 1)
        format.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
        format.setInteger(MediaFormat.KEY_BIT_RATE, 64000)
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
                Log.d(TAG, "Attached VideoSink to stream $streamId")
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
        if (localStreams.containsKey(streamId)) return localStreams[streamId]

        val remoteStreamsField = WebRTCModule::class.java.getDeclaredField("remoteStreams")
        remoteStreamsField.isAccessible = true
        val remoteStreams = remoteStreamsField.get(webrtcModule) as Map<String, MediaStream>
        return remoteStreams[streamId]
    }

    private val videoSink = VideoSink { frame ->
        if (isRecording && videoDrawer != null) {
            frameCount.incrementAndGet()
            if (startTimeUs == -1L) startTimeUs = frame.timestampNs / 1000
            videoDrawer?.drawFrame(frame)
            drainEncoder(videoEncoder, videoBufferInfo, false)
        }
    }

    private fun startAudioThread() {
        audioThread = Thread {
            val readBuffer = ByteArray(BUFFER_SIZE)
            while (isRecording) {
                val record = audioRecord ?: break
                val readResult = record.read(readBuffer, 0, BUFFER_SIZE)
                if (readResult > 0) {
                    encodeAudio(readBuffer, readResult)
                }
            }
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
            drainEncoder(encoder, audioBufferInfo, false)
        } catch (e: Exception) {
            Log.e(TAG, "Audio encoding error", e)
        }
    }

    private fun drainEncoder(encoder: MediaCodec?, bufferInfo: MediaCodec.BufferInfo, endOfStream: Boolean) {
        if (encoder == null) return

        if (endOfStream) {
            try { encoder.signalEndOfInputStream() } catch (e: Exception) {}
        }

        var tryAgainCount = 0
        while (true) {
            val encoderStatus = encoder.dequeueOutputBuffer(bufferInfo, 1000)
            if (encoderStatus == MediaCodec.INFO_TRY_AGAIN_LATER) {
                if (!endOfStream || ++tryAgainCount > 20) break
            } else if (encoderStatus == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                val newFormat = encoder.outputFormat
                synchronized(muxerLock) {
                    if (encoder === videoEncoder) videoTrackIndex = mediaMuxer?.addTrack(newFormat) ?: -1
                    else audioTrackIndex = mediaMuxer?.addTrack(newFormat) ?: -1
                    
                    // START MUXER: Allow video-only if audio setup is problematic, but here we enforce both if available
                    // To be more robust, we start if we have what we need.
                    if (videoTrackIndex != -1 && (audioTrackIndex != -1 || audioRecord == null) && !isMuxerStarted) {
                        mediaMuxer?.start()
                        isMuxerStarted = true
                        Log.d(TAG, "Muxer Started. V:$videoTrackIndex A:$audioTrackIndex")
                    }
                }
            } else if (encoderStatus >= 0) {
                val encodedData = encoder.getOutputBuffer(encoderStatus) ?: continue
                if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) bufferInfo.size = 0
                
                if (bufferInfo.size != 0) {
                    synchronized(muxerLock) {
                        if (isMuxerStarted) {
                            val track = if (encoder === videoEncoder) videoTrackIndex else audioTrackIndex
                            if (track != -1) {
                                encodedData.position(bufferInfo.offset)
                                encodedData.limit(bufferInfo.offset + bufferInfo.size)
                                mediaMuxer?.writeSampleData(track, encodedData, bufferInfo)
                                if (encoder === videoEncoder) packetCount.incrementAndGet() else audioPacketCount.incrementAndGet()
                            }
                        }
                    }
                }
                encoder.releaseOutputBuffer(encoderStatus, false)
                if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) break
            }
        }
    }

    private inner class VideoFrameDrawer(eglContext: org.webrtc.EglBase.Context, width: Int, height: Int) {
        private val eglBase = EglBase.create(eglContext, EglBase.CONFIG_RECORDABLE)
        private val frameDrawer = org.webrtc.VideoFrameDrawer()
        private val drawer = GlRectDrawer()
        fun setSurface(surface: android.view.Surface) { eglBase.createSurface(surface); eglBase.makeCurrent() }
        fun drawFrame(frame: VideoFrame) { frameDrawer.drawFrame(frame, drawer, null); eglBase.swapBuffers() }
        fun release() { eglBase.release(); frameDrawer.release(); drawer.release() }
    }

    private fun cleanup() {
        videoDrawer?.release()
        videoDrawer = null
        activeVideoTrack = null
        inputSurface?.release()
        inputSurface = null
        audioRecord?.release()
        audioRecord = null
    }
}
`;

try {
    fs.writeFileSync(filePath, fileContent, 'utf8');
    console.log('StreamRecorderModule.kt updated successfully.');
} catch (error) {
    console.error('Error writing file:', error);
}
