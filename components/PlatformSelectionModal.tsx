import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import {
    Modal,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import SocialMediaService, { Platform, StreamConfig } from '../services/SocialMediaService';

interface PlatformSelectionModalProps {
    visible: boolean;
    onClose: () => void;
    onSelectPlatform: (config: StreamConfig) => void;
}

export default function PlatformSelectionModal({
    visible,
    onClose,
    onSelectPlatform,
}: PlatformSelectionModalProps) {
    const [selectedPlatform, setSelectedPlatform] = useState<Platform | null>(null);
    const [streamTitle, setStreamTitle] = useState('');
    const [streamDescription, setStreamDescription] = useState('');
    const [isCreating, setIsCreating] = useState(false);

    const platforms = SocialMediaService.getAllPlatforms();

    const handlePlatformSelect = async (platform: Platform) => {
        const isConnected = SocialMediaService.isConnected(platform);
        
        if (!isConnected) {
            // Need to connect first
            const success = await SocialMediaService.connectPlatform(platform);
            if (!success) {
                alert(`Failed to connect to ${SocialMediaService.getPlatformConfig(platform).name}`);
                return;
            }
        }
        
        setSelectedPlatform(platform);
    };

    const handleCreateStream = async () => {
        if (!selectedPlatform || !streamTitle.trim()) {
            alert('Please enter a stream title');
            return;
        }

        setIsCreating(true);
        try {
            const streamConfig = await SocialMediaService.createLiveStream(
                selectedPlatform,
                streamTitle,
                streamDescription
            );

            if (streamConfig) {
                onSelectPlatform(streamConfig);
                handleClose();
            } else {
                alert('Failed to create live stream');
            }
        } catch (error) {
            console.error('Error creating stream:', error);
            alert('Error creating live stream');
        } finally {
            setIsCreating(false);
        }
    };

    const handleClose = () => {
        setSelectedPlatform(null);
        setStreamTitle('');
        setStreamDescription('');
        onClose();
    };

    return (
        <Modal visible={visible} transparent animationType="slide">
            <View style={styles.modalContainer}>
                <View style={styles.modalContent}>
                    {!selectedPlatform ? (
                        <>
                            <Text style={styles.modalTitle}>Select Platform</Text>
                            <Text style={styles.modalDesc}>
                                Choose where you want to stream
                            </Text>

                            <ScrollView style={styles.platformList}>
                                {platforms.map(({ platform, config }) => {
                                    const isConnected = SocialMediaService.isConnected(platform);
                                    return (
                                        <TouchableOpacity
                                            key={platform}
                                            style={styles.platformItem}
                                            onPress={() => handlePlatformSelect(platform)}
                                        >
                                            <View style={styles.platformInfo}>
                                                <View
                                                    style={[
                                                        styles.platformIcon,
                                                        { backgroundColor: config.color },
                                                    ]}
                                                >
                                                    <Ionicons
                                                        name={config.icon as any}
                                                        size={24}
                                                        color="#fff"
                                                    />
                                                </View>
                                                <View>
                                                    <Text style={styles.platformName}>
                                                        {config.name}
                                                    </Text>
                                                    {isConnected && (
                                                        <Text style={styles.connectedText}>
                                                            Connected
                                                        </Text>
                                                    )}
                                                </View>
                                            </View>
                                            <Ionicons
                                                name="chevron-forward"
                                                size={20}
                                                color="#666"
                                            />
                                        </TouchableOpacity>
                                    );
                                })}
                            </ScrollView>

                            <TouchableOpacity style={styles.closeBtn} onPress={handleClose}>
                                <Text style={styles.closeBtnText}>Cancel</Text>
                            </TouchableOpacity>
                        </>
                    ) : (
                        <>
                            <TouchableOpacity
                                style={styles.backButton}
                                onPress={() => setSelectedPlatform(null)}
                            >
                                <Ionicons name="arrow-back" size={24} color="#fff" />
                            </TouchableOpacity>

                            <Text style={styles.modalTitle}>
                                Stream to {SocialMediaService.getPlatformConfig(selectedPlatform).name}
                            </Text>

                            <View style={styles.inputContainer}>
                                <Text style={styles.inputLabel}>Stream Title *</Text>
                                <TextInput
                                    style={styles.input}
                                    value={streamTitle}
                                    onChangeText={setStreamTitle}
                                    placeholder="Enter stream title"
                                    placeholderTextColor="#666"
                                />
                            </View>

                            <View style={styles.inputContainer}>
                                <Text style={styles.inputLabel}>Description (Optional)</Text>
                                <TextInput
                                    style={[styles.input, styles.textArea]}
                                    value={streamDescription}
                                    onChangeText={setStreamDescription}
                                    placeholder="Enter stream description"
                                    placeholderTextColor="#666"
                                    multiline
                                    numberOfLines={4}
                                />
                            </View>

                            <TouchableOpacity
                                style={[
                                    styles.createBtn,
                                    (!streamTitle.trim() || isCreating) && styles.createBtnDisabled,
                                ]}
                                onPress={handleCreateStream}
                                disabled={!streamTitle.trim() || isCreating}
                            >
                                <Text style={styles.createBtnText}>
                                    {isCreating ? 'Creating...' : 'Create & Go Live'}
                                </Text>
                            </TouchableOpacity>

                            <TouchableOpacity style={styles.closeBtn} onPress={handleClose}>
                                <Text style={styles.closeBtnText}>Cancel</Text>
                            </TouchableOpacity>
                        </>
                    )}
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    modalContainer: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.9)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    modalContent: {
        width: '90%',
        maxHeight: '80%',
        backgroundColor: '#222',
        borderRadius: 16,
        padding: 24,
    },
    modalTitle: {
        color: '#fff',
        fontSize: 24,
        fontWeight: 'bold',
        marginBottom: 8,
    },
    modalDesc: {
        color: '#aaa',
        marginBottom: 24,
    },
    platformList: {
        maxHeight: 400,
    },
    platformItem: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        backgroundColor: '#333',
        padding: 16,
        borderRadius: 12,
        marginBottom: 12,
    },
    platformInfo: {
        flexDirection: 'row',
        alignItems: 'center',
    },
    platformIcon: {
        width: 48,
        height: 48,
        borderRadius: 24,
        justifyContent: 'center',
        alignItems: 'center',
        marginRight: 16,
    },
    platformName: {
        color: '#fff',
        fontSize: 16,
        fontWeight: '600',
    },
    connectedText: {
        color: '#4f4',
        fontSize: 12,
        marginTop: 2,
    },
    backButton: {
        marginBottom: 16,
    },
    inputContainer: {
        marginBottom: 20,
    },
    inputLabel: {
        color: '#fff',
        fontSize: 14,
        fontWeight: '600',
        marginBottom: 8,
    },
    input: {
        backgroundColor: '#333',
        color: '#fff',
        padding: 12,
        borderRadius: 8,
        fontSize: 16,
    },
    textArea: {
        height: 100,
        textAlignVertical: 'top',
    },
    createBtn: {
        backgroundColor: '#f00',
        padding: 16,
        borderRadius: 12,
        alignItems: 'center',
        marginBottom: 12,
    },
    createBtnDisabled: {
        backgroundColor: '#666',
    },
    createBtnText: {
        color: '#fff',
        fontSize: 16,
        fontWeight: 'bold',
    },
    closeBtn: {
        padding: 12,
        alignItems: 'center',
    },
    closeBtnText: {
        color: '#aaa',
        fontSize: 14,
    },
});
