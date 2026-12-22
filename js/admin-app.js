// ==================== BCLASS ADMIN PANEL APPLICATION ====================
(async function bootAdmin() {
  await I18N.init();
  DB.applyBrandingToDOM();

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  document.querySelectorAll('[data-lang-toggle]').forEach(btn => {
    btn.addEventListener('click', () => {
      I18N.toggle();
      initFilters();
      renderAll();
    });
  });

  // ==================== MULTI-SUPERVISOR & SUPER ADMIN AUTH ====================
  const loginGate = document.getElementById('adminLoginGate');
  const workspace = document.getElementById('adminWorkspace');
  let currentAdminUser = null;

  function isSuperAdmin() {
    return currentAdminUser && (currentAdminUser.role === 'super_admin' || currentAdminUser.role === 'admin');
  }

  function getVisibleReps() {
    const allReps = DB.getUsers().filter(u => u.role === 'rep');
    if (isSuperAdmin()) return allReps;
    return allReps.filter(u => String(u.supervisorUsername || '').toLowerCase() === String(currentAdminUser.username).toLowerCase());
  }

  function getVisibleRepCodeSet() {
    return new Set(getVisibleReps().map(r => String(r.repCode)));
  }

  const ADMIN_SESSION_KEY = 'bclass_admin_user_v1';
  const ADMIN_LAST_USER_KEY = 'bclass_admin_last_user_v1';
  const LIVE_START_DATE = '2026-12-20';
  let knownPendingIds = new Set();
  let adminPollTimer = null;
  let uploadedLogoDataUrl = '';
  let editingOriginalUsername = null;

  // Prefill last used username
  const lastAdmU = localStorage.getItem(ADMIN_LAST_USER_KEY);
  if (lastAdmU) document.getElementById('admUser').value = lastAdmU;

  function persistAdminLogin(userObj) {
    currentAdminUser = userObj;
    localStorage.setItem(ADMIN_LAST_USER_KEY, userObj.username || '');
    const remember = document.getElementById('admRememberMe')?.checked !== false;
    if (remember) localStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(userObj));
    else sessionStorage.setItem(ADMIN_SESSION_KEY, JSON.stringify(userObj));
  }

  // Pull latest users & branding from Supabase BEFORE login so supervisors can log in from ANY device!
  DB.pullAllFromCloud().then(() => { DB.applyBrandingToDOM(); });

  document.getElementById('adminLoginForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const u = document.getElementById('admUser').value.trim().toLowerCase();
    const p = document.getElementById('admPass').value.trim();

    // Master Super Admin always accepted with config password (7719)
    const masterAdmin = (window.BCLASS_CONFIG && window.BCLASS_CONFIG.defaultUsers || []).find(x => x.role === 'super_admin' || x.role === 'admin');
    if (masterAdmin && (u === String(masterAdmin.username).toLowerCase() || u === String(masterAdmin.email || '').toLowerCase()) && p === String(masterAdmin.password)) {
      const updated = { ...masterAdmin, role: 'super_admin', password: p };
      DB.upsertUser(updated);
      persistAdminLogin(updated);
      document.getElementById('admLoginErr').classList.add('hidden');
      openWorkspace();
      return;
    }

    const findUser = () => DB.getUsers().find(x =>
      (String(x.username).toLowerCase() === u || String(x.email || '').toLowerCase() === u || String(x.repCode || '').toLowerCase() === u) &&
      String(x.password) === p &&
      x.isActive !== false
    );

    let ok = findUser();
    if (!ok && navigator.onLine && DB.isCloudReady()) {
      showToast('جاري التحقق من الحساب عبر السحابة...');
      await DB.pullAllFromCloud();
      ok = findUser();
    }

    if (!ok) {
      document.getElementById('admLoginErr').classList.remove('hidden');
      return;
    }
    // Single unified app: route strictly by account role!
    if (ok.role === 'rep') {
      document.getElementById('admLoginErr').classList.add('hidden');
      localStorage.removeItem(ADMIN_SESSION_KEY);
      sessionStorage.removeItem(ADMIN_SESSION_KEY);
      DB.save(DB.KEYS.session, ok);
      window.location.href = 'index.html';
      return;
    }
    persistAdminLogin(ok);
    document.getElementById('admLoginErr').classList.add('hidden');
    openWorkspace();
  });

  document.getElementById('btnAdminLogout').addEventListener('click', () => {
    currentAdminUser = null;
    localStorage.removeItem(ADMIN_SESSION_KEY);
    sessionStorage.removeItem(ADMIN_SESSION_KEY);
    localStorage.removeItem(DB.KEYS.session);
    const isAppOrMobile = Boolean(
      (window.Capacitor && typeof window.Capacitor.isNativePlatform === 'function' && window.Capacitor.isNativePlatform()) ||
      window.innerWidth <= 860
    );
    if (isAppOrMobile) {
      window.location.href = 'index.html';
    } else {
      workspace.classList.add('hidden');
      loginGate.classList.remove('hidden');
    }
  });

  function openWorkspace() {
    loginGate.classList.add('hidden');
    workspace.classList.remove('hidden');

    // Role-based UI visibility: Settings tab visible to all; Branding & Cloud cards Super Admin only
    const superMode = isSuperAdmin();
    document.getElementById('navBtnBranding').classList.remove('hidden');
    document.getElementById('asec-branding').classList.remove('hidden');
    document.getElementById('supOwnEmailCard')?.classList.remove('hidden');
    document.getElementById('superAdminBrandCard')?.classList.toggle('hidden', !superMode);
    document.getElementById('cloudConfigCard')?.classList.toggle('hidden', !superMode);
    document.getElementById('btnOpenAddSupervisor')?.classList.toggle('hidden', !superMode);
    const ownEmailInput = document.getElementById('supOwnEmailInput');
    if (ownEmailInput) {
      ownEmailInput.value = currentAdminUser.email || (String(currentAdminUser.username || '').includes('@') ? currentAdminUser.username : '');
    }
    document.getElementById('sidebarRoleBadge').textContent = superMode
      ? `👑 ${currentAdminUser.fullName}`
      : `🛡️ مشرف: ${currentAdminUser.fullName}`;

    const dtVisitEl = document.getElementById('fltVisitDate');
    if (dtVisitEl) {
      dtVisitEl.value = getLocalTodayISO();
      delete dtVisitEl.dataset.userPicked;
    }
    initFilters();
    renderAll();
    startAdminLiveWatcher();
    if (window.NATIVE_PUSH && currentAdminUser) {
      window.NATIVE_PUSH.registerForUser(currentAdminUser, (title, body) => {
        playAdminChime();
        const oldB = document.getElementById('adminPushBanner');
        if (oldB) oldB.remove();
        const banner = document.createElement('div');
        banner.id = 'adminPushBanner';
        banner.style.cssText = 'position:fixed;top:14px;left:12px;right:12px;z-index:9999;background:#1D2470;color:#fff;border:2px solid #FFD205;border-radius:14px;padding:12px 14px;box-shadow:0 12px 28px rgba(0,0,0,0.35);display:flex;justify-content:space-between;align-items:center;gap:10px;';
        banner.innerHTML = `<div style="line-height:1.45;"><strong style="color:#FFD205;display:block;font-size:0.9rem;">${title}</strong><span style="font-size:0.82rem;">${body}</span></div><button type="button" style="background:rgba(255,255,255,0.15);color:#fff;border:none;border-radius:8px;padding:4px 9px;font-weight:700;cursor:pointer;">✕</button>`;
        banner.querySelector('button').onclick = () => banner.remove();
        document.body.appendChild(banner);
        setTimeout(() => { if (banner.parentNode) banner.remove(); }, 9000);
        DB.pullAllFromCloud().then(() => { renderExtraRequestsTable(); checkNewPendingRequests(false); });
      });
    }
    DB.pullAllFromCloud().then(ok => {
      if (ok) {
        const fresh = DB.getUsers().find(u => String(u.username).toLowerCase() === String(currentAdminUser?.username || '').toLowerCase());
        if (fresh) {
          currentAdminUser = { ...currentAdminUser, ...fresh };
          persistAdminLogin(currentAdminUser);
          if (ownEmailInput && fresh.email) ownEmailInput.value = fresh.email;
        }
        initFilters();
        renderAll();
      }
    });
  }

  // ==================== LIVE EXTRA REQUEST NOTIFICATIONS FOR SUPERVISOR ====================

  function playAdminChime() {
    try {
      const audio = new Audio('./assets/sounds/routeplan_alert.wav');
      audio.volume = 0.95;
      audio.play().catch(() => {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        const ctx = new AC();
        [[783.99, 0], [987.77, 0.12], [1174.66, 0.24]].forEach(([f, delay]) => {
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(f, ctx.currentTime + delay);
          gain.gain.setValueAtTime(0.28, ctx.currentTime + delay);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + delay + 0.35);
          osc.connect(gain); gain.connect(ctx.destination);
          osc.start(ctx.currentTime + delay); osc.stop(ctx.currentTime + delay + 0.36);
        });
      });
    } catch {}
  }

  function getScopedExtraRequests() {
    const repCodes = getVisibleRepCodeSet();
    const myUname = String(currentAdminUser?.username || '').toLowerCase();
    return DB.getExtraRequests().filter(r =>
      isSuperAdmin() ||
      repCodes.has(String(r.repCode)) ||
      (r.supervisorUsername && String(r.supervisorUsername).toLowerCase() === myUname)
    );
  }

  function checkNewPendingRequests(isInitial = false) {
    if (!currentAdminUser) return;
    const todayIso = getLocalTodayISO();
    const pending = getScopedExtraRequests().filter(r => r.status === 'pending' && r.visitDate === todayIso);

    // Update sidebar red badge & overview alert banner
    const badge = document.getElementById('sidebarPendingBadge');
    const alertCard = document.getElementById('overviewPendingAlert');
    const numEl = document.getElementById('overviewPendingNum');
    if (badge) {
      badge.textContent = pending.length;
      badge.classList.toggle('hidden', pending.length === 0);
    }
    if (alertCard && numEl) {
      numEl.textContent = pending.length;
      alertCard.classList.toggle('hidden', pending.length === 0);
    }

    let hasBrandNew = false;
    pending.forEach(r => {
      if (!knownPendingIds.has(r.id)) {
        knownPendingIds.add(r.id);
        if (!isInitial) hasBrandNew = true;
      }
    });

    if (hasBrandNew) {
      playAdminChime();
      showToast(`🔔 وصل طلب زيارة إضافية جديد (${pending.length} معلق)`);
      try {
        if ('Notification' in window && Notification.permission === 'granted') {
          const title = 'Route Plan — طلب زيارة إضافية جديد';
          const opts = {
            body: `لديك ${pending.length} طلب زيارة إضافية بانتظار قرارك الآن`,
            icon: './assets/icon-192.png',
            vibrate: [200, 100, 200]
          };
          if (navigator.serviceWorker && navigator.serviceWorker.ready) {
            navigator.serviceWorker.ready.then(reg => reg.showNotification(title, opts)).catch(() => {
              new Notification(title, opts);
            });
          } else {
            new Notification(title, opts);
          }
        }
      } catch {}
    }
  }

  function startAdminLiveWatcher() {
    if ('Notification' in window && Notification.permission === 'default') {
      Notification.requestPermission().catch(() => {});
    }
    checkNewPendingRequests(true);
    if (adminPollTimer) clearInterval(adminPollTimer);
    adminPollTimer = setInterval(async () => {
      if (!currentAdminUser || !navigator.onLine) return;
      if (DB.isCloudReady()) await DB.pullAllFromCloud();
      renderAll();
      checkNewPendingRequests(false);
    }, 8000);
  }

  window.addEventListener('storage', (e) => {
    if (e.key === DB.KEYS.extraRequests && currentAdminUser) {
      renderExtraRequestsTable();
      checkNewPendingRequests(false);
    }
  });

  function setExtraReqExpanded(expand) {
    const wrap = document.getElementById('extraReqBodyWrap');
    const chev = document.getElementById('extraReqChevron');
    if (!wrap) return;
    wrap.classList.toggle('hidden', !expand);
    if (chev) chev.textContent = expand ? '▲' : '▼';
  }

  document.getElementById('extraReqHeaderToggle')?.addEventListener('click', () => {
    const wrap = document.getElementById('extraReqBodyWrap');
    if (!wrap) return;
    setExtraReqExpanded(wrap.classList.contains('hidden'));
  });

  document.getElementById('cloudConfigToggle')?.addEventListener('click', () => {
    const body = document.getElementById('cloudConfigBody');
    const chev = document.getElementById('cloudConfigChevron');
    if (!body) return;
    const willOpen = body.classList.contains('hidden');
    body.classList.toggle('hidden', !willOpen);
    if (chev) chev.textContent = willOpen ? '▲' : '▼';
  });

  document.getElementById('monthlyCovToggle')?.addEventListener('click', () => {
    const body = document.getElementById('monthlyCovBodyWrap');
    const chev = document.getElementById('monthlyCovChevron');
    if (!body) return;
    const willOpen = body.classList.contains('hidden');
    body.classList.toggle('hidden', !willOpen);
    if (chev) chev.textContent = willOpen ? '▲' : '▼';
  });

  document.getElementById('btnVisitsToday')?.addEventListener('click', () => {
    const dEl = document.getElementById('fltVisitDate');
    if (dEl) {
      dEl.value = getLocalTodayISO();
      delete dEl.dataset.userPicked;
    }
    renderScheduledTodayTable();
    renderVisitsTable();
  });

  document.getElementById('btnHeroOpenVisits')?.addEventListener('click', () => {
    const visitsBtn = document.querySelector('[data-atab="visits"]');
    if (visitsBtn) visitsBtn.click();
  });

  document.getElementById('btnHeroRefresh')?.addEventListener('click', async () => {
    showToast('جاري تحديث البيانات اللحظية...');
    await DB.pullAllFromCloud();
    renderAll();
    showToast('تم التحديث ✓');
  });

  document.getElementById('btnJumpToPending').addEventListener('click', () => {
    const visitsBtn = document.querySelector('[data-atab="visits"]');
    if (visitsBtn) visitsBtn.click();
    setExtraReqExpanded(true);
  });

  document.getElementById('btnRefreshExtraReqs').addEventListener('click', async (e) => {
    e.stopPropagation();
    showToast('جاري تحديث الطلبات من السحابة...');
    await DB.pullAllFromCloud();
    renderExtraRequestsTable();
    checkNewPendingRequests(false);
    showToast('تم التحديث ✓');
  });

  // ==================== TAB NAVIGATION ====================
  document.querySelectorAll('[data-atab]').forEach(btn => {
    btn.addEventListener('click', () => {
      const t = btn.getAttribute('data-atab');
      document.querySelectorAll('[data-atab]').forEach(b => b.classList.toggle('active', b === btn));
      document.querySelectorAll('.admin-section').forEach(s => s.classList.toggle('active', s.id === `asec-${t}`));
      const titleEl = document.getElementById('adminSectionTitle');
      if (titleEl) {
        const labelSpan = btn.querySelector('[data-i18n]');
        titleEl.textContent = labelSpan ? labelSpan.textContent : btn.textContent.trim();
      }
      if (t === 'visits') {
        const dEl = document.getElementById('fltVisitDate');
        if (dEl && (!dEl.value || !dEl.dataset.userPicked)) {
          dEl.value = getLocalTodayISO();
        }
        renderExtraRequestsTable();
        renderScheduledTodayTable();
        renderMonthlyCoverageTable();
      }
    });
  });

  // ==================== RENDER ALL SECTIONS ====================
  function renderAll() {
    const visibleReps = getVisibleReps();
    const repCodes = getVisibleRepCodeSet();
    const products = DB.getProducts();
    const visits = DB.getVisits().filter(v => isSuperAdmin() || repCodes.has(String(v.repCode)));
    const checks = DB.getShelfChecks().filter(c => isSuperAdmin() || repCodes.has(String(c.repCode)));
    const photos = DB.getPhotos().filter(p => isSuperAdmin() || repCodes.has(String(p.repCode)));
    const b = DB.getBranding();
    const cfg = DB.getCloudConfig();

    document.getElementById('kpiReps').textContent = visibleReps.length;
    document.getElementById('kpiProducts').textContent = products.length.toLocaleString('en-US');
    document.getElementById('kpiVisits').textContent = visits.length;
    document.getElementById('kpiShelfChecks').textContent = checks.length;
    document.getElementById('kpiPhotos').textContent = photos.length;

    document.getElementById('admCloudUrl').value = cfg.url || '';
    document.getElementById('admCloudKey').value = cfg.key || '';
    document.getElementById('cloudPill').textContent = DB.isCloudReady() ? I18N.t('admin_cloud_online') : I18N.t('admin_cloud_local');
    document.getElementById('cloudPill').className = `pill ${DB.isCloudReady() ? 'green' : 'blue'}`;

    // Branding inputs
    document.getElementById('brandNameInput').value = b.companyName || 'Bclass';
    document.getElementById('brandPrimaryInput').value = b.primaryColor || '#1e3a8a';
    document.getElementById('brandSecondaryInput').value = b.secondaryColor || '#059669';
    document.getElementById('brandGeoInput').value = b.geofenceMeters || 150;
    document.getElementById('brandVatInput').value = b.vatRate || 15;
    document.getElementById('brandMinM').value = b.marginMin || 15;
    document.getElementById('brandMaxM').value = b.marginMax || 20;
    const supEmailEl = document.getElementById('brandSupEmail');
    if (supEmailEl) supEmailEl.value = b.supervisorEmail || '';
    const extraRuleSel = document.getElementById('selExtraVisitRule');
    const extraRulePill = document.getElementById('extraRuleStatusPill');
    const reqComplete = b.requireRouteCompleteForExtra !== false;
    if (extraRuleSel) extraRuleSel.value = reqComplete ? 'after' : 'before';
    if (extraRulePill) {
      extraRulePill.textContent = reqComplete ? '🔒 بعد إكمال خط السير فقط' : '✅ مسموح قبل وبعد الإكمال';
      extraRulePill.className = `pill ${reqComplete ? 'yellow' : 'green'}`;
    }
    const reqPhotoSel = document.getElementById('selRequireShelfPhoto');
    if (reqPhotoSel) reqPhotoSel.value = b.requireShelfPhoto ? 'required' : 'optional';
    const geoSel = document.getElementById('selFieldGeofence');
    if (geoSel) geoSel.value = String(b.geofenceMeters || 150);
    const stopSel = document.getElementById('selStoppedAlertDays');
    if (stopSel) stopSel.value = String(b.stoppedAlertDays || 30);
    const bcInput = document.getElementById('inpBroadcastMsg');
    if (bcInput) bcInput.value = b.broadcastMessage || '';

    renderOverviewTeamBoard();
    renderSettingsCustomerLocDropdown();
    renderUsersTable();
    renderExtraRequestsTable();
    renderScheduledTodayTable();
    renderMonthlyCoverageTable();
    renderVisitsTable();
    renderShelfTable();
    renderPhotosGrid();
  }

  function renderOverviewTeamBoard() {
    const todayIso = getLocalTodayISO();
    const visibleReps = getVisibleReps();
    const routeCustomers = (DB.getRoutes().customers || []);
    const todayVisits = DB.getVisits().filter(v => v.visitDate === todayIso);

    // Date & Greeting
    const dateEl = document.getElementById('heroTodayDate');
    if (dateEl) {
      const dLabel = new Date().toLocaleDateString('ar-SA', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
      dateEl.textContent = `📅 ${dLabel} (${todayIso})`;
    }
    const greetEl = document.getElementById('heroGreeting');
    if (greetEl && currentAdminUser) {
      greetEl.textContent = `أهلاً ${currentAdminUser.fullName} — ملخص المتابعة الميدانية اليوم`;
    }
    const boardPill = document.getElementById('teamBoardDatePill');
    if (boardPill) boardPill.textContent = `تاريخ اليوم: ${todayIso}`;

    let totalSchedAll = 0;
    let totalDoneAll = 0;

    const rowsHtml = visibleReps.map(rep => {
      const rCode = String(rep.repCode || '');
      const schedCusts = routeCustomers.filter(c => String(c.repCode) === rCode && Array.isArray(c.dates) && c.dates.includes(todayIso));
      const repVisits = todayVisits.filter(v => String(v.repCode) === rCode);
      const visitedCodes = new Set(repVisits.map(v => String(v.customerCode)));
      const doneCnt = schedCusts.filter(c => visitedCodes.has(String(c.code))).length;
      const schedCnt = schedCusts.length;
      const remCnt = Math.max(0, schedCnt - doneCnt);
      const pct = schedCnt > 0 ? Math.round((doneCnt / schedCnt) * 100) : 0;

      totalSchedAll += schedCnt;
      totalDoneAll += doneCnt;

      const latestVisit = repVisits.slice().sort((a, b) => new Date(b.arrivalTime || 0) - new Date(a.arrivalTime || 0))[0];
      const latestHtml = latestVisit
        ? `<strong>${latestVisit.customerName}</strong> <span class="mono muted" style="font-size:0.78rem;">(${latestVisit.arrivalTime ? new Date(latestVisit.arrivalTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : ''})</span>`
        : '<span class="muted">لا يوجد نشاط اليوم بعد</span>';

      const barCls = pct >= 80 ? 'green' : (pct >= 40 ? 'yellow' : 'red');
      return `
        <tr>
          <td><strong>${rep.fullName}</strong> <span class="mono muted" style="font-size:0.76rem;">(${rCode || '—'})</span></td>
          <td><strong>${schedCnt}</strong></td>
          <td><span class="pill green">${doneCnt}</span></td>
          <td><span class="pill ${remCnt === 0 ? 'green' : 'red'}">${remCnt}</span></td>
          <td>
            <div class="rep-prog-wrap">
              <div class="rep-prog-track"><div class="rep-prog-bar ${barCls}" style="width:${pct}%;"></div></div>
              <strong style="min-width:38px;text-align:end;">${pct}%</strong>
            </div>
          </td>
          <td>${latestHtml}</td>
          <td><button class="btn-outline" style="padding:5px 10px;font-size:0.76rem;" data-jump-rep="${rCode}">عرض زياراته ←</button></td>
        </tr>
      `;
    }).join('');

    const tbody = document.getElementById('overviewTeamBoardBody');
    if (tbody) {
      tbody.innerHTML = visibleReps.length > 0
        ? rowsHtml
        : `<tr><td colspan="7" style="text-align:center;color:var(--muted);padding:18px;">لا يوجد مناديب مرتبطون بحسابك حالياً</td></tr>`;

      tbody.querySelectorAll('[data-jump-rep]').forEach(btn => {
        btn.addEventListener('click', () => {
          const rc = btn.getAttribute('data-jump-rep');
          const fltRep = document.getElementById('fltVisitRep');
          const fltDate = document.getElementById('fltVisitDate');
          if (fltRep) fltRep.value = rc || 'ALL';
          if (fltDate) fltDate.value = todayIso;
          const visitsBtn = document.querySelector('[data-atab="visits"]');
          if (visitsBtn) visitsBtn.click();
          renderScheduledTodayTable();
          renderVisitsTable();
        });
      });
    }

    // Update Hero Progress & Today KPI Card
    const totalPct = totalSchedAll > 0 ? Math.round((totalDoneAll / totalSchedAll) * 100) : 0;
    const totalRem = Math.max(0, totalSchedAll - totalDoneAll);
    const lblEl = document.getElementById('heroProgressLabel');
    const pctEl = document.getElementById('heroProgressPct');
    const fillEl = document.getElementById('heroProgressFill');
    const kpiRatioEl = document.getElementById('kpiTodayRatio');
    const kpiRemEl = document.getElementById('kpiTodayRem');
    if (lblEl) lblEl.textContent = `إنجاز خط سير اليوم: تمت ${totalDoneAll} من أصل ${totalSchedAll} زيارة`;
    if (pctEl) pctEl.textContent = `${totalPct}%`;
    if (fillEl) fillEl.style.width = `${totalPct}%`;
    if (kpiRatioEl) kpiRatioEl.textContent = `${totalDoneAll} / ${totalSchedAll}`;
    if (kpiRemEl) kpiRemEl.textContent = `المتبقي اليوم: ${totalRem} عميل`;
  }

  function getLocalTodayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function getUnifiedVisitRows() {
    const targetDate = document.getElementById('fltVisitDate')?.value || getLocalTodayISO();
    const isPastPreLaunch = targetDate < LIVE_START_DATE;
    const repFilter = document.getElementById('fltVisitRep')?.value || 'ALL';
    const typeFilter = document.getElementById('fltVisitType')?.value || 'ALL';
    const repCodes = getVisibleRepCodeSet();
    const repNameMap = {};
    DB.getUsers().forEach(u => { if (u.repCode) repNameMap[String(u.repCode)] = u.fullName; });

    const routeObj = DB.getRoutes();
    const scheduled = (routeObj.customers || []).filter(c =>
      (isSuperAdmin() || repCodes.has(String(c.repCode))) &&
      (repFilter === 'ALL' || String(c.repCode) === String(repFilter)) &&
      Array.isArray(c.dates) && c.dates.includes(targetDate)
    );

    const dayVisits = DB.getVisits().filter(v =>
      v.visitDate === targetDate &&
      (isSuperAdmin() || repCodes.has(String(v.repCode))) &&
      (repFilter === 'ALL' || String(v.repCode) === String(repFilter))
    );
    // Merge any duplicate same-day rows by keeping EARLIEST arrivalTime and LATEST departureTime
    const visitMap = new Map();
    dayVisits.forEach(v => {
      const k = `${v.repCode}_${v.customerCode}`;
      const prev = visitMap.get(k);
      if (!prev) {
        visitMap.set(k, { ...v });
      } else {
        const earlyArr = (!prev.arrivalTime || (v.arrivalTime && new Date(v.arrivalTime) < new Date(prev.arrivalTime)))
          ? v.arrivalTime : prev.arrivalTime;
        const lateDep = (!prev.departureTime || (v.departureTime && new Date(v.departureTime) > new Date(prev.departureTime)))
          ? v.departureTime : prev.departureTime;
        let calcMins = Math.max(prev.durationMinutes || 0, v.durationMinutes || 0);
        if (earlyArr && lateDep) {
          calcMins = Math.max(1, Math.round((new Date(lateDep).getTime() - new Date(earlyArr).getTime()) / 60000));
        }
        visitMap.set(k, { ...prev, arrivalTime: earlyArr, departureTime: lateDep, durationMinutes: calcMins });
      }
    });

    const combined = [];
    const seenKeys = new Set();

    scheduled.forEach(c => {
      const k = `${c.repCode}_${c.code}`;
      seenKeys.add(k);
      const v = visitMap.get(k) || null;
      combined.push({
        date: targetDate,
        repCode: String(c.repCode),
        repName: repNameMap[String(c.repCode)] || String(c.repCode),
        customerCode: String(c.code),
        customerName: c.name,
        isExtra: false,
        isDone: Boolean(v) || isPastPreLaunch,
        isLegacyDone: !v && isPastPreLaunch,
        visit: v,
        lat: v?.lat || c.lat || null,
        lng: v?.lng || c.lng || null
      });
    });

    dayVisits.forEach(v => {
      const k = `${v.repCode}_${v.customerCode}`;
      if (!seenKeys.has(k)) {
        seenKeys.add(k);
        combined.push({
          date: targetDate,
          repCode: String(v.repCode),
          repName: v.repName || repNameMap[String(v.repCode)] || String(v.repCode),
          customerCode: String(v.customerCode),
          customerName: v.customerName,
          isExtra: true,
          isDone: true,
          visit: v,
          lat: v.lat || null,
          lng: v.lng || null
        });
      }
    });

    const filtered = combined.filter(row => {
      if (typeFilter === 'done') return row.isDone;
      if (typeFilter === 'pending') return !row.isDone;
      if (typeFilter === 'extra') return row.isExtra;
      return true;
    });

    return { targetDate, combined, filtered };
  }

  function renderScheduledTodayTable() {
    const tbody = document.getElementById('adminScheduledTodayBody');
    if (!tbody) return;
    const { targetDate, combined, filtered } = getUnifiedVisitRows();

    const schedOnly = combined.filter(r => !r.isExtra);
    const doneCnt = schedOnly.filter(r => r.isDone).length;
    const extraCnt = combined.filter(r => r.isExtra).length;
    const total = schedOnly.length;
    const rem = Math.max(0, total - doneCnt);
    const pct = total > 0 ? Math.round((doneCnt / total) * 100) : 0;

    const pill = document.getElementById('schedProgressPill');
    if (pill) {
      pill.textContent = `المجدول: ${total} | ✅ تمت: ${doneCnt} | ⏳ متبقية: ${rem}${extraCnt ? ` | ⭐ إضافية: ${extraCnt}` : ''} (${pct}%)`;
      pill.className = `pill ${total === 0 ? 'blue' : (pct >= 80 ? 'green' : (pct >= 40 ? 'yellow' : 'red'))}`;
    }
    const subEl = document.getElementById('schedSummarySub');
    if (subEl) subEl.textContent = `التاريخ: ${targetDate} • المعروض: ${filtered.length} سجل`;

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;color:var(--muted);padding:18px;">لا توجد زيارات مطابقة للفلاتر المختارة في تاريخ ${targetDate}</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map((row, idx) => {
      const v = row.visit;
      const isDone = row.isDone;
      const repLabel = `${row.repName} (${row.repCode})`;
      const typeHtml = row.isExtra
        ? `<span class="pill yellow">⭐ إضافية</span>`
        : `<span class="pill blue">مجدولة</span>`;
      const statusHtml = isDone
        ? `<span class="pill green">✅ تمت الزيارة</span>`
        : `<span class="pill red">⏳ لم تُنفذ بعد</span>`;
      const ageMins = (isDone && v?.arrivalTime) ? Math.floor((Date.now() - new Date(v.arrivalTime).getTime()) / 60000) : 999;
      const arrival = isDone && v?.arrivalTime ? new Date(v.arrivalTime).toLocaleTimeString() : '—';
      const departure = isDone
        ? (v?.departureTime ? new Date(v.departureTime).toLocaleTimeString() : (ageMins <= 45 ? '<span class="pill green">🟢 في الموقع</span>' : '—'))
        : '—';
      let dur = '—';
      if (isDone && v) {
        const formatMins = (m) => {
          const totalM = Math.max(0, Math.round(Number(m) || 0));
          if (totalM >= 60) {
            const hrs = Math.floor(totalM / 60);
            const remM = totalM % 60;
            return remM > 0 ? `${hrs} ساعة و ${remM} دقيقة` : `${hrs} ساعة`;
          }
          return `${totalM} دقيقة`;
        };
        if (v.departureTime) {
          dur = `<strong>${formatMins(v.durationMinutes || 1)}</strong>`;
        } else if ((v.durationMinutes || 0) > 0) {
          dur = `<strong>${formatMins(v.durationMinutes)}</strong>${ageMins <= 90 ? ' <span class="muted">(جارية)</span>' : ''}`;
        } else {
          dur = ageMins <= 45 ? 'أقل من دقيقة' : '—';
        }
      }
      const pins = DB.getCustomerPins();
      const pin = pins[String(row.customerCode)];
      const isPinCleared = Boolean(pin && (pin.cleared || (Number(pin.lat) === 0 && Number(pin.lng) === 0)));
      const effLat = isPinCleared ? null : (pin?.lat || row.lat);
      const effLng = isPinCleared ? null : (pin?.lng || row.lng);
      const mapUrl = (effLat && effLng)
        ? `<a href="https://www.google.com/maps?q=${effLat},${effLng}" target="_blank" class="pill blue" style="text-decoration:none;">🗺️ الموقع</a>`
        : (isPinCleared ? '<span class="pill yellow">📍 بانتظار المندوب</span>' : '<span class="muted">—</span>');
      return `
        <tr style="background:${isDone ? '#f0fdf4' : '#ffffff'};">
          <td class="col-fit">${idx + 1}</td>
          <td>${repLabel}</td>
          <td class="mono col-fit">${row.customerCode}</td>
          <td><strong>${row.customerName}</strong></td>
          <td class="col-fit">${typeHtml}</td>
          <td class="mono col-fit">${arrival}</td>
          <td class="mono col-fit">${departure}</td>
          <td class="col-fit">${dur}</td>
          <td class="col-fit">${statusHtml}</td>
          <td class="col-fit">${mapUrl}</td>
        </tr>
      `;
    }).join('');
  }

  function renderSettingsCustomerLocDropdown() {
    const sel = document.getElementById('settingsLocCustomerSelect');
    if (!sel) return;
    const q = (document.getElementById('settingsLocSearch')?.value || '').trim().toLowerCase();
    const repCodes = getVisibleRepCodeSet();
    const seen = new Map();
    (DB.getRoutes().customers || []).forEach(c => {
      if (!repCodes.has(String(c.repCode))) return;
      const code = String(c.code);
      if (!seen.has(code)) seen.set(code, c);
    });
    const list = Array.from(seen.values()).filter(c =>
      !q || String(c.name || '').toLowerCase().includes(q) || String(c.code || '').toLowerCase().includes(q)
    );
    const prevVal = sel.value;
    sel.innerHTML = `<option value="">— اختر العميل —</option>` + list.map(c =>
      `<option value="${c.code}">${c.name} (#${c.code})</option>`
    ).join('');
    if (prevVal && list.some(c => String(c.code) === String(prevVal))) sel.value = prevVal;
  }

  document.getElementById('settingsLocSearch')?.addEventListener('input', renderSettingsCustomerLocDropdown);

  document.getElementById('settingsLocCustomerSelect')?.addEventListener('change', (e) => {
    const code = e.target.value;
    if (!code) return;
    const pins = DB.getCustomerPins();
    const pin = pins[String(code)];
    const isCleared = Boolean(pin && (pin.cleared || (Number(pin.lat) === 0 && Number(pin.lng) === 0)));
    const cust = (DB.getRoutes().customers || []).find(c => String(c.code) === String(code));
    document.getElementById('settingsLocLat').value = isCleared ? '' : (pin?.lat || cust?.lat || '');
    document.getElementById('settingsLocLng').value = isCleared ? '' : (pin?.lng || cust?.lng || '');
    document.getElementById('settingsLocPaste').value = '';
  });

  document.getElementById('settingsLocPaste')?.addEventListener('input', (e) => {
    const raw = String(e.target.value || '').trim();
    const m = raw.match(/(-?\d{1,2}\.\d+)\s*[,،\s]+\s*(-?\d{1,3}\.\d+)/);
    if (m) {
      document.getElementById('settingsLocLat').value = parseFloat(m[1]).toFixed(6);
      document.getElementById('settingsLocLng').value = parseFloat(m[2]).toFixed(6);
    }
  });

  document.getElementById('btnSettingsUseMyGps')?.addEventListener('click', () => {
    if (!navigator.geolocation) { showToast('المتصفح لا يدعم GPS'); return; }
    showToast('جاري قراءة موقعك الحالي...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        document.getElementById('settingsLocLat').value = pos.coords.latitude.toFixed(6);
        document.getElementById('settingsLocLng').value = pos.coords.longitude.toFixed(6);
        showToast('تم قراءة الموقع الحالي ✓');
      },
      () => showToast('تعذر قراءة موقعك — تأكد من تفعيل صلاحية الموقع')
    );
  });

  document.getElementById('btnSettingsClearCustLoc')?.addEventListener('click', async () => {
    const code = document.getElementById('settingsLocCustomerSelect')?.value;
    if (!code) { showToast('اختر العميل أولاً'); return; }
    DB.clearCustomerPin(code);
    document.getElementById('settingsLocLat').value = '';
    document.getElementById('settingsLocLng').value = '';
    document.getElementById('settingsLocPaste').value = '';
    await DB.flushSyncQueue();
    renderScheduledTodayTable();
    showToast(`📍 تم تفريغ موقع العميل #${code} — سيفتح للمندوب أول زيارة ليعتمد موقعه الجديد بشكل دائم!`);
  });

  document.getElementById('btnSettingsSaveCustLoc')?.addEventListener('click', async () => {
    const code = document.getElementById('settingsLocCustomerSelect')?.value;
    const rawLat = String(document.getElementById('settingsLocLat')?.value || '').trim();
    const rawLng = String(document.getElementById('settingsLocLng')?.value || '').trim();
    if (!code) { showToast('اختر العميل أولاً'); return; }
    // If supervisor emptied both Lat & Lng and clicked Save -> clear location so rep re-creates it on first visit!
    if (!rawLat && !rawLng) {
      DB.clearCustomerPin(code);
      await DB.flushSyncQueue();
      renderScheduledTodayTable();
      showToast(`📍 تم تفريغ موقع العميل #${code} — سيفتح للمندوب أول زيارة ليعتمد موقعه الجديد بشكل دائم!`);
      return;
    }
    const lat = parseFloat(rawLat);
    const lng = parseFloat(rawLng);
    if (isNaN(lat) || isNaN(lng)) { showToast('أدخل إحداثيات صحيحة أو افرغ الخانتين لإعادة التعيين من المندوب'); return; }
    const latFix = Number(lat.toFixed(6));
    const lngFix = Number(lng.toFixed(6));
    DB.setCustomerPin(code, latFix, lngFix);
    await DB.flushSyncQueue();
    renderScheduledTodayTable();
    showToast(`✅ تم تحديث موقع العميل #${code} — سيسمع على جوال المندوب خلال ثوانٍ`);
  });

  document.getElementById('btnCloseEditLocModal')?.addEventListener('click', () => {
    document.getElementById('editLocModal').classList.add('hidden');
  });

  document.getElementById('editLocPasteInput')?.addEventListener('input', (e) => {
    const raw = String(e.target.value || '').trim();
    const m = raw.match(/(-?\d{1,2}\.\d+)\s*[,،\s]+\s*(-?\d{1,3}\.\d+)/);
    if (m) {
      document.getElementById('editLocLat').value = parseFloat(m[1]).toFixed(6);
      document.getElementById('editLocLng').value = parseFloat(m[2]).toFixed(6);
    }
  });

  document.getElementById('btnUseMyGpsLoc')?.addEventListener('click', () => {
    if (!navigator.geolocation) { showToast('المتصفح لا يدعم GPS'); return; }
    showToast('جاري قراءة موقعك الحالي...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        document.getElementById('editLocLat').value = pos.coords.latitude.toFixed(6);
        document.getElementById('editLocLng').value = pos.coords.longitude.toFixed(6);
        showToast('تم قراءة الموقع الحالي ✓');
      },
      () => showToast('تعذر قراءة موقعك — تأكد من تفعيل صلاحية الموقع')
    );
  });

  document.getElementById('editLocForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const code = document.getElementById('editLocCustCode').value.trim();
    const lat = parseFloat(document.getElementById('editLocLat').value);
    const lng = parseFloat(document.getElementById('editLocLng').value);
    if (!code || isNaN(lat) || isNaN(lng)) {
      showToast('يرجى إدخال إحداثيات صحيحة');
      return;
    }
    const latFix = Number(lat.toFixed(6));
    const lngFix = Number(lng.toFixed(6));
    DB.setCustomerPin(code, latFix, lngFix);

    const routeObj = DB.getRoutes();
    if (routeObj && Array.isArray(routeObj.customers)) {
      routeObj.customers.forEach(c => {
        if (String(c.code) === String(code)) {
          c.lat = latFix;
          c.lng = lngFix;
        }
      });
      DB.saveRoutes(routeObj);
    }
    await DB.flushSyncQueue();
    document.getElementById('editLocModal').classList.add('hidden');
    renderScheduledTodayTable();
    showToast(`✅ تم تحديث موقع العميل #${code} ومزامنته مع السحابة`);
  });

  function renderExtraRequestsTable() {
    const tbody = document.getElementById('adminExtraReqBody');
    if (!tbody) return;
    const todayIso = getLocalTodayISO();
    const dtEl = document.getElementById('fltExtraReqDate');
    if (dtEl && !dtEl.value) dtEl.value = todayIso;
    const selectedDate = dtEl?.value || todayIso;

    const allScoped = getScopedExtraRequests();
    const todayPendingCnt = allScoped.filter(r => r.status === 'pending' && r.visitDate === todayIso).length;
    document.getElementById('pendingExtraCount').textContent = `${todayPendingCnt} معلق اليوم`;
    checkNewPendingRequests(true);

    const reqs = allScoped.filter(r => r.visitDate === selectedDate);
    const hasPending = reqs.some(r => r.status === 'pending');
    const thActions = document.getElementById('thExtraReqActions');
    if (thActions) thActions.classList.toggle('hidden', !hasPending);

    if (reqs.length === 0) {
      tbody.innerHTML = `<tr><td colspan="${hasPending ? 6 : 5}" style="text-align:center;color:var(--muted);padding:14px;">لا توجد طلبات زيارات إضافية بتاريخ ${selectedDate}</td></tr>`;
      return;
    }

    const allVisitsForExp = DB.getVisits();
    tbody.innerHTML = reqs.map(r => {
      const isAfterRoute = String(r.reason || '').includes('[AFTER_ROUTE]');
      const cleanReason = String(r.reason || '').replace(/\[AFTER_ROUTE\]/g, '').trim();
      const hasVisited = allVisitsForExp.some(v =>
        String(v.repCode) === String(r.repCode) &&
        String(v.customerCode) === String(r.customerCode) &&
        v.visitDate === r.visitDate
      );
      const exp = DB.getExtraExpiryInfo(r, hasVisited);
      const cls = r.status === 'approved' ? (exp.expired ? 'red' : 'green') : (r.status === 'rejected' ? 'red' : 'yellow');
      const lbl = r.status === 'approved'
        ? (exp.expired
          ? '⌛ منتهية (مضت 6 ساعات بدون زيارة)'
          : (hasVisited
            ? (isAfterRoute ? '✅ تمت الزيارة (بعد خط السير)' : '✅ تمت الزيارة (موافقة فورية)')
            : (isAfterRoute
              ? `موافقة (بعد خط السير) ✓ • متبقي ${exp.remainingLabel}`
              : `موافقة فورية ✓ • متبقي ${exp.remainingLabel}`)))
        : (r.status === 'rejected' ? 'مرفوض ✕' : 'بانتظار الموافقة');
      // One-time irreversible decision: show Actions column ONLY when there is a pending request!
      const actionsTd = hasPending
        ? `<td style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">${r.status === 'pending'
            ? `<button class="btn-secondary" style="padding:5px 9px;font-size:0.74rem;background:var(--green);color:#fff;" data-approve-extra="${r.id}" data-approve-mode="now">✅ موافقة الآن</button>
               <button class="btn-outline" style="padding:5px 9px;font-size:0.74rem;" data-approve-extra="${r.id}" data-approve-mode="after">⏳ بعد خط السير</button>
               <button class="btn-danger" style="padding:5px 9px;font-size:0.74rem;" data-reject-extra="${r.id}">❌ رفض</button>`
            : ''}</td>`
        : '';
      return `
        <tr>
          <td class="mono">${r.visitDate}</td>
          <td>${r.repName} (${r.repCode})</td>
          <td><strong>${r.customerName}</strong> <span class="mono muted">${r.customerCode}</span></td>
          <td>${cleanReason || '—'}</td>
          <td><span class="pill ${cls}">${lbl}</span></td>
          ${actionsTd}
        </tr>
      `;
    }).join('');

    const sendRepDecisionPush = (req, status, afterRoute) => {
      try {
        const cfg = DB.getCloudConfig();
        if (cfg && cfg.url && cfg.key && navigator.onLine) {
          fetch(`${cfg.url.replace(/\/+$/, '')}/functions/v1/EMAIL_WEBHOOK_URL`, {
            method: 'POST',
            headers: { apikey: cfg.key, Authorization: `Bearer ${cfg.key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              action: 'extra_visit_decision',
              repCode: req.repCode,
              customerName: req.customerName,
              status,
              afterRoute: Boolean(afterRoute)
            })
          }).catch(() => {});
        }
      } catch {}
    };

    tbody.querySelectorAll('[data-approve-extra]').forEach(btn => {
      btn.addEventListener('click', () => {
        const req = DB.getExtraRequests().find(x => x.id === btn.getAttribute('data-approve-extra'));
        const mode = btn.getAttribute('data-approve-mode') || 'now';
        if (req && req.status === 'pending') {
          req.status = 'approved';
          if (mode === 'after' && !String(req.reason || '').includes('[AFTER_ROUTE]')) {
            req.reason = `${String(req.reason || '').trim()} [AFTER_ROUTE]`.trim();
          }
          req.reviewedAt = new Date().toISOString();
          DB.saveExtraRequest(req);
          DB.flushSyncQueue();
          sendRepDecisionPush(req, 'approved', mode === 'after');
          renderExtraRequestsTable();
          showToast(mode === 'after'
            ? `⏳ تمت الموافقة لـ ${req.repName} (تُفتح بعد إكمال خط السير)`
            : `✅ تمت الموافقة الفورية على الزيارة الإضافية لـ ${req.repName}`
          );
        }
      });
    });

    tbody.querySelectorAll('[data-reject-extra]').forEach(btn => {
      btn.addEventListener('click', () => {
        const req = DB.getExtraRequests().find(x => x.id === btn.getAttribute('data-reject-extra'));
        if (req && req.status === 'pending') {
          req.status = 'rejected';
          req.reviewedAt = new Date().toISOString();
          DB.saveExtraRequest(req);
          DB.flushSyncQueue();
          sendRepDecisionPush(req, 'rejected', false);
          renderExtraRequestsTable();
          showToast(`❌ تم رفض الطلب نهائياً`);
        }
      });
    });
  }

  document.getElementById('btnSaveExtraVisitRule')?.addEventListener('click', () => {
    const val = document.getElementById('selExtraVisitRule')?.value || 'after';
    const requireComplete = val === 'after';
    const requireShelfPhoto = (document.getElementById('selRequireShelfPhoto')?.value || 'optional') === 'required';
    const geofenceMeters = Number(document.getElementById('selFieldGeofence')?.value || 150);
    const stoppedAlertDays = Number(document.getElementById('selStoppedAlertDays')?.value || 30);
    const broadcastMessage = (document.getElementById('inpBroadcastMsg')?.value || '').trim();
    DB.saveBranding({
      requireRouteCompleteForExtra: requireComplete,
      requireShelfPhoto,
      geofenceMeters,
      stoppedAlertDays,
      broadcastMessage
    });
    DB.flushSyncQueue().then(() => {
      renderAll();
      showToast('✅ تم حفظ وتطبيق إعدادات التحكم الميداني على جميع المناديب فوراً');
    });
  });

  document.getElementById('btnSaveSupOwnEmail').addEventListener('click', () => {
    if (!currentAdminUser) return;
    const em = document.getElementById('supOwnEmailInput').value.trim().toLowerCase();
    if (!em || !em.includes('@')) { showToast('يرجى إدخال بريد إلكتروني صحيح'); return; }
    currentAdminUser.email = em;
    persistAdminLogin(currentAdminUser);
    DB.upsertUser(currentAdminUser);
    DB.flushSyncQueue().then(() => {
      showToast('تم حفظ إيميلك بشكل منفصل ومزامنته مع السحابة ✓');
    });
  });

  document.getElementById('adminChangePassForm')?.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!currentAdminUser) return;
    const oldP = document.getElementById('admOldPass').value.trim();
    const newP = document.getElementById('admNewPass').value.trim();
    if (String(currentAdminUser.password) !== oldP) {
      showToast('❌ كلمة المرور الحالية غير صحيحة');
      return;
    }
    if (newP.length < 4) {
      showToast('كلمة المرور الجديدة يجب أن تكون 4 أحرف على الأقل');
      return;
    }
    currentAdminUser.password = newP;
    persistAdminLogin(currentAdminUser);
    DB.upsertUser(currentAdminUser);
    DB.flushSyncQueue().then(() => {
      e.target.reset();
      showToast('✅ تم تحديث كلمة المرور وحفظها في السحابة');
    });
  });

  // ==================== CLOUD SETTINGS ====================
  document.getElementById('btnSaveCloud').addEventListener('click', () => {
    DB.setCloudConfig(document.getElementById('admCloudUrl').value, document.getElementById('admCloudKey').value);
    renderAll();
    showToast('Cloud settings saved ✓');
  });
  document.getElementById('btnPullCloud').addEventListener('click', async () => {
    const ok = await DB.pullAllFromCloud();
    renderAll();
    showToast(ok ? 'Pulled latest from Cloud ☁️✓' : 'Cloud not configured');
  });
  document.getElementById('btnFlushCloud').addEventListener('click', async () => {
    showToast('جاري مزامنة العملاء وخط السير والبيانات مع السحابة...');
    const res = await DB.flushSyncQueue();
    const cfg = DB.getCloudConfig();
    if (cfg.url && cfg.key) {
      const base = cfg.url.replace(/\/+$/, '');
      const headers = {
        apikey: cfg.key,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal'
      };
      if (String(cfg.key).startsWith('eyJ')) headers.Authorization = `Bearer ${cfg.key}`;
      const routeObj = DB.getRoutes();
      const custs = routeObj.customers || [];

      // 0. Push ALL users (Supervisors + Reps) to Supabase so they can log in from any device
      const userRows = DB.getUsers().map(u => ({
        username: u.username,
        password: u.password,
        rep_code: u.repCode || '',
        full_name: u.fullName,
        role: u.role || 'rep',
        supervisor_username: u.supervisorUsername || '',
        is_active: u.isActive !== false,
        browser_opens: u.browserOpens || 0,
        preferred_lang: u.preferredLang || 'ar',
        email: u.email || u.username || ''
      }));
      if (userRows.length > 0) {
        await fetch(`${base}/rest/v1/users?on_conflict=username`, {
          method: 'POST', headers, body: JSON.stringify(userRows)
        });
      }

      // 1. Push customers
      const custRows = [];
      const seenC = new Set();
      custs.forEach(c => {
        if (!seenC.has(String(c.code))) {
          seenC.add(String(c.code));
          custRows.push({
            customer_code: String(c.code), name_ar: c.name, rep_code: String(c.repCode),
            street: c.street || '', district: c.district || '', lat: c.lat || null, lng: c.lng || null
          });
        }
      });
      for (let i = 0; i < custRows.length; i += 200) {
        await fetch(`${base}/rest/v1/customers?on_conflict=customer_code`, {
          method: 'POST', headers, body: JSON.stringify(custRows.slice(i, i + 200))
        });
      }

      // 2. Push route_schedule
      const schedRows = [];
      custs.forEach(c => {
        (c.dates || []).forEach(d => {
          schedRows.push({
            rep_code: String(c.repCode), customer_code: String(c.code),
            visit_date: d, week_num: String(c.week || '')
          });
        });
      });
      for (let i = 0; i < schedRows.length; i += 400) {
        await fetch(`${base}/rest/v1/route_schedule?on_conflict=rep_code,customer_code,visit_date`, {
          method: 'POST', headers, body: JSON.stringify(schedRows.slice(i, i + 400))
        });
      }
      showToast(`✅ تمت مزامنة ${custRows.length} عميل و ${schedRows.length} موعد خط سير مع السحابة!`);
      return;
    }
    showToast(`Synced ${res.synced} items (${res.remaining} remaining)`);
  });

  // ==================== BRANDING & LOGO UPLOAD ====================
  document.getElementById('brandLogoFile').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const reader = new FileReader();
    reader.onload = () => {
      uploadedLogoDataUrl = reader.result;
      document.querySelectorAll('[data-brand-logo]').forEach(img => img.src = uploadedLogoDataUrl);
    };
    reader.readAsDataURL(f);
  });

  document.getElementById('btnSaveBranding').addEventListener('click', () => {
    const payload = {
      companyName: document.getElementById('brandNameInput').value.trim() || 'Bclass',
      primaryColor: document.getElementById('brandPrimaryInput').value,
      secondaryColor: document.getElementById('brandSecondaryInput').value,
      geofenceMeters: Number(document.getElementById('brandGeoInput').value) || 150,
      vatRate: Number(document.getElementById('brandVatInput').value) || 15,
      marginMin: Number(document.getElementById('brandMinM').value) || 15,
      marginMax: Number(document.getElementById('brandMaxM').value) || 20,
      supervisorEmail: (document.getElementById('brandSupEmail')?.value || '').trim()
    };
    if (uploadedLogoDataUrl) payload.logoDataUrl = uploadedLogoDataUrl;
    DB.saveBranding(payload);
    DB.flushSyncQueue().then(() => {
      showToast('تم حفظ الهوية والإيميلات ومزامنتها مع السحابة ✓');
    });
  });

  // ==================== USERS MANAGEMENT (SCOPED BY SUPERVISOR) ====================
  function renderUsersTable() {
    const tbody = document.getElementById('adminUsersBody');
    const allUsers = DB.getUsers();
    const supNameMap = {};
    allUsers.forEach(u => { supNameMap[String(u.username).toLowerCase()] = u.fullName; });

    const visibleUsers = isSuperAdmin()
      ? allUsers
      : allUsers.filter(u => u.role === 'rep' && String(u.supervisorUsername || '').toLowerCase() === String(currentAdminUser.username).toLowerCase());

    const allSupervisors = allUsers.filter(u => u.role === 'supervisor' || u.role === 'super_admin' || u.role === 'admin');

    tbody.innerHTML = visibleUsers.map(u => {
      const opens = u.browserOpens || 0;
      const openPill = opens >= 2 ? 'red' : (opens === 1 ? 'yellow' : 'green');
      const roleLbl = u.role === 'super_admin' || u.role === 'admin'
        ? '👑 المدير العام'
        : (u.role === 'supervisor' ? '🛡️ مشرف' : I18N.t('admin_role_rep'));

      let supCellHtml = '—';
      if (u.role === 'rep') {
        if (isSuperAdmin()) {
          const curSup = String(u.supervisorUsername || '').toLowerCase();
          const opts = `<option value="">— اختر المشرف —</option>` + allSupervisors.map(s =>
            `<option value="${s.username}" ${String(s.username).toLowerCase() === curSup ? 'selected' : ''}>${s.fullName}</option>`
          ).join('');
          supCellHtml = `<select class="input-field" style="padding:5px 8px;font-size:0.8rem;min-width:155px;" data-assign-sup="${u.username}">${opts}</select>`;
        } else {
          supCellHtml = supNameMap[String(u.supervisorUsername || '').toLowerCase()] || u.supervisorUsername || '—';
        }
      }

      return `
        <tr>
          <td class="mono"><strong>${u.username}</strong></td>
          <td class="mono">${u.repCode || '—'}</td>
          <td>${u.fullName}</td>
          <td><span class="pill ${u.role === 'supervisor' ? 'yellow' : 'blue'}">${roleLbl}</span></td>
          <td>${supCellHtml}</td>
          <td><span class="pill ${u.isActive !== false ? 'green' : 'red'}">${u.isActive !== false ? I18N.t('admin_active') : I18N.t('admin_disabled')}</span></td>
          <td><span class="pill ${openPill}">${opens} / 2</span></td>
          <td style="display:flex;gap:5px;flex-wrap:nowrap;">
            <button class="btn-ghost" style="padding:4px 7px;font-size:0.74rem;" data-edit-user="${u.username}" title="تعديل">✏️</button>
            ${u.role !== 'super_admin' && u.role !== 'admin' ? `<button class="btn-danger" style="padding:4px 7px;font-size:0.74rem;" data-delete-user="${u.username}" title="حذف نهائي">🗑️</button>` : ''}
            <button class="btn-outline" style="padding:4px 7px;font-size:0.72rem;" data-reset-opens="${u.username}" title="${I18N.t('admin_reset_browser')}">↻ 0/2</button>
            ${u.role !== 'super_admin' && u.role !== 'admin' ? `<button class="btn-ghost" style="padding:4px 7px;font-size:0.72rem;" data-toggle-user="${u.username}" title="${u.isActive !== false ? I18N.t('admin_disable') : I18N.t('admin_enable')}">${u.isActive !== false ? '⏸️' : '▶️'}</button>` : ''}
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('[data-assign-sup]').forEach(sel => {
      sel.addEventListener('change', () => {
        const uname = sel.getAttribute('data-assign-sup');
        const newSup = sel.value;
        const u = DB.getUsers().find(x => x.username === uname);
        if (u) {
          u.supervisorUsername = newSup;
          DB.upsertUser(u);
          showToast(`تم ربط المندوب ${u.fullName} بالمشرف بنجاح ✓`);
        }
      });
    });

    tbody.querySelectorAll('[data-edit-user]').forEach(btn => {
      btn.addEventListener('click', () => {
        const uname = btn.getAttribute('data-edit-user');
        const u = DB.getUsers().find(x => x.username === uname);
        if (u) openUserModal(u.role, u);
      });
    });

    tbody.querySelectorAll('[data-reset-opens]').forEach(btn => {
      btn.addEventListener('click', () => {
        const uname = btn.getAttribute('data-reset-opens');
        const u = DB.getUsers().find(x => x.username === uname);
        if (u) {
          u.browserOpens = 0;
          DB.upsertUser(u);
          localStorage.setItem(DB.KEYS.browserOpensDevice, '0');
          renderUsersTable();
          showToast(`تم تصفير عداد المتصفح لـ ${u.fullName} ✓`);
        }
      });
    });

    tbody.querySelectorAll('[data-toggle-user]').forEach(btn => {
      btn.addEventListener('click', () => {
        const uname = btn.getAttribute('data-toggle-user');
        const u = DB.getUsers().find(x => x.username === uname);
        if (u) {
          u.isActive = u.isActive === false;
          DB.upsertUser(u);
          renderUsersTable();
        }
      });
    });

    tbody.querySelectorAll('[data-delete-user]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const uname = btn.getAttribute('data-delete-user');
        if (!confirm(`هل تريد حذف الحساب (${uname}) نهائياً من النظام والسحابة؟`)) return;
        await DB.deleteUser(uname);
        initFilters();
        renderAll();
        showToast(`تم حذف الحساب (${uname}) نهائياً ✓`);
      });
    });
  }

  function openUserModal(defaultRole = 'rep', existingUser = null) {
    editingOriginalUsername = existingUser ? existingUser.username : null;
    const superMode = isSuperAdmin();
    const form = document.getElementById('userForm');
    form.reset();

    const roleSel = document.getElementById('userRoleSelect');
    roleSel.value = existingUser ? existingUser.role : (superMode ? defaultRole : 'rep');

    document.getElementById('userRoleGroup').classList.toggle('hidden', !superMode || (existingUser && (existingUser.role === 'super_admin' || existingUser.role === 'admin')));
    const syncSupVisibility = () => {
      document.getElementById('userSupervisorGroup').classList.toggle('hidden', !superMode || roleSel.value !== 'rep');
    };
    roleSel.onchange = syncSupVisibility;
    syncSupVisibility();

    if (superMode) {
      const sups = DB.getUsers().filter(u => u.role === 'supervisor' || u.role === 'super_admin' || u.role === 'admin');
      document.getElementById('userSupervisorSelect').innerHTML = sups
        .map(s => `<option value="${s.username}">${s.fullName} (${s.username})</option>`)
        .join('');
    }

    if (existingUser) {
      form.elements['username'].value = existingUser.email || existingUser.username || '';
      form.elements['password'].value = existingUser.password || '';
      form.elements['repCode'].value = existingUser.repCode || '';
      form.elements['fullName'].value = existingUser.fullName || '';
      if (superMode && existingUser.supervisorUsername) {
        document.getElementById('userSupervisorSelect').value = existingUser.supervisorUsername;
      }
    }
    document.getElementById('userModal').classList.remove('hidden');
  }

  document.getElementById('btnOpenAddUser').addEventListener('click', () => openUserModal('rep', null));
  document.getElementById('btnOpenAddSupervisor').addEventListener('click', () => openUserModal('supervisor', null));

  document.getElementById('btnCloseUserModal').addEventListener('click', () => document.getElementById('userModal').classList.add('hidden'));

  document.getElementById('userForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const emailUser = String(fd.get('username')).trim().toLowerCase();
    const existingObj = editingOriginalUsername ? DB.getUsers().find(x => x.username === editingOriginalUsername) : null;
    const role = (existingObj && (existingObj.role === 'super_admin' || existingObj.role === 'admin'))
      ? existingObj.role
      : (isSuperAdmin() ? String(fd.get('role') || 'rep') : 'rep');
    const supUser = isSuperAdmin()
      ? (role === 'rep' ? String(fd.get('supervisorUsername') || currentAdminUser.username) : '')
      : currentAdminUser.username;

    // If username/email was changed during edit, delete old record from BOTH localStorage and Supabase!
    if (editingOriginalUsername && editingOriginalUsername.toLowerCase() !== emailUser) {
      await DB.deleteUser(editingOriginalUsername);
    }

    DB.upsertUser({
      ...(existingObj || {}),
      username: emailUser,
      email: emailUser,
      password: String(fd.get('password')).trim(),
      repCode: String(fd.get('repCode')).trim(),
      fullName: String(fd.get('fullName')).trim(),
      role,
      supervisorUsername: supUser
    });
    editingOriginalUsername = null;
    e.target.reset();
    document.getElementById('userModal').classList.add('hidden');
    initFilters();
    renderAll();
    showToast('تم حفظ بيانات الحساب بنجاح ✓');
  });

  // ==================== EXCEL UPLOADS (PRODUCTS, ROUTES, CUSTOMER ITEMS) ====================
  document.getElementById('btnUpProducts').addEventListener('click', () => document.getElementById('upProductsFile').click());
  document.getElementById('upProductsFile').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f || typeof XLSX === 'undefined') return;
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
    const map = new Map(DB.getProducts().map(p => [String(p.sku), p]));
    let added = 0, updated = 0;
    rows.forEach((r, idx) => {
      const sku = String(r['ITEMS Code'] || r['sku'] || `ITEM-${idx + 1}`).trim();
      const name = String(r['ITEMS Desc'] || r['name'] || r['Item Descr'] || '').trim();
      if (!name) return;
      const pack = parseInt(String(r['PACKING UO'] || r['units_per_carton'] || '1').replace(/[^0-9]/g, ''), 10) || 1;
      let ctn = parseFloat(r['Price By S'] || r['carton_price']) || 0;
      let pc = parseFloat(r['PRICE/PC'] || r['piece_price']) || 0;
      if (!pc && ctn) pc = ctn / pack;
      if (!ctn && pc) ctn = pc * pack;
      const item = {
        sku, division: String(r['Division'] || ''), name, nameEn: String(r['Item Descr'] || ''),
        category: String(r['Brand Desc'] || r['category'] || 'عام'),
        pieceBarcode: String(r['BARCODE/ P'] || r['piece_barcode'] || '').trim(),
        cartonBarcode: String(r['BARCODE/ C'] || r['carton_barcode'] || '').trim(),
        unitsPerCarton: pack, piecePrice: Number(pc.toFixed(2)), cartonPrice: Number(ctn.toFixed(2))
      };
      if (map.has(sku)) updated++; else added++;
      map.set(sku, item);
    });
    const list = Array.from(map.values());
    DB.saveProducts(list);
    document.getElementById('upProductsStatus').textContent = `✓ ${list.length} items (+${added} new, ${updated} updated)`;
    renderAll();
    showToast(`Products updated: ${list.length}`);
    e.target.value = '';
  });

  // Upload Monthly Route Plan Excel (multi-sheet, smart merge per repCode + instant Supabase sync!)
  document.getElementById('btnUpRoutes').addEventListener('click', () => document.getElementById('upRoutesFile').click());
  document.getElementById('upRoutesFile').addEventListener('change', async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    const statusEl = document.getElementById('upRoutesStatus');
    if (typeof XLSX === 'undefined') {
      if (statusEl) statusEl.textContent = '❌ تعذر تحميل مكتبة Excel — تأكد من الاتصال بالإنترنت وحدّث الصفحة';
      showToast('❌ مكتبة Excel غير محمّلة — حدّث الصفحة (F5)');
      e.target.value = '';
      return;
    }

    if (statusEl) statusEl.textContent = '⏳ جاري قراءة الملف ومزامنة خط السير مع السحابة...';
    showToast('⏳ جاري قراءة ملف خط السير الشهري...');

    try {
      const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
      const existingRoute = DB.getRoutes() || { reps: [], customers: [] };
      const existingPins = DB.getCustomerPins();
      const prevCoordMap = {};
      (existingRoute.customers || []).forEach(c => {
        if (c.lat && c.lng) prevCoordMap[String(c.code)] = { lat: c.lat, lng: c.lng };
      });
      Object.entries(existingPins).forEach(([k, v]) => {
        if (v && v.lat && v.lng) prevCoordMap[String(k)] = { lat: Number(v.lat), lng: Number(v.lng) };
      });

      const parseExcelDateHeader = (h) => {
        if (h === null || h === undefined || h === '') return null;
        if (h instanceof Date && !isNaN(h.getTime())) return h.toISOString().slice(0, 10);
        const num = Number(h);
        if (!isNaN(num) && num > 35000 && num < 65000) {
          const dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(num) * 86400000);
          return dt.toISOString().slice(0, 10);
        }
        const s = String(h).trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
        const mDMY = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
        if (mDMY) {
          const d1 = parseInt(mDMY[1], 10), d2 = parseInt(mDMY[2], 10), yr = parseInt(mDMY[3], 10);
          const mo = d2 <= 12 ? d2 : d1;
          const dy = d2 <= 12 ? d1 : d2;
          return `${yr}-${String(mo).padStart(2, '0')}-${String(dy).padStart(2, '0')}`;
        }
        return null;
      };

      const uploadedRepsMap = new Map();
      const uploadedCustomers = [];
      const uploadedRepCodes = new Set();

      wb.SheetNames.forEach(sName => {
        const sheet = wb.Sheets[sName];
        const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
        if (matrix.length < 2) return;
        let hIdx = matrix.findIndex(r => r.some(c => /Customer Code|رقم المندوب|رقم العميل/i.test(String(c))));
        if (hIdx < 0) return;
        const header = matrix[hIdx];
        let colLat = -1, colLng = -1, colDay = 6, colWeek = 7;
        const dateCols = {};
        header.forEach((h, ci) => {
          const hs = String(h || '').trim().toLowerCase();
          if (/^lat|latitude|خط العرض/.test(hs)) colLat = ci;
          else if (/^lng|^lon|longitude|خط الطول/.test(hs)) colLng = ci;
          else if (/الرمز/.test(hs)) colDay = ci;
          else if (/الأسبوع|الاسبوع/.test(hs)) colWeek = ci;
          else if (ci >= 4) {
            const iso = parseExcelDateHeader(h);
            if (iso) dateCols[ci] = iso;
          }
        });
        let repName = (matrix[1] && matrix[1][0] && !/Customer Code|رقم العميل/i.test(String(matrix[1][0]))) ? String(matrix[1][0]).trim() : sName;
        for (let ri = hIdx + 1; ri < matrix.length; ri++) {
          const row = matrix[ri];
          const code = String(row[0] || '').trim();
          const name = String(row[1] || '').trim();
          if (!code || !name || /Customer Code|رقم العميل/i.test(code)) continue;
          const rCode = String(row[2] || sName).trim();
          if (repName === sName && row[3]) repName = String(row[3]).trim();
          let lat = colLat >= 0 ? parseFloat(row[colLat]) : NaN;
          let lng = colLng >= 0 ? parseFloat(row[colLng]) : NaN;
          if ((isNaN(lat) || lat === 0 || isNaN(lng) || lng === 0) && prevCoordMap[code]) {
            lat = prevCoordMap[code].lat;
            lng = prevCoordMap[code].lng;
          }
          const dates = [];
          Object.entries(dateCols).forEach(([ci, iso]) => {
            const cellVal = String(row[ci] ?? '').trim();
            if (cellVal === '1' || cellVal.toLowerCase() === 'x' || cellVal === '✓' || cellVal === '✔') dates.push(iso);
          });
          if (dates.length > 0) {
            uploadedRepCodes.add(rCode);
            uploadedCustomers.push({
              repCode: rCode, code, name,
              street: String(row[4] || '').trim(),
              district: String(row[5] || '').trim(),
              lat: !isNaN(lat) && lat !== 0 ? Number(lat.toFixed(6)) : null,
              lng: !isNaN(lng) && lng !== 0 ? Number(lng.toFixed(6)) : null,
              dayAr: String(row[colDay] || '').trim(),
              week: String(row[colWeek] || '').trim(),
              dates
            });
            const prevR = uploadedRepsMap.get(rCode) || { code: rCode, name: String(row[3] || repName || rCode).trim(), customerCount: 0 };
            prevR.customerCount++;
            uploadedRepsMap.set(rCode, prevR);
          }
        }
      });

      if (uploadedCustomers.length === 0) {
        if (statusEl) statusEl.textContent = '⚠️ لم يتم العثور على زيارات (تأكد أن الملف يحتوي على أعمدة التواريخ وعلامة 1)';
        showToast('⚠️ لم يُعثر على بيانات خط سير صالحة داخل الملف');
        e.target.value = '';
        return;
      }

      // Supervisor-safe merge: replace ONLY the repCodes present in this Excel, keeping all other reps untouched!
      const keptCustomers = (existingRoute.customers || []).filter(c => !uploadedRepCodes.has(String(c.repCode)));
      const mergedCustomers = [...keptCustomers, ...uploadedCustomers];
      const keptReps = (existingRoute.reps || []).filter(r => !uploadedRepCodes.has(String(r.code)));
      const mergedReps = [...keptReps, ...Array.from(uploadedRepsMap.values())];

      DB.saveRoutes({ updatedAt: new Date().toISOString(), reps: mergedReps, customers: mergedCustomers });

      // Push uploaded customers & route_schedule directly to Supabase so ALL reps & supervisors get it immediately!
      let cloudSynced = false;
      const cfg = DB.getCloudConfig();
      if (navigator.onLine && cfg.url && cfg.key) {
        const base = cfg.url.replace(/\/+$/, '');
        const headers = {
          apikey: cfg.key,
          'Content-Type': 'application/json',
          Prefer: 'resolution=merge-duplicates,return=minimal'
        };
        if (String(cfg.key).startsWith('eyJ')) headers.Authorization = `Bearer ${cfg.key}`;

        // 1) Upsert customers (deduplicated by customer_code)
        const custByCode = new Map();
        uploadedCustomers.forEach(c => {
          custByCode.set(String(c.code), {
            customer_code: String(c.code),
            name_ar: c.name,
            rep_code: String(c.repCode),
            street: c.street || '',
            district: c.district || '',
            lat: c.lat || null,
            lng: c.lng || null
          });
        });
        const custArr = Array.from(custByCode.values());
        for (let i = 0; i < custArr.length; i += 200) {
          await fetch(`${base}/rest/v1/customers?on_conflict=customer_code`, {
            method: 'POST', headers, body: JSON.stringify(custArr.slice(i, i + 200))
          });
        }

        // 2) Replace route_schedule rows for ONLY the uploaded repCodes
        for (const rc of uploadedRepCodes) {
          await fetch(`${base}/rest/v1/route_schedule?rep_code=eq.${encodeURIComponent(rc)}`, {
            method: 'DELETE', headers
          });
        }

        const schedRows = [];
        const seenSched = new Set();
        uploadedCustomers.forEach(c => {
          (c.dates || []).forEach(d => {
            const k = `${c.repCode}|${c.code}|${d}`;
            if (!seenSched.has(k)) {
              seenSched.add(k);
              schedRows.push({ rep_code: String(c.repCode), customer_code: String(c.code), visit_date: d, week_num: c.week || '' });
            }
          });
        });
        for (let i = 0; i < schedRows.length; i += 300) {
          await fetch(`${base}/rest/v1/route_schedule?on_conflict=rep_code,customer_code,visit_date`, {
            method: 'POST', headers, body: JSON.stringify(schedRows.slice(i, i + 300))
          });
        }
        cloudSynced = true;
      }

      const totalDatesCount = uploadedCustomers.reduce((s, c) => s + (c.dates?.length || 0), 0);
      const msg = `✅ تم رفع وتحديث خط السير بنجاح (${uploadedRepCodes.size} مندوب • ${uploadedCustomers.length} عميل • ${totalDatesCount} زيارة)${cloudSynced ? ' ومزامنته مع السحابة ☁️' : ' محلياً'}`;
      if (statusEl) {
        statusEl.textContent = msg;
        statusEl.style.color = '#0E9F6E';
        statusEl.style.fontWeight = '700';
      }
      initFilters();
      renderAll();
      showToast(msg);
    } catch (err) {
      if (statusEl) statusEl.textContent = `❌ خطأ أثناء قراءة الملف: ${err.message}`;
      showToast(`❌ خطأ في ملف خط السير: ${err.message}`);
    }
    e.target.value = '';
  });

  // Upload Customer Items &/or Customer GPS Locations (بيانات العملاء المواقع.xlsx)
  document.getElementById('btnUpCustItems').addEventListener('click', () => document.getElementById('upCustItemsFile').click());
  document.getElementById('upCustItemsFile').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f || typeof XLSX === 'undefined') return;
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
    const todayMs = Date.now();
    const list = [];
    let coordsUpdated = 0;
    const routeObj = DB.getRoutes();
    const coordMap = {};

    rows.forEach(r => {
      const customerCode = String(r['Customer Code'] || r['customer_code'] || r['رقم العميل'] || '').trim();
      if (!customerCode) return;

      const lat = parseFloat(r['LATITUDE'] || r['Latitude'] || r['Lat'] || r['lat'] || '');
      const lng = parseFloat(r['LONGITUDE'] || r['Longitude'] || r['Lng'] || r['lng'] || '');
      if (!isNaN(lat) && !isNaN(lng) && lat !== 0 && lng !== 0) {
        DB.setCustomerPin(customerCode, Number(lat.toFixed(6)), Number(lng.toFixed(6)));
        coordMap[customerCode] = { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
        coordsUpdated++;
      }

      const sku = String(r['ITEMS Code'] || r['sku'] || r['رقم الصنف'] || '').trim();
      const itemName = String(r['Item Name'] || r['ITEMS Desc'] || r['اسم الصنف'] || '').trim();
      if (itemName) {
        let lastDate = String(r['Last Purchase Date'] || r['last_purchase_date'] || r['آخر تاريخ شراء'] || '').trim();
        if (/^\d{5}$/.test(lastDate)) {
          lastDate = new Date(Date.UTC(1899, 11, 30) + Number(lastDate) * 86400000).toISOString().slice(0, 10);
        }
        let stopped = parseInt(r['Stopped Days'] || r['stopped_days'] || r['مدة التوقف'] || '', 10);
        if (isNaN(stopped) && lastDate) {
          const dt = new Date(lastDate);
          stopped = isNaN(dt.getTime()) ? 0 : Math.max(0, Math.floor((todayMs - dt.getTime()) / 86400000));
        }
        list.push({ customerCode, repCode: String(r['Rep Code'] || r['Salesman'] || ''), sku, itemName, lastPurchaseDate: lastDate, stoppedDays: stopped || 0 });
      }
    });

    if (coordsUpdated > 0 && routeObj && Array.isArray(routeObj.customers)) {
      routeObj.customers.forEach(c => {
        if (coordMap[String(c.code)]) {
          c.lat = coordMap[String(c.code)].lat;
          c.lng = coordMap[String(c.code)].lng;
        }
      });
      DB.saveRoutes(routeObj);
    }
    if (list.length > 0) DB.saveCustomerItems(list);

    document.getElementById('upCustItemsStatus').textContent = `✓ GPS: ${coordsUpdated} | Items: ${list.length}`;
    showToast(`✓ GPS updated: ${coordsUpdated} | Items: ${list.length}`);
    e.target.value = '';
  });

  document.getElementById('btnDlCustItemsTpl').addEventListener('click', () => {
    const csv = '\uFEFFCustomer Code,Customer Name,Rep Code,ITEMS Code,Item Name,Last Purchase Date,Stopped Days,Lat,Lng\n1310004335,مؤسسة اسواق المخازن الرائدة,1749,11000822,مايونيز سكويز فرشلي 8اونز,2026-10-15,65,24.7136,46.6753\n';
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
    a.download = 'Bclass_Customer_Items_Template.csv';
    a.click();
  });

  // ==================== FILTERS & REPORTS ====================
  function initFilters() {
    const reps = getVisibleReps();
    const opts = `<option value="ALL">${I18N.t('admin_all_reps')}</option>` +
      reps.map(r => `<option value="${r.repCode}">${r.repCode} — ${r.fullName}</option>`).join('');
    ['fltVisitRep', 'fltMonthlyRep', 'fltShelfRep', 'fltPhotoRep'].forEach(id => {
      const el = document.getElementById(id);
      if (!el) return;
      const prev = el.value || 'ALL';
      el.innerHTML = opts;
      el.value = prev;
      el.onchange = renderAll;
    });
    const dtInput = document.getElementById('fltVisitDate');
    if (dtInput && !dtInput.value) dtInput.value = getLocalTodayISO();
    if (dtInput) {
      dtInput.onchange = () => {
        dtInput.dataset.userPicked = '1';
        renderScheduledTodayTable();
      };
    }
    document.getElementById('fltVisitType').onchange = renderScheduledTodayTable;

    const exDtInput = document.getElementById('fltExtraReqDate');
    if (exDtInput && !exDtInput.value) exDtInput.value = getLocalTodayISO();
    if (exDtInput) exDtInput.onchange = renderExtraRequestsTable;
    const btnExToday = document.getElementById('btnExtraReqToday');
    if (btnExToday) {
      btnExToday.onclick = () => {
        if (exDtInput) exDtInput.value = getLocalTodayISO();
        renderExtraRequestsTable();
      };
    }

    const todayIso = getLocalTodayISO();
    const firstOfMonth = `${todayIso.slice(0, 7)}-01`;
    const covFromEl = document.getElementById('fltCovFrom');
    const covToEl = document.getElementById('fltCovTo');
    if (covFromEl && !covFromEl.value) covFromEl.value = firstOfMonth;
    if (covToEl && !covToEl.value) covToEl.value = todayIso;
    if (covFromEl) covFromEl.onchange = renderMonthlyCoverageTable;
    if (covToEl) covToEl.onchange = renderMonthlyCoverageTable;
    const mStatus = document.getElementById('fltMonthlyStatus');
    if (mStatus) mStatus.onchange = renderMonthlyCoverageTable;
    document.getElementById('fltPhotoCat').onchange = renderPhotosGrid;
  }

  function getMonthlyCoverageRows() {
    const todayIso = getLocalTodayISO();
    const fromDate = document.getElementById('fltCovFrom')?.value || `${todayIso.slice(0, 7)}-01`;
    const toDate = document.getElementById('fltCovTo')?.value || todayIso;
    const monthStr = `${fromDate} ← ${toDate}`;
    const repFilter = document.getElementById('fltMonthlyRep')?.value || 'ALL';
    const statusFilter = document.getElementById('fltMonthlyStatus')?.value || 'ALL';
    const repCodes = getVisibleRepCodeSet();
    const repNameMap = {};
    DB.getUsers().forEach(u => { if (u.repCode) repNameMap[String(u.repCode)] = u.fullName; });

    const inRange = (d) => {
      const ds = String(d || '').slice(0, 10);
      return ds >= fromDate && ds <= toDate;
    };

    const routeCustomers = (DB.getRoutes().customers || []).filter(c =>
      repCodes.has(String(c.repCode)) &&
      (repFilter === 'ALL' || String(c.repCode) === String(repFilter))
    );

    const monthVisits = DB.getVisits().filter(v =>
      inRange(v.visitDate) &&
      repCodes.has(String(v.repCode)) &&
      (repFilter === 'ALL' || String(v.repCode) === String(repFilter))
    );

    const visitsByCust = new Map();
    monthVisits.forEach(v => {
      const k = `${v.repCode}_${v.customerCode}`;
      if (!visitsByCust.has(k)) visitsByCust.set(k, []);
      visitsByCust.get(k).push(v);
    });

    const custMap = new Map();
    routeCustomers.forEach(c => {
      const k = `${c.repCode}_${c.code}`;
      const rangeDates = Array.isArray(c.dates) ? c.dates.filter(d => inRange(d)) : [];
      const schedInMonth = rangeDates.length;
      const pastDates = rangeDates.filter(d => String(d) < LIVE_START_DATE);
      if (schedInMonth === 0 && !visitsByCust.has(k)) return;
      if (!custMap.has(k)) {
        custMap.set(k, {
          repCode: String(c.repCode),
          repName: repNameMap[String(c.repCode)] || String(c.repCode),
          customerCode: String(c.code),
          customerName: c.name,
          schedInMonth,
          pastDates: [...pastDates]
        });
      } else {
        custMap.get(k).schedInMonth += schedInMonth;
        custMap.get(k).pastDates.push(...pastDates);
      }
    });

    // Also include any extra-visited customer in this month not in routeCustomers
    monthVisits.forEach(v => {
      const k = `${v.repCode}_${v.customerCode}`;
      if (!custMap.has(k)) {
        custMap.set(k, {
          repCode: String(v.repCode),
          repName: v.repName || repNameMap[String(v.repCode)] || String(v.repCode),
          customerCode: String(v.customerCode),
          customerName: v.customerName,
          schedInMonth: 0,
          pastDates: []
        });
      }
    });

    const allRows = Array.from(custMap.values()).map(item => {
      const vList = visitsByCust.get(`${item.repCode}_${item.customerCode}`) || [];
      const realDatesSet = new Set(vList.map(v => String(v.visitDate || '')));
      // Count pre-launch past dates (before LIVE_START_DATE) as visited without double-counting real logged dates
      const extraPastDates = Array.from(new Set(item.pastDates || [])).filter(d => !realDatesSet.has(d));
      const totalVisitCount = vList.length + extraPastDates.length;

      const sortedReal = vList.slice().sort((a, b) => new Date(b.arrivalTime || b.visitDate || 0) - new Date(a.arrivalTime || a.visitDate || 0));
      const latestReal = sortedReal[0] || null;
      const latestPastDate = extraPastDates.slice().sort().reverse()[0] || '';
      let lastVisitDate = latestReal ? (latestReal.visitDate || '') : '';
      let lastVisitTime = latestReal?.arrivalTime ? new Date(latestReal.arrivalTime).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '';
      if (latestPastDate && (!lastVisitDate || latestPastDate > lastVisitDate)) {
        lastVisitDate = latestPastDate;
        lastVisitTime = '';
      }
      return {
        ...item,
        visitCount: totalVisitCount,
        lastVisitDate,
        lastVisitTime
      };
    }).sort((a, b) => b.visitCount - a.visitCount || a.customerName.localeCompare(b.customerName));

    const filtered = allRows.filter(r => {
      if (statusFilter === 'visited') return r.visitCount > 0;
      if (statusFilter === 'unvisited') return r.visitCount === 0;
      return true;
    });

    return { monthStr, allRows, filtered };
  }

  function renderMonthlyCoverageTable() {
    const tbody = document.getElementById('adminMonthlyCovBody');
    if (!tbody) return;
    const { monthStr, allRows, filtered } = getMonthlyCoverageRows();

    const totalCust = allRows.length;
    const visitedCust = allRows.filter(r => r.visitCount > 0).length;
    const unvisitedCust = totalCust - visitedCust;
    const totalVisitsSum = allRows.reduce((acc, r) => acc + r.visitCount, 0);
    const pct = totalCust > 0 ? Math.round((visitedCust / totalCust) * 100) : 0;

    const bTotal = document.getElementById('mcBadgeTotal');
    const bVis = document.getElementById('mcBadgeVisited');
    const bUnvis = document.getElementById('mcBadgeUnvisited');
    const pill = document.getElementById('monthlyCovPill');
    if (bTotal) bTotal.textContent = `العملاء: ${totalCust}`;
    if (bVis) bVis.textContent = `✅ تمت زيارتهم: ${visitedCust} (${totalVisitsSum} زيارة)`;
    if (bUnvis) bUnvis.textContent = `❌ لم يُزاروا: ${unvisitedCust}`;
    if (pill) {
      pill.textContent = `التغطية: ${pct}%`;
      pill.className = `pill ${totalCust === 0 ? 'blue' : (pct >= 80 ? 'green' : (pct >= 40 ? 'yellow' : 'red'))}`;
    }
    const sub = document.getElementById('monthlyCovSub');
    if (sub) sub.textContent = `مخطط أعمدة التغطية لشهر ${monthStr} (من بداية الشهر حتى الآن)`;

    // Render Vertical Bar Chart per Rep
    const chartEl = document.getElementById('monthlyCovBarChart');
    if (chartEl) {
      const byRep = new Map();
      allRows.forEach(r => {
        if (!byRep.has(r.repCode)) {
          byRep.set(r.repCode, { repCode: r.repCode, repName: r.repName, visited: 0, unvisited: 0, visitsSum: 0 });
        }
        const st = byRep.get(r.repCode);
        if (r.visitCount > 0) { st.visited++; st.visitsSum += r.visitCount; }
        else st.unvisited++;
      });
      const repStats = Array.from(byRep.values());
      const maxVal = Math.max(1, ...repStats.map(s => Math.max(s.visited, s.unvisited)));

      if (repStats.length === 0) {
        chartEl.innerHTML = `<div class="muted" style="width:100%;text-align:center;padding:30px 0;">لا توجد بيانات للرسم البياني في هذا الشهر</div>`;
      } else {
        chartEl.innerHTML = repStats.map(s => {
          const hVis = Math.max(5, Math.round((s.visited / maxVal) * 66));
          const hUnv = Math.max(5, Math.round((s.unvisited / maxVal) * 66));
          const tot = s.visited + s.unvisited;
          const rPct = tot > 0 ? Math.round((s.visited / tot) * 100) : 0;
          return `
            <div class="bar-group" title="${s.repName}: تمت زيارة ${s.visited} عميل (${s.visitsSum} زيارة) | لم يُزر ${s.unvisited}">
              <div class="bar-pair">
                <div class="bar-col-wrap">
                  <span class="bar-val" style="color:var(--ms-ok);">${s.visited}</span>
                  <div class="bar-col green" style="height:${hVis}px;"></div>
                </div>
                <div class="bar-col-wrap">
                  <span class="bar-val" style="color:var(--ms-bad);">${s.unvisited}</span>
                  <div class="bar-col red" style="height:${hUnv}px;"></div>
                </div>
              </div>
              <div class="bar-label">${s.repName}</div>
              <div class="bar-sub">${rPct}% • ${s.visitsSum} زيارة</div>
            </div>
          `;
        }).join('');
      }
    }

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:16px;">لا توجد بيانات مطابقة للفلاتر المختارة</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered.map((r, idx) => {
      const isVis = r.visitCount > 0;
      return `
        <tr style="background:${isVis ? '#f0fdf4' : '#ffffff'};">
          <td>${idx + 1}</td>
          <td>${r.repName} <span class="mono muted">(${r.repCode})</span></td>
          <td class="mono">${r.customerCode}</td>
          <td><strong>${r.customerName}</strong></td>
          <td>${r.schedInMonth}</td>
          <td><span class="pill ${isVis ? 'green' : 'red'}"><strong>${r.visitCount}</strong> ${r.visitCount === 1 ? 'زيارة' : 'زيارات'}</span></td>
          <td class="mono">${r.lastVisitDate ? `${r.lastVisitDate}${r.lastVisitTime ? ' • ' + r.lastVisitTime : ''}` : '—'}</td>
          <td>${isVis ? '<span class="pill green">✅ تمت الزيارة</span>' : '<span class="pill red">❌ لم يُزر بعد</span>'}</td>
        </tr>
      `;
    }).join('');
  }

  document.getElementById('btnExportMonthlyCov')?.addEventListener('click', () => {
    const { monthStr, filtered } = getMonthlyCoverageRows();
    const rows = filtered.map(r => ({
      'الشهر': monthStr,
      'رقم المندوب': r.repCode,
      'المندوب': r.repName,
      'رقم العميل': r.customerCode,
      'اسم العميل': r.customerName,
      'المجدول بالشهر': r.schedInMonth,
      'عدد الزيارات المنفذة': r.visitCount,
      'تاريخ آخر زيارة': r.lastVisitDate || '',
      'الحالة الشهرية': r.visitCount > 0 ? 'تمت الزيارة' : 'لم يُزر بعد',
      'التوقيع': 'By Osama Al-Safaani'
    }));
    exportSheet(rows, 'MonthlyCoverage', `RoutePlan_Monthly_Coverage_${monthStr}.xlsx`);
  });

  function renderVisitsTable() {
    renderScheduledTodayTable();
  }

  function getFilteredShelfChecks() {
    const rep = document.getElementById('fltShelfRep').value;
    const repCodes = getVisibleRepCodeSet();
    return DB.getShelfChecks().filter(c =>
      (isSuperAdmin() || repCodes.has(String(c.repCode))) &&
      (rep === 'ALL' || String(c.repCode) === String(rep))
    );
  }

  function renderShelfTable() {
    const list = getFilteredShelfChecks();
    const tbody = document.getElementById('adminShelfBody');
    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="10" style="text-align:center;color:var(--muted);padding:16px;">${I18N.t('no_shelf_yet')}</td></tr>`;
      return;
    }
    const b = DB.getBranding();
    const mMin = b.marginMin || 15;
    const mMax = b.marginMax || 20;
    tbody.innerHTML = list.map(c => {
      const cls = c.marginPct > mMax ? 'red' : (c.marginPct >= mMin ? 'yellow' : 'green');
      return `
        <tr>
          <td class="mono">${new Date(c.createdAt).toLocaleString()}</td>
          <td>${c.repName}</td>
          <td>${c.customerName}</td>
          <td><strong>${c.itemName}</strong></td>
          <td>${c.unitsPerCarton}</td>
          <td>${c.ourPriceVat}</td>
          <td><strong>${c.shelfPrice}</strong></td>
          <td class="mono">${c.suggestedMin15} – ${c.suggestedMax22}</td>
          <td><span class="pill ${cls}">${Number(c.marginPct).toFixed(1)}%</span></td>
          <td>${c.photoDataUrl ? `<a href="${c.photoDataUrl}" target="_blank">🖼️</a>` : '—'}</td>
        </tr>
      `;
    }).join('');
  }

  function renderPhotosGrid() {
    const rep = document.getElementById('fltPhotoRep').value;
    const cat = document.getElementById('fltPhotoCat').value;
    const repCodes = getVisibleRepCodeSet();
    const list = DB.getPhotos().filter(p =>
      (isSuperAdmin() || repCodes.has(String(p.repCode))) &&
      (rep === 'ALL' || String(p.repCode) === String(rep)) &&
      (cat === 'ALL' || p.category === cat)
    );
    const grid = document.getElementById('adminPhotosGrid');
    if (list.length === 0) {
      grid.innerHTML = `<div class="muted" style="padding:14px;">${I18N.t('no_photos_yet')}</div>`;
      return;
    }
    grid.innerHTML = list.map(p => `
      <div class="photo-card">
        ${p.photoDataUrl ? `<img src="${p.photoDataUrl}" alt="Field photo" />` : ''}
        <div class="photo-card-body">
          <div style="display:flex;justify-content:space-between;margin-bottom:4px;">
            <span class="pill blue">${p.category}</span>
            <span class="muted">${new Date(p.capturedAt).toLocaleDateString()}</span>
          </div>
          <strong>${p.customerName}</strong>
          <div class="muted">${p.repName} (${p.repCode})</div>
          ${p.note ? `<p style="margin-top:6px;">${p.note}</p>` : ''}
        </div>
      </div>
    `).join('');
  }

  // ==================== UNIVERSAL ACCORDION TOGGLES (CLEAN UNCLUTTERED DASHBOARD) ====================
  document.querySelectorAll('[data-acc-toggle]').forEach(header => {
    header.addEventListener('click', (e) => {
      if (e.target.closest('button, input, select, a')) return;
      const targetId = header.getAttribute('data-acc-toggle');
      const body = document.getElementById(targetId);
      if (!body) return;
      const isHidden = body.classList.toggle('hidden');
      const chev = header.querySelector('.acc-chev');
      if (chev) chev.textContent = isHidden ? '▼' : '▲';
    });
  });

  // ==================== EXCEL EXPORT (LANGUAGE-AWARE AR / EN) ====================
  function exportSheet(rows, sheetName, filename) {
    if (typeof XLSX !== 'undefined') {
      const ws = XLSX.utils.json_to_sheet(rows);
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, sheetName);
      XLSX.writeFile(wb, filename);
    } else {
      showToast('Excel library requires internet connection');
    }
  }

  function exportMultiSheet(sheets, filename) {
    if (typeof XLSX === 'undefined') {
      showToast('مكتبة Excel تتطلب اتصالاً بالإنترنت');
      return;
    }
    const wb = XLSX.utils.book_new();
    sheets.forEach(({ name, rows }) => {
      const safeRows = (rows && rows.length > 0) ? rows : [{ 'ملاحظة': 'لا توجد بيانات' }];
      const ws = XLSX.utils.json_to_sheet(safeRows);
      XLSX.utils.book_append_sheet(wb, ws, name.slice(0, 31));
    });
    XLSX.writeFile(wb, filename);
  }

  function formatDurationLabel(m) {
    const totalM = Math.max(0, Math.round(Number(m) || 0));
    if (totalM === 0) return '—';
    if (totalM >= 60) {
      const hrs = Math.floor(totalM / 60);
      const remM = totalM % 60;
      return remM > 0 ? `${hrs} ساعة و ${remM} دقيقة` : `${hrs} ساعة`;
    }
    return `${totalM} دقيقة`;
  }

  async function pullFreshBeforeExport() {
    if (navigator.onLine && DB.isCloudReady()) {
      showToast('جاري سحب أحدث بيانات من السحابة...');
      await DB.pullAllFromCloud();
      renderAll();
    }
  }

  // 1) Download current live Route Plan (2 sheets: Customers+GPS & Full Schedule Dates)
  document.getElementById('btnDlCloudRoute')?.addEventListener('click', async () => {
    await pullFreshBeforeExport();
    const repCodes = getVisibleRepCodeSet();
    const repNameMap = {};
    DB.getUsers().forEach(u => { if (u.repCode) repNameMap[String(u.repCode)] = u.fullName; });
    const pins = DB.getCustomerPins();
    const custs = (DB.getRoutes().customers || []).filter(c => isSuperAdmin() || repCodes.has(String(c.repCode)));
    if (custs.length === 0) { showToast('لا يوجد خط سير متاح حالياً للتنزيل'); return; }

    const todayIso = getLocalTodayISO();
    const custRows = custs.map(c => {
      const pin = pins[String(c.code)];
      const isCleared = Boolean(pin && (pin.cleared || (Number(pin.lat) === 0 && Number(pin.lng) === 0)));
      const lat = isCleared ? '' : (pin?.lat || c.lat || '');
      const lng = isCleared ? '' : (pin?.lng || c.lng || '');
      const pinStatus = isCleared ? 'بانتظار تعيين من المندوب' : ((lat && lng) ? 'محدد (GPS)' : 'غير محدد');
      return {
        'رقم المندوب': c.repCode,
        'اسم المندوب': repNameMap[String(c.repCode)] || String(c.repCode),
        'رقم العميل': c.code,
        'اسم العميل': c.name,
        'الحي': c.district || '',
        'الشارع': c.street || '',
        'خط العرض (Lat)': lat,
        'خط الطول (Lng)': lng,
        'حالة الموقع': pinStatus,
        'عدد الزيارات المجدولة': Array.isArray(c.dates) ? c.dates.length : 0,
        'أيام الزيارة': Array.isArray(c.dates) ? c.dates.slice().sort().join(', ') : '',
        'التوقيع': 'By Osama Al-Safaani'
      };
    });

    const schedRows = [];
    custs.forEach(c => {
      (Array.isArray(c.dates) ? c.dates : []).forEach(dt => {
        schedRows.push({
          'التاريخ': dt,
          'رقم المندوب': c.repCode,
          'اسم المندوب': repNameMap[String(c.repCode)] || String(c.repCode),
          'رقم العميل': c.code,
          'اسم العميل': c.name
        });
      });
    });
    schedRows.sort((a, b) => a['التاريخ'].localeCompare(b['التاريخ']) || String(a['رقم المندوب']).localeCompare(String(b['رقم المندوب'])));

    exportMultiSheet([
      { name: 'العملاء والمواقع', rows: custRows },
      { name: 'جدول خط السير', rows: schedRows }
    ], `RoutePlan_Cloud_Route_${todayIso}.xlsx`);
    showToast(`✅ تم تحميل خط السير (${custRows.length} عميل | ${schedRows.length} موعد)`);
  });

  // 2) Download ALL visits recorded in the cloud
  document.getElementById('btnDlAllVisits')?.addEventListener('click', async () => {
    await pullFreshBeforeExport();
    const repCodes = getVisibleRepCodeSet();
    const visits = DB.getVisits()
      .filter(v => isSuperAdmin() || repCodes.has(String(v.repCode)))
      .slice()
      .sort((a, b) => String(b.visitDate || '').localeCompare(String(a.visitDate || '')));
    const rows = visits.map(v => ({
      'التاريخ': v.visitDate || '',
      'رقم المندوب': v.repCode || '',
      'اسم المندوب': v.repName || '',
      'رقم العميل': v.customerCode || '',
      'اسم العميل': v.customerName || '',
      'النوع': v.visitType === 'extra' ? 'إضافية' : 'مجدولة',
      'وقت الدخول': v.arrivalTime ? new Date(v.arrivalTime).toLocaleTimeString() : '',
      'وقت الخروج': v.departureTime ? new Date(v.departureTime).toLocaleTimeString() : '',
      'إجمالي المدة': v.departureTime ? formatDurationLabel(v.durationMinutes || 1) : (v.durationMinutes > 0 ? formatDurationLabel(v.durationMinutes) : 'جارية'),
      'المدة (دقيقة)': v.durationMinutes || 0,
      'خط العرض': v.lat || '',
      'خط الطول': v.lng || '',
      'التوقيع': 'By Osama Al-Safaani'
    }));
    exportSheet(rows, 'AllVisits', `RoutePlan_All_Visits_${getLocalTodayISO()}.xlsx`);
    showToast(`✅ تم تحميل تقرير الزيارات الشامل (${rows.length} زيارة)`);
  });

  // 3) Download Coverage Report from cloud
  document.getElementById('btnDlCoverageCloud')?.addEventListener('click', async () => {
    await pullFreshBeforeExport();
    const { monthStr, filtered } = getMonthlyCoverageRows();
    const rows = filtered.map(r => ({
      'الفترة': monthStr,
      'رقم المندوب': r.repCode,
      'المندوب': r.repName,
      'رقم العميل': r.customerCode,
      'اسم العميل': r.customerName,
      'المجدول بالفترة': r.schedInMonth,
      'عدد الزيارات المنفذة': r.visitCount,
      'تاريخ آخر زيارة': r.lastVisitDate || '',
      'الحالة': r.visitCount > 0 ? 'تمت الزيارة' : 'لم يُزر بعد',
      'التوقيع': 'By Osama Al-Safaani'
    }));
    exportSheet(rows, 'Coverage', `RoutePlan_Coverage_${getLocalTodayISO()}.xlsx`);
    showToast(`✅ تم تحميل تقرير التغطية (${rows.length} عميل)`);
  });

  // 4) Download Extra Visit Requests log from cloud
  document.getElementById('btnDlExtraReqsCloud')?.addEventListener('click', async () => {
    await pullFreshBeforeExport();
    const allVisits = DB.getVisits();
    const reqs = getScopedExtraRequests().slice().sort((a, b) => String(b.visitDate || '').localeCompare(String(a.visitDate || '')));
    const rows = reqs.map(r => {
      const isAfter = String(r.reason || '').includes('[AFTER_ROUTE]');
      const cleanReason = String(r.reason || '').replace(/\[AFTER_ROUTE\]/g, '').trim();
      const hasVis = allVisits.some(v => String(v.repCode) === String(r.repCode) && String(v.customerCode) === String(r.customerCode) && v.visitDate === r.visitDate);
      const exp = DB.getExtraExpiryInfo(r, hasVis);
      const statusTxt = r.status === 'approved'
        ? (exp.expired ? 'منتهية (6 ساعات بدون زيارة)' : (hasVis ? 'تمت الزيارة' : (isAfter ? 'موافقة بعد خط السير' : 'موافقة فورية')))
        : (r.status === 'rejected' ? 'مرفوض' : 'بانتظار الموافقة');
      return {
        'التاريخ': r.visitDate || '',
        'رقم المندوب': r.repCode || '',
        'اسم المندوب': r.repName || '',
        'رقم العميل': r.customerCode || '',
        'اسم العميل': r.customerName || '',
        'السبب': cleanReason,
        'القرار والحالة': statusTxt,
        'وقت الطلب': r.createdAt ? new Date(r.createdAt).toLocaleString() : '',
        'وقت القرار': r.reviewedAt ? new Date(r.reviewedAt).toLocaleString() : '',
        'التوقيع': 'By Osama Al-Safaani'
      };
    });
    exportSheet(rows, 'ExtraRequests', `RoutePlan_Extra_Visits_${getLocalTodayISO()}.xlsx`);
    showToast(`✅ تم تحميل سجل الزيارات الإضافية (${rows.length} طلب)`);
  });

  document.getElementById('btnSendDailyEmailNow').addEventListener('click', async () => {
    const cfg = DB.getCloudConfig();
    const b = DB.getBranding();
    const dt = document.getElementById('fltVisitDate').value || new Date().toISOString().slice(0, 10);

    if (!b.supervisorEmail) {
      showToast('⚠️ اكتب إيميلك أولاً في «🎨 الشعار والهوية» ← «📧 إيميل المشرف» واضغط حفظ');
      return;
    }

    if (cfg.url && cfg.key) {
      try {
        showToast('جاري إرسال الإيميل عبر السحابة...');
        const headers = {
          apikey: cfg.key,
          Authorization: `Bearer ${cfg.key}`,
          'Content-Type': 'application/json'
        };
        const res = await fetch(`${cfg.url.replace(/\/+$/, '')}/functions/v1/EMAIL_WEBHOOK_URL`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ force: true, date: dt, supervisorEmail: b.supervisorEmail })
        });
        const txt = await res.text();
        let data = {};
        try { data = JSON.parse(txt); } catch {}
        if (res.ok && data.ok) {
          if (data.emailsSent > 0) {
            showToast(`✅ تم إرسال ${data.emailsSent} إيميل بنجاح إلى ${b.supervisorEmail}!`);
          } else {
            alert(`تم تشغيل الدالة ولكن لم يُرسل إيميل.\nالتفاصيل:\n${JSON.stringify(data, null, 2)}`);
          }
          return;
        } else {
          alert(`تعذر الإرسال (HTTP ${res.status}):\n${txt}\n\nتأكد من إيقاف خيار (Verify JWT) في إعدادات دالة daily-route-email في Supabase.`);
          return;
        }
      } catch (err) {
        alert(`خطأ في الاتصال بدالة الإيميل:\n${err.message}`);
        return;
      }
    }
    showToast('يرجى ربط إعدادات السحابة أولاً');
  });

  document.getElementById('btnExportVisits').addEventListener('click', () => {
    const isAr = I18N.getLang() === 'ar';
    const { targetDate, filtered } = getUnifiedVisitRows();
    const rows = filtered.map(r => isAr ? {
      'التاريخ': r.date,
      'رقم المندوب': r.repCode,
      'المندوب': r.repName,
      'رقم العميل': r.customerCode,
      'العميل': r.customerName,
      'نوع الزيارة': r.isExtra ? 'إضافية' : 'مجدولة',
      'حالة الزيارة': r.isDone ? 'تمت الزيارة' : 'لم تُنفذ',
      'وقت الدخول': r.visit?.arrivalTime ? new Date(r.visit.arrivalTime).toLocaleTimeString() : '',
      'وقت الخروج': r.visit?.departureTime ? new Date(r.visit.departureTime).toLocaleTimeString() : '',
      'إجمالي المدة (دقيقة)': r.visit?.durationMinutes || 0,
      'التوقيع': 'By Osama Al-Safaani'
    } : {
      Date: r.date,
      RepCode: r.repCode,
      RepName: r.repName,
      CustomerCode: r.customerCode,
      Customer: r.customerName,
      VisitType: r.isExtra ? 'Extra' : 'Scheduled',
      Status: r.isDone ? 'Completed' : 'Pending',
      Arrival: r.visit?.arrivalTime ? new Date(r.visit.arrivalTime).toLocaleTimeString() : '',
      Departure: r.visit?.departureTime ? new Date(r.visit.departureTime).toLocaleTimeString() : '',
      DurationMin: r.visit?.durationMinutes || 0,
      Signature: 'By Osama Al-Safaani'
    });
    exportSheet(rows, 'Visits', `RoutePlan_Visits_${targetDate}_${I18N.getLang()}.xlsx`);
  });

  document.getElementById('btnExportShelf').addEventListener('click', () => {
    const isAr = I18N.getLang() === 'ar';
    const rows = getFilteredShelfChecks().map(c => isAr ? {
      'التاريخ': c.createdAt, 'المندوب': c.repName, 'العميل': c.customerName, 'الصنف': c.itemName,
      'شد الكرتون': c.unitsPerCarton, 'سعرنا': c.ourPrice, 'التكلفة+ضريبة 15%': c.ourPriceVat,
      'سعر الشلف': c.shelfPrice, 'المقترح 15%': c.suggestedMin15, 'المقترح 20%': c.suggestedMax22,
      'المارجن %': c.marginPct, 'التوقيع': 'By Osama Al-Safaani'
    } : {
      Date: c.createdAt, Rep: c.repName, Customer: c.customerName, Item: c.itemName,
      Packing: c.unitsPerCarton, OurPrice: c.ourPrice, CostWithVAT15: c.ourPriceVat,
      ShelfPrice: c.shelfPrice, SuggestedMin15: c.suggestedMin15, SuggestedMax20: c.suggestedMax22,
      MarginPct: c.marginPct, Signature: 'By Osama Al-Safaani'
    });
    exportSheet(rows, 'ShelfChecks', `Bclass_Shelf_Report_${I18N.getLang()}.xlsx`);
  });

  // Restore saved admin/supervisor session AFTER all constants, state, and handlers are initialized
  try {
    const savedAdm = localStorage.getItem(ADMIN_SESSION_KEY) || sessionStorage.getItem(ADMIN_SESSION_KEY);
    if (savedAdm) {
      currentAdminUser = JSON.parse(savedAdm);
      openWorkspace();
    }
  } catch (err) {
    console.error('Failed to restore admin session:', err);
  }
})();
