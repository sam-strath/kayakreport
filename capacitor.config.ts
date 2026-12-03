import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'uk.mullpaddlesafe.kayakreport',
  appName: 'PaddleSafe',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    iosScheme: 'capacitor',
  },
  plugins: {
    LocalNotifications: {
      smallIcon: 'ic_stat_kayak',
      iconColor: '#0284c7',
      sound: 'alarm.wav',
    },
  },
};

export default config;
