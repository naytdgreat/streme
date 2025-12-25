import AsyncStorage from '@react-native-async-storage/async-storage';
import * as WebBrowser from 'expo-web-browser';

export type Platform = 'youtube' | 'facebook' | 'twitch' | 'instagram' | 'tiktok';

export interface PlatformConfig {
    name: string;
    icon: string;
    color: string;
    requiresAuth: boolean;
}

export interface StreamConfig {
    platform: Platform;
    title: string;
    description?: string;
    rtmpUrl: string;
    streamKey: string;
}

export interface SocialAccount {
    platform: Platform;
    username: string;
    accessToken?: string;
    refreshToken?: string;
    expiresAt?: number;
    rtmpUrl?: string;
    streamKey?: string;
    isManual?: boolean;
}

const PLATFORMS: Record<Platform, PlatformConfig> = {
    youtube: {
        name: 'YouTube',
        icon: 'logo-youtube',
        color: '#FF0000',
        requiresAuth: true,
    },
    facebook: {
        name: 'Facebook',
        icon: 'logo-facebook',
        color: '#1877F2',
        requiresAuth: true,
    },
    twitch: {
        name: 'Twitch',
        icon: 'logo-twitch',
        color: '#9146FF',
        requiresAuth: true,
    },
    instagram: {
        name: 'Instagram',
        icon: 'logo-instagram',
        color: '#E4405F',
        requiresAuth: true,
    },
    tiktok: {
        name: 'TikTok',
        icon: 'musical-notes',
        color: '#000000',
        requiresAuth: true,
    },
};

class SocialMediaService {
    private static instance: SocialMediaService;
    private connectedAccounts: Map<Platform, SocialAccount> = new Map();

    private constructor() {
        this.loadAccounts();
    }

    static getInstance(): SocialMediaService {
        if (!SocialMediaService.instance) {
            SocialMediaService.instance = new SocialMediaService();
        }
        return SocialMediaService.instance;
    }

    async loadAccounts() {
        try {
            const accountsJson = await AsyncStorage.getItem('social_accounts');
            if (accountsJson) {
                const accounts: SocialAccount[] = JSON.parse(accountsJson);
                accounts.forEach(account => {
                    this.connectedAccounts.set(account.platform, account);
                });
            }
        } catch (error) {
            console.error('[SocialMedia] Error loading accounts:', error);
        }
    }

    async saveAccounts() {
        try {
            const accounts = Array.from(this.connectedAccounts.values());
            await AsyncStorage.setItem('social_accounts', JSON.stringify(accounts));
        } catch (error) {
            console.error('[SocialMedia] Error saving accounts:', error);
        }
    }

    getPlatformConfig(platform: Platform): PlatformConfig {
        return PLATFORMS[platform];
    }

    getAllPlatforms(): Array<{ platform: Platform; config: PlatformConfig }> {
        return Object.entries(PLATFORMS).map(([platform, config]) => ({
            platform: platform as Platform,
            config,
        }));
    }

    isConnected(platform: Platform): boolean {
        return this.connectedAccounts.has(platform);
    }

    getAccount(platform: Platform): SocialAccount | undefined {
        return this.connectedAccounts.get(platform);
    }

    getConnectedAccounts(): SocialAccount[] {
        return Array.from(this.connectedAccounts.values());
    }

    async connectPlatform(platform: Platform): Promise<boolean> {
        try {
            console.log(`[SocialMedia] Connecting to ${platform}...`);

            // TODO: Implement OAuth flow for each platform
            // This is a placeholder that simulates successful connection

            const authUrl = this.getAuthUrl(platform);
            const result = await WebBrowser.openAuthSessionAsync(authUrl, 'streme://auth');

            if (result.type === 'success') {
                // Parse the auth response and extract tokens
                // This is platform-specific
                const mockAccount: SocialAccount = {
                    platform,
                    username: `user_${platform}`,
                    accessToken: 'mock_token',
                };

                this.connectedAccounts.set(platform, mockAccount);
                await this.saveAccounts();
                return true;
            }

            return false;
        } catch (error) {
            console.error(`[SocialMedia] Error connecting to ${platform}:`, error);
            return false;
        }
    }

    async disconnectPlatform(platform: Platform): Promise<void> {
        this.connectedAccounts.delete(platform);
        await this.saveAccounts();
    }

    async updateManualCredentials(platform: Platform, rtmpUrl: string, streamKey: string): Promise<boolean> {
        try {
            const account: SocialAccount = {
                platform,
                username: `Manual ${PLATFORMS[platform].name}`,
                rtmpUrl,
                streamKey,
                isManual: true,
            };
            this.connectedAccounts.set(platform, account);
            await this.saveAccounts();
            return true;
        } catch (error) {
            console.error(`[SocialMedia] Error updating manual credentials for ${platform}:`, error);
            return false;
        }
    }

    private getAuthUrl(platform: Platform): string {
        // TODO: Replace with actual OAuth URLs and client IDs
        const authUrls: Record<Platform, string> = {
            youtube: 'https://accounts.google.com/o/oauth2/v2/auth?client_id=YOUR_CLIENT_ID&redirect_uri=streme://auth&response_type=code&scope=https://www.googleapis.com/auth/youtube',
            facebook: 'https://www.facebook.com/v12.0/dialog/oauth?client_id=YOUR_CLIENT_ID&redirect_uri=streme://auth&scope=publish_video',
            twitch: 'https://id.twitch.tv/oauth2/authorize?client_id=YOUR_CLIENT_ID&redirect_uri=streme://auth&response_type=code&scope=channel:manage:broadcast',
            instagram: 'https://api.instagram.com/oauth/authorize?client_id=YOUR_CLIENT_ID&redirect_uri=streme://auth&scope=user_profile,user_media&response_type=code',
            tiktok: 'https://www.tiktok.com/auth/authorize?client_key=YOUR_CLIENT_KEY&redirect_uri=streme://auth&response_type=code&scope=video.upload',
        };
        return authUrls[platform];
    }

    async createLiveStream(platform: Platform, title: string, description?: string): Promise<StreamConfig | null> {
        try {
            const account = this.getAccount(platform);
            if (!account) {
                throw new Error(`Not connected to ${platform}`);
            }

            console.log(`[SocialMedia] Creating live stream on ${platform}...`);

            if (account.isManual) {
                return {
                    platform,
                    title,
                    description,
                    rtmpUrl: account.rtmpUrl || '',
                    streamKey: account.streamKey || '',
                };
            }

            // TODO: Implement platform-specific API calls
            // This is a placeholder that returns mock RTMP credentials

            const mockStreamConfig: StreamConfig = {
                platform,
                title,
                description,
                rtmpUrl: `rtmp://${platform}.live.example.com/live`,
                streamKey: `mock_stream_key_${Date.now()}`,
            };

            return mockStreamConfig;
        } catch (error) {
            console.error(`[SocialMedia] Error creating live stream on ${platform}:`, error);
            return null;
        }
    }

    async endLiveStream(platform: Platform, streamId: string): Promise<boolean> {
        try {
            console.log(`[SocialMedia] Ending live stream on ${platform}...`);
            // TODO: Implement platform-specific API calls
            return true;
        } catch (error) {
            console.error('[SocialMedia] Error ending live stream:', error);
            return false;
        }
    }

    // Manual Custom RTMP Keys
    async getStoredStreamKey(): Promise<string | null> {
        return AsyncStorage.getItem('custom_stream_key');
    }

    async setStoredStreamKey(key: string): Promise<void> {
        return AsyncStorage.setItem('custom_stream_key', key);
    }
}

export default SocialMediaService.getInstance();
