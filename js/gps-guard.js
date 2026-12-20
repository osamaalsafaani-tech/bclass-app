// ==================== INSTALL GATE (MAX 2 BROWSER OPENS) + GPS GUARD + 150M GEOFENCE ====================
window.GPS_GUARD = (() => {
  let deferredInstallPrompt = null;
  let watchId = null;
  let currentPos = null; // { lat, lng, accuracy, timestamp }
  let prevPos = null;
  let gpsReady = false;
  const activeAutoVisits = {}; // customerCode -> visitObj
  const posListeners = [];
  const geofenceListeners = [];

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    const btn = document.getElementById('btnInstallAndroid');
    if (btn) btn.classList.remove('hidden');
  });

  function isStandalonePWA() {
    return (
      Boolean(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()) ||
      window.matchMedia('(display-mode: standalone)').matches ||
      window.navigator.standalone === true ||
      document.referrer.includes('android-app://')
    );
  }

  function isMobileDevice() {
    return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  }

  function getDeviceBrowserOpens() {
    return parseInt(localStorage.getItem(DB.KEYS.browserOpensDevice) || '0', 10) || 0;
  }

  function incrementBrowserOpen(user = null) {
    const devCount = getDeviceBrowserOpens() + 1;
    localStorage.setItem(DB.KEYS.browserOpensDevice, String(devCount));
    if (user && user.role === 'rep') {
      user.browserOpens = Math.max(user.browserOpens || 0, devCount);
      DB.upsertUser(user);
    }
    return devCount;
  }

  function getEffectiveBrowserOpens(user = null) {
    const dev = getDeviceBrowserOpens();
    const srv = user ? (user.browserOpens || 0) : 0;
    return Math.max(dev, srv);
  }

  async function triggerAndroidInstall() {
    if (!deferredInstallPrompt) return false;
    deferredInstallPrompt.prompt();
    const { outcome } = await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    return outcome === 'accepted';
  }

  // Haversine Distance (meters)
  function distanceMeters(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const toRad = d => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLng = toRad(lng2 - lng1);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  // Mock GPS / Impossible Jump Detection Heuristic
  function isMockOrSuspicious(pos) {
    const acc = pos.coords.accuracy;
    // Heuristic 1: Impossible teleportation speed (> 180 km/h = 50 m/s over > 500m)
    if (prevPos) {
      const dtSec = Math.max(1, (pos.timestamp - prevPos.timestamp) / 1000);
      const dist = distanceMeters(prevPos.lat, prevPos.lng, pos.coords.latitude, pos.coords.longitude);
      if (dist > 500 && (dist / dtSec) > 55) {
        return true;
      }
    }
    // Heuristic 2: Exact 0.000000 accuracy with null speed/heading on real GPS
    if (acc === 0) return true;
    return false;
  }

  function startGPSWatch(onLockChange) {
    // 1) If running inside Native Android APK, use true Background Geolocation service!
    if (window.NATIVE_BG_GPS && window.NATIVE_BG_GPS.isNativeAndroid()) {
      window.NATIVE_BG_GPS.startBackgroundGeofence((loc, status) => {
        if (status !== 'OK' || !loc) {
          gpsReady = false;
          currentPos = null;
          if (onLockChange) onLockChange(false, status || 'OFF');
          return;
        }
        if (loc.isSimulated) {
          if (onLockChange) onLockChange(false, 'MOCK_GPS');
          return;
        }
        prevPos = currentPos;
        currentPos = loc;
        gpsReady = true;
        if (onLockChange) onLockChange(true, 'OK', currentPos);
        posListeners.forEach(fn => { try { fn(currentPos); } catch {} });
      });
      return;
    }

    // 2) Standard Web/PWA foreground GPS watch
    if (!navigator.geolocation) {
      if (onLockChange) onLockChange(false, 'NO_GPS');
      return;
    }
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (isMockOrSuspicious(pos)) {
          if (onLockChange) onLockChange(false, 'MOCK_GPS');
          return;
        }
        prevPos = currentPos;
        currentPos = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 0),
          timestamp: pos.timestamp || Date.now()
        };
        gpsReady = true;
        if (onLockChange) onLockChange(true, 'OK', currentPos);
        posListeners.forEach(fn => { try { fn(currentPos); } catch {} });
      },
      (err) => {
        gpsReady = false;
        currentPos = null;
        if (onLockChange) onLockChange(false, err.code === 1 ? 'DENIED' : 'OFF');
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 }
    );
  }

  // Automatic Background/Foreground 150m Geofence Monitor (Arrival & Departure)
  function evaluateGeofences(repUser, todayCustomers, todayIso) {
    if (!currentPos || !repUser || !Array.isArray(todayCustomers)) return;
    const radius = DB.getBranding().geofenceMeters || 150;
    const pins = DB.getCustomerPins();

    todayCustomers.forEach(c => {
      const lat = c.lat || (pins[String(c.code)] && pins[String(c.code)].lat);
      const lng = c.lng || (pins[String(c.code)] && pins[String(c.code)].lng);
      if (!lat || !lng) return;

      const dist = Math.round(distanceMeters(currentPos.lat, currentPos.lng, Number(lat), Number(lng)));
      const key = String(c.code);

      if (dist <= radius) {
        // Restore any open visit from today in DB if app was reopened while still at customer
        if (!activeAutoVisits[key]) {
          const existingOpen = DB.getVisits().find(v =>
            String(v.repCode) === String(repUser.repCode) &&
            String(v.customerCode) === key &&
            v.visitDate === todayIso &&
            !v.departureTime
          );
          if (existingOpen) {
            activeAutoVisits[key] = existingOpen;
          }
        }
        // Inside 150m zone -> auto log arrival if not already active
        if (!activeAutoVisits[key]) {
          const visit = {
            id: `v_${repUser.repCode}_${todayIso}_${key}_${Date.now()}`,
            repCode: repUser.repCode,
            repName: repUser.fullName,
            customerCode: key,
            customerName: c.name,
            visitDate: todayIso,
            visitType: c.isExtra ? 'extra' : 'scheduled',
            arrivalTime: new Date().toISOString(),
            departureTime: null,
            durationMinutes: 0,
            lat: Number(currentPos.lat.toFixed(6)),
            lng: Number(currentPos.lng.toFixed(6)),
            distanceMeters: dist,
            autoDetected: true
          };
          activeAutoVisits[key] = visit;
          DB.saveVisit(visit);
          geofenceListeners.forEach(fn => { try { fn('arrive', visit); } catch {} });
        } else {
          // Continuously update elapsed duration every minute while rep stays inside 150m zone
          const visit = activeAutoVisits[key];
          const elapsedMins = Math.floor((Date.now() - new Date(visit.arrivalTime).getTime()) / 60000);
          if (elapsedMins > (visit.durationMinutes || 0)) {
            visit.durationMinutes = elapsedMins;
            DB.saveVisit(visit);
          }
        }
      } else if (dist > radius + 25) {
        // Restore any open visit from today in DB if rep closed app at customer and moved away
        if (!activeAutoVisits[key]) {
          const existingOpen = DB.getVisits().find(v =>
            String(v.repCode) === String(repUser.repCode) &&
            String(v.customerCode) === key &&
            v.visitDate === todayIso &&
            !v.departureTime
          );
          if (existingOpen) activeAutoVisits[key] = existingOpen;
        }
        if (activeAutoVisits[key]) {
          // Left the 150m zone (+25m hysteresis) -> auto log departure & duration
          const visit = activeAutoVisits[key];
          const dep = new Date();
          const mins = Math.max(1, Math.round((dep.getTime() - new Date(visit.arrivalTime).getTime()) / 60000));
          visit.departureTime = dep.toISOString();
          visit.durationMinutes = mins;
          DB.saveVisit(visit);
          delete activeAutoVisits[key];
          geofenceListeners.forEach(fn => { try { fn('depart', visit); } catch {} });
        }
      }
    });
  }

  function finishVisitManually(customerCode) {
    const key = String(customerCode);
    const visit = activeAutoVisits[key];
    if (!visit) return null;
    const dep = new Date();
    visit.departureTime = dep.toISOString();
    visit.durationMinutes = Math.max(1, Math.round((dep.getTime() - new Date(visit.arrivalTime).getTime()) / 60000));
    DB.saveVisit(visit);
    delete activeAutoVisits[key];
    return visit;
  }

  return {
    isStandalonePWA,
    isMobileDevice,
    getDeviceBrowserOpens,
    getEffectiveBrowserOpens,
    incrementBrowserOpen,
    triggerAndroidInstall,
    distanceMeters,
    startGPSWatch,
    evaluateGeofences,
    finishVisitManually,
    getCurrentPos: () => currentPos,
    isGpsReady: () => gpsReady,
    getActiveVisits: () => activeAutoVisits,
    onPosUpdate: (fn) => posListeners.push(fn),
    onGeofenceEvent: (fn) => geofenceListeners.push(fn)
  };
})();
