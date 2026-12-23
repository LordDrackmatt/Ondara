import type { CapacitorConfig } from '@capacitor/cli';

const remoteServerUrl = process.env.CAPACITOR_SERVER_URL?.trim().replace(/\/+$/, '');

const config: CapacitorConfig = {
  appId: 'com.ondara.music',
  appName: 'Ondara',
  webDir: 'dist',
  server: remoteServerUrl
    ? {
        url: remoteServerUrl,
        androidScheme: 'https',
        cleartext: remoteServerUrl.startsWith('http://'),
      }
    : {
        androidScheme: 'https',
      },
  android: {
    allowMixedContent: true,
  },
};

export default config;
