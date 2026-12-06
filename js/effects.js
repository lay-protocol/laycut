const Effects = {
  COLOR_PRESETS: {
    none:      { label: 'ต้นฉบับ',       filter: '' },
    cinematic: { label: 'ภาพยนตร์',     filter: 'contrast(114%) saturate(88%) brightness(96%) sepia(12%)' },
    cyberpunk: { label: 'ไซเบอร์พังก์', filter: 'contrast(124%) saturate(155%) hue-rotate(-12deg)' },
    vintage:   { label: 'ฟิล์มวินเทจ',  filter: 'sepia(34%) contrast(94%) brightness(103%) saturate(82%)' },
    bw:        { label: 'ขาวดำดุดัน',   filter: 'grayscale(100%) contrast(132%) brightness(96%)' },
    warm:      { label: 'โทนอุ่นละมุน', filter: 'sepia(20%) saturate(122%) brightness(104%)' },
    cold:      { label: 'โทนเย็นดาร์ก', filter: 'hue-rotate(14deg) saturate(110%) brightness(94%) contrast(110%)' }
  },

  FX_TYPES: {
    none:  { label: 'ไม่มีเอฟเฟกต์' },
    shake: { label: 'กล้องสั่น (Shake)' },
    pulse: { label: 'กระแทกจังหวะ (Pulse)' },
    flash: { label: 'แฟลชกระพริบ (Flash)' },
    drift: { label: 'ลอยตัว (Float)' }
  },

  activeTab: 'color',
  chromaCanvas: document.createElement('canvas'),
  chromaCtx: null,

  getDefaultColor() {
    return { preset: 'none', brightness: 100, contrast: 100, saturate: 100, blur: 0 };
  },

  getDefaultFx() {
    return { type: 'none', intensity: 50, speed: 1.5 };
  },

  getDefaultChroma() {
    return { enabled: false, keyColor: '#00ff00', tolerance: 48, smoothness: 12 };
  },

  ensureClipProps(clip) {
    if (!clip.color) clip.color = this.getDefaultColor();
    if (!clip.fx) clip.fx = this.getDefaultFx();
    if (!clip.chroma) clip.chroma = this.getDefaultChroma();
  },

  // สร้างชุดคำสั่ง Filter สำหรับ Canvas 2D
  getCanvasFilterString(clip) {
    if (!clip || !clip.color) return 'none';
    const c = clip.color;
    const parts = [];
    const presetStr = this.COLOR_PRESETS[c.preset]?.filter || '';
    if (presetStr) parts.push(presetStr);
    if (c.brightness !== undefined && c.brightness !== 100) parts.push(`brightness(${c.brightness}%)`);
    if (c.contrast !== undefined && c.contrast !== 100) parts.push(`contrast(${c.contrast}%)`);
    if (c.saturate !== undefined && c.saturate !== 100) parts.push(`saturate(${c.saturate}%)`);
    if (c.blur !== undefined && c.blur > 0) parts.push(`blur(${c.blur}px)`);
    return parts.length > 0 ? parts.join(' ') : 'none';
  },

  // คำนวณแรงสั่น / การซูมกระแทก / แสงแฟลช ณ เวลาปัจจุบัน
  evaluateEffectOffset(clip, globalTime) {
    const out = { dx: 0, dy: 0, dScale: 0, dRot: 0, flashAlpha: 0 };
    if (!clip || !clip.fx || clip.fx.type === 'none') return out;

    const localT = Math.max(0, globalTime - clip.start);
    const amp = (clip.fx.intensity ?? 50) / 100; // 0.0 - 1.0
    const spd = clip.fx.speed ?? 1.5;

    if (clip.fx.type === 'shake') {
      const w = localT * spd * 26;
      const maxShift = 22 * amp;
      out.dx = (Math.sin(w) * 0.65 + Math.cos(w * 1.73) * 0.35) * maxShift;
      out.dy = (Math.cos(w * 1.15) * 0.65 + Math.sin(w * 2.1) * 0.35) * maxShift;
      out.dRot = Math.sin(w * 0.9) * (4.5 * amp);
    } else if (clip.fx.type === 'pulse') {
      const cycle = (localT * spd * 1.6) % 1;
      const kick = Math.pow(1 - cycle, 3);
      out.dScale = kick * (0.28 * amp);
    } else if (clip.fx.type === 'flash') {
      const cycle = (localT * spd * 2.0) % 1;
      const spike = Math.pow(1 - cycle, 4);
      out.flashAlpha = Math.min(0.85, spike * (0.8 * amp));
    } else if (clip.fx.type === 'drift') {
      const w = localT * spd * 3.2;
      out.dx = Math.sin(w) * (14 * amp);
      out.dy = Math.cos(w * 0.85) * (14 * amp);
      out.dRot = Math.sin(w * 0.6) * (2.5 * amp);
    }
    return out;
  },

  // ประมวลผลลบพื้นหลัง (Chroma Key) ด้วย Offscreen Canvas
  processVisualSource(clip) {
    if (!clip || !clip.el) return null;
    if (!clip.chroma || !clip.chroma.enabled) return clip.el;

    const rawW = clip.el.videoWidth || clip.el.width || 360;
    const rawH = clip.el.videoHeight || clip.el.height || 640;
    if (!rawW || !rawH) return clip.el;

    // จำกัดขนาดบัฟเฟอร์พรีวิวไม่เกิน 640px เพื่อความลื่น 60fps บนมือถือ
    const maxDim = 640;
    const ratio = Math.min(1, maxDim / Math.max(rawW, rawH));
    const w = Math.max(1, Math.round(rawW * ratio));
    const h = Math.max(1, Math.round(rawH * ratio));

    if (!this.chromaCtx) {
      this.chromaCtx = this.chromaCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (this.chromaCanvas.width !== w || this.chromaCanvas.height !== h) {
      this.chromaCanvas.width = w;
      this.chromaCanvas.height = h;
    }

    const ctx = this.chromaCtx;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(clip.el, 0, 0, w, h);

    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;
    const [tr, tg, tb] = this.hexToRgb(clip.chroma.keyColor || '#00ff00');
    const tol = clip.chroma.tolerance ?? 48;
    const smooth = Math.max(1, clip.chroma.smoothness ?? 12);
    const outer = tol + smooth;

    for (let i = 0; i < data.length; i += 4) {
      const dr = data[i] - tr;
      const dg = data[i + 1] - tg;
      const db = data[i + 2] - tb;
      const dist = Math.sqrt(dr * dr + dg * dg + db * db);

      if (dist <= tol) {
        data[i + 3] = 0;
      } else if (dist < outer) {
        const factor = (dist - tol) / smooth;
        data[i + 3] = Math.round(data[i + 3] * factor);
      }
    }

    ctx.putImageData(imgData, 0, 0);
    return this.chromaCanvas;
  },

  hexToRgb(hex) {
    const clean = hex.replace('#', '');
    const num = parseInt(clean.length === 3 ? clean.split('').map(x => x + x).join('') : clean, 16);
    return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
  },

  // เปิดหน้าต่าง Effects & Color Studio
  openModal(tab = 'color') {
    const clip = Store.getSelected();
    if (!clip || (clip.track !== 'main' && clip.track !== 'overlay' && clip.track !== 'text')) {
      return Store.toast('แตะเลือกคลิปวิดีโอ ภาพซ้อน หรือข้อความก่อนปรับเอฟเฟกต์', true);
    }
    this.ensureClipProps(clip);
    this.switchTab(tab);
    document.getElementById('effectsModal').classList.remove('hidden');
  },

  switchTab(tab) {
    this.activeTab = tab;
    document.querySelectorAll('#fxTabBar .fx-tab-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    this.renderModalBody();
  },

  renderModalBody() {
    const body = document.getElementById('effectsModalBody');
    const clip = Store.getSelected();
    if (!body || !clip) return;
    this.ensureClipProps(clip);

    if (this.activeTab === 'color') {
      const c = clip.color;
      const presetButtons = Object.entries(this.COLOR_PRESETS).map(([key, item]) => `
        <button type="button" class="option-pill ${c.preset === key ? 'active' : ''}" onclick="Effects.setColorPreset('${key}')">${item.label}</button>
      `).join('');

      body.innerHTML = `
        <p style="font-size:0.74rem; color:var(--text-sub); margin-bottom:8px;">โทนสีสำเร็จรูป (Color Presets)</p>
        <div class="curve-presets" style="margin-bottom:14px;">${presetButtons}</div>
        <div class="fx-slider-row">
          <span>ความสว่าง (Brightness)</span>
          <b id="val-brightness">${c.brightness}%</b>
        </div>
        <input type="range" class="full-slider" min="40" max="160" value="${c.brightness}" oninput="Effects.updateColorProp('brightness', +this.value)">

        <div class="fx-slider-row">
          <span>ความคมชัด (Contrast)</span>
          <b id="val-contrast">${c.contrast}%</b>
        </div>
        <input type="range" class="full-slider" min="40" max="160" value="${c.contrast}" oninput="Effects.updateColorProp('contrast', +this.value)">

        <div class="fx-slider-row">
          <span>ความสดสี (Saturation)</span>
          <b id="val-saturate">${c.saturate}%</b>
        </div>
        <input type="range" class="full-slider" min="0" max="200" value="${c.saturate}" oninput="Effects.updateColorProp('saturate', +this.value)">

        <div class="fx-slider-row">
          <span>ความเบลอ (Blur)</span>
          <b id="val-blur">${c.blur}px</b>
        </div>
        <input type="range" class="full-slider" min="0" max="15" step="0.5" value="${c.blur}" oninput="Effects.updateColorProp('blur', +this.value)">
      `;
    } else if (this.activeTab === 'fx') {
      const fx = clip.fx;
      const fxButtons = Object.entries(this.FX_TYPES).map(([key, item]) => `
        <button type="button" class="option-pill ${fx.type === key ? 'active' : ''}" onclick="Effects.setFxType('${key}')">${item.label}</button>
      `).join('');

      body.innerHTML = `
        <p style="font-size:0.74rem; color:var(--text-sub); margin-bottom:8px;">รูปแบบเอฟเฟกต์เคลื่อนไหว (Motion FX)</p>
        <div class="curve-presets" style="margin-bottom:14px;">${fxButtons}</div>

        <div class="fx-slider-row">
          <span>ความแรงเอฟเฟกต์ (Intensity)</span>
          <b id="val-fx-intensity">${fx.intensity}%</b>
        </div>
        <input type="range" class="full-slider" min="5" max="100" value="${fx.intensity}" oninput="Effects.updateFxProp('intensity', +this.value)">

        <div class="fx-slider-row">
          <span>ความเร็วรอบ (Speed)</span>
          <b id="val-fx-speed">${fx.speed}x</b>
        </div>
        <input type="range" class="full-slider" min="0.5" max="3.0" step="0.1" value="${fx.speed}" oninput="Effects.updateFxProp('speed', +this.value)">
      `;
    } else if (this.activeTab === 'chroma') {
      if (clip.track === 'text') {
        body.innerHTML = `<div style="padding:24px 12px; text-align:center; color:var(--text-dim); font-size:0.8rem;">ฟังก์ชันลบพื้นหลัง (Chroma Key) ใช้ได้เฉพาะคลิปวิดีโอและรูปภาพครับ</div>`;
        return;
      }
      const ch = clip.chroma;
      body.innerHTML = `
        <div style="display:flex; align-items:center; justify-content:space-between; background:var(--bg-surface); border:1px solid var(--border); padding:10px 12px; border-radius:11px; margin-bottom:14px;">
          <span style="font-size:0.82rem; font-weight:700;">เปิดใช้งานลบพื้นหลัง (Chroma Key)</span>
          <input type="checkbox" style="width:18px; height:18px; accent-color:var(--cyan); cursor:pointer;" ${ch.enabled ? 'checked' : ''} onchange="Effects.toggleChroma(this.checked)">
        </div>

        <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:14px; gap:8px;">
          <span style="font-size:0.76rem; color:var(--text-sub);">สีที่ต้องการลบ</span>
          <div style="display:flex; align-items:center; gap:6px;">
            <button type="button" class="swatch-btn" style="background:#00ff00;" title="ฉากเขียว" onclick="Effects.updateChromaProp('keyColor', '#00ff00')"></button>
            <button type="button" class="swatch-btn" style="background:#0047ff;" title="ฉากน้ำเงิน" onclick="Effects.updateChromaProp('keyColor', '#0047ff')"></button>
            <button type="button" class="swatch-btn" style="background:#000000;" title="ฉากดำ" onclick="Effects.updateChromaProp('keyColor', '#000000')"></button>
            <input type="color" id="chromaColorInput" value="${ch.keyColor}" style="width:28px; height:26px; border:1px solid var(--border-strong); border-radius:6px; background:transparent; cursor:pointer;" oninput="Effects.updateChromaProp('keyColor', this.value)">
          </div>
        </div>

        <div class="fx-slider-row">
          <span>ความครอบคลุมสี (Tolerance)</span>
          <b id="val-ch-tol">${ch.tolerance}</b>
        </div>
        <input type="range" class="full-slider" min="5" max="150" value="${ch.tolerance}" oninput="Effects.updateChromaProp('tolerance', +this.value)">

        <div class="fx-slider-row">
          <span>ความเนียนขอบ (Edge Feather)</span>
          <b id="val-ch-smooth">${ch.smoothness}</b>
        </div>
        <input type="range" class="full-slider" min="0" max="45" value="${ch.smoothness}" oninput="Effects.updateChromaProp('smoothness', +this.value)">
      `;
    }
  },

  setColorPreset(preset) {
    const clip = Store.getSelected();
    if (!clip) return;
    Store.snapshot();
    clip.color.preset = preset;
    this.renderModalBody();
    Timeline.refresh();
  },

  updateColorProp(key, val) {
    const clip = Store.getSelected();
    if (!clip) return;
    clip.color[key] = val;
    const lbl = document.getElementById('val-' + key);
    if (lbl) lbl.textContent = val + (key === 'blur' ? 'px' : '%');
    Renderer.render();
  },

  setFxType(type) {
    const clip = Store.getSelected();
    if (!clip) return;
    Store.snapshot();
    clip.fx.type = type;
    this.renderModalBody();
    Timeline.refresh();
  },

  updateFxProp(key, val) {
    const clip = Store.getSelected();
    if (!clip) return;
    clip.fx[key] = val;
    const lbl = document.getElementById('val-fx-' + key);
    if (lbl) lbl.textContent = val + (key === 'speed' ? 'x' : '%');
    Renderer.render();
  },

  toggleChroma(enabled) {
    const clip = Store.getSelected();
    if (!clip) return;
    Store.snapshot();
    clip.chroma.enabled = enabled;
    Timeline.refresh();
  },

  updateChromaProp(key, val) {
    const clip = Store.getSelected();
    if (!clip) return;
    clip.chroma[key] = val;
    if (key === 'keyColor') {
      const picker = document.getElementById('chromaColorInput');
      if (picker) picker.value = val;
    } else if (key === 'tolerance') {
      const lbl = document.getElementById('val-ch-tol');
      if (lbl) lbl.textContent = val;
    } else if (key === 'smoothness') {
      const lbl = document.getElementById('val-ch-smooth');
      if (lbl) lbl.textContent = val;
    }
    Renderer.render();
  },

  resetCurrentTab() {
    const clip = Store.getSelected();
    if (!clip) return;
    Store.snapshot();
    if (this.activeTab === 'color') clip.color = this.getDefaultColor();
    else if (this.activeTab === 'fx') clip.fx = this.getDefaultFx();
    else if (this.activeTab === 'chroma') clip.chroma = this.getDefaultChroma();
    this.renderModalBody();
    Timeline.refresh();
    Store.toast('รีเซ็ตค่าเรียบร้อยแล้ว');
  }
};
