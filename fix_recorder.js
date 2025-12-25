const fs = require('fs');
const path = require('path');

const filePath = path.join(__dirname, 'android', 'app', 'src', 'main', 'java', 'com', 'anonymous', 'streme', 'recorder', 'StreamRecorderModule.kt');

const fileContent = `package com.anonymous.streme.recorder

import android.media.MediaCodec
import android.media.MediaCodecInfo
import android.media.MediaFormat
import android.media.MediaMuxer
import android.util.Log
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod
import com.oney.WebRTCModule.WebRTCModule
import org.webrtc.AudioSink
import org.webrtc.AudioTrack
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

    // Audio State
    private var activeAudioTrack: AudioTrack? = null
    private var audioPtsUs: Long = 0
    private val audioEncodingQueue = java.util.concurrent.LinkedBlockingQueue<ByteArray>()
    private var audioThread: Thread? = null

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

    override fun onCatalystInstanceDestroy() {
        super.onCatalystInstanceDestroy()
        stopRecording(null)
        eglBase?.release()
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
            
            // 3. Setup Audio
            setupAudioEncoder()

            // 4. Attach to Stream
            if (!attachToStream(streamId)) {
                cleanup()
                promise.reject("ERR_STREAM_NOT_FOUND", "Could not find stream with ID: $streamId")
                return
            }

            // 5. Start Encoders
            videoEncoder?.start()
            audioEncoder?.start()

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
            promise?.resolve(false)
            return
        }

        try {
            isRecording = false
            
            // Detach sinks
            activeVideoTrack?.removeSink(videoSink)
            activeAudioTrack?.removeSink(audioSink)
            
            // Stop Audio Thread
            audioThread?.join(1000)
            
            // Drain Encoders
            drainEncoder(videoEncoder, videoBufferInfo, videoTrackIndex, true)
            drainEncoder(audioEncoder, audioBufferInfo, audioTrackIndex, true)

            // Release Resources
            videoEncoder?.stop()
            videoEncoder?.release()
            audioEncoder?.stop()
            audioEncoder?.release()
            
            synchronized(muxerLock) {
                if (isMuxerStarted) {
                    mediaMuxer?.stop()
                }
                mediaMuxer?.release()
            }

            cleanup()
            promise?.resolve(true)
        } catch (e: Exception) {
            Log.e(TAG, "Error stopping recording", e)
            cleanup()
            promise?.reject("ERR_STOP_FAILED", e.message)
        }
    }

    @ReactMethod
    fun switchAudioSource(streamId: String, promise: Promise) {
        if (!isRecording) {
            promise.reject("ERR_NOT_RECORDING", "Cannot switch audio while not recording")
            return
        }

        try {
            Log.d(TAG, "Switching audio source to: $streamId")
            
            val webrtcModule = reactApplicationContext.getNativeModule(WebRTCModule::class.java)
            val stream = findStream(webrtcModule, streamId)
            
            if (stream != null && stream.audioTracks.isNotEmpty()) {
                val newTrack = stream.audioTracks[0]
                
                // Remove from old
                activeAudioTrack?.removeSink(audioSink)
                
                // Add to new
                activeAudioTrack = newTrack
                newTrack.addSink(audioSink)
                
                promise.resolve(true)
            } else {
                promise.reject("ERR_NO_AUDIO", "Stream has no audio tracks")
            }
        } catch (e: Exception) {
            Log.e(TAG, "Failed to switch audio", e)
            promise.reject("ERR_SWITCH_FAILED", e.message)
        }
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

    private fun setupAudioEncoder() {
        val sampleRate = 44100 // WebRTC default is usually 48k, but let's stick to standard music
        val channelCount = 1   // Mono input from AudioSink usually
        val bitRate = 64000    // 64kbps AAC

        val format = MediaFormat.createAudioFormat(MediaFormat.MIMETYPE_AUDIO_AAC, sampleRate, channelCount)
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

            if (stream.audioTracks.isNotEmpty()) {
                activeAudioTrack = stream.audioTracks[0]
                activeAudioTrack?.addSink(audioSink)
            } else {
                Log.w(TAG, "No audio track found for stream: $streamId")
            }

            return true
        } catch (e: Exception) {
            Log.e(TAG, "Error attaching to stream", e)
            return false
        }
    }

    private fun findStream(webrtcModule: WebRTCModule?, streamId: String): MediaStream? {
        if (webrtcModule == null) return null
        
        // Reflection to access localStreams and remoteStreams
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

    // --- AUDIO SINK ---
    private val audioSink = object : AudioSink {
        override fun onData(
            audioData: ByteBuffer,
            bitsPerSample: Int,
            sampleRate: Int,
            numberOfChannels: Int,
            numberOfFrames: Int
        ) {
            if (!isRecording) return
            
            // WebRTC gives us PCM data. We copy it and queue it for the encoder thread
            val data = ByteArray(audioData.remaining())
            audioData.get(data)
            audioEncodingQueue.offer(data)
        }
    }

    private fun startAudioThread() {
        audioThread = Thread {
            val buffer = ByteBuffer.allocateDirect(16384) // Temp buffer
            while (isRecording) {
                try {
                    val pcmData = audioEncodingQueue.poll(100, java.util.concurrent.TimeUnit.MILLISECONDS)
                    if (pcmData != null) {
                        encodeAudio(pcmData)
                    }
                } catch (e: InterruptedException) {
                    break
                }
            }
        }
        audioThread?.start()
    }

    private fun encodeAudio(pcmData: ByteArray) {
        val encoder = audioEncoder ?: return
        
        try {
            val inputBufferIndex = encoder.dequeueInputBuffer(10000)
            if (inputBufferIndex >= 0) {
                val inputBuffer = encoder.getInputBuffer(inputBufferIndex) ?: return
                inputBuffer.clear()
                inputBuffer.put(pcmData)
                
                // Calculate timestamp
                // 16-bit PCM = 2 bytes per sample
                // Mono = 1 channel
                val numSamples = pcmData.size / 2
                val durationUs = (numSamples * 1000000L) / 44100
                
                encoder.queueInputBuffer(inputBufferIndex, 0, pcmData.size, audioPtsUs, 0)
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
            } catch (e: Exception) {}
        }

        while (true) {
            val encoderStatus = encoder.dequeueOutputBuffer(bufferInfo, 0)
            if (encoderStatus == MediaCodec.INFO_TRY_AGAIN_LATER) {
                if (!endOfStream) break
            } else if (encoderStatus == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                if (isMuxerStarted) {
                    throw RuntimeException("format changed twice")
                }
                
                val newFormat = encoder.outputFormat
                synchronized(muxerLock) {
                    if (encoder === videoEncoder) {
                        videoTrackIndex = mediaMuxer?.addTrack(newFormat) ?: -1
                        Log.d(TAG, "Video Buffer Index Added: " + videoTrackIndex)
                    } else if (encoder === audioEncoder) {
                        audioTrackIndex = mediaMuxer?.addTrack(newFormat) ?: -1
                        Log.d(TAG, "Audio Buffer Index Added: " + audioTrackIndex)
                    }
                    
                    // Start muxer if both tracks are ready OR if we decided to support single track (not here)
                    // For now, let's wait for both if possible, or start eager?
                    // Simple logic: Start as soon as video is ready, audio can join? NO.
                    // Both must addTrack before start.
                    if (videoTrackIndex != -1 && audioTrackIndex != -1 && !isMuxerStarted) {
                        mediaMuxer?.start()
                        isMuxerStarted = true
                        Log.d(TAG, "MediaMuxer Started")
                    }
                }
            } else if (encoderStatus < 0) {
                // Ignore
            } else {
                val encodedData = encoder.getOutputBuffer(encoderStatus)
                if (encodedData == null) {
                    throw RuntimeException("encoderOutputBuffer " + encoderStatus + " was null")
                }

                if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG) != 0) {
                    bufferInfo.size = 0
                }

                if (bufferInfo.size != 0) {
                    synchronized(muxerLock) {
                        if (isMuxerStarted) {
                            val currentTrackIndex = if (encoder === videoEncoder) videoTrackIndex else audioTrackIndex
                            encodedData.position(bufferInfo.offset)
                            encodedData.limit(bufferInfo.offset + bufferInfo.size)
                            
                            mediaMuxer?.writeSampleData(currentTrackIndex, encodedData, bufferInfo)
                        }
                    }
                }

                encoder.releaseOutputBuffer(encoderStatus, false)

                if ((bufferInfo.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM) != 0) {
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
        activeAudioTrack = null
        inputSurface?.release()
        inputSurface = null
        audioEncodingQueue.clear()
        videoTrackIndex = -1
        audioTrackIndex = -1
    }
}
`;

try {
    fs.writeFileSync(filePath, fileContent, 'utf8');
    console.log('StreamRecorderModule.kt updated successfully.');
} catch (error) {
    console.error('Error writing file:', error);
}
