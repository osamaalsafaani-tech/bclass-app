// ==================== CAMERA, CASHIER BEEP & STAMPED PHOTO COMPRESSION ====================
window.CAM_UTILS = (() => {
  let audioCtx = null;

  function unlockAudio() {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch {}
  }

  function playScanBeep(success = true) {
    try {
      unlockAudio();
      if (!audioCtx) return;
      const now = audioCtx.currentTime;
      if (success) {
        const osc = audioCtx.createOscillator();
        const gain = audioCtx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(2650, now);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.35, now + 0.008);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
        osc.connect(gain);
        gain.connect(audioCtx.destination);
        osc.start(now);
        osc.stop(now + 0.12);
        if (navigator.vibrate) navigator.vibrate(55);
      } else {
        [0, 0.14].forEach((offset) => {
          const osc = audioCtx.createOscillator();
          const gain = audioCtx.createGain();
          osc.type = 'triangle';
          osc.frequency.setValueAtTime(380, now + offset);
          gain.gain.setValueAtTime(0.25, now + offset);
          gain.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.1);
          osc.connect(gain);
          gain.connect(audioCtx.destination);
          osc.start(now + offset);
          osc.stop(now + offset + 0.11);
        });
        if (navigator.vibrate) navigator.vibrate([70, 50, 70]);
      }
    } catch {}
  }

  // Compress captured image & burn timestamp + customer name + subtle logo/signature watermark
  function compressAndStampPhoto(file, meta = {}) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Failed to read image'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image'));
        img.onload = () => {
          const maxDim = 1024;
          let w = img.width;
          let h = img.height;
          if (w > maxDim || h > maxDim) {
            const ratio = Math.min(maxDim / w, maxDim / h);
            w = Math.round(w * ratio);
            h = Math.round(h * ratio);
          }

          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);

          // Semi-transparent bottom stamp bar (3 crisp lines: Customer/Rep, Location/GPS, Date/Time)
          const barH = Math.max(76, Math.round(h * 0.14));
          ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
          ctx.fillRect(0, h - barH, w, barH);

          const fontSize = Math.max(13, Math.round(barH * 0.23));
          ctx.fillStyle = '#ffffff';
          ctx.font = `bold ${fontSize}px Cairo, Segoe UI, sans-serif`;
          ctx.textBaseline = 'top';

          const nowStr = new Date().toLocaleString('en-GB', {
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit'
          });
          const locTxt = meta.locationLabel ? `${meta.locationLabel} • ` : '';
          const gpsTxt = meta.gps ? `GPS: ${meta.gps.lat.toFixed(5)}, ${meta.gps.lng.toFixed(5)}` : '';
          const repLabel = meta.repName ? `${meta.repName}${meta.repCode ? ` (#${meta.repCode})` : ''}` : '';
          const line1 = `${meta.customerName || 'Route Plan'}${repLabel ? ` | ${repLabel}` : ''}`;
          const line2 = `📅 ${nowStr}`;
          const line3 = `📍 ${locTxt}${gpsTxt}`;

          ctx.fillText(line1, 14, h - barH + 8, w - 28);
          ctx.fillStyle = '#fbbf24';
          ctx.font = `600 ${Math.max(11, fontSize - 1)}px Segoe UI, sans-serif`;
          ctx.fillText(line2, 14, h - barH + 12 + fontSize, w - 28);
          ctx.fillStyle = '#93c5fd';
          ctx.fillText(line3, 14, h - barH + 16 + fontSize * 2, w - 28);

          resolve(canvas.toDataURL('image/jpeg', 0.72));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  return { unlockAudio, playScanBeep, compressAndStampPhoto };
})();
