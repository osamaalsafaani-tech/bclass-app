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

  // Prefill last used username
  const lastAdmU = localStorage.getItem(ADMIN_LAST_USER_KEY);
  if (lastAdmU) document.getElementById('admUser').value = lastAdmU;

  try {
    const savedAdm = localStorage.getItem(ADMIN_SESSION_KEY) || sessionStorage.getItem(ADMIN_SESSION_KEY);
    if (savedAdm) {
      currentAdminUser = JSON.parse(savedAdm);
      openWorkspace();
    }
  } catch {}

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

    const findAdmin = () => DB.getUsers().find(x =>
      (String(x.username).toLowerCase() === u || String(x.email || '').toLowerCase() === u || String(x.repCode || '').toLowerCase() === u) &&
      String(x.password) === p &&
      (x.role === 'super_admin' || x.role === 'admin' || x.role === 'supervisor') &&
      x.isActive !== false
    );

    let ok = findAdmin();
    if (!ok && navigator.onLine && DB.isCloudReady()) {
      showToast('جاري التحقق من الحساب عبر السحابة...');
      await DB.pullAllFromCloud();
      ok = findAdmin();
    }

    if (!ok) {
      document.getElementById('admLoginErr').classList.remove('hidden');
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
    workspace.classList.add('hidden');
    loginGate.classList.remove('hidden');
  });

  function openWorkspace() {
    loginGate.classList.add('hidden');
    workspace.classList.remove('hidden');

    // Role-based UI visibility: Cloud config & creating Supervisors stay Super Admin only; Branding visible to Supervisors too
    const superMode = isSuperAdmin();
    document.getElementById('navBtnBranding').classList.remove('hidden');
    document.getElementById('asec-branding').classList.remove('hidden');
    document.getElementById('cloudConfigCard').classList.toggle('hidden', !superMode);
    document.getElementById('supOwnEmailCard').classList.toggle('hidden', superMode);
    document.getElementById('btnOpenAddSupervisor').classList.toggle('hidden', !superMode);
    if (!superMode) {
      document.getElementById('supOwnEmailInput').value = currentAdminUser.email || currentAdminUser.username || '';
    }
    document.getElementById('sidebarRoleBadge').textContent = superMode
      ? `👑 ${currentAdminUser.fullName}`
      : `🛡️ مشرف: ${currentAdminUser.fullName}`;

    initFilters();
    renderAll();
    startAdminLiveWatcher();
    DB.pullAllFromCloud().then(ok => { if (ok) { initFilters(); renderAll(); } });
  }

  // ==================== LIVE EXTRA REQUEST NOTIFICATIONS FOR SUPERVISOR ====================
  let knownPendingIds = new Set();
  let adminPollTimer = null;

  function playAdminChime() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(880, ctx.currentTime);
      osc.frequency.setValueAtTime(1174, ctx.currentTime + 0.12);
      gain.gain.setValueAtTime(0.25, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.32);
      osc.connect(gain); gain.connect(ctx.destination);
      osc.start(); osc.stop(ctx.currentTime + 0.34);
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
    const pending = getScopedExtraRequests().filter(r => r.status === 'pending');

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
          new Notification('Bclass — طلب زيارة إضافية جديد', {
            body: `لديك ${pending.length} طلب زيارة إضافية بانتظار الموافقة`,
            icon: DB.getBranding().logoDataUrl || './assets/icon-192.png'
          });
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
      renderScheduledTodayTable();
      renderVisitsTable();
      renderExtraRequestsTable();
      checkNewPendingRequests(false);
    }, 15000);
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
      if (titleEl) titleEl.textContent = btn.textContent;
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

    renderUsersTable();
    renderExtraRequestsTable();
    renderScheduledTodayTable();
    renderVisitsTable();
    renderShelfTable();
    renderPhotosGrid();
  }

  function getLocalTodayISO() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function renderScheduledTodayTable() {
    const tbody = document.getElementById('adminScheduledTodayBody');
    if (!tbody) return;
    const targetDate = document.getElementById('fltVisitDate').value || getLocalTodayISO();
    const repFilter = document.getElementById('fltVisitRep').value || 'ALL';
    const repCodes = getVisibleRepCodeSet();
    const repNameMap = {};
    DB.getUsers().forEach(u => { if (u.repCode) repNameMap[String(u.repCode)] = u.fullName; });

    const routeObj = DB.getRoutes();
    const scheduled = (routeObj.customers || []).filter(c =>
      (isSuperAdmin() || repCodes.has(String(c.repCode))) &&
      (repFilter === 'ALL' || String(c.repCode) === String(repFilter)) &&
      Array.isArray(c.dates) && c.dates.includes(targetDate)
    );

    const dayVisits = DB.getVisits().filter(v => v.visitDate === targetDate);
    const visitMap = new Map();
    dayVisits.forEach(v => visitMap.set(`${v.repCode}_${v.customerCode}`, v));

    let doneCnt = 0;
    scheduled.forEach(c => {
      if (visitMap.has(`${c.repCode}_${c.code}`)) doneCnt++;
    });

    const total = scheduled.length;
    const rem = Math.max(0, total - doneCnt);
    const pct = total > 0 ? Math.round((doneCnt / total) * 100) : 0;
    const pill = document.getElementById('schedProgressPill');
    pill.textContent = `الإجمالي: ${total} | ✅ تمت: ${doneCnt} | ⏳ متبقية: ${rem} (${pct}%)`;
    pill.className = `pill ${total === 0 ? 'blue' : (pct >= 80 ? 'green' : (pct >= 40 ? 'yellow' : 'red'))}`;
    document.getElementById('schedSummarySub').textContent = `التاريخ: ${targetDate}`;

    if (total === 0) {
      tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;color:var(--muted);padding:16px;">لا توجد زيارات مجدولة في خط السير لهذا التاريخ (${targetDate})</td></tr>`;
      return;
    }

    tbody.innerHTML = scheduled.map((c, idx) => {
      const v = visitMap.get(`${c.repCode}_${c.code}`);
      const isDone = Boolean(v);
      const repLabel = repNameMap[String(c.repCode)] ? `${repNameMap[String(c.repCode)]} (${c.repCode})` : c.repCode;
      const statusHtml = isDone
        ? `<span class="pill green">✅ تمت الزيارة</span>`
        : `<span class="pill red">⏳ لم تُنفذ بعد</span>`;
      const arrival = isDone && v.arrivalTime ? new Date(v.arrivalTime).toLocaleTimeString() : '—';
      const dur = isDone ? `${v.durationMinutes || 1} د` : '—';
      const mapUrl = (c.lat && c.lng)
        ? `<a href="https://www.google.com/maps?q=${c.lat},${c.lng}" target="_blank" class="pill blue" style="text-decoration:none;">🗺️ الموقع</a>`
        : '—';
      return `
        <tr style="background:${isDone ? '#f0fdf4' : '#ffffff'};">
          <td>${idx + 1}</td>
          <td>${repLabel}</td>
          <td class="mono">${c.code}</td>
          <td><strong>${c.name}</strong></td>
          <td class="muted">${c.district || '—'}${c.street ? ' • ' + c.street : ''}</td>
          <td class="mono">${arrival}</td>
          <td>${dur}</td>
          <td>${statusHtml}</td>
          <td>${mapUrl}</td>
        </tr>
      `;
    }).join('');
  }

  function renderExtraRequestsTable() {
    const tbody = document.getElementById('adminExtraReqBody');
    if (!tbody) return;
    const reqs = getScopedExtraRequests();
    const pendingCnt = reqs.filter(r => r.status === 'pending').length;
    document.getElementById('pendingExtraCount').textContent = `${pendingCnt} معلق`;
    checkNewPendingRequests(true);

    if (reqs.length === 0) {
      tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;color:var(--muted);padding:14px;">لا توجد طلبات زيارات إضافية حالياً</td></tr>`;
      return;
    }

    tbody.innerHTML = reqs.map(r => {
      const cls = r.status === 'approved' ? 'green' : (r.status === 'rejected' ? 'red' : 'yellow');
      const lbl = r.status === 'approved' ? 'موافق عليه ✓' : (r.status === 'rejected' ? 'مرفوض' : 'بانتظار الموافقة');
      return `
        <tr>
          <td class="mono">${r.visitDate}</td>
          <td>${r.repName} (${r.repCode})</td>
          <td><strong>${r.customerName}</strong> <span class="mono muted">${r.customerCode}</span></td>
          <td>${r.reason || '—'}</td>
          <td><span class="pill ${cls}">${lbl}</span></td>
          <td style="display:flex;gap:6px;">
            ${r.status !== 'approved' ? `<button class="btn-secondary" style="padding:5px 10px;font-size:0.76rem;background:var(--green);" data-approve-extra="${r.id}">✅ موافقة</button>` : ''}
            ${r.status !== 'rejected' ? `<button class="btn-danger" style="padding:5px 10px;font-size:0.76rem;" data-reject-extra="${r.id}">❌ رفض</button>` : ''}
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('[data-approve-extra]').forEach(btn => {
      btn.addEventListener('click', () => {
        const req = DB.getExtraRequests().find(x => x.id === btn.getAttribute('data-approve-extra'));
        if (req) {
          req.status = 'approved';
          req.reviewedAt = new Date().toISOString();
          DB.saveExtraRequest(req);
          renderExtraRequestsTable();
          showToast(`تمت الموافقة على الزيارة الإضافية لـ ${req.repName} ✓`);
        }
      });
    });

    tbody.querySelectorAll('[data-reject-extra]').forEach(btn => {
      btn.addEventListener('click', () => {
        const req = DB.getExtraRequests().find(x => x.id === btn.getAttribute('data-reject-extra'));
        if (req) {
          req.status = 'rejected';
          req.reviewedAt = new Date().toISOString();
          DB.saveExtraRequest(req);
          renderExtraRequestsTable();
          showToast(`تم رفض الطلب`);
        }
      });
    });
  }

  document.getElementById('btnSaveSupOwnEmail').addEventListener('click', () => {
    if (!currentAdminUser) return;
    const em = document.getElementById('supOwnEmailInput').value.trim().toLowerCase();
    if (!em || !em.includes('@')) { showToast('يرجى إدخال بريد إلكتروني صحيح'); return; }
    currentAdminUser.email = em;
    persistAdminLogin(currentAdminUser);
    DB.upsertUser(currentAdminUser);
    showToast('تم حفظ إيميل استلام التقرير اليومي بنجاح ✓');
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
  let uploadedLogoDataUrl = '';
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
          <td style="display:flex;gap:6px;">
            <button class="btn-ghost" style="padding:4px 8px;font-size:0.74rem;" data-edit-user="${u.username}">✏️ تعديل</button>
            <button class="btn-outline" style="padding:4px 8px;font-size:0.74rem;" data-reset-opens="${u.username}">${I18N.t('admin_reset_browser')}</button>
            ${u.role !== 'super_admin' && u.role !== 'admin' ? `<button class="btn-ghost" style="padding:4px 8px;font-size:0.74rem;" data-toggle-user="${u.username}">${u.isActive !== false ? I18N.t('admin_disable') : I18N.t('admin_enable')}</button>` : ''}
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
  }

  let editingOriginalUsername = null;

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

  document.getElementById('userForm').addEventListener('submit', (e) => {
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

    // If username/email was changed during edit, remove old record cleanly before saving updated one
    if (editingOriginalUsername && editingOriginalUsername.toLowerCase() !== emailUser) {
      const filtered = DB.getUsers().filter(x => x.username !== editingOriginalUsername);
      DB.saveUsers(filtered);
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

  // Upload Monthly Route Plan Excel (multi-sheet)
  document.getElementById('btnUpRoutes').addEventListener('click', () => document.getElementById('upRoutesFile').click());
  document.getElementById('upRoutesFile').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f || typeof XLSX === 'undefined') return;
    const wb = XLSX.read(await f.arrayBuffer(), { type: 'array' });
    const reps = [];
    const customers = [];
    wb.SheetNames.forEach(sName => {
      const sheet = wb.Sheets[sName];
      const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
      if (matrix.length < 4) return;
      let hIdx = matrix.findIndex(r => r.some(c => /Customer Code|رقم المندوب/i.test(String(c))));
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
        else {
          const num = Number(h);
          if (ci >= 6 && num > 35000 && num < 65000) {
            const dt = new Date(Date.UTC(1899, 11, 30) + Math.floor(num) * 86400000);
            dateCols[ci] = dt.toISOString().slice(0, 10);
          }
        }
      });
      let repName = (matrix[1] && matrix[1][0] && !/Customer Code/i.test(String(matrix[1][0]))) ? String(matrix[1][0]).trim() : sName;
      let count = 0;
      for (let ri = hIdx + 1; ri < matrix.length; ri++) {
        const row = matrix[ri];
        const code = String(row[0] || '').trim();
        const name = String(row[1] || '').trim();
        if (!code || !name) continue;
        const rCode = String(row[2] || sName).trim();
        if (repName === sName && row[3]) repName = String(row[3]).trim();
        const lat = colLat >= 0 ? parseFloat(row[colLat]) : NaN;
        const lng = colLng >= 0 ? parseFloat(row[colLng]) : NaN;
        const dates = [];
        Object.entries(dateCols).forEach(([ci, iso]) => {
          if (String(row[ci]).trim() === '1') dates.push(iso);
        });
        if (dates.length > 0) {
          customers.push({
            repCode: rCode, code, name,
            street: String(row[4] || '').trim(),
            district: String(row[5] || '').trim(),
            lat: !isNaN(lat) && lat !== 0 ? Number(lat.toFixed(6)) : null,
            lng: !isNaN(lng) && lng !== 0 ? Number(lng.toFixed(6)) : null,
            dayAr: String(row[colDay] || '').trim(),
            week: String(row[colWeek] || '').trim(),
            dates
          });
          count++;
        }
      }
      reps.push({ code: sName.trim(), name: repName, customerCount: count });
    });
    DB.saveRoutes({ updatedAt: new Date().toISOString(), reps, customers });
    document.getElementById('upRoutesStatus').textContent = `✓ ${reps.length} reps, ${customers.length} customers`;
    renderAll();
    showToast(`Route plan updated (${reps.length} reps) ✓`);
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
    ['fltVisitRep', 'fltShelfRep', 'fltPhotoRep'].forEach(id => {
      const el = document.getElementById(id);
      const prev = el.value || 'ALL';
      el.innerHTML = opts;
      el.value = prev;
      el.onchange = renderAll;
    });
    document.getElementById('fltVisitDate').onchange = () => { renderScheduledTodayTable(); renderVisitsTable(); };
    document.getElementById('fltVisitType').onchange = renderVisitsTable;
    document.getElementById('fltPhotoCat').onchange = renderPhotosGrid;
  }

  function getFilteredVisits() {
    const dt = document.getElementById('fltVisitDate').value;
    const rep = document.getElementById('fltVisitRep').value;
    const type = document.getElementById('fltVisitType').value;
    const repCodes = getVisibleRepCodeSet();
    return DB.getVisits().filter(v =>
      (isSuperAdmin() || repCodes.has(String(v.repCode))) &&
      (!dt || v.visitDate === dt) &&
      (rep === 'ALL' || String(v.repCode) === String(rep)) &&
      (type === 'ALL' || v.visitType === type)
    );
  }

  function renderVisitsTable() {
    const list = getFilteredVisits();
    const tbody = document.getElementById('adminVisitsBody');
    if (list.length === 0) {
      tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;color:var(--muted);padding:16px;">${I18N.t('no_visits_yet')}</td></tr>`;
      return;
    }
    tbody.innerHTML = list.map(v => `
      <tr>
        <td class="mono">${v.visitDate}</td>
        <td>${v.repName} (${v.repCode})</td>
        <td><strong>${v.customerName}</strong></td>
        <td><span class="pill ${v.visitType === 'extra' ? 'yellow' : 'blue'}">${v.visitType}</span></td>
        <td class="mono">${v.arrivalTime ? new Date(v.arrivalTime).toLocaleTimeString() : '—'}</td>
        <td class="mono">${v.departureTime ? new Date(v.departureTime).toLocaleTimeString() : 'Active'}</td>
        <td><strong>${v.durationMinutes || 0} min</strong></td>
        <td>${v.distanceMeters || 0} m</td>
        <td>${v.lat ? `<a href="https://www.google.com/maps?q=${v.lat},${v.lng}" target="_blank" class="pill blue" style="text-decoration:none;">🗺️ Map</a>` : '—'}</td>
      </tr>
    `).join('');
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
    const rows = getFilteredVisits().map(v => isAr ? {
      'التاريخ': v.visitDate, 'رقم المندوب': v.repCode, 'المندوب': v.repName,
      'العميل': v.customerName, 'نوع الزيارة': v.visitType === 'extra' ? 'إضافية' : 'مجدولة',
      'وقت الوصول': v.arrivalTime, 'وقت المغادرة': v.departureTime || '', 'المدة (دقيقة)': v.durationMinutes || 0,
      'المسافة (متر)': v.distanceMeters || 0, 'التوقيع': 'By Osama Al-Safaani'
    } : {
      Date: v.visitDate, RepCode: v.repCode, RepName: v.repName,
      Customer: v.customerName, VisitType: v.visitType,
      Arrival: v.arrivalTime, Departure: v.departureTime || '', DurationMin: v.durationMinutes || 0,
      DistanceM: v.distanceMeters || 0, Signature: 'By Osama Al-Safaani'
    });
    exportSheet(rows, 'Visits', `Bclass_Visits_${I18N.getLang()}.xlsx`);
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
})();
