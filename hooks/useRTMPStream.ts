import { useRef, useState } from 'react';
import { MediaStream } from 'react-native-webrtc';

export interface RTMPConfig {
    url: string;
    streamKey: string;
    videoBitrate?: number;
    audioBitrate?: number;
    fps?: number;
}

export type StreamStatus = 'idle' | 'connecting' | 'streaming' | 'error' | 'disconnected';

export const useRTMPStream = () => {
    const [status, setStatus] = useState<StreamStatus>('idle');
    const [error, setError] = useState<string | null>(null);
    const [viewerCount, setViewerCount] = useState<number>(0);
    const [streamDuration, setStreamDuration] = useState<number>(0);

    const publisherRef = useRef<any>(null);
    const timerRef = useRef<NodeJS.Timeout | null>(null);
    const startTimeRef = useRef<number>(0);

    const startStream = async (stream: MediaStream, config: RTMPConfig): Promise<boolean> => {
        try {
            console.log('[RTMP] Starting stream to:', config.url);
            setStatus('connecting');
            setError(null);

            // TODO: Implement actual RTMP streaming
            // For React Native, we would use a library like react-native-nodemediaclient
            // or implement native modules for RTMP publishing

            // Simulate connection
            setTimeout(() => {
                setStatus('streaming');
                startTimeRef.current = Date.now();

                // Start duration timer
                timerRef.current = setInterval(() => {
                    const elapsed = Math.floor((Date.now() - startTimeRef.current) / 1000);
                    setStreamDuration(elapsed);
                }, 1000);

                // Simulate viewer count updates
                const viewerInterval = setInterval(() => {
                    setViewerCount(prev => Math.max(0, prev + Math.floor(Math.random() * 10) - 3));
                }, 5000);

                // Store interval ref for cleanup
                if (timerRef.current) {
                    (timerRef.current as any).viewerInterval = viewerInterval;
                }
            }, 2000);

            return true;
        } catch (err: any) {
            console.error('[RTMP] Error starting stream:', err);
            setError(err.message || 'Failed to start stream');
            setStatus('error');
            return false;
        }
    };

    const stopStream = async (): Promise<void> => {
        try {
            console.log('[RTMP] Stopping stream...');

            // Stop timers
            if (timerRef.current) {
                clearInterval(timerRef.current);
                const viewerInterval = (timerRef.current as any).viewerInterval;
                if (viewerInterval) {
                    clearInterval(viewerInterval);
                }
                timerRef.current = null;
            }

            // TODO: Stop actual RTMP publisher
            if (publisherRef.current) {
                // publisherRef.current.stop();
                publisherRef.current = null;
            }

            setStatus('idle');
            setStreamDuration(0);
            setViewerCount(0);
        } catch (err: any) {
            console.error('[RTMP] Error stopping stream:', err);
            setError(err.message || 'Failed to stop stream');
            setStatus('error');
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
        status,
        error,
        viewerCount,
        streamDuration,
        formattedDuration: formatDuration(streamDuration),
        isStreaming: status === 'streaming',
        startStream,
        stopStream,
    };
};
