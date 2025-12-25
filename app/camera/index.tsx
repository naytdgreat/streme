import { Ionicons } from '@expo/vector-icons';
import { useCameraPermissions } from 'expo-camera';
import { useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { Button, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { RTCView } from 'react-native-webrtc';
import { useCameraRTC } from '../../hooks/useCameraRTC';
import { useWebRTC } from '../../hooks/useWebRTC';

export default function CameraScreen() {
    const params = useLocalSearchParams();
    const { roomId, hostIp, hostPort } = params;
    const { localStream, startLocalStream, switchCamera, facingMode, applyConstraints } = useWebRTC();
    const [permission, requestPermission] = useCameraPermissions();

    // Initialize WebRTC connection to host
    const { isConnected, connectionState } = useCameraRTC({
        hostIp: hostIp as string,
        hostPort: parseInt(hostPort as string),
        roomId: roomId as string,
        localStream,
    });

    useEffect(() => {
        if (permission?.granted) {
            startLocalStream();
        }
    }, [permission]);

    if (!permission) {
        return <View />;
    }

    if (!permission.granted) {
        return (
            <View style={styles.container}>
                <Text style={styles.message}>We need your permission to show the camera</Text>
                <Button onPress={requestPermission} title="grant permission" />
            </View>
        );
    }

    // Get connection status color and text
    const getConnectionStatus = () => {
        if (isConnected) {
            return { color: '#4f4', text: 'Connected' };
        }
        if (connectionState === 'connecting') {
            return { color: '#ff0', text: 'Connecting...' };
        }
        return { color: '#f44', text: 'Disconnected' };
    };

    const status = getConnectionStatus();



    return (
        <View style={styles.container}>
            {localStream ? (
                <RTCView
                    streamURL={localStream.toURL()}
                    style={styles.camera}
                    objectFit="cover"
                    mirror={facingMode === 'user'}
                />
            ) : (
                <View style={[styles.camera, styles.loading]}>
                    <Text style={{ color: '#fff' }}>Starting Camera...</Text>
                </View>
            )}

            <View style={styles.overlay}>
                <View style={styles.statusBadge}>
                    <View style={[styles.dot, { backgroundColor: status.color }]} />
                    <Text style={styles.statusText}>{status.text}</Text>
                </View>
                <Text style={styles.roomText}>Room: {roomId}</Text>
                {hostIp && (
                    <Text style={styles.hostText}>Host: {hostIp}:{hostPort}</Text>
                )}
            </View>



            {/* Camera Flip Button */}
            <TouchableOpacity style={styles.flipButton} onPress={switchCamera}>
                <Ionicons name="camera-reverse-outline" size={32} color="#fff" />
            </TouchableOpacity>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#000',
    },
    message: {
        color: '#fff',
        textAlign: 'center',
        marginTop: 50,
    },
    camera: {
        flex: 1,
        width: '100%',
        height: '100%',
    },
    loading: {
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: '#222',
    },
    overlay: {
        position: 'absolute',
        top: 50,
        left: 20,
        backgroundColor: 'transparent',
    },
    statusBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: 'rgba(0,0,0,0.6)',
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 20,
    },
    dot: {
        width: 8,
        height: 8,
        borderRadius: 4,
        backgroundColor: '#4f4',
        marginRight: 8,
    },
    statusText: {
        color: '#fff',
        fontWeight: 'bold',
    },
    roomText: {
        color: '#fff',
        fontSize: 12,
        marginTop: 8,
        backgroundColor: 'rgba(0,0,0,0.6)',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 4,
    },
    hostText: {
        color: '#aaa',
        fontSize: 10,
        marginTop: 4,
        backgroundColor: 'rgba(0,0,0,0.6)',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 4,
    },
    flipButton: {
        position: 'absolute',
        bottom: 40,
        right: 20,
        width: 56,
        height: 56,
        borderRadius: 28,
        backgroundColor: 'rgba(0, 0, 0, 0.6)',
        justifyContent: 'center',
        alignItems: 'center',
        borderWidth: 2,
        borderColor: 'rgba(255, 255, 255, 0.3)',
    },
});
