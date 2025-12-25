const fs = require('fs');
const path = require('path');

const modulePath = path.join(__dirname, 'android/app/src/main/java/com/anonymous/streme/recorder/StreamRecorderModule.kt');

const newCode = `package com.anonymous.streme.recorder

import android.Manifest
import android.content.pm.PackageManager
import android.media.*
import android.os.Build
import android.util.Log
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.*
import com.facebook.react.module.annotations.ReactModule
import com.facebook.react.modules.core.DeviceEventManagerModule
import com.oney.WebRTCModule.WebRTCModule
import org.webrtc.*
import java.io.File
import java.nio.ByteBuffer
import java.util.concurrent.atomic.AtomicInteger

@ReactModule(name = StreamRecorderModule.NAME)
class StreamRecorderModule(reactContext: ReactApplicationContext) : ReactContextBaseJavaModule(reactContext) {

    companion object {
        const val NAME = "StreamRecorder"
        private const val TAG = "STREME_REC" // Shorter tag, might help
        private const val SAMPLE_RATE = 44100
        private const val CHANNEL_CONFIG = AudioFormat.CHANNEL_IN_MONO
        private const val AUDIO_FORMAT = AudioFormat.ENCODING_PCM_16BIT
        private val BUFFER_SIZE = AudioRecord.getMinBufferSize(SAMPLE_RATE, CHANNEL_CONFIG, AUDIO_FORMAT)
    }

    private var isRecording = false
    private var mediaMuxer: MediaMuxer? = null
    private var videoEncoder: MediaCodec? = null
    private var audioEncoder: MediaCodec? = null
    private var videoTrackIndex = -1
    private var audioTrackIndex = -1
    private var isMuxerStarted = false
    private val muxerLock = Object()

    private var videoDrawer: VideoFrameDrawer? = null
    private var inputSurface: android.view.Surface? = null
    private var activeVideoTrack: VideoTrack? = null
    private var audioRecord: AudioRecord? = null
    private var audioThread: Thread? = null

    private val frameCount = AtomicInteger(0)
    private val packetCount = AtomicInteger(0)
    private val audioPacketCount = AtomicInteger(0)
    private var startTimeUs: Long = -1
    private var lastError: String? = null
    private var audioPtsUs: Long = 0

    private val videoBufferInfo = MediaCodec.BufferInfo()
    private val audioBufferInfo = MediaCodec.BufferInfo()

    override fun getName() = NAME

    @ReactMethod
    fun startRecording(streamId: String, outputPath: String, width: Int, height: Int, promise: Promise) {
        if (isRecording) {
            promise.reject("ALREADY_RECORDING", "Recording is already in progress")
            return
        }

        try {
            Log.i(TAG, "Starting recording: $streamId at $width x $height")
            resetStats()

            val file = File(outputPath)
            file.parentFile?.mkdirs()
            mediaMuxer = MediaMuxer(outputPath, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4)

            setupVideoEncoder(width, height)
            setupAudioEncoder()
            setupAudioRecord()

            isRecording = true
            videoEncoder?.start()
            audioEncoder?.start()

            // Attach to stream
            if (!attachToStream(streamId, width, height)) {
                cleanup()
                isRecording = false
                promise.resolve(false)
                return
            }

            startAudioThread()
            Log.i(TAG, "Recording started successfully")
            promise.resolve(true)
        } catch (e: Exception) {
            Log.e(TAG, "Failed to start recording", e)
            lastError = e.message
            cleanup()
            isRecording = false
            promise.reject("START_FAILED", e.message)
        }
    }

    @ReactMethod
    fun stopRecording(promise: Promise) {
        Log.i(TAG, "Stopping recording... Seen frames: " + frameCount.get())
        isRecording = false

        try {
            audioThread?.join(1000)
        } catch (e: Exception) {}

        try {
            if (videoEncoder != null) drainEncoder(videoEncoder, videoBufferInfo, true)
            if (audioEncoder != null) drainEncoder(audioEncoder, audioBufferInfo, true)

            synchronized(muxerLock) {
                if (isMuxerStarted) {
                    mediaMuxer?.stop()
                }
                mediaMuxer?.release()
                mediaMuxer = null
                isMuxerStarted = false
            }

            videoEncoder?.stop()
            videoEncoder?.release()
            videoEncoder = null

            audioEncoder?.stop()
            audioEncoder?.release()
            audioEncoder = null

        } catch (e: Exception) {
            Log.e(TAG, "Error stopping recording", e)
            lastError = e.message
        } finally {
            cleanup()
        }

        val stats = Arguments.createMap()
        stats.putInt("frameCount", frameCount.get())
        stats.putInt("videoPacketCount", packetCount.get())
        stats.putInt("audioPacketCount", audioPacketCount.get())
        stats.putBoolean("isMuxerStarted", isMuxerStarted)
        stats.putString("lastError", lastError)
        promise.resolve(stats)
    }

    private fun resetStats() {
        frameCount.set(0)
        packetCount.set(0)
        audioPacketCount.set(0)
        startTimeUs = -1
        lastError = null
        audioPtsUs = 0
        videoTrackIndex = -1
        audioTrackIndex = -1
        isMuxerStarted = false
    }

    private fun setupVideoEncoder(width: Int, height: Int) {
        val format = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height)
        format.setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
        format.setInteger(MediaFormat.KEY_BIT_RATE, 3000000)
        format.setInteger(MediaFormat.KEY_FRAME_RATE, 30)
        format.setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)

        videoEncoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_VIDEO_AVC)
        videoEncoder?.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        inputSurface = videoEncoder?.createInputSurface()
    }

    private fun setupAudioEncoder() {
        Log.i(TAG, "Setting up AudioEncoder")
        val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, SAMPLE_RATE, 1)
        format.setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
        format.setInteger(MediaFormat.KEY_BIT_RATE, 64000)
        format.setInteger(MediaFormat.KEY_MAX_INPUT_SIZE, 16384)

        audioEncoder = MediaCodec.createEncoderByType(MediaFormat.MIMETYPE_AUDIO_AAC)
        audioEncoder?.configure(format, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
    }

    private fun setupAudioRecord() {
        if (ContextCompat.checkSelfPermission(reactApplicationContext, Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            Log.e(TAG, "No RECORD_AUDIO permission")
            return
        }
        try {
            audioRecord = AudioRecord(MediaRecorder.AudioSource.MIC, SAMPLE_RATE, CHANNEL_CONFIG, AUDIO_FORMAT, BUFFER_SIZE)
            if (audioRecord?.state != AudioRecord.STATE_INITIALIZED) {
                Log.e(TAG, "AudioRecord initialization failed")
                audioRecord = null
            } else {
                audioRecord?.startRecording()
            }
        } catch (e: Exception) {
            Log.e(TAG, "Error creating AudioRecord", e)
        }
    }

    private fun attachToStream(streamId: String, width: Int, height: Int): Boolean {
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

            Log.i(TAG, "Stream Found: $streamId. Tracks: V=\${stream.videoTracks.size} A=\${stream.audioTracks.size}")

            if (stream.videoTracks.isNotEmpty()) {
                activeVideoTrack = stream.videoTracks[0]
                
                // Get EGL Context from WebRTCModule
                val eglContextField = WebRTCModule::class.java.getDeclaredField("mEglBaseContext")
                eglContextField.isAccessible = true
                val eglContext = eglContextField.get(webrtcModule) as EglBase.Context
                
                videoDrawer = VideoFrameDrawer(eglContext, width, height)
                videoDrawer?.setSurface(inputSurface!!)

                activeVideoTrack?.addSink(videoSink)
                Log.i(TAG, "Attached VideoSink to track: " + activeVideoTrack?.id())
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
            if (frameCount.get() % 60 == 0) {
                Log.i(TAG, "Sink info: count=\${frameCount.get()} packets=\${packetCount.get()} muxerStarted=$isMuxerStarted")
            }
            frameCount.incrementAndGet()
            if (startTimeUs == -1L) startTimeUs = frame.timestampNs / 1000
            
            try {
                videoDrawer?.drawFrame(frame)
                drainEncoder(videoEncoder, videoBufferInfo, false)
            } catch (e: Exception) {
                if (frameCount.get() % 60 == 0) Log.e(TAG, "VideoSink processing error: \${e.message}")
            }
        }
    }

    private fun startAudioThread() {
        audioThread = Thread {
            Log.i(TAG, "Audio thread starting")
            val readBuffer = ByteArray(BUFFER_SIZE)
            while (isRecording) {
                val record = audioRecord ?: break
                val readResult = record.read(readBuffer, 0, BUFFER_SIZE)
                if (readResult > 0) {
                    encodeAudio(readBuffer, readResult)
                }
            }
            Log.i(TAG, "Audio thread finishing")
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
                if (!endOfStream || ++tryAgainCount > 5) break
            } else if (encoderStatus == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                val newFormat = encoder.outputFormat
                Log.i(TAG, "Format changed: \${if (encoder === videoEncoder) "Video" else "Audio"}")
                synchronized(muxerLock) {
                    if (encoder === videoEncoder) videoTrackIndex = mediaMuxer?.addTrack(newFormat) ?: -1
                    else audioTrackIndex = mediaMuxer?.addTrack(newFormat) ?: -1

                    if (videoTrackIndex != -1 && (audioTrackIndex != -1 || audioRecord == null) && !isMuxerStarted) {
                        mediaMuxer?.start()
                        isMuxerStarted = true
                        Log.i(TAG, "MediaMuxer START. VIndex=$videoTrackIndex AIndex=$audioTrackIndex")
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

        fun setSurface(surface: android.view.Surface) {
            eglBase.createSurface(surface)
            eglBase.makeCurrent()
        }

        fun drawFrame(frame: VideoFrame) {
            if (!eglBase.hasSurface()) return
            // IMPORTANT: Ensure context is current on the calling thread (WebRTC worker thread)
            eglBase.makeCurrent()
            frameDrawer.drawFrame(frame, drawer, null)
            // Use frame's timestamp for better sync
            eglBase.swapBuffers(frame.timestampNs)
        }

        fun release() {
            eglBase.release()
            frameDrawer.release()
            drawer.release()
        }
    }

    private fun cleanup() {
        Log.i(TAG, "Cleaning up resources")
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

fs.writeFileSync(modulePath, newCode);
console.log('StreamRecorderModule.kt updated with EGL context fix and improved logging (V9).');
