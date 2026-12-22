// ==================== BCLASS SALES REP APPLICATION ====================
(async function bootRepApp() {
  await I18N.init();
  DB.applyBrandingToDOM();

  // ==================== MANDATORY APP UPDATE GATE (version.json) ====================
  async function checkMandatoryUpdate() {
    if (!navigator.onLine) return false;
    const cfg = window.BCLASS_CONFIG || {};
    const localVer = Number(cfg.appVersion || 1);
    const url = cfg.versionCheckUrl || 'https://bclass-app.pages.dev/version.json';
    try {
      const res = await fetch(`${url}?t=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) return false;
      const info = await res.json();
      const isNativeMissingPush = Boolean(
        window.Capacitor &&
        typeof window.Capacitor.isNativePlatform === 'function' &&
        window.Capacitor.isNativePlatform() &&
        !(window.Capacitor.Plugins && window.Capacitor.Plugins.PushNotifications)
      );
      if (isNativeMissingPush || (info && Number(info.minVersion || 0) > localVer)) {
        const msgEl = document.getElementById('forceUpdateMsg');
        const linkEl = document.getElementById('btnForceUpdateLink');
        const isLiveAutoUpdate = location.hostname === 'bclass-app.pages.dev' && !isNativeMissingPush;
        if (msgEl) {
          msgEl.textContent = isLiveAutoUpdate
            ? (I18N.getLang() === 'en'
              ? `A mandatory update (v${info.latestVersion}) is ready. Tap below to update instantly inside the app.`
              : `يتوفر تحديث إلزامي جديد (الإصدار ${info.latestVersion}) — اضغط «تحديث الآن» ليتم التحديث فوراً داخل التطبيق بدون تحميل ملفات.`)
            : (I18N.getLang() === 'en' ? (info.messageEn || msgEl.textContent) : (info.messageAr || msgEl.textContent));
        }
        if (linkEl) {
          if (isLiveAutoUpdate) {
            linkEl.removeAttribute('download');
            linkEl.href = '#';
            linkEl.textContent = I18N.getLang() === 'en' ? '🔄 Update App Now' : '🔄 تحديث التطبيق الآن';
            linkEl.onclick = async (ev) => {
              ev.preventDefault();
              linkEl.textContent = I18N.getLang() === 'en' ? '⏳ Updating...' : '⏳ جاري التحديث الفوري...';
              try {
                if ('caches' in window) {
                  const keys = await caches.keys();
                  await Promise.all(keys.map(k => caches.delete(k)));
                }
                if ('serviceWorker' in navigator) {
                  const regs = await navigator.serviceWorker.getRegistrations();
                  await Promise.all(regs.map(r => r.unregister()));
                }
              } catch {}
              location.replace(`${location.origin}${location.pathname}?v=${info.latestVersion || Date.now()}`);
            };
          } else if (info.apkUrl) {
            linkEl.href = info.apkUrl;
            linkEl.onclick = null;
          }
        }
        document.getElementById('forceUpdateGate')?.classList.remove('hidden');
        return true;
      } else {
        document.getElementById('forceUpdateGate')?.classList.add('hidden');
      }
    } catch {}
    return false;
  }

  document.getElementById('btnRetryVersionCheck')?.addEventListener('click', () => {
    checkMandatoryUpdate().then(blocked => {
      if (!blocked) location.reload();
    });
  });

  checkMandatoryUpdate();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkMandatoryUpdate();
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // ==================== STATE ====================
  let currentUser = DB.load(DB.KEYS.session, null);
  let products = DB.getProducts();
  let routeData = DB.getRoutes();
  let customerItems = DB.getCustomerItems();

  let selectedDateISO = getLocalISODate(0);
  let calYear = new Date().getFullYear();
  let calMonth = new Date().getMonth(); // 0..11
  let activeCustomer = null;
  let extraCustomersToday = []; // Extra visits added for today
  let pendingCustPhotoDataUrl = '';
  let pendingShelfPhotoDataUrl = '';
  let activeShelfItem = null;
  let activeShelfUnit = 'piece';
  let shelfReturnScreen = 'screenHome';
  let html5QrCode = null;
  let browserOpenCountedThisSession = false;

  function getLocalISODate(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  const TODAY_ISO = getLocalISODate(0);
  const YESTERDAY_ISO = getLocalISODate(-1);

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  // ==================== REAL-TIME APPROVAL / REJECTION NOTIFICATIONS ====================
  const NOTIFIED_KEY = 'bc_notified_extra_v1';
  let extraPollTimer = null;

  function showInAppBanner(title, body, type = 'green') {
    const old = document.getElementById('inAppAlertBanner');
    if (old) old.remove();
    const div = document.createElement('div');
    div.id = 'inAppAlertBanner';
    div.className = `inapp-alert ${type}`;
    div.innerHTML = `
      <div class="inapp-alert-text">
        <strong>${title}</strong>
        <div>${body}</div>
      </div>
      <button type="button" class="inapp-alert-close">✕</button>
    `;
    div.querySelector('.inapp-alert-close').addEventListener('click', () => div.remove());
    document.body.appendChild(div);
    setTimeout(() => { if (div.parentNode) div.remove(); }, 7500);

    // Also trigger native phone OS notification if permission granted
    try {
      if ('Notification' in window && Notification.permission === 'granted') {
        new Notification(title, {
          body,
          icon: DB.getBranding().logoDataUrl || './assets/icon-192.png'
        });
      }
    } catch {}
  }

  function checkExtraVisitNotifications() {
    if (!currentUser) return;
    const seen = DB.load(NOTIFIED_KEY, {});
    const isAr = I18N.getLang() === 'ar';
    const myReviewed = DB.getExtraRequests().filter(r =>
      String(r.repCode) === String(currentUser.repCode) &&
      (r.status === 'approved' || r.status === 'rejected')
    );

    let updated = false;
    myReviewed.forEach(r => {
      const sig = `${r.id}_${r.status}`;
      if (seen[sig]) return;
      seen[sig] = true;
      updated = true;

      if (r.status === 'approved') {
        const hasVisited = DB.getVisits().some(v =>
          String(v.repCode) === String(r.repCode) &&
          String(v.customerCode) === String(r.customerCode) &&
          v.visitDate === r.visitDate
        );
        if (DB.getExtraExpiryInfo(r, hasVisited).expired) return;
        CAM_UTILS.playScanBeep(true);
        const afterRoute = String(r.reason || '').includes('[AFTER_ROUTE]');
        showInAppBanner(
          isAr
            ? (afterRoute ? '✅ تمت الموافقة على الزيارة الإضافية (بشرط)' : '✅ تمت الموافقة الفورية على الزيارة الإضافية')
            : (afterRoute ? '✅ Extra Visit Approved (Conditional)' : '✅ Extra Visit Approved Immediately'),
          isAr
            ? (afterRoute
              ? `العميل: «${r.customerName}» — تمت الموافقة بشرط إكمال جميع عملاء خط السير اليومي أولاً قبل الدخول.`
              : `العميل: «${r.customerName}» — تمت الموافقة قبل إكمال خط السير، يمكنك التوجه والدخول الآن.`)
            : (afterRoute
              ? `${r.customerName} — Approved on condition of completing today's scheduled route first.`
              : `${r.customerName} — Approved before route completion; you may enter now.`),
          'green'
        );
      } else {
        CAM_UTILS.playScanBeep(false);
        showInAppBanner(
          isAr ? '❌ تم رفض طلب الزيارة الإضافية' : '❌ Extra Visit Rejected',
          isAr ? `العميل: «${r.customerName}» — لم تتم الموافقة من المشرف.` : `Customer: ${r.customerName}`,
          'red'
        );
      }
    });

    if (updated) {
      DB.save(NOTIFIED_KEY, seen);
      renderMyExtraRequests();
      renderRouteList();
      renderHomeProgress();
    }
  }

  function startExtraApprovalWatcher() {
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
    if (window.NATIVE_PUSH && currentUser) {
      window.NATIVE_PUSH.registerForUser(currentUser, (title, body) => {
        CAM_UTILS.playScanBeep(true);
        showInAppBanner(title, body, 'green');
        runAutoCloudSync();
      });
    }
    checkExtraVisitNotifications();
    if (extraPollTimer) clearInterval(extraPollTimer);
    extraPollTimer = setInterval(async () => {
      if (!currentUser || !navigator.onLine) return;
      if (DB.isCloudReady()) {
        await DB.flushSyncQueue();
        await DB.pullAllFromCloud();
        routeData = DB.getRoutes();
        renderHomeProgress();
        renderRouteList();
        GPS_GUARD.evaluateGeofences(currentUser, getCustomersForDate(TODAY_ISO), TODAY_ISO);
      }
      checkExtraVisitNotifications();
    }, 8000);
  }

  // Instant cross-tab notification when testing Admin & Rep on same browser
  window.addEventListener('storage', (e) => {
    if (e.key === DB.KEYS.extraRequests) checkExtraVisitNotifications();
  });

  function fmtMoney(v) {
    return `${Number(v || 0).toFixed(2)} ${I18N.t('currency')}`;
  }

  // ==================== LANGUAGE TOGGLE ====================
  document.querySelectorAll('[data-lang-toggle]').forEach(btn => {
    btn.addEventListener('click', () => {
      const next = I18N.toggle();
      if (currentUser) {
        currentUser.preferredLang = next;
        DB.save(DB.KEYS.session, currentUser);
        DB.upsertUser(currentUser);
      }
      rerenderAllDynamic();
    });
  });

  I18N.onChange(() => rerenderAllDynamic());

  function rerenderAllDynamic() {
    updateNetworkStrip();
    if (currentUser) {
      document.getElementById('homeWelcomeText').textContent = I18N.t('home_welcome', { name: currentUser.fullName });
      renderHomeProgress();
      renderCalendar();
      renderRouteList();
      if (activeCustomer) renderCustomerPage();
      if (activeShelfItem) updateShelfCalcUI();
    }
  }

  // ==================== NETWORK & AUTOMATIC CLOUD SYNC ====================
  let autoSyncBusy = false;
  async function runAutoCloudSync() {
    if (autoSyncBusy || !navigator.onLine || !DB.isCloudReady()) return;
    autoSyncBusy = true;
    try {
      await DB.flushSyncQueue();
      const ok = await DB.pullAllFromCloud();
      if (ok) {
        products = DB.getProducts();
        routeData = DB.getRoutes();
        customerItems = DB.getCustomerItems();
        if (currentUser) {
          renderHomeProgress();
          renderRouteList();
          GPS_GUARD.evaluateGeofences(currentUser, getCustomersForDate(TODAY_ISO), TODAY_ISO);
        }
      }
    } catch {}
    autoSyncBusy = false;
    updateNetworkStrip();
  }

  function updateNetworkStrip() {
    const netEl = document.getElementById('netStatusText');
    const online = navigator.onLine;
    netEl.innerHTML = `<span class="gps-dot" style="background:${online ? '#22c55e' : '#f59e0b'}"></span>${online ? I18N.t('online') : I18N.t('offline')}`;
    const badge = document.getElementById('syncQueueBadge');
    if (badge) badge.textContent = '';
  }

  window.addEventListener('online', async () => {
    updateNetworkStrip();
    await runAutoCloudSync();
  });
  window.addEventListener('offline', updateNetworkStrip);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && currentUser) runAutoCloudSync();
  });

  document.getElementById('btnSyncNow')?.addEventListener('click', () => runAutoCloudSync());

  // ==================== STEP 1: SPLASH -> INSTALL GATE -> GPS GATE -> LOGIN ====================
  setTimeout(() => {
    document.getElementById('splashScreen').classList.add('hidden');
    runInstallGateCheck();
  }, 550);

  function runInstallGateCheck() {
    // Standalone installed PWA bypasses browser limit completely
    if (GPS_GUARD.isStandalonePWA()) {
      runGpsGateCheck();
      return;
    }

    const opens = GPS_GUARD.getEffectiveBrowserOpens(currentUser);
    const gate = document.getElementById('installGate');
    const title = document.getElementById('installGateTitle');
    const desc = document.getElementById('installGateDesc');
    const remPill = document.getElementById('browserRemainingPill');
    const btnContinue = document.getElementById('btnContinueBrowser');

    gate.classList.remove('hidden');

    if (opens >= 2) {
      // Hard block after 2 browser opens!
      title.textContent = I18N.t('install_blocked_title');
      desc.textContent = I18N.t('install_blocked_desc');
      remPill.className = 'pill red';
      remPill.textContent = I18N.t('install_remaining', { n: 0 });
      btnContinue.classList.add('hidden');
    } else {
      const remaining = Math.max(0, 2 - opens);
      title.textContent = I18N.t('install_title');
      desc.textContent = I18N.t('install_subtitle');
      remPill.className = 'pill blue';
      remPill.textContent = I18N.t('install_remaining', { n: remaining });
      btnContinue.classList.remove('hidden');
    }
  }

  document.getElementById('btnInstallAndroid').addEventListener('click', async () => {
    const accepted = await GPS_GUARD.triggerAndroidInstall();
    if (accepted) {
      document.getElementById('installGate').classList.add('hidden');
      runGpsGateCheck();
    }
  });

  document.getElementById('btnContinueBrowser').addEventListener('click', () => {
    if (!browserOpenCountedThisSession) {
      GPS_GUARD.incrementBrowserOpen(currentUser);
      browserOpenCountedThisSession = true;
    }
    document.getElementById('installGate').classList.add('hidden');
    runGpsGateCheck();
  });

  // ==================== STEP 2: MANDATORY GPS GATE & CONTINUOUS LOCK ====================
  const gpsGate = document.getElementById('gpsGate');

  function runGpsGateCheck() {
    gpsGate.classList.remove('hidden');
    startContinuousGps();
  }

  function startContinuousGps() {
    GPS_GUARD.startGPSWatch((isOk, reason, pos) => {
      const mockEl = document.getElementById('gpsMockWarning');
      if (!isOk) {
        // Lock the entire app immediately when GPS is turned off or revoked
        gpsGate.classList.remove('hidden');
        if (reason === 'MOCK_GPS') {
          mockEl.classList.remove('hidden');
          showToast(I18N.t('gps_mock_detected'));
        } else {
          mockEl.classList.add('hidden');
          document.getElementById('gpsGateTitle').textContent = I18N.t('gps_locked_title');
          document.getElementById('gpsGateDesc').textContent = I18N.t('gps_locked_desc');
        }
        return;
      }

      mockEl.classList.add('hidden');
      gpsGate.classList.add('hidden');

      if (!currentUser) {
        document.getElementById('loginScreen').classList.remove('hidden');
      } else {
        openAuthenticatedShell();
        // Auto-evaluate 150m geofences for arrival & departure
        const todayList = getCustomersForDate(TODAY_ISO);
        GPS_GUARD.evaluateGeofences(currentUser, todayList, TODAY_ISO);
        if (document.getElementById('screenRoute').classList.contains('active')) renderRouteList();
        if (activeCustomer) updateActiveCustomerDistBadge();
      }
    });
  }

  document.getElementById('btnEnableGps').addEventListener('click', () => {
    CAM_UTILS.unlockAudio();
    startContinuousGps();
  });

  GPS_GUARD.onGeofenceEvent((type, visit) => {
    if (type === 'arrive') {
      CAM_UTILS.playScanBeep(true);
      showToast(I18N.t('route_auto_arrived', { name: visit.customerName }));
    } else if (type === 'depart') {
      showToast(I18N.t('route_auto_departed', { name: visit.customerName, mins: visit.durationMinutes }));
    }
    renderHomeProgress();
    renderRouteList();
  });

  // Pull latest users & branding from Supabase before login so newly added/updated reps work on ANY phone!
  DB.pullAllFromCloud().then(() => { DB.applyBrandingToDOM(); });

  // ==================== STEP 3: AUTHENTICATION ====================
  document.getElementById('loginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    CAM_UTILS.unlockAudio();
    const u = document.getElementById('loginUsername').value.trim().toLowerCase();
    const p = document.getElementById('loginPassword').value.trim();

    const findRep = () => DB.getUsers().find(x =>
      (String(x.username).toLowerCase() === u ||
       String(x.email || '').toLowerCase() === u ||
       String(x.repCode).toLowerCase() === u) &&
      String(x.password) === p &&
      x.isActive !== false
    );

    let found = findRep();
    if (!found && navigator.onLine && DB.isCloudReady()) {
      showToast(I18N.getLang() === 'ar' ? 'جاري التحقق من الحساب...' : 'Verifying account...');
      await DB.pullAllFromCloud();
      found = findRep();
    }

    const errEl = document.getElementById('loginErrorMsg');
    if (!found) {
      errEl.classList.remove('hidden');
      return;
    }

    // Re-check server-linked browser open limit for rep accounts
    if (!GPS_GUARD.isStandalonePWA() && found.role === 'rep') {
      const opens = GPS_GUARD.getEffectiveBrowserOpens(found);
      if (opens > 2) {
        document.getElementById('loginScreen').classList.add('hidden');
        currentUser = found;
        runInstallGateCheck();
        return;
      }
      if (!browserOpenCountedThisSession) {
        GPS_GUARD.incrementBrowserOpen(found);
        browserOpenCountedThisSession = true;
      }
    }

    errEl.classList.add('hidden');
    currentUser = found;
    DB.save(DB.KEYS.session, found);
    if (found.preferredLang) I18N.applyLang(found.preferredLang, false);

    // Single unified app: Supervisors & Admins open the Management Dashboard automatically!
    if (found.role === 'supervisor' || found.role === 'super_admin' || found.role === 'admin') {
      localStorage.setItem('bclass_admin_user_v1', JSON.stringify(found));
      localStorage.setItem('bclass_admin_last_user_v1', found.username || '');
      window.location.href = 'admin.html';
      return;
    }

    document.getElementById('loginScreen').classList.add('hidden');
    openAuthenticatedShell();
  });

  function openAuthenticatedShell() {
    if (currentUser && (currentUser.role === 'supervisor' || currentUser.role === 'super_admin' || currentUser.role === 'admin')) {
      localStorage.setItem('bclass_admin_user_v1', JSON.stringify(currentUser));
      window.location.href = 'admin.html';
      return;
    }
    const shell = document.getElementById('appShell');
    if (!shell.classList.contains('hidden')) return;
    shell.classList.remove('hidden');
    document.getElementById('headerRepName').textContent = currentUser.fullName;
    document.getElementById('headerRepCode').textContent = currentUser.repCode || currentUser.username;
    document.getElementById('settingsUserTitle').textContent = `${currentUser.fullName} (${currentUser.repCode})`;
    rerenderAllDynamic();
    startExtraApprovalWatcher();
    DB.pullAllFromCloud().then(() => {
      products = DB.getProducts();
      routeData = DB.getRoutes();
      customerItems = DB.getCustomerItems();
      rerenderAllDynamic();
      checkExtraVisitNotifications();
    });
  }

  // Settings & Change Password
  document.getElementById('btnOpenSettings').addEventListener('click', () => {
    document.getElementById('settingsModal').classList.remove('hidden');
  });

  document.getElementById('changePassForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const oldP = document.getElementById('oldPassInput').value.trim();
    const newP = document.getElementById('newPassInput').value.trim();
    if (oldP !== String(currentUser.password)) {
      showToast(I18N.t('password_wrong'));
      return;
    }
    currentUser.password = newP;
    DB.save(DB.KEYS.session, currentUser);
    DB.upsertUser(currentUser);
    e.target.reset();
    document.getElementById('settingsModal').classList.add('hidden');
    showToast(I18N.t('password_changed'));
  });

  document.getElementById('btnRepLogout').addEventListener('click', () => {
    currentUser = null;
    localStorage.removeItem(DB.KEYS.session);
    document.getElementById('settingsModal').classList.add('hidden');
    document.getElementById('appShell').classList.add('hidden');
    document.getElementById('loginForm').reset();
    document.getElementById('loginScreen').classList.remove('hidden');
  });

  // ==================== SCREEN NAVIGATION ====================
  function showScreen(id) {
    document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === id));
    if (id === 'screenHome') renderHomeProgress();
    if (id === 'screenRoute') { renderCalendar(); renderRouteList(); }
    if (id === 'screenShelf') updateShelfCustomerBadge();
  }

  document.querySelectorAll('[data-go]').forEach(btn => {
    btn.addEventListener('click', () => showScreen(btn.getAttribute('data-go')));
  });
  document.querySelectorAll('[data-close-modal]').forEach(btn => {
    btn.addEventListener('click', () => document.getElementById(btn.getAttribute('data-close-modal')).classList.add('hidden'));
  });

  document.getElementById('btnGoRoute').addEventListener('click', () => showScreen('screenRoute'));
  document.getElementById('btnGoShelf').addEventListener('click', () => {
    shelfReturnScreen = 'screenHome';
    activeCustomer = null;
    showScreen('screenShelf');
  });
  document.getElementById('btnShelfBack').addEventListener('click', () => showScreen(shelfReturnScreen));

  // ==================== ROUTE PLAN HELPERS (DATA ISOLATION PER REP) ====================
  function getMyCustomersAll() {
    if (!currentUser) return [];
    const list = (routeData.customers || []).filter(c =>
      currentUser.role === 'super_admin' || currentUser.role === 'admin' || String(c.repCode) === String(currentUser.repCode)
    );
    // Deduplicate by customer code
    const map = new Map();
    list.forEach(c => { if (!map.has(String(c.code))) map.set(String(c.code), c); });
    return Array.from(map.values());
  }

  function getCustomersForDate(dateIso) {
    if (!currentUser) return [];
    const scheduled = (routeData.customers || []).filter(c =>
      (currentUser.role === 'super_admin' || currentUser.role === 'admin' || String(c.repCode) === String(currentUser.repCode)) &&
      Array.isArray(c.dates) && c.dates.includes(dateIso)
    );
    // Include ONLY Admin-approved extra visits for this date (auto-removed if unvisited after 6 hours!)
    const allVisits = DB.getVisits();
    const approvedExtras = DB.getExtraRequests().filter(r => {
      if (r.status !== 'approved' || r.visitDate !== dateIso) return false;
      if (!(currentUser.role === 'super_admin' || currentUser.role === 'admin' || String(r.repCode) === String(currentUser.repCode))) return false;
      const hasVisited = allVisits.some(v =>
        String(v.repCode) === String(r.repCode) &&
        String(v.customerCode) === String(r.customerCode) &&
        v.visitDate === dateIso
      );
      return !DB.getExtraExpiryInfo(r, hasVisited).expired;
    });
    if (approvedExtras.length > 0) {
      const existing = new Set(scheduled.map(c => String(c.code)));
      const myAll = getMyCustomersAll();
      approvedExtras.forEach(req => {
        if (!existing.has(String(req.customerCode))) {
          const baseCust = myAll.find(c => String(c.code) === String(req.customerCode));
          const afterRoute = String(req.reason || '').includes('[AFTER_ROUTE]');
          const hasVisited = allVisits.some(v =>
            String(v.repCode) === String(req.repCode) &&
            String(v.customerCode) === String(req.customerCode) &&
            v.visitDate === dateIso
          );
          const expInfo = DB.getExtraExpiryInfo(req, hasVisited);
          const extraMeta = { isExtra: true, afterRouteOnly: afterRoute, extraReq: req, extraRemainingLabel: expInfo.remainingLabel };
          scheduled.push(baseCust
            ? { ...baseCust, ...extraMeta }
            : { repCode: req.repCode, code: req.customerCode, name: req.customerName, ...extraMeta }
          );
          existing.add(String(req.customerCode));
        }
      });
    }
    return scheduled;
  }

  function getVisitFor(custCode, dateIso) {
    return DB.getVisits().find(v =>
      String(v.repCode) === String(currentUser.repCode) &&
      String(v.customerCode) === String(custCode) &&
      v.visitDate === dateIso
    ) || null;
  }

  function renderHomeProgress() {
    const todayCusts = getCustomersForDate(TODAY_ISO);
    const total = todayCusts.length;
    const done = todayCusts.filter(c => Boolean(getVisitFor(c.code, TODAY_ISO))).length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    document.getElementById('homeTodayPct').textContent = `${pct}% (${done}/${total})`;
    document.getElementById('homeTodayFill').style.width = `${pct}%`;

    // Live Broadcast Directive Banner from Supervisor / Admin Settings
    const bcBanner = document.getElementById('repBroadcastBanner');
    const bcText = document.getElementById('repBroadcastText');
    const msg = (DB.getBranding().broadcastMessage || '').trim();
    if (bcBanner && bcText) {
      bcText.textContent = msg;
      bcBanner.classList.toggle('hidden', !msg);
    }
  }

  // ==================== COLLAPSIBLE MONTHLY GREGORIAN CALENDAR ====================
  const calCollapseBox = document.getElementById('calendarCollapseBox');
  const calChevron = document.getElementById('calChevron');

  document.getElementById('btnToggleCalendar').addEventListener('click', () => {
    const isHidden = calCollapseBox.classList.toggle('hidden');
    calChevron.textContent = isHidden ? '▾' : '▴';
  });

  function updateSelectedDateLabel() {
    const lang = I18N.getLang();
    const [y, m, d] = selectedDateISO.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const formatted = dt.toLocaleDateString(lang === 'ar' ? 'ar-SA' : 'en-US', {
      weekday: 'long', day: 'numeric', month: 'long', year: 'numeric'
    });
    const tag = selectedDateISO === TODAY_ISO
      ? (lang === 'ar' ? 'اليوم • ' : 'Today • ')
      : (selectedDateISO === YESTERDAY_ISO ? (lang === 'ar' ? 'أمس • ' : 'Yesterday • ') : '');
    document.getElementById('selectedDateLabel').textContent = `📅 ${tag}${formatted}`;
  }

  function renderCalendar() {
    updateSelectedDateLabel();
    const lang = I18N.getLang();
    const titleDt = new Date(calYear, calMonth, 1);
    document.getElementById('calMonthTitle').textContent = titleDt.toLocaleDateString(
      lang === 'ar' ? 'ar-EG' : 'en-US',
      { month: 'long', year: 'numeric' }
    );

    const dowLabels = lang === 'ar'
      ? ['أحد', 'اثن', 'ثلا', 'أرب', 'خمي', 'جمع', 'سبت']
      : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

    const myDates = new Set();
    (routeData.customers || []).forEach(c => {
      if (currentUser && (currentUser.role === 'admin' || String(c.repCode) === String(currentUser.repCode))) {
        (c.dates || []).forEach(d => myDates.add(d));
      }
    });

    const firstDay = new Date(calYear, calMonth, 1).getDay();
    const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
    let html = dowLabels.map(d => `<div class="cal-dow">${d}</div>`).join('');
    for (let i = 0; i < firstDay; i++) html += `<div class="cal-day empty"></div>`;

    for (let day = 1; day <= daysInMonth; day++) {
      const iso = `${calYear}-${String(calMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      const cls = [
        'cal-day',
        myDates.has(iso) ? 'has-route' : '',
        iso === selectedDateISO ? 'selected' : '',
        iso === TODAY_ISO ? 'today' : ''
      ].join(' ');
      html += `<button type="button" class="${cls}" data-cal-iso="${iso}">${day}</button>`;
    }

    const grid = document.getElementById('calendarGrid');
    grid.innerHTML = html;
    grid.querySelectorAll('[data-cal-iso]').forEach(btn => {
      btn.addEventListener('click', () => {
        selectedDateISO = btn.getAttribute('data-cal-iso');
        // Auto-collapse calendar after picking a date
        calCollapseBox.classList.add('hidden');
        calChevron.textContent = '▾';
        renderCalendar();
        renderRouteList();
      });
    });
  }

  document.getElementById('btnCalPrev').addEventListener('click', () => {
    calMonth--; if (calMonth < 0) { calMonth = 11; calYear--; }
    renderCalendar();
  });
  document.getElementById('btnCalNext').addEventListener('click', () => {
    calMonth++; if (calMonth > 11) { calMonth = 0; calYear++; }
    renderCalendar();
  });
  document.getElementById('btnRouteToday').addEventListener('click', () => {
    selectedDateISO = TODAY_ISO;
    const now = new Date(); calYear = now.getFullYear(); calMonth = now.getMonth();
    renderCalendar(); renderRouteList();
  });
  document.getElementById('btnRouteYesterday').addEventListener('click', () => {
    selectedDateISO = YESTERDAY_ISO;
    const y = new Date(); y.setDate(y.getDate() - 1); calYear = y.getFullYear(); calMonth = y.getMonth();
    renderCalendar(); renderRouteList();
  });

  // Extra Visit Request Modal (Requires Admin Approval)
  function renderMyExtraRequests() {
    const el = document.getElementById('myExtraRequestsList');
    if (!el || !currentUser) return;
    const isAr = I18N.getLang() === 'ar';
    const myReqs = DB.getExtraRequests().filter(r =>
      String(r.repCode) === String(currentUser.repCode) && r.visitDate === TODAY_ISO
    );
    if (myReqs.length === 0) { el.innerHTML = ''; return; }
    el.innerHTML = myReqs.map(r => {
      const afterRoute = String(r.reason || '').includes('[AFTER_ROUTE]');
      const hasVisited = DB.getVisits().some(v =>
        String(v.repCode) === String(r.repCode) &&
        String(v.customerCode) === String(r.customerCode) &&
        v.visitDate === r.visitDate
      );
      const exp = DB.getExtraExpiryInfo(r, hasVisited);
      const cls = r.status === 'approved' ? (exp.expired ? 'red' : 'green') : (r.status === 'rejected' ? 'red' : 'yellow');
      const lbl = r.status === 'approved'
        ? (exp.expired
          ? (isAr ? '⌛ منتهية (مضت 6 ساعات بدون زيارة)' : '⌛ Expired (6h elapsed)')
          : (afterRoute
            ? (isAr ? `✅ موافقة (بعد خط السير)${exp.remainingLabel ? ' • ' + exp.remainingLabel : ''}` : '✅ Approved (After Route)')
            : (isAr ? `✅ موافقة فورية${exp.remainingLabel ? ' • ' + exp.remainingLabel : ''}` : '✅ Approved (Immediate)')))
        : (r.status === 'rejected' ? (isAr ? '❌ مرفوض' : '❌ Rejected') : (isAr ? '⏳ قيد مراجعة المشرف' : '⏳ Pending'));
      return `
        <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap;background:var(--surface-2);border:1px solid var(--border);border-radius:10px;padding:8px 10px;font-size:0.8rem;">
          <span><strong>${r.customerName}</strong></span>
          <span class="pill ${cls}">${lbl}</span>
        </div>
      `;
    }).join('');
  }

  function populateExtraCustomerOptions(searchQuery = '') {
    const sel = document.getElementById('extraCustomerSelect');
    if (!sel) return;
    const q = String(searchQuery || '').trim().toLowerCase();
    const myAll = getMyCustomersAll().filter(c =>
      !q || String(c.name || '').toLowerCase().includes(q) || String(c.code || '').toLowerCase().includes(q)
    );
    const todayRequestedCodes = new Set(
      DB.getExtraRequests()
        .filter(r => currentUser && String(r.repCode) === String(currentUser.repCode) && r.visitDate === TODAY_ISO)
        .map(r => String(r.customerCode))
    );
    if (myAll.length === 0) {
      sel.innerHTML = `<option value="" disabled selected>لا يوجد عميل مطابق للبحث</option>`;
      return;
    }
    sel.innerHTML = myAll.map(c => {
      const used = todayRequestedCodes.has(String(c.code));
      return `<option value="${c.code}" ${used ? 'disabled' : ''}>${c.name} (${c.code})${used ? ' — تم رفع الطلب اليوم' : ''}</option>`;
    }).join('');
    const firstAvail = Array.from(sel.options).find(o => !o.disabled);
    if (firstAvail) sel.value = firstAvail.value;
  }

  document.getElementById('extraCustomerSearch')?.addEventListener('input', (e) => {
    populateExtraCustomerOptions(e.target.value);
  });

  document.getElementById('btnOpenExtraVisit').addEventListener('click', () => {
    // Rep can send an Extra Visit request ONCE per customer per day (blocked if pending, approved, or rejected).
    const searchEl = document.getElementById('extraCustomerSearch');
    if (searchEl) searchEl.value = '';
    populateExtraCustomerOptions('');
    document.getElementById('extraVisitReason').value = '';
    renderMyExtraRequests();
    document.getElementById('extraVisitModal').classList.remove('hidden');
  });

  document.getElementById('btnConfirmExtraVisit').addEventListener('click', async () => {
    const code = document.getElementById('extraCustomerSelect').value;
    const cust = getMyCustomersAll().find(c => String(c.code) === String(code));
    if (!cust || !currentUser) return;

    // Strictly ONE extra visit request per customer per day (whether pending, approved, or rejected)
    const existingToday = DB.getExtraRequests().find(r =>
      String(r.repCode) === String(currentUser.repCode) &&
      String(r.customerCode) === String(cust.code) &&
      r.visitDate === TODAY_ISO
    );
    if (existingToday) {
      const isAr = I18N.getLang() === 'ar';
      const stLbl = existingToday.status === 'approved'
        ? (isAr ? 'تمت الموافقة عليه' : 'Approved')
        : (existingToday.status === 'rejected' ? (isAr ? 'تم رفضه' : 'Rejected') : (isAr ? 'معلّق بانتظار المشرف' : 'Pending'));
      CAM_UTILS.playScanBeep(false);
      showToast(isAr
        ? `⚠️ سبق رفع طلب زيارة إضافية لهذا العميل اليوم (${stLbl}) — يُسمح برفع الطلب مرة واحدة فقط للعميل في اليوم`
        : `⚠️ Extra visit request already submitted for this customer today (${stLbl}) — only 1 request per customer per day is allowed.`
      );
      return;
    }

    const reason = document.getElementById('extraVisitReason').value.trim();

    DB.saveExtraRequest({
      id: `ex_${currentUser.repCode}_${TODAY_ISO}_${cust.code}_${Date.now()}`,
      repCode: currentUser.repCode,
      repName: currentUser.fullName,
      supervisorUsername: currentUser.supervisorUsername || '',
      customerCode: String(cust.code),
      customerName: cust.name,
      visitDate: TODAY_ISO,
      reason,
      status: 'pending',
      createdAt: new Date().toISOString()
    });

    document.getElementById('extraVisitReason').value = '';
    renderMyExtraRequests();
    const syncRes = await DB.flushSyncQueue();
    updateNetworkStrip();

    // Fire instant push/email alert to the Supervisor's phone immediately!
    const cfg = DB.getCloudConfig();
    if (navigator.onLine && cfg.url && cfg.key) {
      fetch(`${cfg.url.replace(/\/+$/, '')}/functions/v1/EMAIL_WEBHOOK_URL`, {
        method: 'POST',
        headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'extra_visit_alert',
          repCode: currentUser.repCode,
          repName: currentUser.fullName,
          supervisorUsername: currentUser.supervisorUsername || '',
          customerCode: String(cust.code),
          customerName: cust.name,
          reason
        })
      }).catch(() => {});
    }

    if (syncRes.synced > 0) {
      showToast(I18N.getLang() === 'ar'
        ? '✅ تم إرسال طلب الزيارة الإضافية للمشرف عبر السحابة'
        : '✅ Extra visit request sent to supervisor via Cloud'
      );
    } else {
      showToast(I18N.getLang() === 'ar'
        ? '⚠️ تم حفظ الطلب محلياً — تأكد من الاتصال بالإنترنت وتحديث التطبيق'
        : '⚠️ Saved locally — check internet connection'
      );
    }
  });

  // ==================== ROUTE LIST & 150M GEOFENCE ENTRY ====================
  function getCoordsForCustomer(cust) {
    // Always prioritize supervisor/cloud pin (including CLEARED reset state!) over static Excel coordinates
    const pins = DB.getCustomerPins();
    const p = pins[String(cust.code)];
    if (p) {
      if (p.cleared || (Number(p.lat) === 0 && Number(p.lng) === 0)) return null;
      if (p.lat && p.lng) return { lat: Number(p.lat), lng: Number(p.lng) };
    }
    if (cust.lat && cust.lng && !(Number(cust.lat) === 0 && Number(cust.lng) === 0)) {
      return { lat: Number(cust.lat), lng: Number(cust.lng) };
    }
    return null;
  }

  function renderRouteList() {
    const container = document.getElementById('routeCustomersContainer');
    const list = getCustomersForDate(selectedDateISO);
    const total = list.length;
    const done = list.filter(c => Boolean(getVisitFor(c.code, selectedDateISO))).length;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    document.getElementById('routeCompletionPill').textContent = `${I18N.t('route_completion')}: ${pct}% (${done}/${total})`;

    if (total === 0) {
      container.innerHTML = `<div class="card-box" style="text-align:center;color:var(--muted);">${I18N.t('route_no_customers')}</div>`;
      return;
    }

    const pos = GPS_GUARD.getCurrentPos();
    const radius = DB.getBranding().geofenceMeters || 150;

    container.innerHTML = list.map(c => {
      const coords = getCoordsForCustomer(c);
      const visit = getVisitFor(c.code, selectedDateISO);
      const dist = (pos && coords) ? Math.round(GPS_GUARD.distanceMeters(pos.lat, pos.lng, coords.lat, coords.lng)) : null;
      const isInside = dist !== null && dist <= radius;

      const mapHref = coords
        ? `https://www.google.com/maps/dir/?api=1&destination=${coords.lat},${coords.lng}`
        : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${c.name} ${c.street || ''} ${c.district || ''}`)}`;

      let statusHtml = `<span class="pill blue">${I18N.t('route_status_pending')}</span>`;
      if (visit) statusHtml = `<span class="pill green">✓ ${I18N.t('route_status_visited', { mins: visit.durationMinutes || 1 })}</span>`;
      else if (!coords) statusHtml = `<span class="pill yellow">📍 موقع جديد — مفتوح لأول زيارة</span>`;
      else if (isInside) statusHtml = `<span class="pill green">${I18N.t('route_status_inside', { dist })}</span>`;
      else if (dist !== null) statusHtml = `<span class="pill yellow">${dist >= 1000 ? (dist / 1000).toFixed(1) + ' ' + I18N.t('km') : dist + ' ' + I18N.t('meters')}</span>`;

      const remTag = (!visit && c.extraRemainingLabel) ? ` • ⌛ ${c.extraRemainingLabel}` : '';
      const extraBadge = c.isExtra
        ? (c.afterRouteOnly
          ? `<span class="pill yellow">⭐ إضافية • بعد خط السير${remTag}</span>`
          : `<span class="pill green">⭐ إضافية • موافقة فورية${remTag}</span>`)
        : '';

      const enterBtnClass = (isInside || !coords) ? 'btn-secondary' : 'btn-primary';
      const enterBtnStyle = isInside
        ? 'font-size:0.8rem;padding:9px 10px;background:var(--green);'
        : (!coords ? 'font-size:0.8rem;padding:9px 10px;background:#d97706;color:#fff;' : 'font-size:0.8rem;padding:9px 10px;opacity:0.65;');
      const enterBtnLabel = isInside
        ? `✅ ${I18N.t('route_enter_btn')}`
        : (coords ? `🔒 ${I18N.t('route_enter_btn')}` : '📍 دخول واعتماد الموقع الجديد');

      return `
        <div class="route-card ${isInside ? 'inside' : ''} ${visit ? 'visited' : ''}">
          <div class="route-card-head">
            <div>
              <div class="route-cust-title">${c.name} ${extraBadge}</div>
              <div class="route-cust-sub">📍 ${c.district || '—'}${c.street ? ' • ' + c.street : ''} • #${c.code}</div>
            </div>
            ${statusHtml}
          </div>
          <div class="route-card-btns">
            <a href="${mapHref}" target="_blank" rel="noopener" class="btn-ghost" style="text-align:center;text-decoration:none;font-size:0.8rem;">
              ${I18N.t('route_maps_btn')}
            </a>
            <button type="button" class="${enterBtnClass}" data-enter-cust="${c.code}" style="${enterBtnStyle}">
              ${enterBtnLabel}
            </button>
          </div>
        </div>
      `;
    }).join('');

    container.querySelectorAll('[data-enter-cust]').forEach(btn => {
      btn.addEventListener('click', () => {
        const cust = list.find(x => String(x.code) === btn.getAttribute('data-enter-cust'));
        if (cust) attemptEnterCustomer(cust);
      });
    });
  }

  function attemptEnterCustomer(cust) {
    // Designer test account (9999) allows Mock GPS in gps-guard.js, while keeping customers LOCKED by the real 150m geofence!
    const isAdminPreview = currentUser && (currentUser.role === 'super_admin' || currentUser.role === 'admin');
    if (isAdminPreview) {
      activeCustomer = cust;
      CAM_UTILS.playScanBeep(true);
      renderCustomerPage();
      showScreen('screenCustomer');
      return;
    }

    // 6-hour auto-expiry guard on approved unvisited extra visits
    if (cust.isExtra && cust.extraReq) {
      const hasVisited = Boolean(getVisitFor(cust.code, selectedDateISO));
      if (DB.getExtraExpiryInfo(cust.extraReq, hasVisited).expired) {
        CAM_UTILS.playScanBeep(false);
        showToast(I18N.getLang() === 'ar'
          ? '⌛ انتهت صلاحية الزيارة الإضافية (مضت 6 ساعات بدون زيارة) وتمت إزالتها من خط السير'
          : '⌛ This extra visit approval expired (6 hours passed without a visit).'
        );
        renderRouteList();
        renderHomeProgress();
        return;
      }
    }

    // If this is an Extra Visit approved with "After Route Completion", verify all today's scheduled customers are visited first!
    if (cust.isExtra && cust.afterRouteOnly) {
      const todayScheduled = getCustomersForDate(TODAY_ISO).filter(c => !c.isExtra);
      const remaining = todayScheduled.filter(c => !getVisitFor(c.code, TODAY_ISO)).length;
      if (remaining > 0) {
        CAM_UTILS.playScanBeep(false);
        showToast(I18N.getLang() === 'ar'
          ? `🔒 تمت الموافقة على هذه الزيارة بعد إكمال خط السير الرسمي (المتبقي: ${remaining} عميل)`
          : `🔒 This extra visit unlocks after completing your scheduled route (${remaining} remaining)`
        );
        return;
      }
    }

    const pos = GPS_GUARD.getCurrentPos();
    if (!pos) {
      showToast(I18N.t('gps_locked_desc'));
      return;
    }
    const radius = DB.getBranding().geofenceMeters || 150;
    const coords = getCoordsForCustomer(cust);

    if (coords) {
      const dist = Math.round(GPS_GUARD.distanceMeters(pos.lat, pos.lng, coords.lat, coords.lng));
      if (dist > radius) {
        const distTxt = dist >= 1000 ? `${(dist / 1000).toFixed(2)} ${I18N.t('km')}` : `${dist} ${I18N.t('meters')}`;
        CAM_UTILS.playScanBeep(false);
        showToast(I18N.t('route_far_error', { dist: distTxt }));
        return;
      }
    } else {
      // Supervisor cleared customer GPS -> First visit unlocks & permanently saves the rep's exact current GPS!
      const latFix = Number(pos.lat.toFixed(6));
      const lngFix = Number(pos.lng.toFixed(6));
      DB.setCustomerPin(cust.code, latFix, lngFix);
      cust.lat = latFix;
      cust.lng = lngFix;
      DB.flushSyncQueue();
      showToast(I18N.getLang() === 'ar'
        ? `📍 تم اعتماد وحفظ الموقع الجديد للعميل «${cust.name}» بشكل دائم ✓`
        : `📍 New permanent GPS location saved for "${cust.name}" ✓`
      );
    }

    // Ensure arrival visit is logged using deterministic stable ID — NEVER overwrite an existing arrivalTime!
    let existing = getVisitFor(cust.code, selectedDateISO);
    if (!existing) {
      const dist = coords ? Math.round(GPS_GUARD.distanceMeters(pos.lat, pos.lng, coords.lat, coords.lng)) : 0;
      DB.saveVisit({
        id: `v_${currentUser.repCode}_${selectedDateISO}_${cust.code}`,
        repCode: currentUser.repCode,
        repName: currentUser.fullName,
        customerCode: String(cust.code),
        customerName: cust.name,
        visitDate: selectedDateISO,
        visitType: cust.isExtra ? 'extra' : 'scheduled',
        arrivalTime: new Date().toISOString(),
        departureTime: null,
        durationMinutes: 0,
        lat: Number(pos.lat.toFixed(6)),
        lng: Number(pos.lng.toFixed(6)),
        distanceMeters: dist,
        autoDetected: true
      });
    }

    activeCustomer = cust;
    CAM_UTILS.playScanBeep(true);
    renderCustomerPage();
    showScreen('screenCustomer');
  }

  // ==================== CUSTOMER PAGE (PHOTOS + MARGIN + STOPPED ITEMS) ====================
  document.querySelectorAll('[data-ctab]').forEach(btn => {
    btn.addEventListener('click', () => {
      const t = btn.getAttribute('data-ctab');
      document.querySelectorAll('[data-ctab]').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.sub-panel').forEach(p => p.classList.toggle('active', p.id === `cpanel-${t}`));
    });
  });

  function updateActiveCustomerDistBadge() {
    if (!activeCustomer) return;
    const pos = GPS_GUARD.getCurrentPos();
    const coords = getCoordsForCustomer(activeCustomer);
    if (pos && coords) {
      const d = Math.round(GPS_GUARD.distanceMeters(pos.lat, pos.lng, coords.lat, coords.lng));
      document.getElementById('custPageDistPill').textContent = `${d} ${I18N.t('meters')}`;
    }
  }

  function resetVisitTasksForm() {
    ['chkTaskCollection', 'chkTaskShelfPhoto', 'chkTaskReturns', 'chkTaskPromo11'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.checked = false;
    });
    ['taskCardCollection', 'taskCardShelfPhoto', 'taskCardReturns', 'taskCardPromo11'].forEach(id => {
      document.getElementById(id)?.classList.remove('checked');
    });
    document.getElementById('bodyTaskReturns')?.classList.add('hidden');
    document.getElementById('bodyTaskPromo11')?.classList.add('hidden');
    const retRef = document.getElementById('inpReturnRef'); if (retRef) retRef.value = '';
    const p11Ref = document.getElementById('inpPromo11Ref'); if (p11Ref) p11Ref.value = '';
  }

  function bindTaskToggle(chkId, cardId, bodyId = null) {
    const chk = document.getElementById(chkId);
    if (!chk) return;
    chk.addEventListener('change', () => {
      document.getElementById(cardId)?.classList.toggle('checked', chk.checked);
      if (bodyId) document.getElementById(bodyId)?.classList.toggle('hidden', !chk.checked);
    });
  }
  bindTaskToggle('chkTaskCollection', 'taskCardCollection');
  bindTaskToggle('chkTaskShelfPhoto', 'taskCardShelfPhoto');
  bindTaskToggle('chkTaskReturns', 'taskCardReturns', 'bodyTaskReturns');
  bindTaskToggle('chkTaskPromo11', 'taskCardPromo11', 'bodyTaskPromo11');

  document.getElementById('btnQuickShelfPhoto')?.addEventListener('click', () => {
    const chk = document.getElementById('chkTaskShelfPhoto');
    if (chk) { chk.checked = true; document.getElementById('taskCardShelfPhoto')?.classList.add('checked'); }
    const catSel = document.getElementById('photoCategorySelect');
    if (catSel) catSel.value = 'shelf';
    document.querySelector('[data-ctab="camera"]')?.click();
    document.getElementById('custPhotoFile')?.click();
  });

  document.getElementById('btnQuickPromo11Photo')?.addEventListener('click', () => {
    const chk = document.getElementById('chkTaskPromo11');
    if (chk) {
      chk.checked = true;
      document.getElementById('taskCardPromo11')?.classList.add('checked');
      document.getElementById('bodyTaskPromo11')?.classList.remove('hidden');
    }
    const catSel = document.getElementById('photoCategorySelect');
    if (catSel) catSel.value = 'promo11';
    const refVal = (document.getElementById('inpPromo11Ref')?.value || '').trim();
    const noteEl = document.getElementById('photoNoteInput');
    if (refVal && noteEl && !noteEl.value) noteEl.value = `رقم المرجع (1+1): ${refVal}`;
    document.querySelector('[data-ctab="camera"]')?.click();
    document.getElementById('custPhotoFile')?.click();
  });

  document.getElementById('btnSaveVisitTasks')?.addEventListener('click', () => {
    if (!activeCustomer) return;
    // Enforce Supervisor's Mandatory Shelf Photo rule if enabled!
    if (DB.getBranding().requireShelfPhoto) {
      const hasShelfPhoto = DB.getPhotos().some(p =>
        String(p.customerCode) === String(activeCustomer.code) &&
        p.category === 'shelf' &&
        Boolean(p.photoDataUrl)
      );
      if (!hasShelfPhoto) {
        CAM_UTILS.playScanBeep(false);
        showToast('📷 يرجى تصوير رفوف العميل أولاً قبل حفظ الزيارة');
        return;
      }
    }
    const parts = [];
    if (document.getElementById('chkTaskCollection')?.checked) parts.push('💵 تحصيل');
    if (document.getElementById('chkTaskShelfPhoto')?.checked) parts.push('📷 تصوير رفوف العميل');
    if (document.getElementById('chkTaskReturns')?.checked) {
      const retRef = (document.getElementById('inpReturnRef')?.value || '').trim();
      parts.push(`↩️ مرتجعات منتهية${retRef ? ` (رقم المرتجع: ${retRef})` : ''}`);
    }
    if (document.getElementById('chkTaskPromo11')?.checked) {
      const p11Ref = (document.getElementById('inpPromo11Ref')?.value || '').trim();
      parts.push(`🎁 عرض 1+1${p11Ref ? ` (رقم المرجع: ${p11Ref})` : ''}`);
    }

    if (parts.length === 0) {
      showToast('اختر نوع الزيارة أولاً (تحصيل / تصوير رفوف / مرتجعات منتهية / عرض 1+1)');
      return;
    }
    const visit = getVisitFor(activeCustomer.code, selectedDateISO);
    DB.savePhoto({
      id: `vt_${Date.now()}`,
      visitId: visit ? visit.id : '',
      repCode: currentUser.repCode,
      repName: currentUser.fullName,
      customerCode: String(activeCustomer.code),
      customerName: activeCustomer.name,
      category: 'مهام الزيارة',
      note: parts.join(' • '),
      photoDataUrl: '',
      capturedAt: new Date().toISOString()
    });
    resetVisitTasksForm();
    renderCustomerVisitTasksLog();
    renderCustomerPhotos();
    updateNetworkStrip();
    showToast('تم حفظ تفاصيل الزيارة ✓');
  });

  function renderCustomerVisitTasksLog() {
    if (!activeCustomer) return;
    const allForCust = DB.getPhotos().filter(p => String(p.customerCode) === String(activeCustomer.code));
    const shelfCount = allForCust.filter(p => p.category === 'shelf' && p.photoDataUrl).length;
    const p11Count = allForCust.filter(p => p.category === 'promo11' && p.photoDataUrl).length;
    const shelfBadge = document.getElementById('taskShelfPhotoCount');
    if (shelfBadge) shelfBadge.textContent = `${shelfCount} صورة`;
    const p11Badge = document.getElementById('taskPromo11PhotoCount');
    if (p11Badge) p11Badge.textContent = `${p11Count} صورة`;
    if (shelfCount > 0) {
      const chk = document.getElementById('chkTaskShelfPhoto');
      if (chk) { chk.checked = true; document.getElementById('taskCardShelfPhoto')?.classList.add('checked'); }
    }
    if (p11Count > 0) {
      const chk = document.getElementById('chkTaskPromo11');
      if (chk) { chk.checked = true; document.getElementById('taskCardPromo11')?.classList.add('checked'); }
    }
    const logs = allForCust.filter(p => p.category === 'مهام الزيارة').slice(0, 5);
    const wrap = document.getElementById('custVisitTasksLog');
    if (wrap) {
      wrap.innerHTML = logs.map(l => `
        <div class="card-box" style="padding:10px;background:#f0fdf4;border-color:#bbf7d0;">
          <div style="display:flex;justify-content:space-between;font-size:0.76rem;margin-bottom:4px;">
            <span class="pill green">📋 نوع الزيارة</span>
            <span class="muted">${new Date(l.capturedAt).toLocaleString()}</span>
          </div>
          <div style="font-size:0.86rem;font-weight:700;line-height:1.6;">${l.note}</div>
        </div>
      `).join('');
    }
  }

  function renderCustomerPage() {
    if (!activeCustomer) return;
    document.getElementById('custPageName').textContent = activeCustomer.name;
    // Always open on Visit Tasks tab first!
    document.querySelector('[data-ctab="tasks"]')?.click();
    resetVisitTasksForm();
    updateActiveCustomerDistBadge();
    renderCustomerVisitTasksLog();
    renderCustomerPhotos();
    renderCustomerItemsTable();
  }

  // Camera & Stamped Photo Upload
  document.getElementById('btnCaptureCustPhoto').addEventListener('click', () => {
    document.getElementById('custPhotoFile').click();
  });

  document.getElementById('custPhotoFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    try {
      pendingCustPhotoDataUrl = await CAM_UTILS.compressAndStampPhoto(file, {
        customerName: activeCustomer ? activeCustomer.name : '',
        repName: currentUser ? currentUser.fullName : '',
        repCode: currentUser ? currentUser.repCode : '',
        locationLabel: activeCustomer ? [activeCustomer.district, activeCustomer.street].filter(Boolean).join(' - ') : '',
        gps: GPS_GUARD.getCurrentPos()
      });
      const prev = document.getElementById('custPhotoPreview');
      prev.src = pendingCustPhotoDataUrl;
      prev.classList.remove('hidden');
    } catch {
      showToast('Error capturing photo');
    }
    e.target.value = '';
  });

  document.getElementById('btnSaveCustPhoto').addEventListener('click', () => {
    if (!activeCustomer) return;
    const note = document.getElementById('photoNoteInput').value.trim();
    if (!pendingCustPhotoDataUrl && !note) return;
    const visit = getVisitFor(activeCustomer.code, selectedDateISO);
    DB.savePhoto({
      id: `ph_${Date.now()}`,
      visitId: visit ? visit.id : '',
      repCode: currentUser.repCode,
      repName: currentUser.fullName,
      customerCode: String(activeCustomer.code),
      customerName: activeCustomer.name,
      category: document.getElementById('photoCategorySelect').value,
      note,
      photoDataUrl: pendingCustPhotoDataUrl,
      capturedAt: new Date().toISOString()
    });
    pendingCustPhotoDataUrl = '';
    document.getElementById('photoNoteInput').value = '';
    document.getElementById('custPhotoPreview').classList.add('hidden');
    showToast(I18N.t('cust_photo_saved'));
    renderCustomerPhotos();
    updateNetworkStrip();
  });

  function renderCustomerPhotos() {
    if (!activeCustomer) return;
    const photos = DB.getPhotos().filter(p => String(p.customerCode) === String(activeCustomer.code)).slice(0, 10);
    document.getElementById('custPhotosGallery').innerHTML = photos.map(p => `
      <div class="card-box" style="padding:10px;">
        <div style="display:flex;justify-content:space-between;font-size:0.78rem;margin-bottom:4px;">
          <span class="pill blue">${p.category}</span>
          <span class="muted">${new Date(p.capturedAt).toLocaleString()}</span>
        </div>
        ${p.note ? `<p style="font-size:0.84rem;margin-bottom:6px;">${p.note}</p>` : ''}
        ${p.photoDataUrl ? `<img src="${p.photoDataUrl}" class="photo-preview" style="max-height:170px;" />` : ''}
      </div>
    `).join('');
  }

  // Launch Shelf Calc inside Customer Page
  document.getElementById('btnLaunchCustShelf').addEventListener('click', () => {
    shelfReturnScreen = 'screenCustomer';
    showScreen('screenShelf');
  });

  // Customer Items & Stopped Days Table
  document.getElementById('custItemsSearch').addEventListener('input', renderCustomerItemsTable);

  function renderCustomerItemsTable() {
    if (!activeCustomer) return;
    const q = document.getElementById('custItemsSearch').value.trim().toLowerCase();
    const list = customerItems.filter(ci =>
      String(ci.customerCode) === String(activeCustomer.code) &&
      (!q || String(ci.itemName).toLowerCase().includes(q) || String(ci.sku).includes(q))
    );
    const tbody = document.getElementById('custItemsBody');
    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="3" style="text-align:center;color:var(--muted);padding:14px;">${I18N.t('cust_no_items')}</td></tr>`;
      return;
    }
    tbody.innerHTML = list.map(ci => {
      const days = Number(ci.stoppedDays || 0);
      const pillCls = days >= 45 ? 'red' : (days >= 20 ? 'yellow' : 'green');
      return `
        <tr>
          <td><strong>${ci.itemName}</strong><div class="muted mono" style="font-size:0.7rem;">${ci.sku}</div></td>
          <td class="mono">${ci.lastPurchaseDate || '—'}</td>
          <td><span class="pill ${pillCls}">${days} ${I18N.t('days')}</span></td>
        </tr>
      `;
    }).join('');
  }

  // Finish Visit & Log Departure
  document.getElementById('btnLeaveCustomer').addEventListener('click', () => {
    if (!activeCustomer) return;
    const visit = GPS_GUARD.finishVisitManually(activeCustomer.code) || getVisitFor(activeCustomer.code, selectedDateISO);
    if (visit && !visit.departureTime) {
      visit.departureTime = new Date().toISOString();
      visit.durationMinutes = Math.max(1, Math.round((Date.now() - new Date(visit.arrivalTime).getTime()) / 60000));
      DB.saveVisit(visit);
    }
    showToast(I18N.t('route_auto_departed', { name: activeCustomer.name, mins: visit ? visit.durationMinutes : 1 }));
    activeCustomer = null;
    showScreen('screenRoute');
  });

  // ==================== SHELF PRICE & MARGIN CALCULATOR (+15% VAT, 15%–22%) ====================
  function updateShelfCustomerBadge() {
    const pill = document.getElementById('shelfActiveCustomerPill');
    pill.textContent = activeCustomer ? activeCustomer.name : (currentUser ? currentUser.fullName : '');
  }

  const shelfSearchInput = document.getElementById('shelfSearchInput');
  const shelfDropdown = document.getElementById('shelfSearchDropdown');

  function matchProduct(p, q) {
    return (
      (p.name && p.name.toLowerCase().includes(q)) ||
      (p.nameEn && p.nameEn.toLowerCase().includes(q)) ||
      (p.category && p.category.toLowerCase().includes(q)) ||
      String(p.sku || '').toLowerCase().includes(q) ||
      String(p.pieceBarcode || '').includes(q) ||
      String(p.cartonBarcode || '').includes(q)
    );
  }

  function selectShelfProduct(item, unit = 'piece') {
    activeShelfItem = item;
    activeShelfUnit = unit;
    pendingShelfPhotoDataUrl = '';
    document.getElementById('shelfPhotoPreview').classList.add('hidden');
    document.getElementById('actualShelfPriceInput').value = '';
    shelfSearchInput.value = '';
    shelfDropdown.classList.add('hidden');
    document.getElementById('shelfCalcCard').classList.remove('hidden');
    updateShelfCalcUI();
  }

  function handleBarcodeValue(code) {
    const clean = String(code || '').trim();
    if (!clean) return;
    const pm = products.find(p => String(p.pieceBarcode || '').trim() === clean);
    const cm = products.find(p => String(p.cartonBarcode || '').trim() === clean);
    const sm = products.find(p => String(p.sku || '').trim().toLowerCase() === clean.toLowerCase());
    if (pm) { CAM_UTILS.playScanBeep(true); selectShelfProduct(pm, 'piece'); return; }
    if (cm) { CAM_UTILS.playScanBeep(true); selectShelfProduct(cm, 'carton'); return; }
    if (sm) { CAM_UTILS.playScanBeep(true); selectShelfProduct(sm, 'piece'); return; }
    CAM_UTILS.playScanBeep(false);
    showToast(`Not found: ${clean}`);
  }

  shelfSearchInput.addEventListener('input', () => {
    const q = shelfSearchInput.value.trim().toLowerCase();
    if (!q) { shelfDropdown.classList.add('hidden'); return; }
    const hits = [];
    for (let i = 0; i < products.length && hits.length < 8; i++) {
      if (matchProduct(products[i], q)) hits.push(products[i]);
    }
    shelfDropdown.innerHTML = hits.length
      ? hits.map(p => `
          <div class="dropdown-row" data-pick-sku="${p.sku}">
            <div>
              <strong>${I18N.getLang() === 'en' && p.nameEn ? p.nameEn : p.name}</strong>
              <div class="muted" style="font-size:0.74rem;">${p.category} • ${p.sku}</div>
            </div>
            <span class="pill blue">${p.piecePrice} ${I18N.t('currency')}</span>
          </div>
        `).join('')
      : `<div class="dropdown-row">—</div>`;

    shelfDropdown.querySelectorAll('[data-pick-sku]').forEach(el => {
      el.addEventListener('click', () => {
        const it = products.find(p => String(p.sku) === el.getAttribute('data-pick-sku'));
        if (it) selectShelfProduct(it, 'piece');
      });
    });
    shelfDropdown.classList.remove('hidden');
  });

  shelfSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); handleBarcodeValue(shelfSearchInput.value); }
  });

  document.getElementById('btnStartBarcode').addEventListener('click', async () => {
    CAM_UTILS.unlockAudio();
    if (typeof Html5Qrcode === 'undefined') { showToast('Camera library unavailable'); return; }
    document.getElementById('barcodeReader').classList.remove('hidden');
    document.getElementById('btnStopBarcode').classList.remove('hidden');
    try {
      html5QrCode = new Html5Qrcode('barcodeReader');
      await html5QrCode.start(
        { facingMode: 'environment' },
        { fps: 12, qrbox: { width: 250, height: 120 } },
        (text) => { stopBarcode(); handleBarcodeValue(text); },
        () => {}
      );
    } catch {
      stopBarcode();
      showToast('Camera permission required');
    }
  });

  document.getElementById('btnStopBarcode').addEventListener('click', stopBarcode);
  async function stopBarcode() {
    if (html5QrCode) { try { await html5QrCode.stop(); html5QrCode.clear(); } catch {} html5QrCode = null; }
    document.getElementById('barcodeReader').classList.add('hidden');
    document.getElementById('btnStopBarcode').classList.add('hidden');
  }

  document.getElementById('btnUnitPiece').addEventListener('click', () => { activeShelfUnit = 'piece'; updateShelfCalcUI(); });
  document.getElementById('btnUnitCarton').addEventListener('click', () => { activeShelfUnit = 'carton'; updateShelfCalcUI(); });
  document.getElementById('actualShelfPriceInput').addEventListener('input', updateShelfCalcUI);

  function updateShelfCalcUI() {
    if (!activeShelfItem) return;
    const b = DB.getBranding();
    const vatRate = (b.vatRate || 15) / 100;
    const mMin = (b.marginMin || 15) / 100;
    const mMax = (b.marginMax || 20) / 100;

    document.getElementById('btnUnitPiece').classList.toggle('active', activeShelfUnit === 'piece');
    document.getElementById('btnUnitCarton').classList.toggle('active', activeShelfUnit === 'carton');

    const title = I18N.getLang() === 'en' && activeShelfItem.nameEn ? activeShelfItem.nameEn : activeShelfItem.name;
    document.getElementById('shelfItemName').textContent = title;
    document.getElementById('shelfItemSub').textContent = `${activeShelfItem.category} ${activeShelfItem.nameEn && I18N.getLang() === 'ar' ? '• ' + activeShelfItem.nameEn : ''}`;
    document.getElementById('shelfItemSku').textContent = activeShelfItem.sku;
    document.getElementById('shelfPackingNote').textContent = I18N.t('shelf_packing_note', { n: activeShelfItem.unitsPerCarton });

    document.getElementById('dispOurPiece').textContent = fmtMoney(activeShelfItem.piecePrice);
    document.getElementById('dispOurCarton').textContent = fmtMoney(activeShelfItem.cartonPrice);

    const ourPrice = activeShelfUnit === 'carton' ? activeShelfItem.cartonPrice : activeShelfItem.piecePrice;
    const costWithVat = ourPrice * (1 + vatRate);
    const suggestedMin = costWithVat / (1 - mMin);
    const suggestedMax = costWithVat / (1 - mMax);

    document.getElementById('dispOurPriceExcl').textContent = fmtMoney(ourPrice);
    document.getElementById('dispCostWithVat').textContent = fmtMoney(costWithVat);
    document.getElementById('dispSuggestedMin').textContent = fmtMoney(suggestedMin);
    document.getElementById('dispSuggestedMax').textContent = fmtMoney(suggestedMax);

    const shelfVal = parseFloat(document.getElementById('actualShelfPriceInput').value);
    const box = document.getElementById('shelfResultBox');
    const logBtn = document.getElementById('btnLogShelfCheck');

    if (!shelfVal || shelfVal <= 0) {
      box.className = 'shelf-result-box';
      document.getElementById('shelfStatusMsg').textContent = '—';
      document.getElementById('dispActualMargin').textContent = '—%';
      document.getElementById('dispActualProfit').textContent = '—';
      logBtn.disabled = true;
      return;
    }

    const profit = shelfVal - costWithVat;
    const marginPct = (profit / shelfVal) * 100;

    // Lower margin -> Green | Moderate (15%–20%) -> Yellow | High (>20%) -> Red
    if (marginPct > (b.marginMax || 20)) {
      box.className = 'shelf-result-box red';
      document.getElementById('shelfStatusMsg').textContent = I18N.t('shelf_status_high');
    } else if (marginPct >= (b.marginMin || 15)) {
      box.className = 'shelf-result-box yellow';
      document.getElementById('shelfStatusMsg').textContent = I18N.t('shelf_status_ideal');
    } else {
      box.className = 'shelf-result-box green';
      document.getElementById('shelfStatusMsg').textContent = I18N.t('shelf_status_low');
    }

    document.getElementById('dispActualMargin').textContent = `${marginPct.toFixed(1)}%`;
    document.getElementById('dispActualProfit').textContent = `${profit >= 0 ? '+' : ''}${fmtMoney(profit)}`;
    logBtn.disabled = false;
  }

  document.getElementById('btnAttachShelfPhoto').addEventListener('click', () => document.getElementById('shelfPhotoFile').click());
  document.getElementById('shelfPhotoFile').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    pendingShelfPhotoDataUrl = await CAM_UTILS.compressAndStampPhoto(f, {
      customerName: activeCustomer ? activeCustomer.name : (activeShelfItem ? activeShelfItem.name : ''),
      repName: currentUser ? currentUser.fullName : '',
      repCode: currentUser ? currentUser.repCode : '',
      locationLabel: activeCustomer ? [activeCustomer.district, activeCustomer.street].filter(Boolean).join(' - ') : '',
      gps: GPS_GUARD.getCurrentPos()
    });
    const prev = document.getElementById('shelfPhotoPreview');
    prev.src = pendingShelfPhotoDataUrl;
    prev.classList.remove('hidden');
    e.target.value = '';
  });

  document.getElementById('btnLogShelfCheck').addEventListener('click', () => {
    if (!activeShelfItem || !currentUser) return;
    const b = DB.getBranding();
    const ourPrice = activeShelfUnit === 'carton' ? activeShelfItem.cartonPrice : activeShelfItem.piecePrice;
    const costWithVat = ourPrice * (1 + (b.vatRate || 15) / 100);
    const shelfPrice = parseFloat(document.getElementById('actualShelfPriceInput').value) || 0;
    const profit = shelfPrice - costWithVat;
    const marginPct = shelfPrice > 0 ? (profit / shelfPrice) * 100 : 0;

    DB.saveShelfCheck({
      id: `sc_${Date.now()}`,
      repCode: currentUser.repCode,
      repName: currentUser.fullName,
      customerCode: activeCustomer ? String(activeCustomer.code) : '',
      customerName: activeCustomer ? activeCustomer.name : '—',
      sku: activeShelfItem.sku,
      itemName: activeShelfItem.name,
      unit: activeShelfUnit,
      unitsPerCarton: activeShelfItem.unitsPerCarton,
      ourPrice: Number(ourPrice.toFixed(2)),
      ourPriceVat: Number(costWithVat.toFixed(2)),
      shelfPrice: Number(shelfPrice.toFixed(2)),
      suggestedMin15: Number((costWithVat / (1 - (b.marginMin || 15) / 100)).toFixed(2)),
      suggestedMax22: Number((costWithVat / (1 - (b.marginMax || 20) / 100)).toFixed(2)),
      marginPct: Number(marginPct.toFixed(2)),
      profit: Number(profit.toFixed(2)),
      photoDataUrl: pendingShelfPhotoDataUrl,
      createdAt: new Date().toISOString()
    });

    pendingShelfPhotoDataUrl = '';
    document.getElementById('shelfPhotoPreview').classList.add('hidden');
    showToast(I18N.t('shelf_logged_ok'));
    updateNetworkStrip();
  });
})();
