# Host Screen Integration Patches

This document contains the code changes needed to integrate recording and live streaming into `app/host/index.tsx`.

## 1. Add Imports (After line 9)

Add these imports after the existing imports:

```typescript
import PlatformSelectionModal from '../../components/PlatformSelectionModal';
import { useRecording } from '../../hooks/useRecording';
import { useRTMPStream } from '../../hooks/useRTMPStream';
import { StreamConfig } from '../../services/SocialMediaService';
```

## 2. Add State Variables (After line 25)

Add these state variables in the component:

```typescript
const [showPlatformModal, setShowPlatformModal] = useState(false);
const [streamConfig, setStreamConfig] = useState<StreamConfig | null>(null);
```

## 3. Add Hooks (After line 30)

Add the recording and streaming hooks:

```typescript
// Recording hook
const {
    isRecording: recordingActive,
    recordingDuration,
    formattedDuration: recordingTime,
    startRecording,
    stopRecording,
} = useRecording();

// RTMP Streaming hook
const {
    status: streamStatus,
    viewerCount,
    streamDuration,
    formattedDuration: streamTime,
    isStreaming: streamingActive,
    startStream,
    stopStream,
} = useRTMPStream();
```

## 4. Replace handleRecord Function (Around line 80)

Replace the existing `handleRecord` function with:

```typescript
const handleRecord = async () => {
    if (recordingActive) {
        // Stop recording
        const filePath = await stopRecording();
        if (filePath) {
            Alert.alert('Recording Saved', `Video saved to: ${filePath}`);
        }
        setIsRecording(false);
    } else {
        // Start recording
        if (localStream) {
            const success = await startRecording(localStream, { format: 'mp4' });
            if (success) {
                setIsRecording(true);
            } else {
                Alert.alert('Error', 'Failed to start recording');
            }
        } else {
            Alert.alert('Error', 'No video stream available');
        }
    }
};
```

## 5. Replace handleStream Function (Around line 95)

Replace the existing `handleStream` function with:

```typescript
const handleStream = async () => {
    if (streamingActive) {
        // Stop streaming
        await stopStream();
        setIsStreaming(false);
        setStreamConfig(null);
    } else {
        // Show platform selection modal
        setShowPlatformModal(true);
    }
};

const handlePlatformSelected = async (config: StreamConfig) => {
    if (localStream) {
        const success = await startStream(localStream, {
            url: config.rtmpUrl,
            streamKey: config.streamKey,
            videoBitrate: 2500,
            audioBitrate: 128,
            fps: 30,
        });
        
        if (success) {
            setStreamConfig(config);
            setIsStreaming(true);
        } else {
            Alert.alert('Error', 'Failed to start stream');
        }
    } else {
        Alert.alert('Error', 'No video stream available');
    }
};
```

## 6. Update Recording Button UI (Around line 450)

Replace the recording button section with:

```tsx
<View style={styles.controlGroup}>
    <TouchableOpacity
        style={[styles.recordBtn, recordingActive && styles.recordBtnActive]}
        onPress={handleRecord}
    >
        <Ionicons
            name={recordingActive ? 'stop-circle' : 'ellipse'}
            size={32}
            color={recordingActive ? '#ff3b30' : '#fff'}
        />
    </TouchableOpacity>
    <Text style={styles.actionLabel}>
        {recordingActive ? `REC ${recordingTime}` : 'RECORD'}
    </Text>
</View>
```

## 7. Update Streaming Button UI (Around line 465)

Replace the streaming button section with:

```tsx
<View style={styles.controlGroup}>
    <TouchableOpacity
        style={[styles.recordBtn, streamingActive && styles.streamBtnActive]}
        onPress={handleStream}
    >
        <Ionicons
            name={streamingActive ? 'stop-circle' : 'radio'}
            size={32}
            color={streamingActive ? '#34c759' : '#fff'}
        />
    </TouchableOpacity>
    <Text style={styles.actionLabel}>
        {streamingActive ? `LIVE ${streamTime}` : 'GO LIVE'}
    </Text>
    {streamingActive && viewerCount > 0 && (
        <Text style={styles.viewerCount}>{viewerCount} viewers</Text>
    )}
</View>
```

## 8. Add Platform Modal (Before closing SafeAreaView tag, around line 510)

Add the platform selection modal:

```tsx
{/* Platform Selection Modal */}
<PlatformSelectionModal
    visible={showPlatformModal}
    onClose={() => setShowPlatformModal(false)}
    onSelectPlatform={handlePlatformSelected}
/>
```

## 9. Add Viewer Count Style (In styles object, around line 520)

Add this style:

```typescript
viewerCount: {
    color: '#fff',
    fontSize: 10,
    marginTop: 2,
},
```

## Summary

These changes will:
- ✅ Enable actual recording with MP4 format
- ✅ Save recordings to device storage
- ✅ Show recording duration timer
- ✅ Enable live streaming to social media platforms
- ✅ Show platform selection modal
- ✅ Display stream duration and viewer count
- ✅ Handle OAuth authentication for social platforms

**Note**: The recording and RTMP streaming implementations are placeholders that show the structure. For full functionality, you'll need to:
1. Implement platform-specific video recording (using expo-av or native modules)
2. Integrate an RTMP library like react-native-nodemediaclient
3. Set up OAuth credentials for each social media platform
