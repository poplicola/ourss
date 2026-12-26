import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'co.fourfold.ourss',
  appName: 'Ourss',
  webDir: '../frontend/dist',
  server: {
    hostname: 'localhost',
    androidScheme: 'https',
    iosScheme: 'capacitor',
    // Never use server.url or allowNavigation: community servers are API endpoints,
    // not trusted sources of code allowed to run inside the native bridge.
  },
  ios: { contentInset: 'never', scheme: 'App' },
  android: { allowMixedContent: false },
};

export default config;
