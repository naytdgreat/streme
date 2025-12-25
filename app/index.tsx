import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import SettingsMenu from '../components/SettingsMenu';
import { useTheme } from '../contexts/ThemeContext';

export default function HomeScreen() {
    const router = useRouter();
    const { colors } = useTheme();
    const [showSettings, setShowSettings] = useState(false);

    return (
        <SafeAreaView style={[styles.container, { backgroundColor: colors.background }]}>
            <View style={styles.header}>
                <TouchableOpacity
                    style={styles.settingsButton}
                    onPress={() => setShowSettings(true)}
                >
                    <Ionicons name="settings-outline" size={28} color={colors.text} />
                </TouchableOpacity>
                <View style={styles.titleContainer}>
                    <Text style={[styles.title, { color: colors.text }]}>Streme</Text>
                    <Text style={[styles.subtitle, { color: colors.textSecondary }]}>Multi-Cam Live Studio</Text>
                </View>
                {/* Spacer to keep title centered */}
                <View style={{ width: 48 }} />
            </View>

            <View style={styles.content}>
                <TouchableOpacity
                    style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
                    onPress={() => router.push('/host')}
                >
                    <View style={[styles.iconContainer, { backgroundColor: colors.primary + '20' }]}>
                        <Ionicons name="videocam" size={32} color={colors.primary} />
                    </View>
                    <Text style={[styles.cardTitle, { color: colors.text }]}>Start Broadcast</Text>
                    <Text style={[styles.cardDesc, { color: colors.textSecondary }]}>
                        Be the Director. Mix video feeds and stream.
                    </Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}
                    onPress={() => router.push('/camera/scan')}
                >
                    <View style={[styles.iconContainer, { backgroundColor: colors.success + '20' }]}>
                        <Ionicons name="camera" size={32} color={colors.success} />
                    </View>
                    <Text style={[styles.cardTitle, { color: colors.text }]}>Join Broadcast</Text>
                    <Text style={[styles.cardDesc, { color: colors.textSecondary }]}>
                        Use this device as a remote camera.
                    </Text>
                </TouchableOpacity>
            </View>

            <SettingsMenu
                visible={showSettings}
                onClose={() => setShowSettings(false)}
                onConnectWifi={() => { }} // No-op for now on home
            />
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        padding: 20,
    },
    header: {
        marginTop: 20,
        marginBottom: 60,
        flexDirection: 'row',
        alignItems: 'center',
        width: '100%',
    },
    settingsButton: {
        padding: 10,
        zIndex: 10,
    },
    titleContainer: {
        flex: 1,
        alignItems: 'center',
    },
    title: {
        fontSize: 48,
        fontWeight: '800',
        letterSpacing: -1,
    },
    subtitle: {
        fontSize: 16,
        marginTop: 8,
    },
    content: {
        gap: 20,
    },
    card: {
        padding: 30,
        borderRadius: 24,
        borderWidth: 1,
        alignItems: 'center',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.1,
        shadowRadius: 8,
        elevation: 3,
    },
    iconContainer: {
        width: 72,
        height: 72,
        borderRadius: 36,
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: 16,
    },
    cardTitle: {
        fontSize: 24,
        fontWeight: 'bold',
        marginBottom: 8,
    },
    cardDesc: {
        fontSize: 14,
        textAlign: 'center',
    },
});
