import { useEffect, useRef, useState } from 'react';
import {
    MediaStream,
    RTCIceCandidate,
    RTCPeerConnection,
    RTCSessionDescription,
    mediaDevices,
} from 'react-native-webrtc';

const configuration = {
    iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
    ],
};

export const useWebRTC = () => {
    const [localStream, setLocalStream] = useState<MediaStream | null>(null);
    const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
    const [facingMode, setFacingMode] = useState<'user' | 'environment'>('environment');
    const peerConnection = useRef<RTCPeerConnection | null>(null);

    useEffect(() => {
        peerConnection.current = new RTCPeerConnection(configuration);

        // @ts-ignore
        peerConnection.current.onicecandidate = (event: any) => {
            if (event.candidate) {
                console.log('New ICE Candidate:', event.candidate);
            }
        };


        return () => {
            peerConnection.current?.close();
            localStream?.release();
        };
    }, []);

    const startLocalStream = async (isHost = false, facing?: 'user' | 'environment') => {
        try {
            const cameraFacing = facing || facingMode;
            const stream = await mediaDevices.getUserMedia({
                audio: true,
                video: {
                    width: 640,
                    height: 480,
                    frameRate: 30,
                    facingMode: cameraFacing,
                },
            });
            setLocalStream(stream);
            setFacingMode(cameraFacing);

            if (peerConnection.current) {
                // @ts-ignore
                stream.getTracks().forEach(track => {
                    peerConnection.current?.addTrack(track, stream);
                });
            }
            return stream;
        } catch (err) {
            console.error('Error starting stream:', err);
        }
    };

    const switchCamera = async () => {
        // Release current stream
        localStream?.release();

        // Toggle facing mode
        const newFacingMode = facingMode === 'user' ? 'environment' : 'user';

        // Start new stream with opposite camera
        await startLocalStream(false, newFacingMode);
    };

    const createOffer = async () => {
        if (!peerConnection.current) return;
        const offer = await peerConnection.current.createOffer();
        await peerConnection.current.setLocalDescription(offer);
        return offer;
    };

    const createAnswer = async (remoteOffer: RTCSessionDescription) => {
        if (!peerConnection.current) return;
        await peerConnection.current.setRemoteDescription(new RTCSessionDescription(remoteOffer));
        const answer = await peerConnection.current.createAnswer();
        await peerConnection.current.setLocalDescription(answer);
        return answer;
    };

    const addCandidate = async (candidate: RTCIceCandidate) => {
        if (!peerConnection.current) return;
        await peerConnection.current.addIceCandidate(new RTCIceCandidate(candidate));
    };

    const applyConstraints = async (videoTrack: any, constraints: any) => {
        if (!videoTrack) return;
        try {
            if (typeof videoTrack.applyConstraints !== 'function') {
                console.warn('[WebRTC] applyConstraints not supported on this track');
                return;
            }

            // DEBUG: Check capabilities if available
            if (typeof videoTrack.getCapabilities === 'function') {
                try {
                    const caps = videoTrack.getCapabilities();
                    console.log('[WebRTC] Track Capabilities:', JSON.stringify(caps));
                } catch (capsErr) {
                    console.warn('[WebRTC] Failed to get capabilities:', capsErr);
                }
            }

            // Try applying directly first
            try {
                await videoTrack.applyConstraints(constraints);
                console.log('[WebRTC] Applied constraints (Primary):', JSON.stringify(constraints));
                return;
            } catch (pErr) {
                console.warn('[WebRTC] Primary constraint method failed:', pErr);

                // Fallback: If 'advanced' was used, try flattening to basic
                if (constraints.advanced && constraints.advanced[0]) {
                    const fallback = constraints.advanced[0];
                    console.log('[WebRTC] Retrying with basic constraints:', JSON.stringify(fallback));
                    await videoTrack.applyConstraints(fallback as any);
                    console.log('[WebRTC] Applied constraints (Fallback success)');
                } else {
                    throw pErr;
                }
            }
        } catch (error) {
            // detailed error logging
            const errString = JSON.stringify(error, Object.getOwnPropertyNames(error));
            console.error('[WebRTC] Error applying constraints:', errString);
            throw error; // Propagate so UI can alert
        }
    };

    return {
        peerConnection: peerConnection.current,
        localStream,
        remoteStream,
        facingMode,
        startLocalStream,
        switchCamera,
        createOffer,
        createAnswer,
        addCandidate,
        applyConstraints,
    };
};
