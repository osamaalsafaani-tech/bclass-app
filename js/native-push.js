// ==================== NATIVE ANDROID WHATSAPP-STYLE FCM PUSH NOTIFICATIONS ====================
// Uses @capacitor/push-notifications (Firebase Cloud Messaging) when running inside RoutePlan.apk.
// Delivers high-priority lock-screen notifications with sound & vibration even when the app is completely closed!
window.NATIVE_PUSH = (() => {
  let initialized = false;
  let cachedToken = localStorage.getItem('rp_fcm_token') || '';

  function isNativeAndroid() {
    return Boolean(
      window.Capacitor &&
      typeof window.Capacitor.isNativePlatform === 'function' &&
      window.Capacitor.isNativePlatform()
    );
  }

  async function saveTokenToCloud(user, token) {
    if (!user || !user.username || !token) return;
    if (!window.DB || !DB.isCloudReady() || !navigator.onLine) return;
    const cfg = DB.getCloudConfig();
    if (!cfg || !cfg.url || !cfg.key) return;
    const headers = {
      apikey: cfg.key,
      'Content-Type': 'application/json',
      Prefer: 'return=minimal'
    };
    if (String(cfg.key).startsWith('eyJ')) headers.Authorization = `Bearer ${cfg.key}`;
    try {
      await fetch(
        `${cfg.url.replace(/\/+$/, '')}/rest/v1/users?username=eq.${encodeURIComponent(String(user.username))}`,
        {
          method: 'PATCH',
          headers,
          body: JSON.stringify({ fcm_token: token })
        }
      );
    } catch {}
  }

  function getActiveStoredUser(fallback) {
    try {
      const admRaw = localStorage.getItem('bclass_admin_user_v1') || sessionStorage.getItem('bclass_admin_user_v1');
      if (admRaw) return JSON.parse(admRaw);
    } catch {}
    try {
      if (window.DB) {
        const rep = DB.load(DB.KEYS.session, null);
        if (rep) return rep;
      }
    } catch {}
    return fallback;
  }

  async function registerForUser(user, onForegroundPush) {
    if (!user) return;
    if (cachedToken) saveTokenToCloud(user, cachedToken);
    if (!isNativeAndroid()) return;

    const Plugins = window.Capacitor.Plugins || {};
    const PushNotifications = Plugins.PushNotifications;
    if (!PushNotifications) return;

    try {
      if (!initialized) {
        initialized = true;

        // Create High-Importance Android Notification Channel with official Route Plan chime #3
        if (typeof PushNotifications.createChannel === 'function') {
          await PushNotifications.createChannel({
            id: 'routeplan_chime_v3',
            name: 'تنبيهات Route Plan الرسمية',
            description: 'إشعارات فورية منبثقة بنغمة Route Plan الخاصة',
            importance: 5,
            visibility: 1,
            sound: 'routeplan_alert.wav',
            vibration: true,
            lights: true
          }).catch(() => {});
        }

        PushNotifications.addListener('registration', (tok) => {
          if (tok && tok.value) {
            cachedToken = tok.value;
            localStorage.setItem('rp_fcm_token', cachedToken);
            const activeUser = getActiveStoredUser(user);
            saveTokenToCloud(activeUser, cachedToken);
          }
        });

        PushNotifications.addListener('pushNotificationReceived', (notification) => {
          if (typeof onForegroundPush === 'function') {
            onForegroundPush(notification.title || 'Route Plan', notification.body || '');
          }
        });

        PushNotifications.addListener('pushNotificationActionPerformed', () => {
          // Bring user straight to latest data when tapping the notification
          if (window.DB && DB.isCloudReady()) DB.pullAllFromCloud().catch(() => {});
        });
      }

      let perm = await PushNotifications.checkPermissions();
      if (perm.receive === 'prompt' || perm.receive === 'prompt-with-rationale') {
        perm = await PushNotifications.requestPermissions();
      }
      if (perm.receive === 'granted') {
        await PushNotifications.register();
      }
    } catch {}
  }

  return { isNativeAndroid, registerForUser, getToken: () => cachedToken };
})();
