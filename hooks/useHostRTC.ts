import { useEffect, useRef, useState } from 'react';
import {
    MediaStream,
    RTCIceCandidate,
    RTCPeerConnection,
    RTCSessionDescription,
} from 'react-native-webrtc';
import { LocalSignalingServer } from '../services/LocalSignalingServer';

const configuration = {
    iceServers: [
        { urls: 'stun:stun.l.google.com:19302' },
    ],
};

// Types for managing peers
interface Peer {
    connection: RTCPeerConnection;
    id: string;
}

interface SignalingMessage {
    type: 'offer' | 'answer' | 'ice-candidate' | 'join' | 'leave';
    from: string;
    to?: string;
    data?: any;
}

export const useHostRTC = () => {
    // Map of DeviceID -> MediaStream
    const [remoteStreams, setRemoteStreams] = useState<Map<string, MediaStream>>(new Map());
    const peers = useRef<Map<string, RTCPeerConnection>>(new Map());
    const signalingServer = useRef<LocalSignalingServer | null>(null);
    const isStartingServer = useRef<boolean>(false);

    /**
     * Helper to stop signaling and cleanup
     */
    const stopSignalingServer = () => {
        if (signalingServer.current) {
            console.log('[Host] Stopping signaling server instance...');
            signalingServer.current.stop();
            signalingServer.current = null;
        }
    };

    /**
     * Remove a specific peer
     */
    const removePeer = (deviceId: string) => {
        const pc = peers.current.get(deviceId);
        if (pc) {
            console.log(`[Host] Removing peer ${deviceId}`);
            pc.close();
            peers.current.delete(deviceId);
        }
        setRemoteStreams(prev => {
            const newMap = new Map(prev);
            newMap.delete(deviceId);
            return newMap;
        });
    };

    /**
     * Global cleanup
     */
    const cleanup = () => {
        console.log('[Host] Cleaning up all connections and server');
        peers.current.forEach((pc) => pc.close());
        peers.current.clear();
        setRemoteStreams(new Map());
        stopSignalingServer();
    };

    // Handle component unmount
    useEffect(() => {
        return () => cleanup();
    }, []);

    /**
     * Internal: Manage peer connections
     */
    const addPeer = (deviceId: string): RTCPeerConnection | undefined => {
        if (peers.current.has(deviceId)) {
            return peers.current.get(deviceId);
        }

        console.log(`[Host] Creating peer connection for ${deviceId}`);
        const pc = new RTCPeerConnection(configuration);

        // @ts-ignore
        pc.onicecandidate = (event: any) => {
            if (event.candidate) {
                signalingServer.current?.sendToClient(deviceId, {
                    type: 'ice-candidate',
                    from: 'host',
                    data: event.candidate,
                });
            }
        };

        // @ts-ignore
        pc.ontrack = (event: any) => {
            console.log(`[Host] Received track from ${deviceId}:`, event.track.kind);
            if (event.streams && event.streams[0]) {
                setRemoteStreams(prev => {
                    const newMap = new Map(prev);
                    newMap.set(deviceId, event.streams[0]);
                    return newMap;
                });
            }
        };

        // @ts-ignore
        pc.onconnectionstatechange = () => {
            console.log(`[Host] Connection state for ${deviceId}:`, pc.connectionState);
            if (['failed', 'disconnected', 'closed'].includes(pc.connectionState)) {
                removePeer(deviceId);
            }
        };

        peers.current.set(deviceId, pc);
        return pc;
    };

    /**
     * Internal: Signaling message handlers
     */
    const handleOffer = async (deviceId: string, offer: RTCSessionDescription) => {
        try {
            console.log(`[Host] Handling offer from ${deviceId}`);
            let pc = addPeer(deviceId);
            if (!pc) return;

            // Prepare transceivers if needed
            if (pc.getTransceivers().length === 0) {
                pc.addTransceiver('audio', { direction: 'recvonly' });
                pc.addTransceiver('video', { direction: 'recvonly' });
            }

            await pc.setRemoteDescription(new RTCSessionDescription(offer));
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);

            signalingServer.current?.sendToClient(deviceId, {
                type: 'answer',
                from: 'host',
                data: answer,
            });
        } catch (error) {
            console.error(`[Host] Error handling offer from ${deviceId}:`, error);
        }
    };

    const handleIceCandidate = async (deviceId: string, candidate: RTCIceCandidate) => {
        try {
            const pc = peers.current.get(deviceId);
            if (pc) {
                await pc.addIceCandidate(new RTCIceCandidate(candidate));
            }
        } catch (error) {
            console.error(`[Host] Error adding ICE candidate from ${deviceId}:`, error);
        }
    };

    /**
     * Start the signaling server with guard against multiple calls
     */
    const startSignalingServer = async (ipAddress: string, port: number = 8080): Promise<void> => {
        if (isStartingServer.current) return;
        if (signalingServer.current) return;

        isStartingServer.current = true;
        try {
            console.log('[Host] Initializing signaling server instance...');
            const server = new LocalSignalingServer(port);
            signalingServer.current = server;

            server.setOnClientConnected(id => {
                console.log(`[Host] New camera connected: ${id}`);
            });

            server.setOnClientDisconnected(id => {
                console.log(`[Host] Camera disconnected: ${id}`);
                removePeer(id);
            });

            server.setOnMessage(async (msg) => {
                switch (msg.type) {
                    case 'offer': await handleOffer(msg.from, msg.data); break;
                    case 'ice-candidate': await handleIceCandidate(msg.from, msg.data); break;
                }
            });

            await server.start(ipAddress);
            console.log('[Host] Signaling server online');
        } catch (error) {
            console.error('[Host] Failed to start signaling server:', error);
            throw error;
        } finally {
            isStartingServer.current = false;
        }
    };

    return {
        remoteStreams,
        startSignalingServer,
        stopSignalingServer,
        addPeer,
        removePeer,
        cleanup,
    };
};
