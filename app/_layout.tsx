import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import 'react-native-reanimated';

import { ThemeProvider } from '@/contexts/ThemeContext';

export default function RootLayout() {
  return (
    <ThemeProvider>
      <>
        <Stack>
          <Stack.Screen name="index" options={{ title: 'Streme', headerShown: false }} />
          <Stack.Screen name="host/index" options={{ title: 'Broadcast', headerShown: false }} />
          <Stack.Screen name="camera/index" options={{ title: 'Camera', headerShown: false }} />
          <Stack.Screen name="camera/scan" options={{ title: 'Scan Code', presentation: 'modal' }} />
        </Stack>
        <StatusBar style="auto" />
      </>
    </ThemeProvider>
  );
}
