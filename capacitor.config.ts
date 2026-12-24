const config = {
  appId: 'ai.talkbridge.mobile',
  appName: 'TalkBridge AI',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    iosScheme: 'https',
  },
  plugins: {
    SystemBars: {
      insetsHandling: 'native',
      style: 'DARK',
    },
    SplashScreen: {
      launchAutoHide: true,
      backgroundColor: '#040d22',
    },
  },
};

export default config;
