// ==================== BCLASS DATA & OFFLINE SYNC LAYER ====================
window.DB = (() => {
  const KEYS = {
    branding: 'bc_branding_v1',
    cloud: 'bc_cloud_cfg_v1',
    users: 'bc_users_v1',
    products: 'bc_products_v1',
    productsVer: 'bc_products_ver_v1',
    routes: 'bc_routes_v1',
    routesVer: 'bc_routes_ver_v1',
    customerItems: 'bc_customer_items_v1',
    customerPins: 'bc_customer_pins_v1',
    visits: 'bc_visits_v1',
    photos: 'bc_photos_v1',
    shelfChecks: 'bc_shelf_checks_v1',
    extraRequests: 'bc_extra_requests_v1',
    syncQueue: 'bc_sync_queue_v1',
    session: 'bc_session_user_v1',
    browserOpensDevice: 'bc_device_browser_opens_v1'
  };

  const CFG = window.BCLASS_CONFIG || { defaultBranding: {}, defaultUsers: [] };

  function load(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : structuredClone(fallback);
    } catch {
      return structuredClone(fallback);
    }
  }

  function save(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch {}
  }

  function getCloudConfig() {
    const saved = load(KEYS.cloud, { url: CFG.supabaseUrl || '', key: CFG.supabaseAnonKey || '' });
    if (!saved.url && CFG.supabaseUrl) saved.url = CFG.supabaseUrl;
    if (!saved.key && CFG.supabaseAnonKey) saved.key = CFG.supabaseAnonKey;
    return saved;
  }

  function setCloudConfig(url, key) {
    save(KEYS.cloud, { url: (url || '').trim(), key: (key || '').trim() });
  }

  function isCloudReady() {
    const c = getCloudConfig();
    return Boolean(c.url && c.key);
  }

  // Branding
  function getBranding() {
    return { ...CFG.defaultBranding, ...load(KEYS.branding, {}) };
  }

  function saveBranding(b) {
    const merged = { ...getBranding(), ...b };
    save(KEYS.branding, merged);
    applyBrandingToDOM(merged);
    enqueueSync('app_branding', 'upsert', {
      id: 'default',
      company_name: merged.companyName,
      logo_data_url: merged.logoDataUrl,
      primary_color: merged.primaryColor,
      secondary_color: merged.secondaryColor,
      geofence_meters: merged.geofenceMeters,
      vat_rate: merged.vatRate,
      margin_min: merged.marginMin,
      margin_max: merged.marginMax,
      supervisor_email: merged.supervisorEmail || '',
      require_route_complete_for_extra: merged.requireRouteCompleteForExtra !== false,
      broadcast_message: merged.broadcastMessage || '',
      require_shelf_photo: Boolean(merged.requireShelfPhoto),
      stopped_alert_days: Number(merged.stoppedAlertDays || 30)
    }, 'id');
    return merged;
  }

  function applyBrandingToDOM(b = getBranding()) {
    document.documentElement.style.setProperty('--primary', b.primaryColor || '#1e3a8a');
    document.documentElement.style.setProperty('--secondary', b.secondaryColor || '#059669');
    document.querySelectorAll('[data-brand-logo]').forEach(img => {
      img.src = (b.logoDataUrl && b.logoDataUrl !== './assets/logo.svg') ? b.logoDataUrl : './assets/company-logo.png';
    });
    document.querySelectorAll('[data-brand-name]').forEach(el => {
      el.textContent = b.companyName || 'Bclass';
    });
    const fav = document.querySelector('link[rel="icon"]');
    if (fav && b.logoDataUrl) fav.href = b.logoDataUrl;
    const appleIcon = document.querySelector('link[rel="apple-touch-icon"]');
    if (appleIcon && b.logoDataUrl) appleIcon.href = b.logoDataUrl;
    const ver = (window.BCLASS_CONFIG && window.BCLASS_CONFIG.appVersion) || 1;
    const hasPush = Boolean(window.Capacitor && window.Capacitor.Plugins && window.Capacitor.Plugins.PushNotifications);
    document.querySelectorAll('.quiet-signature').forEach(el => {
      el.textContent = `By Osama Al-Safaani • v${ver}${hasPush ? ' 🔔' : ''}`;
    });
  }

  // Users
  function getUsers() {
    const list = load(KEYS.users, null);
    if (Array.isArray(list) && list.length > 0) return list;
    const seed = structuredClone(CFG.defaultUsers || []);
    save(KEYS.users, seed);
    return seed;
  }

  function saveUsers(list) { save(KEYS.users, list); }

  function upsertUser(user) {
    const list = getUsers();
    const idx = list.findIndex(u => String(u.username).toLowerCase() === String(user.username).toLowerCase());
    if (idx >= 0) list[idx] = { ...list[idx], ...user };
    else list.push({ id: Date.now(), browserOpens: 0, isActive: true, preferredLang: 'ar', ...user });
    saveUsers(list);
    enqueueSync('users', 'upsert', {
      username: user.username,
      password: user.password,
      rep_code: user.repCode || '',
      full_name: user.fullName,
      role: user.role || 'rep',
      supervisor_username: user.supervisorUsername || '',
      is_active: user.isActive !== false,
      browser_opens: user.browserOpens || 0,
      preferred_lang: user.preferredLang || 'ar',
      email: user.email || user.username || ''
    }, 'username');
    return list;
  }

  async function deleteUser(username) {
    const target = String(username || '').trim();
    if (!target) return;
    const filtered = getUsers().filter(u => String(u.username).toLowerCase() !== target.toLowerCase());
    saveUsers(filtered);
    if (navigator.onLine && isCloudReady()) {
      const cfg = getCloudConfig();
      const base = cfg.url.replace(/\/+$/, '');
      try {
        await fetch(`${base}/rest/v1/users?username=eq.${encodeURIComponent(target)}`, {
          method: 'DELETE',
          headers: buildHeaders(cfg.key)
        });
      } catch {}
    }
    return filtered;
  }

  // Products (Auto-load bundled 1,632 items from Price list.xlsx)
  function getProducts() {
    const bundled = Array.isArray(window.BUNDLED_PRODUCTS) ? window.BUNDLED_PRODUCTS : [];
    const ver = window.BUNDLED_CATALOG_META ? window.BUNDLED_CATALOG_META.updatedAt : null;
    if (bundled.length > 0 && ver && localStorage.getItem(KEYS.productsVer) !== ver) {
      localStorage.setItem(KEYS.productsVer, ver);
      save(KEYS.products, bundled);
      return structuredClone(bundled);
    }
    const saved = load(KEYS.products, []);
    return saved.length > 0 ? saved : structuredClone(bundled);
  }

  function saveProducts(list) { save(KEYS.products, list); }

  // Routes (Auto-load bundled 6 reps / 252 customers from خط السير Bclass.xlsx)
  function getRoutes() {
    const bundled = window.BUNDLED_ROUTES || { reps: [], customers: [], minDate: '', maxDate: '' };
    const ver = bundled.updatedAt || null;
    if (bundled.customers && bundled.customers.length > 0 && ver && localStorage.getItem(KEYS.routesVer) !== ver) {
      localStorage.setItem(KEYS.routesVer, ver);
      save(KEYS.routes, bundled);
      return structuredClone(bundled);
    }
    const saved = load(KEYS.routes, null);
    return (saved && saved.customers && saved.customers.length > 0) ? saved : structuredClone(bundled);
  }

  function saveRoutes(routeObj) { save(KEYS.routes, routeObj); }

  // Customer Items (Last purchase date & stopped days)
  function getCustomerItems() {
    const saved = load(KEYS.customerItems, null);
    if (Array.isArray(saved)) return saved;
    return Array.isArray(window.BUNDLED_CUSTOMER_ITEMS) ? window.BUNDLED_CUSTOMER_ITEMS : [];
  }

  function saveCustomerItems(list) { save(KEYS.customerItems, list); }

  // Customer GPS Pins
  function getCustomerPins() { return load(KEYS.customerPins, {}); }
  function setCustomerPin(customerCode, lat, lng) {
    const pins = getCustomerPins();
    const latNum = Number(Number(lat).toFixed(6));
    const lngNum = Number(Number(lng).toFixed(6));
    pins[String(customerCode)] = { lat: latNum, lng: lngNum, cleared: false, pinnedAt: new Date().toISOString() };
    save(KEYS.customerPins, pins);
    const routeObj = getRoutes();
    const routeCust = (routeObj.customers || []).find(c => String(c.code) === String(customerCode));
    if (routeObj && Array.isArray(routeObj.customers)) {
      routeObj.customers.forEach(c => {
        if (String(c.code) === String(customerCode)) { c.lat = latNum; c.lng = lngNum; }
      });
      save(KEYS.routes, routeObj);
    }
    enqueueSync('customers', 'upsert', {
      customer_code: String(customerCode),
      name_ar: routeCust?.name || `Customer ${customerCode}`,
      rep_code: String(routeCust?.repCode || ''),
      lat: latNum,
      lng: lngNum
    }, 'customer_code');
  }

  function clearCustomerPin(customerCode) {
    const pins = getCustomerPins();
    pins[String(customerCode)] = { lat: 0, lng: 0, cleared: true, clearedAt: new Date().toISOString() };
    save(KEYS.customerPins, pins);
    const routeObj = getRoutes();
    const routeCust = (routeObj.customers || []).find(c => String(c.code) === String(customerCode));
    if (routeObj && Array.isArray(routeObj.customers)) {
      routeObj.customers.forEach(c => {
        if (String(c.code) === String(customerCode)) { c.lat = null; c.lng = null; }
      });
      save(KEYS.routes, routeObj);
    }
    enqueueSync('customers', 'upsert', {
      customer_code: String(customerCode),
      name_ar: routeCust?.name || `Customer ${customerCode}`,
      rep_code: String(routeCust?.repCode || ''),
      lat: 0,
      lng: 0
    }, 'customer_code');
  }

  // Visits
  function getVisits() { return load(KEYS.visits, []); }
  function saveVisit(visit) {
    const list = getVisits();
    const idx = list.findIndex(v => v.id === visit.id);
    if (idx >= 0) list[idx] = { ...list[idx], ...visit };
    else list.unshift(visit);
    save(KEYS.visits, list.slice(0, 1000));
    enqueueSync('visits', 'upsert', {
      id: visit.id,
      rep_code: visit.repCode,
      rep_name: visit.repName,
      customer_code: visit.customerCode,
      customer_name: visit.customerName,
      visit_date: visit.visitDate,
      visit_type: visit.visitType || 'scheduled',
      arrival_time: visit.arrivalTime,
      departure_time: visit.departureTime || null,
      duration_minutes: visit.durationMinutes || 0,
      lat: visit.lat,
      lng: visit.lng,
      distance_meters: visit.distanceMeters || 0,
      auto_detected: visit.autoDetected !== false
    }, 'id');
    return visit;
  }

  // Field Photos
  function getPhotos() { return load(KEYS.photos, []); }
  function savePhoto(photo) {
    const list = getPhotos();
    list.unshift(photo);
    save(KEYS.photos, list.slice(0, 200));
    enqueueSync('field_photos', 'upsert', {
      id: photo.id,
      visit_id: photo.visitId || '',
      rep_code: photo.repCode,
      rep_name: photo.repName,
      customer_code: photo.customerCode,
      customer_name: photo.customerName,
      category: photo.category,
      note: photo.note || '',
      photo_data_url: photo.photoDataUrl || '',
      captured_at: photo.capturedAt
    }, 'id');
    return photo;
  }

  // Shelf Checks
  function getShelfChecks() { return load(KEYS.shelfChecks, []); }
  function saveShelfCheck(check) {
    const list = getShelfChecks();
    list.unshift(check);
    save(KEYS.shelfChecks, list.slice(0, 500));
    enqueueSync('shelf_checks', 'upsert', {
      id: check.id,
      rep_code: check.repCode,
      rep_name: check.repName,
      customer_code: check.customerCode || '',
      customer_name: check.customerName || '',
      sku: check.sku,
      item_name: check.itemName,
      unit: check.unit,
      units_per_carton: check.unitsPerCarton || 1,
      our_price: check.ourPrice,
      our_price_vat: check.ourPriceVat,
      shelf_price: check.shelfPrice,
      suggested_min_15: check.suggestedMin15,
      suggested_max_22: check.suggestedMax22,
      margin_pct: check.marginPct,
      profit: check.profit,
      photo_data_url: check.photoDataUrl || '',
      created_at: check.createdAt
    }, 'id');
    return check;
  }

  // Extra Visit Approval Requests
  function getExtraRequests() { return load(KEYS.extraRequests, []); }
  function saveExtraRequest(req) {
    const list = getExtraRequests();
    const idx = list.findIndex(r => r.id === req.id);
    if (idx >= 0) list[idx] = { ...list[idx], ...req };
    else list.unshift(req);
    save(KEYS.extraRequests, list.slice(0, 300));
    enqueueSync('extra_visit_requests', 'upsert', {
      id: req.id,
      rep_code: req.repCode,
      rep_name: req.repName,
      customer_code: req.customerCode,
      customer_name: req.customerName,
      visit_date: req.visitDate,
      reason: req.reason || '',
      status: req.status || 'pending',
      reviewed_at: req.reviewedAt || null,
      created_at: req.createdAt
    }, 'id');
    return req;
  }

  // Offline Sync Queue
  function getSyncQueue() { return load(KEYS.syncQueue, []); }
  function enqueueSync(table, op, payload, onConflict = 'id') {
    const q = getSyncQueue();
    q.push({ id: `${Date.now()}_${Math.random()}`, table, op, payload, onConflict });
    save(KEYS.syncQueue, q.slice(-500));
    if (navigator.onLine && isCloudReady()) {
      flushSyncQueue();
    }
  }

  function buildHeaders(key, extra = {}) {
    const h = { apikey: key, ...extra };
    if (String(key || '').startsWith('eyJ')) {
      h.Authorization = `Bearer ${key}`;
    }
    return h;
  }

  async function flushSyncQueue() {
    if (!navigator.onLine || !isCloudReady()) return { synced: 0, remaining: getSyncQueue().length };
    const cfg = getCloudConfig();
    const base = cfg.url.replace(/\/+$/, '');
    const q = getSyncQueue();
    if (q.length === 0) return { synced: 0, remaining: 0 };

    const remaining = [];
    let synced = 0;
    for (const item of q) {
      try {
        const res = await fetch(`${base}/rest/v1/${item.table}?on_conflict=${item.onConflict}`, {
          method: 'POST',
          headers: buildHeaders(cfg.key, {
            'Content-Type': 'application/json',
            Prefer: 'resolution=merge-duplicates,return=minimal'
          }),
          body: JSON.stringify([item.payload])
        });
        if (res.ok) synced++;
        else remaining.push(item);
      } catch {
        remaining.push(item);
      }
    }
    save(KEYS.syncQueue, remaining);
    return { synced, remaining: remaining.length };
  }

  async function pullAllFromCloud() {
    if (!navigator.onLine || !isCloudReady()) return false;
    const cfg = getCloudConfig();
    const base = cfg.url.replace(/\/+$/, '');
    const headers = buildHeaders(cfg.key);

    try {
      const [brandRes, usersRes, prodRes, visitsRes, checksRes, photosRes, itemsRes, extraRes, custRes, schedRes] = await Promise.all([
        fetch(`${base}/rest/v1/app_branding?id=eq.default&select=*`, { headers }),
        fetch(`${base}/rest/v1/users?select=*&limit=500`, { headers }),
        fetch(`${base}/rest/v1/products?select=*&limit=10000`, { headers }),
        fetch(`${base}/rest/v1/visits?select=*&order=arrival_time.desc&limit=500`, { headers }),
        fetch(`${base}/rest/v1/shelf_checks?select=*&order=created_at.desc&limit=500`, { headers }),
        fetch(`${base}/rest/v1/field_photos?select=*&order=captured_at.desc&limit=200`, { headers }),
        fetch(`${base}/rest/v1/customer_items?select=*&limit=10000`, { headers }),
        fetch(`${base}/rest/v1/extra_visit_requests?select=*&order=created_at.desc&limit=300`, { headers }),
        fetch(`${base}/rest/v1/customers?select=*&limit=3000`, { headers }),
        fetch(`${base}/rest/v1/route_schedule?select=*&limit=25000`, { headers })
      ]);

      if (brandRes.ok) {
        const b = await brandRes.json();
        if (b && b[0]) {
          const prev = getBranding();
          const hasPendingBrand = getSyncQueue().some(q => q.table === 'app_branding');
          const merged = {
            companyName: b[0].company_name || prev.companyName || 'Bclass',
            logoDataUrl: (b[0].logo_data_url && b[0].logo_data_url !== './assets/logo.svg') ? b[0].logo_data_url : (prev.logoDataUrl || './assets/company-logo.png'),
            primaryColor: b[0].primary_color || prev.primaryColor || '#1e3a8a',
            secondaryColor: b[0].secondary_color || prev.secondaryColor || '#059669',
            geofenceMeters: Number(b[0].geofence_meters || prev.geofenceMeters || 150),
            vatRate: Number(b[0].vat_rate || prev.vatRate || 15),
            marginMin: Number(b[0].margin_min || prev.marginMin || 15),
            marginMax: Number(b[0].margin_max || prev.marginMax || 20),
            supervisorEmail: hasPendingBrand
              ? (prev.supervisorEmail || '')
              : (b[0].supervisor_email || prev.supervisorEmail || ''),
            requireRouteCompleteForExtra: hasPendingBrand
              ? (prev.requireRouteCompleteForExtra !== false)
              : (b[0].require_route_complete_for_extra !== undefined && b[0].require_route_complete_for_extra !== null
                  ? Boolean(b[0].require_route_complete_for_extra)
                  : (prev.requireRouteCompleteForExtra !== false)),
            broadcastMessage: hasPendingBrand
              ? (prev.broadcastMessage || '')
              : (b[0].broadcast_message !== undefined && b[0].broadcast_message !== null ? b[0].broadcast_message : (prev.broadcastMessage || '')),
            requireShelfPhoto: hasPendingBrand
              ? Boolean(prev.requireShelfPhoto)
              : (b[0].require_shelf_photo !== undefined && b[0].require_shelf_photo !== null ? Boolean(b[0].require_shelf_photo) : Boolean(prev.requireShelfPhoto)),
            stoppedAlertDays: hasPendingBrand
              ? Number(prev.stoppedAlertDays || 30)
              : Number(b[0].stopped_alert_days || prev.stoppedAlertDays || 30)
          };
          save(KEYS.branding, merged);
          applyBrandingToDOM(merged);
        }
      }
      if (usersRes.ok) {
        const u = await usersRes.json();
        if (Array.isArray(u) && u.length > 0) {
          saveUsers(u.map(r => ({
            id: r.id, username: r.username, email: r.email || r.username, password: r.password, repCode: r.rep_code,
            fullName: r.full_name, role: r.role, supervisorUsername: r.supervisor_username || '',
            isActive: r.is_active, browserOpens: r.browser_opens || 0, preferredLang: r.preferred_lang || 'ar',
            fcmToken: r.fcm_token || ''
          })));
        }
      }
      if (prodRes.ok) {
        const p = await prodRes.json();
        if (Array.isArray(p) && p.length > 0) {
          saveProducts(p.map(r => ({
            sku: r.sku, division: r.division || '', name: r.name, nameEn: r.name_en || '',
            category: r.category || 'عام', pieceBarcode: r.piece_barcode || '', cartonBarcode: r.carton_barcode || '',
            unitsPerCarton: r.units_per_carton || 1, piecePrice: Number(r.piece_price || 0),
            cartonPrice: Number(r.carton_price || 0), lastCartonPrice: Number(r.last_carton_price || 0)
          })));
        }
      }
      if (visitsRes.ok) {
        const v = await visitsRes.json();
        if (Array.isArray(v)) {
          save(KEYS.visits, v.map(r => ({
            id: r.id, repCode: r.rep_code, repName: r.rep_name, customerCode: r.customer_code,
            customerName: r.customer_name, visitDate: r.visit_date, visitType: r.visit_type,
            arrivalTime: r.arrival_time, departureTime: r.departure_time, durationMinutes: r.duration_minutes,
            lat: r.lat, lng: r.lng, distanceMeters: r.distance_meters, autoDetected: r.auto_detected
          })));
        }
      }
      if (checksRes.ok) {
        const c = await checksRes.json();
        if (Array.isArray(c)) {
          save(KEYS.shelfChecks, c.map(r => ({
            id: r.id, repCode: r.rep_code, repName: r.rep_name, customerCode: r.customer_code,
            customerName: r.customer_name, sku: r.sku, itemName: r.item_name, unit: r.unit,
            unitsPerCarton: r.units_per_carton, ourPrice: Number(r.our_price), ourPriceVat: Number(r.our_price_vat),
            shelfPrice: Number(r.shelf_price), suggestedMin15: Number(r.suggested_min_15),
            suggestedMax22: Number(r.suggested_max_22), marginPct: Number(r.margin_pct),
            profit: Number(r.profit), photoDataUrl: r.photo_data_url || '', createdAt: r.created_at
          })));
        }
      }
      if (photosRes.ok) {
        const ph = await photosRes.json();
        if (Array.isArray(ph)) {
          save(KEYS.photos, ph.map(r => ({
            id: r.id, visitId: r.visit_id, repCode: r.rep_code, repName: r.rep_name,
            customerCode: r.customer_code, customerName: r.customer_name, category: r.category,
            note: r.note, photoDataUrl: r.photo_data_url, capturedAt: r.captured_at
          })));
        }
      }
      if (itemsRes.ok) {
        const ci = await itemsRes.json();
        if (Array.isArray(ci) && ci.length > 0) {
          saveCustomerItems(ci.map(r => ({
            customerCode: r.customer_code, repCode: r.rep_code, sku: r.sku,
            itemName: r.item_name, lastPurchaseDate: r.last_purchase_date, stoppedDays: r.stopped_days
          })));
        }
      }
      let cloudCustMap = new Map();
      if (custRes && custRes.ok) {
        const custs = await custRes.json();
        if (Array.isArray(custs) && custs.length > 0) {
          const pins = getCustomerPins();
          custs.forEach(c => {
            if (c.customer_code) {
              cloudCustMap.set(String(c.customer_code), c);
              const cLat = Number(c.lat || 0);
              const cLng = Number(c.lng || 0);
              if (c.lat === null || c.lng === null || (cLat === 0 && cLng === 0)) {
                pins[String(c.customer_code)] = { lat: 0, lng: 0, cleared: true };
              } else {
                pins[String(c.customer_code)] = { lat: cLat, lng: cLng, cleared: false };
              }
            }
          });
          save(KEYS.customerPins, pins);
        }
      }
      if (schedRes && schedRes.ok) {
        const schedRows = await schedRes.json();
        if (Array.isArray(schedRows) && schedRows.length > 0) {
          const existingRoute = getRoutes() || { reps: [], customers: [] };
          const byKey = new Map();
          const cloudRepCodes = new Set();
          const localCustMeta = new Map();
          (existingRoute.customers || []).forEach(c => localCustMeta.set(String(c.code), c));

          schedRows.forEach(sr => {
            const rc = String(sr.rep_code || '').trim();
            const cc = String(sr.customer_code || '').trim();
            const dt = String(sr.visit_date || '').slice(0, 10);
            if (!rc || !cc || !dt) return;
            cloudRepCodes.add(rc);
            const k = `${rc}_${cc}`;
            if (!byKey.has(k)) {
              const meta = cloudCustMap.get(cc) || {};
              const locMeta = localCustMeta.get(cc) || {};
              const pinState = getCustomerPins()[cc];
              const isCleared = Boolean(pinState && pinState.cleared);
              byKey.set(k, {
                repCode: rc,
                code: cc,
                name: meta.name_ar || locMeta.name || cc,
                street: meta.street || locMeta.street || '',
                district: meta.district || locMeta.district || '',
                lat: isCleared ? null : (meta.lat ? Number(meta.lat) : (locMeta.lat || null)),
                lng: isCleared ? null : (meta.lng ? Number(meta.lng) : (locMeta.lng || null)),
                dayAr: locMeta.dayAr || '',
                week: sr.week_num || locMeta.week || '',
                dates: []
              });
            }
            const entry = byKey.get(k);
            if (!entry.dates.includes(dt)) entry.dates.push(dt);
          });

          const keptLocal = (existingRoute.customers || []).filter(c => !cloudRepCodes.has(String(c.repCode)));
          const mergedCusts = [...keptLocal, ...Array.from(byKey.values())];
          saveRoutes({
            ...existingRoute,
            updatedAt: existingRoute.updatedAt || new Date().toISOString(),
            customers: mergedCusts
          });
        }
      }
      if (extraRes && extraRes.ok) {
        const ex = await extraRes.json();
        if (Array.isArray(ex)) {
          const cloudMapped = ex.map(r => ({
            id: r.id, repCode: r.rep_code, repName: r.rep_name,
            customerCode: r.customer_code, customerName: r.customer_name,
            visitDate: r.visit_date, reason: r.reason || '',
            status: r.status || 'pending', reviewedAt: r.reviewed_at, createdAt: r.created_at
          }));
          // Merge with any unsynced local requests so nothing is ever lost
          const map = new Map(cloudMapped.map(x => [x.id, x]));
          getExtraRequests().forEach(localItem => {
            if (!map.has(localItem.id)) map.set(localItem.id, localItem);
          });
          save(KEYS.extraRequests, Array.from(map.values()).slice(0, 300));
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  const EXTRA_VISIT_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours

  function getExtraExpiryInfo(req, hasVisit = false) {
    if (!req || req.status !== 'approved' || hasVisit) {
      return { expired: false, remainingMs: 0, remainingLabel: '' };
    }
    const baseMs = new Date(req.reviewedAt || req.createdAt || Date.now()).getTime();
    if (isNaN(baseMs)) return { expired: false, remainingMs: EXTRA_VISIT_TTL_MS, remainingLabel: '' };
    const remainingMs = EXTRA_VISIT_TTL_MS - (Date.now() - baseMs);
    if (remainingMs <= 0) return { expired: true, remainingMs: 0, remainingLabel: 'منتهية' };
    const totalMins = Math.ceil(remainingMs / 60000);
    const hrs = Math.floor(totalMins / 60);
    const mins = totalMins % 60;
    const label = hrs > 0 ? (mins > 0 ? `${hrs} س و ${mins} د` : `${hrs} س`) : `${mins} د`;
    return { expired: false, remainingMs, remainingLabel: label };
  }

  window.addEventListener('online', () => { flushSyncQueue(); });

  return {
    KEYS, load, save,
    EXTRA_VISIT_TTL_MS, getExtraExpiryInfo,
    getCloudConfig, setCloudConfig, isCloudReady,
    getBranding, saveBranding, applyBrandingToDOM,
    getUsers, saveUsers, upsertUser, deleteUser,
    getProducts, saveProducts,
    getRoutes, saveRoutes,
    getCustomerItems, saveCustomerItems,
    getCustomerPins, setCustomerPin, clearCustomerPin,
    getVisits, saveVisit,
    getPhotos, savePhoto,
    getShelfChecks, saveShelfCheck,
    getExtraRequests, saveExtraRequest,
    getSyncQueue, enqueueSync, flushSyncQueue, pullAllFromCloud
  };
})();
