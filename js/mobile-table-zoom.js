// ==================== MOBILE SUPERVISOR TABLE FIT-TO-PHONE + PINCH-TO-ZOOM ====================
// Auto-scales wide tables to fit the phone width at a glance, AND supports crisp 2-finger pinch-to-zoom,
// double-tap zoom toggle, and quick (-) / fit / (+) controls. Desktop layout is untouched.
(function initMobileTableZoom() {
  if (typeof window === 'undefined') return;
  const mq = window.matchMedia('(max-width: 860px)');
  const stateMap = new WeakMap();

  function getDist(t1, t2) {
    const dx = t1.clientX - t2.clientX;
    const dy = t1.clientY - t2.clientY;
    return Math.hypot(dx, dy);
  }

  function applyZoom(wrap, table, z, userManual = false) {
    const st = stateMap.get(wrap);
    if (!st) return;
    const clamped = Math.max(st.fitZoom, Math.min(2.5, Number(z) || 1));
    st.currentZoom = clamped;
    if (userManual) st.manualZoom = true;
    table.style.zoom = clamped >= 0.995 ? '1' : clamped.toFixed(3);
    if (st.pctEl) st.pctEl.textContent = `${Math.round(clamped * 100)}%`;
  }

  function measureAndFit(wrap, forceFit = false) {
    const table = wrap.querySelector('.admin-table');
    if (!table) return;
    const st = stateMap.get(wrap);
    if (!st) return;

    if (!mq.matches) {
      table.style.zoom = '';
      if (st.bar) st.bar.style.display = 'none';
      return;
    }

    if (st.bar) st.bar.style.display = 'flex';
    const wrapWidth = wrap.clientWidth;
    if (!wrapWidth || wrapWidth < 80) return;

    // Measure natural unzoomed table width cleanly
    const prevZoom = table.style.zoom;
    table.style.zoom = '1';
    const naturalW = table.scrollWidth || table.offsetWidth;
    table.style.zoom = prevZoom;

    if (!naturalW || naturalW < 80) return;
    const fit = Math.max(0.40, Math.min(1, (wrapWidth - 2) / naturalW));
    st.fitZoom = fit;

    if (forceFit || !st.manualZoom) {
      st.manualZoom = false;
      applyZoom(wrap, table, fit, false);
    } else if (st.currentZoom < fit) {
      applyZoom(wrap, table, fit, true);
    }
  }

  function enhanceTableWrap(wrap) {
    if (stateMap.has(wrap)) return;
    const table = wrap.querySelector('.admin-table');
    if (!table) return;

    // Create slim mobile-only zoom helper bar right above the table
    const bar = document.createElement('div');
    bar.className = 'mobile-zoom-bar';
    bar.innerHTML = `
      <span>🔍 قرّب بأصبعيك للتكبير أو اسحب</span>
      <div class="mobile-zoom-btns">
        <button type="button" data-z="out" title="تصغير">−</button>
        <button type="button" data-z="fit" title="ملاءمة للشاشة"><span data-z-pct>100%</span></button>
        <button type="button" data-z="in" title="تكبير">+</button>
      </div>
    `;
    wrap.parentNode.insertBefore(bar, wrap);

    const st = {
      bar,
      pctEl: bar.querySelector('[data-z-pct]'),
      fitZoom: 1,
      currentZoom: 1,
      manualZoom: false,
      pinchStartDist: 0,
      pinchStartZoom: 1,
      pinching: false,
      lastTapTime: 0
    };
    stateMap.set(wrap, st);

    bar.querySelector('[data-z="out"]').addEventListener('click', () => {
      applyZoom(wrap, table, st.currentZoom - 0.18, true);
    });
    bar.querySelector('[data-z="in"]').addEventListener('click', () => {
      applyZoom(wrap, table, st.currentZoom + 0.22, true);
    });
    bar.querySelector('[data-z="fit"]').addEventListener('click', () => {
      measureAndFit(wrap, true);
    });

    // Smooth 2-finger pinch-to-zoom directly on table
    wrap.addEventListener('touchstart', (e) => {
      if (!mq.matches) return;
      if (e.touches.length === 2) {
        st.pinching = true;
        st.pinchStartDist = getDist(e.touches[0], e.touches[1]);
        st.pinchStartZoom = st.currentZoom;
      } else if (e.touches.length === 1) {
        const now = Date.now();
        if (now - st.lastTapTime < 280 && !e.target.closest('a, button, input, select')) {
          // Double-tap toggles between Fit-to-Phone and readable zoom (1.15x)
          if (st.currentZoom <= st.fitZoom + 0.08) {
            applyZoom(wrap, table, Math.min(1.4, Math.max(1.0, st.fitZoom * 1.9)), true);
          } else {
            measureAndFit(wrap, true);
          }
          st.lastTapTime = 0;
        } else {
          st.lastTapTime = now;
        }
      }
    }, { passive: true });

    wrap.addEventListener('touchmove', (e) => {
      if (!mq.matches || !st.pinching || e.touches.length !== 2 || !st.pinchStartDist) return;
      e.preventDefault();
      const newDist = getDist(e.touches[0], e.touches[1]);
      const ratio = newDist / st.pinchStartDist;
      applyZoom(wrap, table, st.pinchStartZoom * ratio, true);
    }, { passive: false });

    wrap.addEventListener('touchend', (e) => {
      if (e.touches.length < 2) {
        st.pinching = false;
        st.pinchStartDist = 0;
      }
    }, { passive: true });

    // Refit automatically whenever rows update inside tbody
    const tbody = table.querySelector('tbody');
    if (tbody && 'MutationObserver' in window) {
      let t = null;
      new MutationObserver(() => {
        clearTimeout(t);
        t = setTimeout(() => measureAndFit(wrap, false), 60);
      }).observe(tbody, { childList: true, subtree: false });
    }

    measureAndFit(wrap, true);
  }

  function refreshAllTables(forceFit = false) {
    document.querySelectorAll('.table-scroll').forEach(wrap => {
      enhanceTableWrap(wrap);
      measureAndFit(wrap, forceFit);
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    refreshAllTables(true);
    // Refit when switching tabs or expanding collapsible accordions
    document.addEventListener('click', (e) => {
      if (e.target.closest('[data-atab], [data-acc-toggle], #extraReqHeaderToggle, #monthlyCovToggle')) {
        setTimeout(() => refreshAllTables(false), 120);
      }
    });
    window.addEventListener('resize', () => refreshAllTables(false));
    window.addEventListener('orientationchange', () => setTimeout(() => refreshAllTables(true), 220));
    if (mq.addEventListener) mq.addEventListener('change', () => refreshAllTables(true));
  });
})();
