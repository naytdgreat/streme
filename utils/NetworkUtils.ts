import NetInfo from '@react-native-community/netinfo';

export interface NetworkInfo {
    ipAddress: string | null;
    isConnected: boolean;
    type: string | null;
}

/**
 * Get the device's local IP address on the WiFi network
 */
export const getLocalIPAddress = async (): Promise<string | null> => {
    try {
        const state = await NetInfo.fetch();

        if (!state.isConnected) {
            console.log('Device is not connected to network');
            return null;
        }

        // Get IP address from network state (WiFi or Ethernet)
        const details = state.details as any;
        const ipAddress = details?.ipAddress;

        if (ipAddress && typeof ipAddress === 'string') {
            console.log('Local IP Address:', ipAddress);
            return ipAddress;
        }

        console.log('Could not determine IP address');
        return null;
    } catch (error) {
        console.error('Error getting local IP address:', error);
        return null;
    }
};

/**
 * Get comprehensive network information
 */
export const getNetworkInfo = async (): Promise<NetworkInfo> => {
    try {
        const state = await NetInfo.fetch();
        const details = state.details as any;

        return {
            ipAddress: details?.ipAddress || null,
            isConnected: state.isConnected || false,
            type: state.type,
        };
    } catch (error) {
        console.error('Error getting network info:', error);
        return {
            ipAddress: null,
            isConnected: false,
            type: null,
        };
    }
};

/**
 * Check if device is connected to WiFi
 */
export const isConnectedToWiFi = async (): Promise<boolean> => {
    try {
        const state = await NetInfo.fetch();
        return state.type === 'wifi' && state.isConnected === true;
    } catch (error) {
        console.error('Error checking WiFi connection:', error);
        return false;
    }
};

/**
 * Subscribe to network state changes
 */
export const subscribeToNetworkChanges = (
    callback: (info: NetworkInfo) => void
): (() => void) => {
    const unsubscribe = NetInfo.addEventListener(state => {
        const details = state.details as any;
        callback({
            ipAddress: details?.ipAddress || null,
            isConnected: state.isConnected || false,
            type: state.type,
        });
    });

    return unsubscribe;
};
