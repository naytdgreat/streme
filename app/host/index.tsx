import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Alert, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { SafeAreaView } from 'react-native-safe-area-context';
import { RTCView } from 'react-native-webrtc';
import SettingsMenu from '../../components/SettingsMenu';
import { useTheme } from '../../contexts/ThemeContext';
import { useHostRTC } from '../../hooks/useHostRTC';
import { useRTMPStream } from '../../hooks/useRTMPStream';
import { useStreamRecording } from '../../hooks/useStreamRecording';
import { useWebRTC } from '../../hooks/useWebRTC';
import SocialMediaService, { Platform } from '../../services/SocialMediaService';
import { getLocalIPAddress } from '../../utils/NetworkUtils';

export default function HostScreen() {
    const router = useRouter();
    const { colors } = useTheme();
    const [roomId, setRoomId] = useState('');
    const [mirrorCamera, setMirrorCamera] = useState(false);
    const [hostIp, setHostIp] = useState<string | null>(null);
    const [hostPort] = useState(8080);
    const [showQr, setShowQr] = useState(false);
    const [showSettings, setShowSettings] = useState(false);
    const [activeSourceId, setActiveSourceId] = useState<string>('local');
    // const [isRecording, setIsRecording] = useState(false); // Handled by hook
    // const [isStreaming, setIsStreaming] = useState(false); // Handled by hook
    const [serverError, setServerError] = useState<string | null>(null);
    const [showPlatformSelect, setShowPlatformSelect] = useState(false);
    const [selectedPlatform, setSelectedPlatform] = useState<Platform | null>(null);
    const [primaryAudioId, setPrimaryAudioId] = useState<string>('local');

    // Host Logic
    const { remoteStreams, startSignalingServer, cleanup } = useHostRTC();
    const { localStream, startLocalStream, applyConstraints } = useWebRTC();
    const { isRecording, startRecording, stopRecording, switchAudioSource: switchAudioSourceHook, formattedDuration: recDuration } = useStreamRecording();
    const { isStreaming, startStream, stopStream, formattedDuration: streamDuration, viewerCount } = useRTMPStream();

    useEffect(() => {
        initializeHost();

        return () => {
            // Cleanup on unmount
            cleanup();
        };
    }, []);

    const initializeHost = async () => {
        try {
            // Generate a random Room ID
            const id = 'STREME-' + Math.floor(1000 + Math.random() * 9000);
            setRoomId(id);

            // Get local IP address
            const ip = await getLocalIPAddress();

            if (ip) {
                setHostIp(ip);
                console.log('[Host] Local IP:', ip);
                // Start signaling server only if we have an IP
                await startSignalingServer(ip, hostPort);
                console.log('[Host] Server started successfully');
            } else {
                console.log('[Host] Starting in offline mode');
                setServerError('Offline Mode - WiFi not connected');
                // We don't fail, we just don't start the server yet
            }

            // Start Host Camera
            startLocalStream(true);
        } catch (error) {
            console.error('[Host] Initialization error:', error);
            setServerError('Failed to start server: ' + (error as Error).message);
            Alert.alert(
                'Server Error',
                'Failed to start signaling server. Please try again.'
            );
        }
    };

    const handleSourceSelect = (id: string) => {
        setActiveSourceId(id);
    };

    const switchAudioSource = (id: string) => {
        setPrimaryAudioId(id);

        // Update local stream audio
        if (localStream) {
            localStream.getAudioTracks().forEach(track => {
                track.enabled = (id === 'local');
            });
        }

        // Update remote streams audio
        remoteStreams.forEach((stream, deviceId) => {
            stream.getAudioTracks().forEach(track => {
                track.enabled = (deviceId === id);
            });
        });

        // Update native recorder if recording
        if (isRecording) {
            switchAudioSourceHook(id);
        }

        console.log(`[Host] Primary audio switched to: ${id}`);
    };

    const handleRecord = async () => {
        if (isRecording) {
            const result = await stopRecording();
            if (result) {
                Alert.alert('Recording Saved', 'Stream recording saved to device');
            }
        } else {
            // Get current active stream
            let streamToRecord = null;
            if (activeSourceId === 'local') {
                streamToRecord = localStream;
            } else {
                streamToRecord = remoteStreams.get(activeSourceId);
            }

            if (streamToRecord) {
                try {
                    const started = await startRecording(streamToRecord);
                    if (started) {
                        Alert.alert('Recording Started', 'Direct stream recording active');
                    } else {
                        Alert.alert('Error', 'Native StreamRecorder module is missing or failed to initialize.');
                    }
                } catch (e) {
                    Alert.alert('Error', 'Failed to start recording: ' + (e as Error).message);
                }
            } else {
                Alert.alert('Error', 'No active stream to record');
            }
        }
    };

    const handleStream = async () => {
        if (isStreaming) {
            await stopStream();
            Alert.alert('Streaming Stopped', 'Stream ended successfully');
        } else {
            // Check if we have credentials
            const account = await SocialMediaService.getConnectedAccounts()[0]; // Just take first for now or select
            if (!SocialMediaService.getConnectedAccounts().length && !await SocialMediaService.getStoredStreamKey()) {
                Alert.alert(
                    'Setup Required',
                    'Please configure your stream key or connect a social account in Settings.',
                    [
                        { text: 'Cancel', style: 'cancel' },
                        { text: 'Open Settings', onPress: () => setShowSettings(true) }
                    ]
                );
                return;
            }
            setShowPlatformSelect(true);
        }
    };

    const handleStartLive = async (platform: Platform) => {
        try {
            setShowPlatformSelect(false);
            const streamConfig = await SocialMediaService.createLiveStream(platform, 'Streme Live Session');

            if (streamConfig && localStream) {
                const success = await startStream(localStream, {
                    url: streamConfig.rtmpUrl,
                    streamKey: streamConfig.streamKey,
                });

                if (success) {
                    setSelectedPlatform(platform);
                } else {
                    Alert.alert('Error', 'Failed to start RTMP stream');
                }
            } else {
                Alert.alert('Error', 'Could not create stream configuration');
            }
        } catch (error) {
            console.error('[Host] Start live error:', error);
            Alert.alert('Error', 'An unexpected error occurred');
        }
    };



    // Helper to get active stream URL
    const getActiveStreamURL = () => {
        if (activeSourceId === 'local' && localStream) {
            return localStream.toURL();
        }
        const remote = remoteStreams.get(activeSourceId);
        if (remote) {
            return remote.toURL();
        }
        return null;
    };

    return (
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]} edges={['top', 'left', 'right']}>
            <ScrollView contentContainerStyle={styles.scrollContent}>
                <View style={[styles.header, { backgroundColor: colors.surface, borderBottomColor: colors.border, borderBottomWidth: 1 }]}>
                    <TouchableOpacity onPress={() => setShowSettings(true)} style={styles.settingsButton}>
                        <Ionicons name="settings-outline" size={24} color={colors.text} />
                    </TouchableOpacity>
                    <View style={styles.headerCenter}>
                        <Text style={[styles.headerTitle, { color: colors.text }]}>Live Studio</Text>
                        <Text style={styles.subTitle}>ID: {roomId}</Text>
                    </View>
                    <View style={[styles.liveIndicator, { backgroundColor: isStreaming ? 'rgba(255,59,48,0.2)' : colors.card }]}>
                        <View style={[styles.dot, { backgroundColor: isStreaming ? '#ff3b30' : '#444' }]} />
                        <Text style={[styles.liveText, { color: isStreaming ? '#ff3b30' : '#444' }]}>
                            {isStreaming ? `LIVE: ${streamDuration}` : 'OFFLINE'}
                        </Text>
                        {isStreaming && (
                            <View style={styles.viewerBadge}>
                                <Ionicons name="eye-outline" size={12} color="#ff3b30" style={{ marginRight: 4 }} />
                                <Text style={styles.viewerText}>{viewerCount}</Text>
                            </View>
                        )}
                    </View>
                </View>

                {/* Main Program View */}
                <View style={styles.programView}>
                    {getActiveStreamURL() ? (
                        <RTCView
                            streamURL={getActiveStreamURL()!}
                            style={styles.mainVideo}
                            objectFit="cover"
                            // Mirror if local source AND mirrorCamera is true
                            mirror={activeSourceId === 'local' && mirrorCamera}
                            zOrder={0}
                        />
                    ) : (
                        <View style={styles.placeholderVideo}>
                            <Text style={styles.placeholderText}>Main Program Output</Text>
                            <Text style={styles.subText}>Select a source below</Text>
                        </View>
                    )}

                    {isRecording && (
                        <View style={styles.recordingOverlay}>
                            <View style={styles.recDot} />
                            <Text style={styles.recText}>{recDuration}</Text>
                        </View>
                    )}
                </View>



                {/* Connection / Add Device */}
                <View style={styles.controlsBar}>
                    <Text style={[styles.sectionTitle, { color: colors.text }]}>Sources ({remoteStreams.size + 1})</Text>
                    <TouchableOpacity style={[styles.addDeviceBtn, { borderColor: colors.border, backgroundColor: colors.card }]} onPress={() => setShowQr(true)}>
                        <Text style={[styles.addDeviceText, { color: colors.text }]}>+ Add Device</Text>
                    </TouchableOpacity>
                </View>

                {/* Sources ScrollView */}
                <ScrollView horizontal style={styles.sourcesScroll} contentContainerStyle={styles.sourcesContainer}>
                    {/* Local Camera Preview */}
                    <TouchableOpacity
                        style={[styles.sourceCard, activeSourceId === 'local' && styles.activeSource]}
                        onPress={() => handleSourceSelect('local')}
                    >
                        <View style={styles.sourcePreview}>
                            {localStream ? (
                                <RTCView
                                    streamURL={localStream.toURL()}
                                    style={styles.previewVideo}
                                    objectFit="cover"
                                    // Preview is usually always mirrored for selfies, or follow the setting
                                    mirror={mirrorCamera}
                                    zOrder={1}
                                />
                            ) : (
                                <Text style={styles.sourceLabel}>Loading...</Text>
                            )}
                            <Text style={styles.sourceLabel}>CAM A (Me)</Text>
                        </View>
                    </TouchableOpacity>

                    {/* Remote Streams */}
                    {Array.from(remoteStreams.entries()).map(([id, stream]) => (
                        <TouchableOpacity
                            key={id}
                            style={[styles.sourceCard, activeSourceId === id && styles.activeSource]}
                            onPress={() => handleSourceSelect(id)}
                        >
                            <View style={styles.sourcePreview}>
                                <RTCView
                                    streamURL={stream.toURL()}
                                    style={styles.previewVideo}
                                    objectFit="cover"
                                    zOrder={1}
                                />
                                <Text style={styles.sourceLabel}>{id}</Text>
                            </View>
                        </TouchableOpacity>
                    ))}

                    {/* Add Placeholder */}
                    <TouchableOpacity
                        style={[styles.sourceCardDisabled, { backgroundColor: colors.card, borderColor: colors.border }]}
                        onPress={() => setShowQr(true)}
                    >
                        <Text style={[styles.disabledText, { color: colors.textSecondary }]}>+ Connect</Text>
                    </TouchableOpacity>
                </ScrollView>

                {/* Audio Mixer */}
                <View style={styles.mixerSection}>
                    <View style={styles.controlsBar}>
                        <Text style={[styles.sectionTitle, { color: colors.text }]}>Audio Mixer</Text>
                        <View style={styles.mixerStatus}>
                            <Ionicons name="mic" size={12} color="#f00" />
                            <Text style={styles.mixerStatusText}>
                                Active: {primaryAudioId === 'local' ? 'CAM A' : primaryAudioId}
                            </Text>
                        </View>
                    </View>
                    <ScrollView horizontal style={styles.mixerScroll} contentContainerStyle={styles.sourcesContainer}>
                        {/* Local Audio Control */}
                        <TouchableOpacity
                            style={[styles.audioCard, primaryAudioId === 'local' && styles.activeAudioCard]}
                            onPress={() => switchAudioSource('local')}
                        >
                            <Ionicons
                                name={primaryAudioId === 'local' ? 'mic' : 'mic-off'}
                                size={24}
                                color={primaryAudioId === 'local' ? '#fff' : '#666'}
                            />
                            <Text style={[styles.audioLabel, { color: primaryAudioId === 'local' ? '#fff' : '#666' }]}>CAM A</Text>
                        </TouchableOpacity>

                        {/* Remote Audio Controls */}
                        {Array.from(remoteStreams.keys()).map((id) => (
                            <TouchableOpacity
                                key={`audio-${id}`}
                                style={[styles.audioCard, primaryAudioId === id && styles.activeAudioCard]}
                                onPress={() => switchAudioSource(id)}
                            >
                                <Ionicons
                                    name={primaryAudioId === id ? 'mic' : 'mic-off'}
                                    size={24}
                                    color={primaryAudioId === id ? '#fff' : '#666'}
                                />
                                <Text style={[styles.audioLabel, { color: primaryAudioId === id ? '#fff' : '#666' }]}>{id}</Text>
                            </TouchableOpacity>
                        ))}
                    </ScrollView>
                </View>

                {/* Broadcast Controls */}
                <View style={[styles.bottomBar, { backgroundColor: colors.surface, borderTopColor: colors.border, borderTopWidth: 1 }]}>
                    <View style={styles.controlGroup}>
                        <TouchableOpacity
                            style={[styles.recordBtn, { backgroundColor: colors.card, borderColor: colors.border }, isRecording && styles.recordBtnActive]}
                            onPress={handleRecord}
                        >
                            <Ionicons
                                name={isRecording ? 'stop-circle' : 'radio-button-on'}
                                size={32}
                                color={isRecording ? '#ff3b30' : colors.text}
                            />
                        </TouchableOpacity>
                        <Text style={[styles.actionLabel, { color: colors.text }]}>{isRecording ? 'STOP REC' : 'RECORD'}</Text>
                    </View>

                    <View style={styles.controlGroup}>
                        <TouchableOpacity
                            style={[styles.recordBtn, { backgroundColor: colors.card, borderColor: colors.border }, isStreaming && styles.streamBtnActive]}
                            onPress={handleStream}
                        >
                            <Ionicons
                                name={isStreaming ? 'stop-circle' : 'radio'}
                                size={32}
                                color={isStreaming ? '#34c759' : colors.text}
                            />
                        </TouchableOpacity>
                        <Text style={[styles.actionLabel, { color: colors.text }]}>{isStreaming ? 'STOP STREAM' : 'GO LIVE'}</Text>
                    </View>
                </View>

                <SettingsMenu
                    visible={showSettings}
                    onClose={() => setShowSettings(false)}
                    onMirrorChange={setMirrorCamera}
                    onConnectWifi={async () => {
                        // This is handled inside SettingsMenu, but we can re-check IP here when they return
                        const ip = await getLocalIPAddress();
                        if (ip && !hostIp) {
                            setHostIp(ip);
                            await startSignalingServer(ip, hostPort);
                            setServerError(null);
                        }
                    }}
                />

                {/* QR Code Modal for Connecting Devices */}
                <Modal visible={showQr} transparent animationType="slide">
                    <View style={styles.modalContainer}>
                        <View style={styles.modalContent}>
                            <Text style={styles.modalTitle}>Connect Device</Text>
                            <Text style={styles.modalDesc}>Scan this code with another device to join.</Text>

                            <View style={styles.qrContainer}>
                                {roomId && hostIp ? (
                                    <QRCode
                                        value={JSON.stringify({
                                            type: 'join',
                                            roomId,
                                            ip: hostIp,
                                            port: hostPort
                                        })}
                                        size={200}
                                        backgroundColor="white"
                                        color="black"
                                    />
                                ) : (
                                    <View style={{ width: 200, height: 200, justifyContent: 'center', alignItems: 'center', backgroundColor: '#f0f0f0' }}>
                                        <Text style={{ color: '#666' }}>
                                            {serverError || 'Generating QR Code...'}
                                        </Text>
                                    </View>
                                )}
                            </View>

                            <Text style={styles.roomCodeDisplay}>{roomId}</Text>
                            {hostIp && (
                                <Text style={styles.ipDisplay}>{hostIp}:{hostPort}</Text>
                            )}

                            <TouchableOpacity style={styles.closeBtn} onPress={() => setShowQr(false)}>
                                <Text style={styles.closeBtnText}>Close</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </Modal>

                {/* Platform Selection Modal */}
                <Modal visible={showPlatformSelect} transparent animationType="fade">
                    <View style={styles.overlay}>
                        <View style={[styles.platformModal, { backgroundColor: colors.surface }]}>
                            <Text style={[styles.modalTitle, { color: colors.text }]}>Select Platform</Text>
                            <Text style={[styles.modalDesc, { color: colors.textSecondary }]}>Choose where to go live</Text>

                            <ScrollView style={styles.platformList}>
                                {SocialMediaService.getConnectedAccounts().map(account => {
                                    const cfg = SocialMediaService.getPlatformConfig(account.platform);
                                    return (
                                        <TouchableOpacity
                                            key={account.platform}
                                            style={[styles.platformOption, { borderBottomColor: colors.border }]}
                                            onPress={() => handleStartLive(account.platform)}
                                        >
                                            <View style={[styles.platformIconSmall, { backgroundColor: cfg.color }]}>
                                                <Ionicons name={cfg.icon as any} size={20} color="white" />
                                            </View>
                                            <View>
                                                <Text style={[styles.platformName, { color: colors.text }]}>{cfg.name}</Text>
                                                <Text style={[styles.platformSubtext, { color: colors.textSecondary }]}>
                                                    {account.isManual ? 'Manual RTMP' : account.username}
                                                </Text>
                                            </View>
                                            <Ionicons name="chevron-forward" size={20} color={colors.textSecondary} style={{ marginLeft: 'auto' }} />
                                        </TouchableOpacity>
                                    );
                                })}
                            </ScrollView>

                            <TouchableOpacity
                                style={[styles.cancelBtn, { backgroundColor: colors.card }]}
                                onPress={() => setShowPlatformSelect(false)}
                            >
                                <Text style={[styles.cancelBtnText, { color: colors.text }]}>Cancel</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </Modal>
            </ScrollView>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#000',
    },
    scrollContent: {
        flexGrow: 1,
    },
    header: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: 16,
        backgroundColor: '#111',
    },
    backButton: {
        width: 40,
        height: 40,
        borderRadius: 20,
        alignItems: 'center',
        justifyContent: 'center',
    },
    headerTitle: {
        color: '#fff',
        fontSize: 18,
        fontWeight: 'bold',
        textAlign: 'center',
    },
    subTitle: {
        color: '#666',
        fontSize: 12,
        textAlign: 'center',
    },
    liveIndicator: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#333',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 4,
    },
    dot: {
        width: 8,
        height: 8,
        borderRadius: 4,
        backgroundColor: '#f00',
        marginRight: 6,
    },
    liveText: {
        color: '#f00',
        fontSize: 12,
        fontWeight: 'bold',
    },
    programView: {
        width: '100%',
        aspectRatio: 16 / 9,
        backgroundColor: '#222',
        justifyContent: 'center',
        alignItems: 'center',
    },
    mainVideo: {
        width: '100%',
        height: '100%',
    },
    placeholderVideo: {
        alignItems: 'center',
    },
    placeholderText: {
        color: '#666',
        fontSize: 16,
        fontWeight: 'bold',
    },
    subText: {
        color: '#444',
        fontSize: 12,
    },
    controlsBar: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        padding: 16,
    },
    sectionTitle: {
        color: '#fff',
        fontSize: 16,
        fontWeight: 'bold',
    },
    addDeviceBtn: {
        backgroundColor: '#333',
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: '#555',
    },
    addDeviceText: {
        color: '#fff',
        fontSize: 12,
    },
    sourcesScroll: {
        flexGrow: 0,
        height: 140,
    },
    sourcesContainer: {
        paddingHorizontal: 16,
        gap: 12,
    },
    sourceCard: {
        width: 100,
        height: 120,
        backgroundColor: '#222',
        borderRadius: 8,
        overflow: 'hidden',
        borderWidth: 2,
        borderColor: '#444',
    },
    activeSource: {
        borderColor: '#f00',
    },
    sourcePreview: {
        flex: 1,
        backgroundColor: '#1a1a1a',
        justifyContent: 'center',
        alignItems: 'center',
    },
    previewVideo: {
        width: '100%',
        height: '100%',
        position: 'absolute',
    },
    sourceLabel: {
        color: '#fff',
        fontSize: 10,
        position: 'absolute',
        top: 4,
        left: 4,
        backgroundColor: 'rgba(0,0,0,0.5)',
        padding: 2,
        borderRadius: 2,
        zIndex: 2,
    },
    sourceCardDisabled: {
        width: 100,
        height: 120,
        backgroundColor: '#111',
        borderRadius: 8,
        justifyContent: 'center',
        alignItems: 'center',
        borderWidth: 1,
        borderColor: '#333',
        borderStyle: 'dashed',
    },
    disabledText: {
        color: '#444',
        fontSize: 10,
        textAlign: 'center',
    },
    mixerSection: {
        marginTop: 20,
        paddingBottom: 10,
    },
    mixerStatus: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: 'rgba(255,0,0,0.1)',
        paddingHorizontal: 8,
        paddingVertical: 2,
        borderRadius: 10,
    },
    mixerStatusText: {
        color: '#f00',
        fontSize: 10,
        fontWeight: 'bold',
        marginLeft: 4,
    },
    mixerScroll: {
        flexGrow: 0,
        height: 80,
    },
    audioCard: {
        width: 80,
        height: 60,
        backgroundColor: '#222',
        borderRadius: 8,
        justifyContent: 'center',
        alignItems: 'center',
        borderWidth: 1,
        borderColor: '#444',
    },
    activeAudioCard: {
        borderColor: '#f00',
        backgroundColor: '#f00',
    },
    audioLabel: {
        fontSize: 10,
        marginTop: 4,
        fontWeight: 'bold',
    },
    bottomBar: {
        flexDirection: 'row',
        justifyContent: 'space-around',
        alignItems: 'flex-start',
        padding: 20,
        backgroundColor: '#111',
        marginTop: 'auto',
    },
    controlGroup: {
        alignItems: 'center',
    },
    recordBtn: {
        width: 64,
        height: 64,
        borderRadius: 32,
        borderWidth: 3,
        borderColor: '#555',
        backgroundColor: '#222',
        justifyContent: 'center',
        alignItems: 'center',
    },
    recordBtnActive: {
        borderColor: '#ff3b30',
        backgroundColor: 'rgba(255, 59, 48, 0.2)',
    },
    streamBtnActive: {
        borderColor: '#34c759',
        backgroundColor: 'rgba(52, 199, 89, 0.2)',
    },
    recordIcon: {
        width: 48,
        height: 48,
        borderRadius: 24,
        backgroundColor: '#f00',
    },
    actionLabel: {
        color: '#fff',
        fontSize: 11,
        marginTop: 8,
        fontWeight: '600',
    },
    modalContainer: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.8)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    modalContent: {
        width: '80%',
        backgroundColor: '#222',
        borderRadius: 16,
        padding: 24,
        alignItems: 'center',
    },
    modalTitle: {
        color: '#fff',
        fontSize: 20,
        fontWeight: 'bold',
        marginBottom: 8,
    },
    modalDesc: {
        color: '#aaa',
        textAlign: 'center',
        marginBottom: 24,
    },
    qrContainer: {
        padding: 16,
        backgroundColor: '#fff',
        borderRadius: 8,
    },
    roomCodeDisplay: {
        color: '#fff',
        fontSize: 24,
        fontWeight: 'bold',
        marginTop: 20,
        letterSpacing: 2,
    },
    ipDisplay: {
        color: '#aaa',
        fontSize: 14,
        marginTop: 8,
    },
    closeBtn: {
        marginTop: 30,
        paddingVertical: 12,
        paddingHorizontal: 30,
        backgroundColor: '#333',
        borderRadius: 20,
        marginBottom: 20,
    },
    closeBtnText: {
        color: '#fff',
        fontWeight: 'bold',
    },
    viewerCount: {
        color: '#fff',
        fontSize: 10,
        marginTop: 2,
    },
    recordingOverlay: {
        position: 'absolute',
        top: 10,
        right: 10,
        backgroundColor: 'rgba(255, 0, 0, 0.7)',
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderRadius: 4,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5
    },
    recDot: {
        width: 8,
        height: 8,
        borderRadius: 4,
        backgroundColor: '#fff'
    },
    recText: {
        color: '#fff',
        fontWeight: 'bold',
        fontSize: 12
    },
    viewerBadge: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: 'rgba(255, 59, 48, 0.1)',
        paddingHorizontal: 6,
        paddingVertical: 2,
        borderRadius: 4,
        marginLeft: 8,
    },
    viewerText: {
        color: '#ff3b30',
        fontSize: 10,
        fontWeight: 'bold',
    },
    overlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.8)',
        justifyContent: 'center',
        padding: 20,
    },
    platformModal: {
        borderRadius: 16,
        padding: 24,
        maxHeight: '60%',
    },
    platformList: {
        marginTop: 16,
    },
    platformOption: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 12,
        borderBottomWidth: 1,
    },
    platformIconSmall: {
        width: 36,
        height: 36,
        borderRadius: 18,
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: 12,
    },
    platformName: {
        fontSize: 16,
        fontWeight: '600',
    },
    platformSubtext: {
        fontSize: 12,
    },
    settingsButton: {
        padding: 8,
    },
    headerCenter: {
        flex: 1,
        alignItems: 'center',
    },
    cancelBtn: {
        marginTop: 20,
        height: 48,
        borderRadius: 24,
        justifyContent: 'center',
        alignItems: 'center',
    },
    cancelBtnText: {
        fontWeight: 'bold',
    },
});
