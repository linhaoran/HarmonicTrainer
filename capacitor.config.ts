import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.harmonictrainer.app',
  appName: 'HarmonicTrainer',
  webDir: 'dist',
  server: {
    // CRITICAL: AudioWorklet & getUserMedia require a Secure Context (https://localhost) inside Android WebView
    androidScheme: 'https',
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: true,
    backgroundColor: '#0b0f17',
  },
};

export default config;
