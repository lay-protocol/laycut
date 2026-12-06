const Animation = {
  PRESETS: {
    linear:    { label: 'เส้นตรง',       bezier: [0.00, 0.00, 1.00, 1.00] },
    easeInOut: { label: 'นุ่มนวล',      bezier: [0.42, 0.00, 0.58, 1.00] },
    easeOut:   { label: 'พุ่งแล้วชะลอ', bezier: [0.16, 1.00, 0.30, 1.00] },
    easeIn:    { label: 'เร่งความเร็ว',  bezier: [0.70, 0.00, 0.84, 0.00] },
    overshoot: { label: 'เด้งดึ๋ง (Pop)', bezier: [0.34, 1.56, 0.64, 1.00] }
  },

  activeSegmentKfId: null,
  draggingHandle: null,
  curveCanvasBound: false,

  // คำนวณค่า Cubic Bezier (รองรับทั้งกราฟปกติและกราฟเด้งเกิน 1.0)
  solveCubicBezier(x1, y1, x2, y2, u) {
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    if (x1 === y1 && x2 === y2) return u;

    const sampleX = (t) => ((1 - 3 * x2 + 3 * x1) * t * t * t) + ((3 * x2 - 6 * x1) * t * t) + (3 * x1 * t);
    const sampleY = (t) => ((1 - 3 * y2 + 3 * y1) * t * t * t) + ((3 * y2 - 6 * y1) * t * t) + (3 * y1 * t);
    const sampleDX = (t) => (3 * (1 - 3 * x2 + 3 * x1) * t * t) + (2 * (3 * x2 - 6 * x1) * t) + (3 * x1);

    let t = u;
    for (let i = 0; i < 6; i++) {
      const xErr = sampleX(t) - u;
      if (Math.abs(xErr) < 1e-5) break;
      const dx = sampleDX(t);
      if (Math.abs(dx) < 1e-6) break;
      t -= xErr / dx;
    }

    if (t < 0 || t > 1 || Number.isNaN(t)) {
      let lo = 0, hi = 1;
      t = u;
      for (let i = 0; i < 12; i++) {
        const xMid = sampleX(t);
        if (Math.abs(xMid - u) < 1e-5) break;
        if (xMid < u) lo = t; else hi = t;
        t = (lo + hi) * 0.5;
      }
    }
    return sampleY(Math.max(0, Math.min(1, t)));
  },

  // คำนวณตำแหน่ง/ขนาด/มุมหมุน/ความโปร่งแสง ณ เวลา globalTime
  evaluateTransform(clip, globalTime) {
    const base = clip.transform || { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 };
    const kfs = clip.keyframes;
    if (!kfs || kfs.length === 0) return base;

    const sorted = [...kfs].sort((a, b) => a.time - b.time);
    const localT = Math.max(0, Math.min(clip.duration, globalTime - clip.start));

    if (localT <= sorted[0].time) {
      return {
        x: sorted[0].x,
        y: sorted[0].y,
        scale: sorted[0].scale,
        rotation: sorted[0].rotation,
        opacity: sorted[0].opacity ?? 1
      };
    }

    const last = sorted[sorted.length - 1];
    if (localT >= last.time) {
      return {
        x: last.x,
        y: last.y,
        scale: last.scale,
        rotation: last.rotation,
        opacity: last.opacity ?? 1
      };
    }

    for (let i = 0; i < sorted.length - 1; i++) {
      const k0 = sorted[i];
      const k1 = sorted[i + 1];
      if (localT >= k0.time && localT <= k1.time) {
        const span = k1.time - k0.time;
        if (span <= 0.0001) return { x: k0.x, y: k0.y, scale: k0.scale, rotation: k0.rotation, opacity: k0.opacity ?? 1 };
        const u = (localT - k0.time) / span;
        const bz = k0.bezier || (this.PRESETS[k0.easing] ? this.PRESETS[k0.easing].bezier : [0.42, 0, 0.58, 1]);
        const e = this.solveCubicBezier(bz[0], bz[1], bz[2], bz[3], u);
        return {
          x: k0.x + (k1.x - k0.x) * e,
          y: k0.y + (k1.y - k0.y) * e,
          scale: k0.scale + (k1.scale - k0.scale) * e,
          rotation: k0.rotation + (k1.rotation - k0.rotation) * e,
          opacity: (k0.opacity ?? 1) + ((k1.opacity ?? 1) - (k0.opacity ?? 1)) * e
        };
      }
    }
    return base;
  },

  hasKeyframeNearCurrent(clip) {
    if (!clip || !clip.keyframes) return null;
    const localT = Store.currentTime - clip.start;
    return clip.keyframes.find(k => Math.abs(k.time - localT) <= 0.09) || null;
  },

  // ปักหรือลบ Keyframe ณ ตำแหน่งเส้น Playhead ปัจจุบัน
  toggleKeyframe() {
    const clip = Store.getSelected();
    if (!clip || (clip.track !== 'main' && clip.track !== 'overlay' && clip.track !== 'text')) {
      return Store.toast('แตะเลือกคลิปวิดีโอ ภาพซ้อน หรือข้อความก่อน', true);
    }

    const rawLocalT = Store.currentTime - clip.start;
    if (rawLocalT < -0.05 || rawLocalT > clip.duration + 0.05) {
      return Store.toast('เลื่อนเส้นสีขาวให้อยู่ในช่วงคลิปก่อนปัก Keyframe', true);
    }

    const clampedT = Math.max(0, Math.min(clip.duration, Number(rawLocalT.toFixed(2))));
    if (!clip.keyframes) clip.keyframes = [];

    Store.snapshot();
    const existing = this.hasKeyframeNearCurrent(clip);
    if (existing) {
      clip.keyframes = clip.keyframes.filter(k => k.id !== existing.id);
      Timeline.refresh();
      Store.toast('ลบจุด Keyframe ออกแล้ว');
    } else {
      const cur = this.evaluateTransform(clip, Store.currentTime);
      clip.keyframes.push({
        id: 'kf_' + Date.now(),
        time: clampedT,
        x: Number(cur.x.toFixed(1)),
        y: Number(cur.y.toFixed(1)),
        scale: Number(cur.scale.toFixed(3)),
        rotation: Number(cur.rotation.toFixed(1)),
        opacity: Number((cur.opacity ?? 1).toFixed(2)),
        easing: 'easeInOut',
        bezier: [0.42, 0.00, 0.58, 1.00]
      });
      clip.keyframes.sort((a, b) => a.time - b.time);
      Timeline.refresh();
      Store.toast('ปัก Keyframe ◆ สำเร็จ');
    }
  },

  // อัปเดตค่า Transform และบันทึก Keyframe อัตโนมัติถ้าคลิปเปิดใช้ Keyframe อยู่
  onTransformInput(clip, key, val) {
    if (!clip) return;
    if (!clip.transform) clip.transform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 };
    clip.transform[key] = val;

    if (clip.keyframes && clip.keyframes.length > 0) {
      const rawLocalT = Store.currentTime - clip.start;
      if (rawLocalT >= -0.05 && rawLocalT <= clip.duration + 0.05) {
        const clampedT = Math.max(0, Math.min(clip.duration, Number(rawLocalT.toFixed(2))));
        const near = this.hasKeyframeNearCurrent(clip);
        if (near) {
          near[key] = val;
        } else {
          const cur = this.evaluateTransform(clip, Store.currentTime);
          cur[key] = val;
          clip.keyframes.push({
            id: 'kf_' + Date.now(),
            time: clampedT,
            x: Number(cur.x.toFixed(1)),
            y: Number(cur.y.toFixed(1)),
            scale: Number(cur.scale.toFixed(3)),
            rotation: Number(cur.rotation.toFixed(1)),
            opacity: Number((cur.opacity ?? 1).toFixed(2)),
            easing: 'easeInOut',
            bezier: [0.42, 0.00, 0.58, 1.00]
          });
          clip.keyframes.sort((a, b) => a.time - b.time);
          Timeline.renderKeyframeMarkers();
        }
      }
    }
    Renderer.render();
  },

  // กระโดดไปยัง Keyframe ก่อนหน้า (-1) หรือถัดไป (+1)
  jumpKeyframe(dir) {
    const clip = Store.getSelected();
    if (!clip || !clip.keyframes || clip.keyframes.length === 0) {
      return Store.toast('คลิปนี้ยังไม่มี Keyframe', true);
    }
    const sorted = [...clip.keyframes].sort((a, b) => a.time - b.time);
    const localT = Store.currentTime - clip.start;
    let target = null;

    if (dir < 0) {
      for (let i = sorted.length - 1; i >= 0; i--) {
        if (sorted[i].time < localT - 0.06) { target = sorted[i]; break; }
      }
    } else {
      for (let i = 0; i < sorted.length; i++) {
        if (sorted[i].time > localT + 0.06) { target = sorted[i]; break; }
      }
    }

    if (!target) return Store.toast(dir < 0 ? 'อยู่ที่จุดแรกสุดแล้ว' : 'อยู่ที่จุดสุดท้ายแล้ว');
    Store.currentTime = Math.max(0, Math.min(Store.totalDuration, clip.start + target.time));
    const scrollEl = document.getElementById('timelineScroll');
    if (scrollEl) {
      Timeline.isSyncingScroll = true;
      scrollEl.scrollLeft = Store.currentTime * Store.pxPerSec;
      Timeline.isSyncingScroll = false;
    }
    Timeline.syncMedia(false);
    Timeline.renderInspector();
    Renderer.render();
  },

  // เปิดหน้าต่างกราฟความเร็ว (Velocity Curve)
  openCurveModal() {
    const clip = Store.getSelected();
    if (!clip || !clip.keyframes || clip.keyframes.length < 2) {
      return Store.toast('ปัก Keyframe อย่างน้อย 2 จุดก่อนปรับกราฟความเร็ว', true);
    }

    const sorted = [...clip.keyframes].sort((a, b) => a.time - b.time);
    const localT = Store.currentTime - clip.start;
    let segIdx = 0;
    for (let i = 0; i < sorted.length - 1; i++) {
      if (localT >= sorted[i].time - 0.05 && localT <= sorted[i + 1].time + 0.05) {
        segIdx = i;
        break;
      }
      if (localT > sorted[i + 1].time) segIdx = i;
    }

    const segKf = sorted[segIdx];
    this.activeSegmentKfId = segKf.id;
    if (!segKf.bezier) segKf.bezier = [0.42, 0.00, 0.58, 1.00];

    this.highlightCurvePreset(segKf.easing || 'custom');
    document.getElementById('curveModal').classList.remove('hidden');
    this.bindCurveCanvasEvents();
    this.drawCurveCanvas();
  },

  getActiveSegmentKf() {
    const clip = Store.getSelected();
    if (!clip || !clip.keyframes) return null;
    return clip.keyframes.find(k => k.id === this.activeSegmentKfId) || null;
  },

  selectCurvePreset(presetKey) {
    const kf = this.getActiveSegmentKf();
    const preset = this.PRESETS[presetKey];
    if (!kf || !preset) return;
    Store.snapshot();
    kf.easing = presetKey;
    kf.bezier = [...preset.bezier];
    this.highlightCurvePreset(presetKey);
    this.drawCurveCanvas();
    Renderer.render();
  },

  highlightCurvePreset(key) {
    document.querySelectorAll('#curvePresetPills .option-pill').forEach(el => {
      el.classList.toggle('active', el.dataset.curve === key);
    });
  },

  // วาดกราฟเส้นโค้งและจุดจับ 2 จุดบน Canvas
  drawCurveCanvas() {
    const canvas = document.getElementById('curveCanvas');
    const kf = this.getActiveSegmentKf();
    if (!canvas || !kf) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    const padX = 28;
    const padY = 38;
    const plotW = w - padX * 2;
    const plotH = h - padY * 2;

    const toPx = (nx, ny) => [padX + nx * plotW, padY + (1 - ny) * plotH];

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = '#07090f';
    ctx.fillRect(0, 0, w, h);

    // ตาราง Grid
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i++) {
      const gx = padX + (plotW / 4) * i;
      const gy = padY + (plotH / 4) * i;
      ctx.beginPath(); ctx.moveTo(gx, padY); ctx.lineTo(gx, padY + plotH); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(padX, gy); ctx.lineTo(padX + plotW, gy); ctx.stroke();
    }

    const [p0x, p0y] = toPx(0, 0);
    const [p3x, p3y] = toPx(1, 1);
    const [x1, y1, x2, y2] = kf.bezier;
    const [p1x, p1y] = toPx(x1, y1);
    const [p2x, p2y] = toPx(x2, y2);

    // เส้นแขนจับ (Tangent Handles)
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(p0x, p0y); ctx.lineTo(p1x, p1y); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(p3x, p3y); ctx.lineTo(p2x, p2y); ctx.stroke();
    ctx.setLineDash([]);

    // เส้นกราฟหลัก
    ctx.strokeStyle = '#00f0ff';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(p0x, p0y);
    ctx.bezierCurveTo(p1x, p1y, p2x, p2y, p3x, p3y);
    ctx.stroke();

    // จุดปลาย 2 ด้าน
    [ [p0x, p0y], [p3x, p3y] ].forEach(([x, y]) => {
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.arc(x, y, 4.5, 0, Math.PI * 2); ctx.fill();
    });

    // จุดจับ P1 (ฟ้า) และ P2 (ม่วง)
    ctx.fillStyle = '#00f0ff';
    ctx.beginPath(); ctx.arc(p1x, p1y, 8, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#020617'; ctx.lineWidth = 2; ctx.stroke();

    ctx.fillStyle = '#a855f7';
    ctx.beginPath(); ctx.arc(p2x, p2y, 8, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#020617'; ctx.lineWidth = 2; ctx.stroke();

    const labelEl = document.getElementById('curveCoordText');
    if (labelEl) {
      labelEl.textContent = `(${x1.toFixed(2)}, ${y1.toFixed(2)}) → (${x2.toFixed(2)}, ${y2.toFixed(2)})`;
    }
  },

  bindCurveCanvasEvents() {
    if (this.curveCanvasBound) return;
    const canvas = document.getElementById('curveCanvas');
    if (!canvas) return;
    this.curveCanvasBound = true;

    const padX = 28, padY = 38;
    const getNormCoords = (ev) => {
      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;
      const cx = (ev.clientX - rect.left) * scaleX;
      const cy = (ev.clientY - rect.top) * scaleY;
      const plotW = canvas.width - padX * 2;
      const plotH = canvas.height - padY * 2;
      const nx = Math.max(0, Math.min(1, (cx - padX) / plotW));
      const ny = Math.max(-0.45, Math.min(1.45, 1 - (cy - padY) / plotH));
      return { cx, cy, nx, ny, plotW, plotH };
    };

    canvas.addEventListener('pointerdown', (ev) => {
      const kf = this.getActiveSegmentKf();
      if (!kf) return;
      const { cx, cy, plotW, plotH } = getNormCoords(ev);
      const p1x = padX + kf.bezier[0] * plotW;
      const p1y = padY + (1 - kf.bezier[1]) * plotH;
      const p2x = padX + kf.bezier[2] * plotW;
      const p2y = padY + (1 - kf.bezier[3]) * plotH;

      const d1 = Math.hypot(cx - p1x, cy - p1y);
      const d2 = Math.hypot(cx - p2x, cy - p2y);
      if (d1 < 28 || d2 < 28) {
        Store.snapshot();
        this.draggingHandle = d1 <= d2 ? 1 : 2;
        canvas.setPointerCapture(ev.pointerId);
      }
    });

    canvas.addEventListener('pointermove', (ev) => {
      if (!this.draggingHandle) return;
      const kf = this.getActiveSegmentKf();
      if (!kf) return;
      const { nx, ny } = getNormCoords(ev);
      if (this.draggingHandle === 1) {
        kf.bezier[0] = Number(nx.toFixed(2));
        kf.bezier[1] = Number(ny.toFixed(2));
      } else {
        kf.bezier[2] = Number(nx.toFixed(2));
        kf.bezier[3] = Number(ny.toFixed(2));
      }
      kf.easing = 'custom';
      this.highlightCurvePreset('custom');
      this.drawCurveCanvas();
      Renderer.render();
    });

    const endDrag = () => { this.draggingHandle = null; };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
  }
};
