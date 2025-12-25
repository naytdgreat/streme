import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useRef, useState } from 'react';
import { NativeModules, Platform } from 'react-native';
import * as RNFS from 'react-native-fs';
import { MediaStream } from 'react-native-webrtc';

const { StreamRecorder } = NativeModules;

export interface StreamRecordingOptions {
    width?: number;
    height?: number;
    bitrate?: number;
    fps?: number;
}

export const useStreamRecording = () => {
    const [isRecording, setIsRecording] = useState(false);
    const [recordingDuration, setRecordingDuration] = useState(0);
    const [savedFilePath, setSavedFilePath] = useState<string | null>(null);

    const timerRef = useRef<NodeJS.Timeout | null>(null);
    const startTimeRef = useRef<number>(0);

    // Sync state on mount
    useEffect(() => {
        const syncState = async () => {
            if (StreamRecorder) {
                try {
                    if (StreamRecorder.getModuleVersion) {
                        const version = await StreamRecorder.getModuleVersion();
                        console.log('[StreamRecording] Native Module Version:', version);
                    } else {
                        console.log('[StreamRecording] Native Module Version: < v10');
                    }

                    const nativeIsRecording = await StreamRecorder.isRecording();
                    if (nativeIsRecording) {
                        setIsRecording(true);
                        // We don't know the exact start time, so we just restart the timer from 0 or estimated
                        // For a better implementation, startRecording should return the start timestamp
                        startTimeRef.current = Date.now();
                        if (!timerRef.current) {
                            timerRef.current = setInterval(() => {
                                const elapsed = Math.floor((Date.now() - startTimeRef.current) / 1000);
                                setRecordingDuration(elapsed);
                            }, 1000) as any;
                        }
                    }
                } catch (e) {
                    console.error('[StreamRecording] Sync error:', e);
                }
            }
        };
        syncState();
        return () => {
            if (timerRef.current) {
                clearInterval(timerRef.current);
                timerRef.current = null;
            }
        };
    }, []);

    const startRecording = async (stream: MediaStream, options: StreamRecordingOptions = {}) => {
        if (!StreamRecorder) {
            console.error('[StreamRecording] Native module StreamRecorder not found');
            return false;
        }

        try {
            // Double check state
            const nativeIsRecording = await StreamRecorder.isRecording();
            if (nativeIsRecording) {
                console.warn('[StreamRecording] Native already recording, syncing state.');
                setIsRecording(true);
                return true;
            }

            console.log('[StreamRecording] Starting direct stream recording...');

            // Generate filename and path
            const folderName = await AsyncStorage.getItem('download_path') || 'Streme';
            let targetDir = '';
            if (Platform.OS === 'android') {
                targetDir = `${RNFS.DownloadDirectoryPath}/${folderName}`;
            } else {
                targetDir = `${RNFS.DocumentDirectoryPath}/${folderName}`;
            }

            const dirExists = await RNFS.exists(targetDir);
            if (!dirExists) {
                await RNFS.mkdir(targetDir);
            }

            const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
            const filename = `streme_stream_${timestamp}.mp4`;
            const destPath = `${targetDir}/${filename}`;

            console.log('[StreamRecording] Target directory:', targetDir);
            console.log('[StreamRecording] Filename:', filename);
            console.log('[StreamRecording] Full path:', destPath);
            console.log('[StreamRecording] StreamRecorder exists:', !!StreamRecorder);

            // Get video dimensions from the stream
            const videoTrack = stream.getVideoTracks()[0];
            const settings = videoTrack?.getSettings?.() || {};
            const width = options.width || settings.width || 1280;
            const height = options.height || settings.height || 720;

            console.log('[StreamRecording] Video dimensions:', width, 'x', height);
            console.log('[StreamRecording] Calling native startRecording...');
            const streamId = stream.id || (stream as any)._streamId;
            const success = await StreamRecorder.startRecording(streamId, destPath, width, height);
            console.log('[StreamRecording] Native returned:', success);

            if (success) {
                setIsRecording(true);
                startTimeRef.current = Date.now();
                setSavedFilePath(destPath);
                setRecordingDuration(0);

                // Start duration timer
                if (timerRef.current) clearInterval(timerRef.current);
                timerRef.current = setInterval(() => {
                    const elapsed = Math.floor((Date.now() - startTimeRef.current) / 1000);
                    setRecordingDuration(elapsed);
                }, 1000) as any;

                return true;
            }
            return false;
        } catch (error) {
            console.error('[StreamRecording] Error starting recording:', error);
            setIsRecording(false);
            // Re-throw the error so the UI can display it
            throw error;
        }
    };

    const stopRecording = async (): Promise<string | null> => {
        if (!StreamRecorder) return null;

        try {
            // Even if JS thinks it's not recording, let's try to stop native just in case
            console.log('[StreamRecording] Stopping recording...');
            const stats = await StreamRecorder.stopRecording();
            console.log('[StreamRecording] Stop result stats:', stats);

            // Stop timer
            if (timerRef.current) {
                clearInterval(timerRef.current);
                timerRef.current = null;
            }

            setIsRecording(false);
            setRecordingDuration(0);

            let resultMessage = 'Recording stopped';
            if (stats && typeof stats === 'object') {
                console.log(`[StreamRecording] Final Stats: ${stats.frameCount} frames seen, ${stats.frameCountDrawn} frames drawn, ${stats.packetCount} packets encoded. Muxer: ${stats.isMuxerStarted ? 'Started' : 'FAILED'}`);
                if (stats.lastError) {
                    console.error('[StreamRecording] Native Error Summary:', stats.lastError);
                }
                if (stats.packetCount > 0) {
                    console.log('[StreamRecording] Recording should be saved');
                    resultMessage = 'Recording saved';
                } else {
                    console.warn('[StreamRecording] No packets were encoded. The file will be empty.');
                    resultMessage = 'Recording empty';
                }
            } else {
                console.warn('[StreamRecording] Native module did not return stats');
            }

            return resultMessage;
        } catch (error) {
            console.error('[StreamRecording] Error stopping recording:', error);
            setIsRecording(false); // Reset JS state anyway
            return null;
        }
    };

    const formatDuration = (seconds: number): string => {
        const hrs = Math.floor(seconds / 3600);
        const mins = Math.floor((seconds % 3600) / 60);
        const secs = seconds % 60;

        if (hrs > 0) {
            return `${hrs.toString().padStart(2, '0')}:${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
        }
        return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
    };

    const switchAudioSource = async (streamId: string): Promise<boolean> => {
        try {
            console.log('[StreamRecording] Switching audio source to:', streamId);
            const success = await StreamRecorder.switchAudioSource(streamId);
            return success;
        } catch (error) {
            console.error('[StreamRecording] Error switching audio source:', error);
            return false;
        }
    };

    return {
        isRecording,
        recordingDuration,
        formattedDuration: formatDuration(recordingDuration),
        savedFilePath,
        startRecording,
        stopRecording,
        switchAudioSource,
    };
};
