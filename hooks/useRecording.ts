import AsyncStorage from '@react-native-async-storage/async-storage';
import { useRef, useState } from 'react';
import { Platform } from 'react-native';
import * as RNFS from 'react-native-fs';
import RecordScreen, { RecordingResponse } from 'react-native-record-screen';

export interface RecordingOptions {
    mic?: boolean;
}

export const useRecording = () => {
    const [isRecording, setIsRecording] = useState(false);
    const [recordingDuration, setRecordingDuration] = useState(0);
    const [savedFilePath, setSavedFilePath] = useState<string | null>(null);

    const timerRef = useRef<NodeJS.Timeout | null>(null);
    const startTimeRef = useRef<number>(0);

    const startRecording = async (options: RecordingOptions = { mic: true }) => {
        try {
            console.log('[Recording] Starting screen recording...');
            const res = await RecordScreen.startRecording({ mic: options.mic });
            if (res === 'started') {
                setIsRecording(true);
                startTimeRef.current = Date.now();
                setSavedFilePath(null);

                // Start duration timer
                timerRef.current = setInterval(() => {
                    const elapsed = Math.floor((Date.now() - startTimeRef.current) / 1000);
                    setRecordingDuration(elapsed);
                }, 1000) as any;
                return true;
            }
            return false;
        } catch (error) {
            console.error('[Recording] Error starting recording:', error);
            setIsRecording(false);
            return false;
        }
    };

    const stopRecording = async (): Promise<string | null> => {
        try {
            if (!isRecording) return null;

            console.log('[Recording] Stopping recording...');
            const res: RecordingResponse = await RecordScreen.stopRecording();

            // Stop timer
            if (timerRef.current) {
                clearInterval(timerRef.current);
                timerRef.current = null;
            }

            setIsRecording(false);
            setRecordingDuration(0);

            if ((res as any)?.result?.outputURL) {
                console.log('[Recording] File recorded to:', (res as any).result.outputURL);
                const finalPath = await moveRecordingToStremeFolder((res as any).result.outputURL);
                setSavedFilePath(finalPath);
                return finalPath;
            }

            return null;
        } catch (error) {
            console.error('[Recording] Error stopping recording:', error);
            return null;
        }
    };

    const moveRecordingToStremeFolder = async (sourcePath: string): Promise<string> => {
        try {
            // Determine target folder
            // Android: /storage/emulated/0/Streme or specific folder
            // iOS: Documents/Streme

            const folderName = await AsyncStorage.getItem('download_path') || 'Streme';
            let targetDir = '';

            if (Platform.OS === 'android') {
                targetDir = `${RNFS.DownloadDirectoryPath}/${folderName}`;
            } else {
                targetDir = `${RNFS.DocumentDirectoryPath}/${folderName}`;
            }

            // Create directory if not exists
            const dirExists = await RNFS.exists(targetDir);
            if (!dirExists) {
                await RNFS.mkdir(targetDir);
            }

            // Generate filename
            const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
            const filename = `streme_${timestamp}.mp4`;
            const destPath = `${targetDir}/${filename}`;

            // Move file
            await RNFS.moveFile(sourcePath, destPath);
            console.log('[Recording] Moved to:', destPath);

            // Scan file (Android) so it shows in Gallery
            if (Platform.OS === 'android') {
                await RNFS.scanFile(destPath);
            }

            return destPath;
        } catch (error) {
            console.error('[Recording] Failed to move file:', error);
            return sourcePath; // Return original if move fails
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

    return {
        isRecording,
        recordingDuration,
        formattedDuration: formatDuration(recordingDuration),
        savedFilePath,
        startRecording,
        stopRecording,
    };
};
