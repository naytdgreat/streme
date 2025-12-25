import { useEffect, useRef, useState } from 'react';
import {
    MediaStream,
    RTCIceCandidate,
    RTCPeerConnection,
    RTCSessionDescription,
} from 'react-native-webrtc';
import { SignalingService } from '../services/SignalingService';

const configuration = {
    iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
    ],
};

interface UseCameraRTCProps {
    hostIp: string;
    hostPort: number;
    roomId: string;
    localStream: MediaStream | null;
}

export const useCameraRTC = ({ hostIp, hostPort, roomId, localStream }: UseCameraRTCProps) => {
    const [isConnected, setIsConnected] = useState(false);
    const [connectionState, setConnectionState] = useState<string>('new');
    const peerConnection = useRef<RTCPeerConnection | null>(null);
    const signalingService = useRef<SignalingService | null>(null);

    useEffect(() => {
        if (!localStream) {
            console.log('[Camera] Waiting for local stream...');
            return;
        }

        initializeConnection();

        return () => {
            cleanup();
        };
    }, [localStream, hostIp, hostPort]);

    const initializeConnection = async () => {
        try {
            console.log('[Camera] Initializing connection to host');

            // Create peer connection
            peerConnection.current = new RTCPeerConnection(configuration);

            // Add local stream tracks
            if (localStream) {
                // @ts-ignore
                localStream.getTracks().forEach(track => {
                    console.log('[Camera] Adding track:', track.kind);
                    peerConnection.current?.addTrack(track, localStream);
                });
            }

            // Handle ICE candidates
            // @ts-ignore
            peerConnection.current.onicecandidate = (event: any) => {
                if (event.candidate) {
                    console.log('[Camera] Sending ICE candidate to host');
                    signalingService.current?.send({
                        type: 'ice-candidate',
                        from: 'camera',
                        data: event.candidate,
                    });
                } else {
                    console.log('[Camera] ICE candidate gathering complete');
                }
            };

            // Monitor connection state
            // @ts-ignore
            peerConnection.current.onconnectionstatechange = () => {
                const state = peerConnection.current?.connectionState || 'unknown';
                console.log('[Camera] Connection state:', state);
                setConnectionState(state);
                setIsConnected(state === 'connected');
            };

            // Connect to signaling server
            signalingService.current = new SignalingService(hostIp, hostPort);

            // Set up signaling handlers
            signalingService.current.on('answer', async (data: RTCSessionDescription) => {
                console.log('[Camera] Received answer from host', data.sdp?.substring(0, 50) + '...');
                try {
                    await peerConnection.current?.setRemoteDescription(
                        new RTCSessionDescription(data)
                    );
                    console.log('[Camera] Remote description set');
                } catch (error) {
                    console.error('[Camera] Error setting remote description:', error);
                }
            });

            signalingService.current.on('ice-candidate', async (data: RTCIceCandidate) => {
                console.log('[Camera] Received ICE candidate from host');
                try {
                    await peerConnection.current?.addIceCandidate(
                        new RTCIceCandidate(data)
                    );
                } catch (error) {
                    console.error('[Camera] Error adding ICE candidate:', error);
                }
            });

            signalingService.current.on('disconnect', () => {
                console.log('[Camera] Disconnected from host');
                setIsConnected(false);
            });

            // Connect to host
            await signalingService.current.connect();
            console.log('[Camera] Connected to signaling server');

            // Ensure we have a transceiver for video/audio to send
            if (peerConnection.current.getTransceivers().length === 0 && localStream) {
                console.log('[Camera] No transceivers found, verifying tracks...');
                // Tracks should have been added by addTrack, but explicit transceivers can help in some react-native-webrtc versions
            }

            // Create and send offer
            const offer = await peerConnection.current.createOffer();
            await peerConnection.current.setLocalDescription(offer);

            console.log('[Camera] Sending offer to host');
            signalingService.current.send({
                type: 'offer',
                from: 'camera',
                data: offer,
            });

        } catch (error) {
            console.error('[Camera] Error initializing connection:', error);
        }
    };

    const cleanup = () => {
        console.log('[Camera] Cleaning up connection');
        signalingService.current?.disconnect();
        peerConnection.current?.close();
        setIsConnected(false);
    };

    return {
        isConnected,
        connectionState,
        disconnect: cleanup,
    };
};
