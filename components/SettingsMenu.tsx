import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Linking,
    Modal,
    PermissionsAndroid,
    Platform,
    ScrollView,
    StyleSheet,
    Switch,
    Text,
    TextInput,
    TouchableOpacity,
    View
} from 'react-native';
// @ts-ignore
import AsyncStorage from '@react-native-async-storage/async-storage';
// @ts-ignore
import WifiManager from 'react-native-wifi-reborn';
import { useTheme } from '../contexts/ThemeContext';
import SocialMediaService, { Platform as SocialPlatform } from '../services/SocialMediaService';

interface SettingsMenuProps {
    visible: boolean;
    onClose: () => void;
    onConnectWifi: () => void;
    onMirrorChange?: (mirror: boolean) => void;
}

export default function SettingsMenu({ visible, onClose, onConnectWifi, onMirrorChange }: SettingsMenuProps) {
    const { theme, toggleTheme, colors } = useTheme();
    const isDarkMode = theme === 'dark';

    const [mirrorCamera, setMirrorCamera] = useState(true);
    const [streamKey, setStreamKey] = useState('****************');
    const [isEditingKey, setIsEditingKey] = useState(false);
    const [tempKey, setTempKey] = useState('');

    // WiFi State
    const [wifiList, setWifiList] = useState<any[]>([]);
    const [isScanning, setIsScanning] = useState(false);
    const [selectedWifi, setSelectedWifi] = useState<any | null>(null);
    const [wifiPassword, setWifiPassword] = useState('');
    const [showWifiModal, setShowWifiModal] = useState(false);

    // Social & Storage State
    const [downloadPath, setDownloadPath] = useState('Streme');
    const [connectedAccounts, setConnectedAccounts] = useState<SocialPlatform[]>([]);
    const [showManualSetup, setShowManualSetup] = useState(false);
    const [selectedPlatform, setSelectedPlatform] = useState<SocialPlatform | null>(null);
    const [rtmpUrl, setRtmpUrl] = useState('');

    useEffect(() => {
        loadSettings();
    }, [visible]);

    const loadSettings = async () => {
        await loadStreamKey();
        await loadDownloadPath();
        loadSocialAccounts();
    };

    const loadDownloadPath = async () => {
        const path = await AsyncStorage.getItem('download_path');
        if (path) setDownloadPath(path);
    };

    const loadSocialAccounts = () => {
        const accounts = SocialMediaService.getConnectedAccounts();
        setConnectedAccounts(accounts.map(acc => acc.platform));
    };

    const handleSaveDownloadPath = async (newPath: string) => {
        setDownloadPath(newPath);
        await AsyncStorage.setItem('download_path', newPath);
    };

    const loadStreamKey = async () => {
        const key = await SocialMediaService.getStoredStreamKey();
        if (key) {
            setStreamKey(key);
            setTempKey(key);
        }
    };

    const handleSaveKey = async () => {
        await SocialMediaService.setStoredStreamKey(tempKey);
        setStreamKey(tempKey);
        setIsEditingKey(false);
        Alert.alert('Success', 'Stream Key saved successfully');
    };

    // WiFi Logic
    const requestLocationPermission = async () => {
        if (Platform.OS === 'android') {
            try {
                const granted = await PermissionsAndroid.request(
                    PermissionsAndroid.PERMISSIONS.ACCESS_FINE_LOCATION,
                    {
                        title: 'Location permission is required for WiFi connections',
                        message: 'This app needs location permission as this is required ' +
                            'to scan for wifi networks.',
                        buttonNegative: 'DENY',
                        buttonPositive: 'ALLOW',
                    },
                );
                return granted === PermissionsAndroid.RESULTS.GRANTED;
            } catch (err) {
                console.warn(err);
                return false;
            }
        }
        return true;
    };

    const scanWifi = async () => {
        const hasPermission = await requestLocationPermission();
        if (!hasPermission) {
            Alert.alert('Permission Denied', 'Location permission is required to scan for WiFi.');
            return;
        }

        setIsScanning(true);
        try {
            const list = await WifiManager.loadWifiList();
            setWifiList(list);
            console.log('WiFi List:', list);
        } catch (error) {
            console.log('WiFi Scan Error:', error);
            Alert.alert('Error', 'Failed to scan for WiFi networks. Make sure Location is enabled.');
        } finally {
            setIsScanning(false);
        }
    };

    const connectToWifi = async () => {
        if (!selectedWifi || !wifiPassword) return;

        try {
            await WifiManager.connectToProtectedSSID(selectedWifi.SSID, wifiPassword, false);
            Alert.alert('Success', `Connected to ${selectedWifi.SSID}`);
            setShowWifiModal(false);
            setWifiPassword('');
            onConnectWifi(); // Refresh IP in parent
        } catch (error) {
            Alert.alert('Error', 'Failed to connect to network. Check password.');
            console.log('Connect Error:', error);
        }
    };

    const handleConnectSocial = async (platform: SocialPlatform) => {
        Alert.alert(
            'Connect Account',
            `How would you like to connect to ${SocialMediaService.getPlatformConfig(platform).name}?`,
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'OAuth (Auto)',
                    onPress: async () => {
                        // @ts-ignore
                        const success = await SocialMediaService.connectPlatform(platform);
                        if (success) {
                            Alert.alert('Success', `Connected to ${SocialMediaService.getPlatformConfig(platform).name}`);
                            loadSocialAccounts();
                        } else {
                            Alert.alert('Error', 'OAuth connection failed');
                        }
                    },
                },
                {
                    text: 'Manual Setup',
                    onPress: () => {
                        setSelectedPlatform(platform);
                        const account = SocialMediaService.getAccount(platform);
                        setRtmpUrl(account?.rtmpUrl || '');
                        setTempKey(account?.streamKey || '');
                        setShowManualSetup(true);
                    },
                },
            ]
        );
    };

    const handleSaveManual = async () => {
        if (!selectedPlatform) return;
        if (!rtmpUrl || !tempKey) {
            Alert.alert('Error', 'Please enter both RTMP URL and Stream Key');
            return;
        }

        const success = await SocialMediaService.updateManualCredentials(selectedPlatform, rtmpUrl, tempKey);
        if (success) {
            Alert.alert('Success', 'Credentials saved');
            setShowManualSetup(false);
            loadSocialAccounts();
            setStreamKey(tempKey);
        } else {
            Alert.alert('Error', 'Failed to save credentials');
        }
    };

    const handleDisconnectSocial = async (platform: SocialPlatform) => {
        Alert.alert(
            'Disconnect Account',
            `Are you sure you want to disconnect from ${SocialMediaService.getPlatformConfig(platform).name}?`,
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Disconnect',
                    style: 'destructive',
                    onPress: async () => {
                        await SocialMediaService.disconnectPlatform(platform);
                        loadSocialAccounts();
                    },
                },
            ]
        );
    };

    const openSystemSettings = () => {
        if (Platform.OS === 'ios') {
            Linking.openURL('App-Prefs:WIFI');
        } else {
            Linking.sendIntent('android.settings.WIFI_SETTINGS');
        }
    };

    return (
        <Modal
            visible={visible}
            animationType="slide"
            transparent={true}
            onRequestClose={onClose}
        >
            <View style={styles.modalOverlay}>
                <View style={[styles.modalContent, { backgroundColor: colors.background }]}>
                    <View style={[styles.header, { borderBottomColor: colors.border }]}>
                        <Text style={[styles.title, { color: colors.text }]}>Settings</Text>
                        <TouchableOpacity onPress={onClose} style={styles.closeBtn}>
                            <Ionicons name="close" size={24} color={colors.text} />
                        </TouchableOpacity>
                    </View>

                    <ScrollView style={styles.scrollContent}>
                        {/* Appearance Section */}
                        <View style={styles.section}>
                            <Text style={styles.sectionTitle}>Appearance</Text>
                            <View style={[styles.settingRow, { borderBottomColor: colors.border }]}>
                                <View style={styles.settingInfo}>
                                    <Ionicons name="moon-outline" size={22} color={colors.textSecondary} />
                                    <Text style={[styles.settingLabel, { color: colors.text }]}>Dark Mode</Text>
                                </View>
                                <Switch
                                    value={isDarkMode}
                                    onValueChange={toggleTheme}
                                    trackColor={{ false: '#767577', true: '#f44' }}
                                    thumbColor={isDarkMode ? '#fff' : '#f4f3f4'}
                                />
                            </View>

                            <View style={[styles.settingRow, { borderBottomColor: colors.border }]}>
                                <View style={styles.settingInfo}>
                                    <Ionicons name="camera-reverse-outline" size={22} color={colors.textSecondary} />
                                    <Text style={[styles.settingLabel, { color: colors.text }]}>Mirror Front Camera</Text>
                                </View>
                                <Switch
                                    value={mirrorCamera}
                                    onValueChange={(val) => {
                                        setMirrorCamera(val);
                                        if (onMirrorChange) onMirrorChange(val);
                                    }}
                                    trackColor={{ false: '#767577', true: '#f44' }}
                                    thumbColor={mirrorCamera ? '#fff' : '#f4f3f4'}
                                />
                            </View>
                        </View>

                        {/* Network Section */}
                        <View style={styles.section}>
                            <Text style={styles.sectionTitle}>Network</Text>

                            {/* Available Networks List */}
                            {wifiList.length > 0 && (
                                <View style={{ marginBottom: 15 }}>
                                    <Text style={{ color: colors.textSecondary, marginBottom: 5 }}>Available Networks:</Text>
                                    {wifiList.slice(0, 5).map((wifi, index) => (
                                        <TouchableOpacity
                                            key={index}
                                            style={[styles.wifiItem, { backgroundColor: colors.surface }]}
                                            onPress={() => {
                                                setSelectedWifi(wifi);
                                                setShowWifiModal(true);
                                            }}
                                        >
                                            <Ionicons name="wifi" size={16} color={colors.primary} />
                                            <Text style={[styles.wifiName, { color: colors.text }]}>{wifi.SSID}</Text>
                                        </TouchableOpacity>
                                    ))}
                                </View>
                            )}

                            <View style={{ flexDirection: 'row', gap: 10 }}>
                                <TouchableOpacity style={[styles.actionButton, { flex: 1, backgroundColor: colors.primary }]} onPress={scanWifi}>
                                    {isScanning ? <ActivityIndicator color="#fff" /> : <Ionicons name="refresh" size={20} color="#fff" />}
                                    <Text style={styles.actionButtonText}>{isScanning ? 'Scanning...' : 'Scan WiFi'}</Text>
                                </TouchableOpacity>

                                <TouchableOpacity style={[styles.actionButton, { flex: 1, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border }]} onPress={openSystemSettings}>
                                    <Ionicons name="settings" size={20} color={colors.text} />
                                    <Text style={[styles.actionButtonText, { color: colors.text }]}>System Settings</Text>
                                </TouchableOpacity>
                            </View>

                            <Text style={styles.helperText}>
                                Scan to select a network or open system settings if your network is hidden.
                            </Text>
                        </View>

                        {/* Social Media Section */}
                        <View style={styles.section}>
                            <Text style={styles.sectionTitle}>Social Accounts</Text>
                            {SocialMediaService.getAllPlatforms().map(({ platform, config }) => {
                                const isConnected = connectedAccounts.includes(platform);
                                return (
                                    <TouchableOpacity
                                        key={platform}
                                        style={[styles.settingRow, { borderBottomColor: colors.border }]}
                                        onPress={() => isConnected ? handleDisconnectSocial(platform) : handleConnectSocial(platform)}
                                    >
                                        <View style={styles.settingInfo}>
                                            <View style={[styles.platformIconSmall, { backgroundColor: config.color }]}>
                                                <Ionicons name={config.icon as any} size={20} color="#fff" />
                                            </View>
                                            <View>
                                                <Text style={[styles.settingLabel, { color: colors.text }]}>{config.name}</Text>
                                                <Text style={[styles.subLabel, { color: isConnected ? colors.success : colors.textSecondary }]}>
                                                    {isConnected ? 'Connected' : 'Not Connected'}
                                                </Text>
                                            </View>
                                        </View>
                                        <Ionicons
                                            name={isConnected ? "close-circle-outline" : "chevron-forward"}
                                            size={20}
                                            color={isConnected ? colors.error : colors.textSecondary}
                                        />
                                    </TouchableOpacity>
                                );
                            })}
                        </View>

                        {/* Stream Settings */}
                        <View style={styles.section}>
                            <Text style={styles.sectionTitle}>Broadcast Settings</Text>

                            {/* Download Path */}
                            <View style={[styles.settingRow, { borderBottomColor: colors.border, flexDirection: 'column', alignItems: 'flex-start' }]}>
                                <Text style={[styles.settingLabel, { color: colors.text, marginBottom: 4 }]}>Storage Folder</Text>
                                <Text style={[styles.subLabel, { marginBottom: 8 }]}>Recordings will be saved in Downloads/{downloadPath}</Text>
                                <TextInput
                                    style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                                    value={downloadPath}
                                    onChangeText={handleSaveDownloadPath}
                                    placeholder="Enter folder name"
                                    placeholderTextColor={colors.textSecondary}
                                />
                            </View>

                            {/* Stream Key - Global */}
                            <View style={[styles.settingRow, { borderBottomColor: colors.border, flexDirection: 'column', marginTop: 15 }]}>
                                <View style={{ flexDirection: 'row', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
                                    <View>
                                        <Text style={[styles.settingLabel, { color: colors.text }]}>Default Stream Key</Text>
                                        {!isEditingKey && <Text style={styles.subLabel}>{streamKey.substring(0, 4)}...</Text>}
                                    </View>
                                    <TouchableOpacity onPress={() => setIsEditingKey(!isEditingKey)}>
                                        <Text style={{ color: colors.primary }}>{isEditingKey ? 'Cancel' : 'Edit'}</Text>
                                    </TouchableOpacity>
                                </View>

                                {isEditingKey && (
                                    <View style={{ width: '100%', marginTop: 10 }}>
                                        <TextInput
                                            style={[styles.input, { color: colors.text, borderColor: colors.border }]}
                                            value={tempKey}
                                            onChangeText={setTempKey}
                                            placeholder="Enter Stream Key"
                                            placeholderTextColor={colors.textSecondary}
                                            secureTextEntry
                                        />
                                        <TouchableOpacity style={[styles.saveBtn, { backgroundColor: colors.success }]} onPress={handleSaveKey}>
                                            <Text style={styles.saveBtnText}>Save Key</Text>
                                        </TouchableOpacity>
                                    </View>
                                )}
                            </View>
                        </View>

                        {/* App Info */}
                        <View style={styles.section}>
                            <Text style={styles.sectionTitle}>About</Text>
                            <View style={[styles.appInfoRow]}>
                                <Text style={[styles.subLabel, { color: colors.textSecondary }]}>Streme v1.0.0</Text>
                                <Text style={[styles.subLabel, { color: colors.textSecondary, marginTop: 4 }]}>Multi-cam Live Studio for Directors</Text>
                            </View>
                        </View>
                    </ScrollView>
                </View>
            </View>

            {/* Wifi Password Modal */}
            <Modal visible={showWifiModal} transparent animationType="fade">
                <View style={[styles.modalOverlay, { justifyContent: 'center' }]}>
                    <View style={[styles.dialog, { backgroundColor: colors.card }]}>
                        <Text style={[styles.dialogTitle, { color: colors.text }]}>
                            Connect to {selectedWifi?.SSID}
                        </Text>
                        <TextInput
                            style={[styles.input, { color: colors.text, borderColor: colors.border, marginBottom: 15 }]}
                            value={wifiPassword}
                            onChangeText={setWifiPassword}
                            placeholder="Password"
                            placeholderTextColor={colors.textSecondary}
                            secureTextEntry
                        />
                        <View style={styles.dialogButtons}>
                            <TouchableOpacity onPress={() => setShowWifiModal(false)} style={styles.dialogBtn}>
                                <Text style={{ color: colors.text }}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity onPress={connectToWifi} style={[styles.dialogBtn, { backgroundColor: colors.primary }]}>
                                <Text style={{ color: '#fff', fontWeight: 'bold' }}>Connect</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>

            {/* Manual RTMP Setup Modal */}
            <Modal visible={showManualSetup} transparent animationType="fade">
                <View style={[styles.modalOverlay, { justifyContent: 'center' }]}>
                    <View style={[styles.dialog, { backgroundColor: colors.card }]}>
                        <Text style={[styles.dialogTitle, { color: colors.text }]}>
                            Manual Setup: {selectedPlatform ? SocialMediaService.getPlatformConfig(selectedPlatform).name : ''}
                        </Text>

                        <Text style={[styles.settingLabel, { marginBottom: 5, fontSize: 14, color: colors.textSecondary }]}>RTMP Server URL</Text>
                        <TextInput
                            style={[styles.input, { color: colors.text, borderColor: colors.border, marginBottom: 15 }]}
                            value={rtmpUrl}
                            onChangeText={setRtmpUrl}
                            placeholder="rtmp://..."
                            placeholderTextColor={colors.textSecondary}
                            autoCapitalize="none"
                        />

                        <Text style={[styles.settingLabel, { marginBottom: 5, fontSize: 14, color: colors.textSecondary }]}>Stream Key</Text>
                        <TextInput
                            style={[styles.input, { color: colors.text, borderColor: colors.border, marginBottom: 15 }]}
                            value={tempKey}
                            onChangeText={setTempKey}
                            placeholder="Key..."
                            placeholderTextColor={colors.textSecondary}
                            secureTextEntry
                        />

                        <View style={styles.dialogButtons}>
                            <TouchableOpacity onPress={() => setShowManualSetup(false)} style={styles.dialogBtn}>
                                <Text style={{ color: colors.text }}>Cancel</Text>
                            </TouchableOpacity>
                            <TouchableOpacity onPress={handleSaveManual} style={[styles.dialogBtn, { backgroundColor: colors.primary }]}>
                                <Text style={{ color: '#fff', fontWeight: 'bold' }}>Save</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>
            </Modal>
        </Modal>
    );
}

const styles = StyleSheet.create({
    modalOverlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.5)',
        justifyContent: 'flex-end',
    },
    modalContent: {
        height: '90%',
        borderTopLeftRadius: 20,
        borderTopRightRadius: 20,
        padding: 20,
    },
    header: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 20,
        paddingBottom: 15,
        borderBottomWidth: 1,
    },
    title: {
        fontSize: 24,
        fontWeight: 'bold',
    },
    closeBtn: {
        padding: 5,
    },
    scrollContent: {
        flex: 1,
    },
    section: {
        marginBottom: 30,
    },
    sectionTitle: {
        color: '#888',
        fontSize: 13,
        textTransform: 'uppercase',
        marginBottom: 10,
        fontWeight: '600',
    },
    settingRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingVertical: 12,
        borderBottomWidth: 1,
    },
    settingInfo: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    settingLabel: {
        fontSize: 16,
        fontWeight: '500',
    },
    subLabel: {
        color: '#888',
        fontSize: 12,
    },
    actionButton: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 12,
        borderRadius: 8,
        marginBottom: 8,
        gap: 8,
    },
    actionButtonText: {
        fontWeight: 'bold',
    },
    helperText: {
        color: '#666',
        fontSize: 12,
        lineHeight: 16,
        marginTop: 5,
    },
    wifiItem: {
        flexDirection: 'row',
        alignItems: 'center',
        padding: 12,
        borderRadius: 8,
        marginBottom: 8,
        gap: 10,
    },
    wifiName: {
        fontSize: 14,
        fontWeight: '500',
    },
    input: {
        borderWidth: 1,
        borderRadius: 8,
        padding: 10,
        width: '100%',
    },
    saveBtn: {
        padding: 10,
        borderRadius: 8,
        marginTop: 8,
        alignItems: 'center',
    },
    saveBtnText: {
        color: '#fff',
        fontWeight: 'bold',
    },
    dialog: {
        width: '80%',
        padding: 20,
        borderRadius: 16,
        alignSelf: 'center',
    },
    dialogTitle: {
        fontSize: 18,
        fontWeight: 'bold',
        marginBottom: 15,
    },
    dialogButtons: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        gap: 10,
    },
    dialogBtn: {
        paddingVertical: 8,
        paddingHorizontal: 16,
        borderRadius: 8,
    },
    platformIconSmall: {
        width: 32,
        height: 32,
        borderRadius: 16,
        alignItems: 'center',
        justifyContent: 'center',
    },
    appInfoRow: {
        paddingHorizontal: 4,
    },
});
