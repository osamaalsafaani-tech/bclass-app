// ==================== NATIVE ANDROID BACKGROUND GEOLOCATION BRIDGE ====================
// Works automatically when packaged as Android APK via Capacitor + @capacitor-community/background-geolocation.
// Falls back cleanly to standard browser watchPosition when opened on the web.
window.NATIVE_BG_GPS = (() => {
  let bgWatcherId = null;

  function isNativeAndroid() {
    return Boolean(
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === 'function' &&
      window.Capacitor.isNativePlatform()
    );
  }

  async function startBackgroundGeofence(onLocation) {
    if (!isNativeAndroid()) return false;
    const Plugins = window.Capacitor.Plugins || {};
    const BackgroundGeolocation = Plugins.BackgroundGeolocation;
    if (!BackgroundGeolocation) return false;

    try {
      if (bgWatcherId) {
        await BackgroundGeolocation.removeWatcher({ id: bgWatcherId }).catch(() => {});
        bgWatcherId = null;
      }

      bgWatcherId = await BackgroundGeolocation.addWatcher(
        {
          // Friendly, non-intrusive Android foreground service notification
          backgroundMessage: 'تطبيق Route Plan يعمل في الخلفية لخدمة خط السير',
          backgroundTitle: 'Route Plan',
          requestPermissions: true,
          stale: false,
          distanceFilter: 15 // Wake & check every 15 meters of movement to save battery
        },
        (location, error) => {
          if (error) {
            if (error.code === 'NOT_AUTHORIZED') {
              if (onLocation) onLocation(null, 'DENIED');
            }
            return;
          }
          if (location && onLocation) {
            onLocation({
              lat: location.latitude,
              lng: location.longitude,
              accuracy: Math.round(location.accuracy || 0),
              timestamp: location.time || Date.now(),
              isSimulated: Boolean(location.simulated)
            }, 'OK');
          }
        }
      );
      return true;
    } catch {
      return false;
    }
  }

  return { isNativeAndroid, startBackgroundGeofence };
})();
