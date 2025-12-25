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

    private val TAG = "STREME_RECORDER"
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
        Log.d(TAG, "Initializing StreamRecorderModule")
        eglBase = EglBase.create()
    }

    @Deprecated("Deprecated in Java")
    override fun onCatalystInstanceDestroy() {
        super.onCatalystInstanceDestroy()
        Log.d(TAG, "stopRecording via Destroy")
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
            Log.d(TAG, "==== START RECORDING SESSION ====")
            Log.d(TAG, "StreamID: $streamId")
            Log.d(TAG, "FilePath: $filePath")
            Log.d(TAG, "Dimensions: $width x $height")
            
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
                Log.e(TAG, "Failed to attach to stream $streamId")
                promise.reject("ERR_STREAM_NOT_FOUND", "Could not find stream or tracks for ID: $streamId")
                return
            }

            // 5. Start Encoders & Recorder
            Log.d(TAG, "Starting encoders...")
            videoEncoder?.start()
            audioEncoder?.start()
            audioRecord?.startRecording()

            // 6. Start Audio Thread
            startAudioThread()

            isRecording = true
            Log.d(TAG, "Recording flag set to true")
            promise.resolve(true)
        } catch (e: Exception) {
            Log.e(TAG, "CRASH in startRecording", e)
            cleanup()
            promise.reject("ERR_START_FAILED", e.message)
        }
    }

    @ReactMethod
    fun stopRecording(promise: Promise?) {
        Log.d(TAG, "stopRecording called. isRecording=$isRecording")
        if (!isRecording) {
            promise?.resolve(null)
            return
        }

        try {
            isRecording = false
            
            // Detach sinks
            Log.d(TAG, "Removing sink from track...")
            activeVideoTrack?.removeSink(videoSink)
            
            // Stop Audio
            Log.d(TAG, "Stopping audio thread...")
            try { audioRecord?.stop() } catch (e: Exception) {}
            try { audioThread?.join(1000) } catch (e: Exception) {}

            // Drain Encoders (with EOS)
            Log.d(TAG, "Draining encoders (EOS)...")
            drainEncoder(videoEncoder, videoBufferInfo, true)
            drainEncoder(audioEncoder, audioBufferInfo, true)

            // Release Resources
            Log.d(TAG, "Releasing resources...")
            try { videoEncoder?.stop() } catch (e: Exception) {}
            try { videoEncoder?.release() } catch (e: Exception) {}
            try { audioEncoder?.stop() } catch (e: Exception) {}
            try { audioEncoder?.release() } catch (e: Exception) {}
            try { audioRecord?.release() } catch (e: Exception) {}
            
            synchronized(muxerLock) {
                if (isMuxerStarted) {
                    try { 
                        mediaMuxer?.stop() 
                        Log.d(TAG, "Muxer stopped successfully")
                    } catch (e: Exception) { 
                        lastError = "Muxer stop failed: " + e.message 
                        Log.e(TAG, lastError!!)
                    }
                } else {
                    Log.w(TAG, "Muxer never started! File will be invalid.")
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
            
            Log.d(TAG, "Session Finished: Frames=" + frameCount.get() + " VideoPackets=" + packetCount.get() + " AudioPackets=" + audioPacketCount.get())
            
            cleanup()
            promise?.resolve(stats)
        } catch (e: Exception) {
            Log.e(TAG, "CRASH in stopRecording", e)
            cleanup()
            promise?.reject("ERR_STOP_FAILED", e.message)
        }
    }

    @ReactMethod
    fun switchAudioSource(streamId: String, promise: Promise) {
        promise.resolve(true)
    }

    private fun setupVideoEncoder(width: Int, height: Int) {
        Log.d(TAG, "Setting up VideoEncoder $width x $height")
        val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height)
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
        format.setInteger(MediaFormat.KEY_BIT_RATE, 3000000)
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
        Log.d(TAG, "Setting up AudioEncoder")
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
            if (webrtcModule == null) {
                Log.e(TAG, "WebRTCModule is NULL")
                return false
            }
            val stream = findStream(webrtcModule, streamId)
            if (stream == null) {
                Log.e(TAG, "Stream NOT FOUND: $streamId")
                return false
            }

            Log.d(TAG, "Stream Found: " + stream.id + " Tracks: V=" + stream.videoTracks.size + " A=" + stream.audioTracks.size)

            if (stream.videoTracks.isNotEmpty()) {
                activeVideoTrack = stream.videoTracks[0]
                activeVideoTrack?.addSink(videoSink)
                Log.d(TAG, "Attached VideoSink to track: " + activeVideoTrack?.id())
                return true
            } else {
                Log.e(TAG, "Stream $streamId has NO video tracks!")
                return false
            }
        } catch (e: Exception) {
            Log.e(TAG, "Error in attachToStream", e)
            return false
        }
    }

    private fun findStream(webrtcModule: WebRTCModule?, streamId: String): MediaStream? {
        if (webrtcModule == null) return null
        
        Log.d(TAG, "Looking for stream: $streamId")
        
        val localStreamsField = WebRTCModule::class.java.getDeclaredField("localStreams")
        localStreamsField.isAccessible = true
        val localStreams = localStreamsField.get(webrtcModule) as Map<String, MediaStream>
        Log.d(TAG, "Local Streams: " + localStreams.keys.joinToString())
        
        if (localStreams.containsKey(streamId)) return localStreams[streamId]

        val remoteStreamsField = WebRTCModule::class.java.getDeclaredField("remoteStreams")
        remoteStreamsField.isAccessible = true
        val remoteStreams = remoteStreamsField.get(webrtcModule) as Map<String, MediaStream>
        Log.d(TAG, "Remote Streams: " + remoteStreams.keys.joinToString())
        
        return remoteStreams[streamId]
    }

    private val videoSink = VideoSink { frame ->
        if (isRecording && videoDrawer != null) {
            if (frameCount.get() % 30 == 0) {
                Log.d(TAG, "Received frame: " + frameCount.get())
            }
            frameCount.incrementAndGet()
            if (startTimeUs == -1L) startTimeUs = frame.timestampNs / 1000
            videoDrawer?.drawFrame(frame)
            drainEncoder(videoEncoder, videoBufferInfo, false)
        }
    }

    private fun startAudioThread() {
        audioThread = Thread {
            Log.d(TAG, "Audio thread starting")
            val readBuffer = ByteArray(BUFFER_SIZE)
            while (isRecording) {
                val record = audioRecord ?: break
                val readResult = record.read(readBuffer, 0, BUFFER_SIZE)
                if (readResult > 0) {
                    encodeAudio(readBuffer, readResult)
                }
            }
            Log.d(TAG, "Audio thread finishing")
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
                Log.d(TAG, "Encoder Format Changed: " + (if(encoder === videoEncoder) "Video" else "Audio"))
                synchronized(muxerLock) {
                    if (encoder === videoEncoder) videoTrackIndex = mediaMuxer?.addTrack(newFormat) ?: -1
                    else audioTrackIndex = mediaMuxer?.addTrack(newFormat) ?: -1
                    
                    if (videoTrackIndex != -1 && (audioTrackIndex != -1 || audioRecord == null) && !isMuxerStarted) {
                        mediaMuxer?.start()
                        isMuxerStarted = true
                        Log.d(TAG, "MediaMuxer Started. VTrack=" + videoTrackIndex + " ATrack=" + audioTrackIndex)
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
        Log.d(TAG, "Cleaning up resources")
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
    console.log('StreamRecorderModule.kt updated with deep diagnostics.');
} catch (error) {
    console.error('Error writing file:', error);
}
