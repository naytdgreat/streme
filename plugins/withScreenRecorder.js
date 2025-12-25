const { withAndroidManifest } = require('@expo/config-plugins');

/**
 * Expo Config Plugin to add ScreenRecordService and required permissions to AndroidManifest.xml
 */
function withScreenRecorder(config) {
    return withAndroidManifest(config, async (config) => {
        const androidManifest = config.modResults;
        const mainApplication = androidManifest.manifest.application[0];

        // 1. Add Service
        if (!mainApplication.service) {
            mainApplication.service = [];
        }

        const serviceName = 'com.hbisoft.hbrecorder.ScreenRecordService';
        const hasService = mainApplication.service.some(
            (s) => s.$['android:name'] === serviceName
        );

        if (!hasService) {
            mainApplication.service.push({
                $: {
                    'android:name': serviceName,
                    'android:foregroundServiceType': 'mediaProjection',
                    'android:exported': 'false',
                },
            });
            console.log(`[Config Plugin] Added ${serviceName} to AndroidManifest.xml`);
        }

        // 2. Add Permissions (Ensure they aren't duplicate)
        if (!androidManifest.manifest['uses-permission']) {
            androidManifest.manifest['uses-permission'] = [];
        }

        const requiredPermissions = [
            'android.permission.FOREGROUND_SERVICE',
            'android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION',
            'android.permission.POST_NOTIFICATIONS'
        ];

        requiredPermissions.forEach(perm => {
            const hasPerm = androidManifest.manifest['uses-permission'].some(
                (p) => p.$['android:name'] === perm
            );
            if (!hasPerm) {
                androidManifest.manifest['uses-permission'].push({
                    $: { 'android:name': perm }
                });
                console.log(`[Config Plugin] Added permission: ${perm}`);
            }
        });

        return config;
    });
}

module.exports = withScreenRecorder;
