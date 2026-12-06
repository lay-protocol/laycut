const Timeline = {
  lastTick: 0,
  isSyncingScroll: false,
  _uidCounter: 0,

  init() {
    Store.init();
    this.refresh();
  },

  // สร้าง id ที่ไม่ซ้ำกัน (กัน Date.now() ซ้ำเวลาเพิ่มหลายไฟล์พร้อมกัน)
  uid(prefix) {
    this._uidCounter = (this._uidCounter + 1) % 1000000;
    return prefix + '_' + Date.now() + '_' + this._uidCounter;
  },

  // ตรวจว่า Animation ของโปรเจกต์โหลดจริง (ชื่อ Animation ซ้ำกับ built-in ของเบราว์เซอร์)
  hasAnim(fnName) {
    return typeof Animation !== 'undefined' && typeof Animation[fnName] === 'function';
  },

  getTrackEnd(track) {
    return Store.clips
      .filter(c => c.track === track)
      .reduce((max, c) => Math.max(max, c.start + c.duration), 0);
  },

  initClipDefaults(clip) {
    if (typeof Effects !== 'undefined' && typeof Effects.ensureClipProps === 'function') {
      Effects.ensureClipProps(clip);
    } else {
      clip.color = { preset: 'none', brightness: 100, contrast: 100, saturate: 100, blur: 0 };
      clip.fx = { type: 'none', intensity: 50, speed: 1.5 };
      clip.chroma = { enabled: false, keyColor: '#00ff00', tolerance: 48, smoothness: 12 };
    }
  },

  // ---------- Import ----------

  detectKind(file) {
    const type = (file.type || '').toLowerCase();
    const name = (file.name || '').toLowerCase();
    if (type.startsWith('video/') || /\.(mp4|m4v|mov|webm|mkv|3gp|avi)$/.test(name)) return 'video';
    if (type.startsWith('image/') || /\.(jpg|jpeg|png|gif|webp|bmp|avif|svg|heic|heif)$/.test(name)) return 'image';
    return 'unknown';
  },

  loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error('เปิดรูปไม่ได้ (รูปแบบไฟล์อาจไม่รองรับ เช่น HEIC)'));
      img.src = url;
    });
  },

  loadVideo(url) {
    return new Promise((resolve, reject) => {
      const vid = document.createElement('video');
      vid.preload = 'metadata';
      vid.playsInline = true;
      const timer = setTimeout(() => reject(new Error('โหลดวิดีโอนานเกินไป')), 20000);
      vid.onloadedmetadata = () => { clearTimeout(timer); resolve(vid); };
      vid.onerror = () => { clearTimeout(timer); reject(new Error('เปิดวิดีโอไม่ได้ (รูปแบบไฟล์อาจไม่รองรับ)')); };
      vid.src = url;
    });
  },

  // เพิ่มคลิปเข้าไทม์ไลน์ — ถึงแม้ refresh มีปัญหา คลิปก็ยังถูกเพิ่มแล้ว
  commitClip(clip, message) {
    Store.snapshot();
    Store.clips.push(clip);
    Store.selectedClipId = clip.id;
    try {
      this.refresh();
    } catch (err) {
      console.error('Timeline.refresh error:', err);
      Store.toast('เพิ่มคลิปแล้ว แต่แสดงผลบางส่วนผิดพลาด (ดู Console)', true);
      return;
    }
    Store.toast(message);
  },

  async importMedia(e, track) {
    // คัดลอกรายการไฟล์ไว้ก่อน แล้วค่อยรีเซ็ต input (การรีเซ็ตจะล้าง FileList)
    const files = Array.from((e.target && e.target.files) || []);
    if (e.target) e.target.value = '';
    if (!files.length) return;

    for (const file of files) {
      try {
        await this.importOneMedia(file, track);
      } catch (err) {
        console.error('importMedia error:', err);
        Store.toast(`เพิ่ม "${file.name}" ไม่ได้: ${err && err.message ? err.message : err}`, true);
      }
    }
  },

  async importOneMedia(file, track) {
    const kind = this.detectKind(file);
    if (kind === 'unknown') throw new Error('ไม่รองรับไฟล์ชนิดนี้');

    const url = URL.createObjectURL(file);

    if (kind === 'video') {
      let vid;
      try {
        vid = await this.loadVideo(url);
      } catch (err) {
        URL.revokeObjectURL(url);
        throw err;
      }
      const rawDur = vid.duration;
      const clip = {
        id: this.uid('clip'),
        track,
        mediaType: 'video',
        name: file.name,
        el: vid,
        start: track === 'main' ? this.getTrackEnd('main') : Store.currentTime,
        duration: Math.min(Number.isFinite(rawDur) && rawDur > 0 ? rawDur : 5, 120),
        trimStart: 0,
        speed: 1,
        muted: false,
        keyframes: [],
        transform: { x: 0, y: 0, scale: track === 'overlay' ? 0.55 : 1, rotation: 0, opacity: 1 }
      };
      this.initClipDefaults(clip);
      this.commitClip(clip, `เพิ่มวิดีโอลงแทร็ก ${track}`);
    } else {
      let img;
      try {
        img = await this.loadImage(url);
      } catch (err) {
        URL.revokeObjectURL(url);
        throw err;
      }
      const clip = {
        id: this.uid('clip'),
        track,
        mediaType: 'image',
        name: file.name,
        el: img,
        start: track === 'main' ? this.getTrackEnd('main') : Store.currentTime,
        duration: 3.5,
        trimStart: 0,
        speed: 1,
        keyframes: [],
        transform: { x: 0, y: 0, scale: track === 'overlay' ? 0.55 : 1, rotation: 0, opacity: 1 }
      };
      this.initClipDefaults(clip);
      this.commitClip(clip, 'เพิ่มรูปภาพแล้ว');
    }
  },

  addText() {
    const clip = {
      id: this.uid('txt'),
      track: 'text',
      mediaType: 'text',
      name: 'ข้อความ',
      text: 'LAYCUT STUDIO',
      textColor: '#ffffff',
      glowColor: '#00f0ff',
      textAnim: 'pop',
      fontSize: 30,
      start: Store.currentTime,
      duration: 3.0,
      keyframes: [],
      transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }
    };
    this.initClipDefaults(clip);
    this.commitClip(clip, 'เพิ่มข้อความแล้ว');
  },

  importAudio(e) {
    const file = e.target.files && e.target.files[0];
    if (e.target) {
      // เก็บไฟล์ไว้ในตัวแปรก่อนรีเซ็ต input
      var picked = file;
      e.target.value = '';
    }
    if (!picked) return;

    const url = URL.createObjectURL(picked);
    const aud = new Audio();
    aud.preload = 'metadata';
    aud.onloadedmetadata = () => {
      const clip = {
        id: this.uid('aud'),
        track: 'audio',
        mediaType: 'audio',
        name: picked.name,
        el: aud,
        start: this.getTrackEnd('audio'),
        duration: Math.min(Number.isFinite(aud.duration) && aud.duration > 0 ? aud.duration : 10, 180),
        trimStart: 0,
        volume: 1,
        fadeIn: 0,
        fadeOut: 0,
        peaks: []
      };
      this.commitClip(clip, 'เพิ่มแทร็กเสียงแล้ว');
      if (typeof AudioEngine !== 'undefined' && typeof AudioEngine.extractWaveform === 'function') {
        try { AudioEngine.extractWaveform(clip, url); } catch (err) { console.error(err); }
      }
    };
    aud.onerror = () => {
      URL.revokeObjectURL(url);
      Store.toast('เปิดไฟล์เสียงไม่ได้ (รูปแบบไฟล์อาจไม่รองรับ)', true);
    };
    aud.src = url;
  },

  splitClip() {
    const clip = Store.getSelected();
    if (!clip) return Store.toast('แตะเลือกคลิปที่ต้องการแบ่งก่อน', true);
    const t = Store.currentTime;
    if (t <= clip.start + 0.1 || t >= clip.start + clip.duration - 0.1) {
      return Store.toast('เลื่อนเส้นสีขาวไปตรงจุดที่ต้องการแบ่งก่อน', true);
    }

    Store.snapshot();
    const firstDur = t - clip.start;
    const secondDur = clip.duration - firstDur;
    const splitRatio = firstDur / clip.duration;
    clip.duration = firstDur;

    const clone = JSON.parse(JSON.stringify({ ...clip, el: null }));
    clone.id = this.uid('clip');
    clone.start = t;
    clone.duration = secondDur;
    clone.trimStart = (clip.trimStart || 0) + firstDur * (clip.speed || 1);

    if (Array.isArray(clip.peaks) && clip.peaks.length > 2) {
      const cutIdx = Math.max(1, Math.min(clip.peaks.length - 1, Math.round(clip.peaks.length * splitRatio)));
      clone.peaks = clip.peaks.slice(cutIdx);
      clip.peaks = clip.peaks.slice(0, cutIdx);
    }

    if (clip.keyframes && clip.keyframes.length > 0) {
      clone.keyframes = clip.keyframes
        .filter(k => k.time >= firstDur)
        .map(k => ({ ...k, id: 'kf_' + Date.now() + Math.random(), time: Number((k.time - firstDur).toFixed(2)) }));
      clip.keyframes = clip.keyframes.filter(k => k.time < firstDur);
    }

    if (clip.mediaType === 'video' && clip.el) {
      const v2 = document.createElement('video');
      v2.src = clip.el.src;
      v2.playsInline = true;
      v2.muted = Boolean(clip.muted);
      clone.el = v2;
    } else if (clip.mediaType === 'audio' && clip.el) {
      clone.el = new Audio(clip.el.src);
    } else {
      clone.el = clip.el;
    }

    Store.clips.push(clone);
    Store.selectedClipId = clone.id;
    this.refresh();
    Store.toast('แบ่งฉากเรียบร้อย');
  },

  freezeClip() {
    const clip = Store.getSelected();
    if (!clip || (clip.mediaType !== 'video' && clip.mediaType !== 'image')) {
      return Store.toast('เลือกคลิปวิดีโอหรือรูปภาพก่อนหยุดภาพ', true);
    }
    Store.snapshot();
    const snapCanvas = document.createElement('canvas');
    snapCanvas.width = Renderer.canvas.width;
    snapCanvas.height = Renderer.canvas.height;
    snapCanvas.getContext('2d').drawImage(Renderer.canvas, 0, 0);

    const img = new Image();
    img.onload = () => {
      const frozen = {
        id: this.uid('frz'),
        track: clip.track,
        mediaType: 'image',
        name: 'Freeze Frame',
        el: img,
        start: Store.currentTime,
        duration: 2.0,
        keyframes: [],
        transform: { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 }
      };
      this.initClipDefaults(frozen);
      Store.clips.push(frozen);
      Store.selectedClipId = frozen.id;
      this.refresh();
      Store.toast('สร้างเฟรมภาพนิ่ง 2 วินาทีแล้ว');
    };
    img.onerror = () => Store.toast('สร้างเฟรมภาพนิ่งไม่ได้', true);
    img.src = snapCanvas.toDataURL('image/png');
  },

  duplicateClip() {
    const clip = Store.getSelected();
    if (!clip) return Store.toast('เลือกคลิปที่ต้องการคัดลอกก่อน', true);
    Store.snapshot();
    const copy = JSON.parse(JSON.stringify({ ...clip, el: null }));
    copy.id = this.uid('dup');
    copy.start = clip.start + clip.duration;
    if (clip.mediaType === 'video' && clip.el) {
      const v2 = document.createElement('video');
      v2.src = clip.el.src;
      v2.playsInline = true;
      v2.muted = Boolean(clip.muted);
      copy.el = v2;
    } else if (clip.mediaType === 'audio' && clip.el) {
      copy.el = new Audio(clip.el.src);
    } else {
      copy.el = clip.el;
    }
    Store.clips.push(copy);
    Store.selectedClipId = copy.id;
    this.refresh();
    Store.toast('คัดลอกคลิปแล้ว');
  },

  deleteClip() {
    const clip = Store.getSelected();
    if (!clip) return Store.toast('เลือกคลิปที่ต้องการลบก่อน', true);
    Store.snapshot();
    if (clip.el && clip.el.pause) clip.el.pause();
    Store.clips = Store.clips.filter(c => c.id !== clip.id);
    Store.selectedClipId = null;
    this.refresh();
    Store.toast('ลบคลิปออกจากไทม์ไลน์แล้ว');
  },

  toggleVideoMute() {
    const clip = Store.getSelected();
    if (!clip || clip.mediaType !== 'video') return;
    Store.snapshot();
    clip.muted = !clip.muted;
    if (clip.el) clip.el.muted = clip.muted;
    this.renderInspector();
    Store.toast(clip.muted ? 'ปิดเสียงคลิปวิดีโอแล้ว' : 'เปิดเสียงคลิปวิดีโอแล้ว');
  },

  zoom(delta) {
    Store.pxPerSec = Math.max(25, Math.min(180, Store.pxPerSec + delta));
    this.refresh();
  },

  hasActiveFxOrColor(c) {
    if (!c) return false;
    const colActive = typeof c.color === 'object' && (c.color.preset !== 'none' || c.color.brightness !== 100 || c.color.contrast !== 100 || c.color.saturate !== 100 || c.color.blur > 0);
    const fxActive = c.fx && c.fx.type !== 'none';
    const chActive = c.chroma && c.chroma.enabled;
    return Boolean(colActive || fxActive || chActive);
  },

  refresh() {
    Store.totalDuration = Math.max(10, ...Store.clips.map(c => c.start + c.duration + 2));
    document.getElementById('timelineInner').style.width = (Store.totalDuration * Store.pxPerSec) + 'px';

    const ruler = document.getElementById('timelineRuler');
    ruler.innerHTML = '';
    for (let s = 0; s <= Math.ceil(Store.totalDuration); s++) {
      const tick = document.createElement('div');
      tick.className = 'ruler-tick';
      tick.style.left = (s * Store.pxPerSec) + 'px';
      tick.textContent = s + 's';
      ruler.appendChild(tick);
    }

    ['text', 'overlay', 'main', 'audio'].forEach(t => {
      document.getElementById('lane-' + t).querySelectorAll('.clip-block').forEach(el => el.remove());
    });

    Store.clips.forEach(c => {
      const el = document.createElement('div');
      el.className = `clip-block ${c.track} ${c.id === Store.selectedClipId ? 'selected' : ''}`;
      el.dataset.clipId = c.id;
      el.style.left = (c.start * Store.pxPerSec) + 'px';
      el.style.width = Math.max(26, c.duration * Store.pxPerSec) + 'px';

      if (c.track === 'audio') {
        const peaks = (Array.isArray(c.peaks) && c.peaks.length > 0)
          ? c.peaks
          : [0.3, 0.6, 0.85, 0.45, 0.9, 0.55, 0.7, 0.4, 0.8, 0.6, 0.5, 0.75];
        const waveWrap = document.createElement('div');
        waveWrap.className = 'waveform-strip';
        waveWrap.innerHTML = peaks.map(p => `<span style="height:${Math.round(p * 100)}%"></span>`).join('');
        el.appendChild(waveWrap);
      }

      if (c.muted) {
        const muteTag = document.createElement('span');
        muteTag.className = 'clip-fx-badge';
        muteTag.textContent = 'MUTE';
        el.appendChild(muteTag);
      }

      if (this.hasActiveFxOrColor(c)) {
        const fxTag = document.createElement('span');
        fxTag.className = 'clip-fx-badge';
        fxTag.textContent = 'FX';
        el.appendChild(fxTag);
      }

      const labelSpan = document.createElement('span');
      labelSpan.style.pointerEvents = 'none';
      labelSpan.style.position = 'relative';
      labelSpan.style.zIndex = '2';
      labelSpan.textContent = c.text || c.name;
      el.appendChild(labelSpan);

      el.onclick = (ev) => {
        ev.stopPropagation();
        Store.selectedClipId = c.id;
        this.refresh();
      };
      document.getElementById('lane-' + c.track).appendChild(el);
    });

    this.renderBeatMarkers();
    this.renderKeyframeMarkers();
    this.renderInspector();
    this.syncMedia(false);
    Renderer.render();
  },

  renderBeatMarkers() {
    document.querySelectorAll('.beat-pin').forEach(el => el.remove());
    const ruler = document.getElementById('timelineRuler');
    if (!ruler || !Store.project || !Array.isArray(Store.project.beats)) return;

    const beats = Store.project.beats;
    beats.forEach(b => {
      const pin = document.createElement('div');
      const isNear = Math.abs(Store.currentTime - b) <= 0.14;
      pin.className = 'beat-pin' + (isNear ? ' active' : '');
      pin.style.left = (b * Store.pxPerSec) + 'px';
      pin.title = `Beat ${b.toFixed(1)}s`;
      pin.onclick = (ev) => {
        ev.stopPropagation();
        Store.currentTime = b;
        const scrollEl = document.getElementById('timelineScroll');
        if (scrollEl) {
          this.isSyncingScroll = true;
          scrollEl.scrollLeft = b * Store.pxPerSec;
          this.isSyncingScroll = false;
        }
        this.syncMedia(false);
        this.renderBeatMarkers();
        Renderer.render();
      };
      ruler.appendChild(pin);
    });

    const beatBtn = document.getElementById('beatToggleBtn');
    if (beatBtn) {
      const hasNearBeat = beats.some(b => Math.abs(Store.currentTime - b) <= 0.14);
      beatBtn.classList.toggle('beat-active', hasNearBeat);
    }
  },

  renderKeyframeMarkers() {
    document.querySelectorAll('.kf-diamond').forEach(el => el.remove());
    Store.clips.forEach(c => {
      if (!c.keyframes || c.keyframes.length === 0) return;
      const block = document.querySelector(`.clip-block[data-clip-id="${c.id}"]`);
      if (!block) return;

      const localT = Store.currentTime - c.start;
      c.keyframes.forEach(kf => {
        const dot = document.createElement('div');
        const isCurrent = c.id === Store.selectedClipId && Math.abs(localT - kf.time) <= 0.09;
        dot.className = 'kf-diamond' + (isCurrent ? ' active' : '');
        dot.style.left = Math.max(4, kf.time * Store.pxPerSec) + 'px';
        block.appendChild(dot);
      });
    });

    const kfBtn = document.getElementById('kfToggleBtn');
    if (kfBtn) {
      const sel = Store.getSelected();
      const hasNear = this.hasAnim('hasKeyframeNearCurrent') && sel ? Animation.hasKeyframeNearCurrent(sel) : null;
      kfBtn.classList.toggle('kf-active', Boolean(hasNear));
    }
  },

  renderInspector() {
    const bar = document.getElementById('inspectorBar');
    const c = Store.getSelected();
    const beats = (Store.project && Store.project.beats) || [];

    if (!c) {
      if (beats.length > 0) {
        bar.innerHTML = `
          <div class="prop-chip" style="gap:6px;border-color:rgba(244,63,94,0.4);">
            <button type="button" class="mini-kf-btn" title="จังหวะก่อนหน้า" onclick="AudioEngine.jumpBeat(-1)">◀</button>
            <span style="color:#fb7185;font-weight:800;">● จังหวะ ${beats.length}</span>
            <button type="button" class="mini-kf-btn" title="จังหวะถัดไป" onclick="AudioEngine.jumpBeat(1)">▶</button>
          </div>
          <button type="button" class="prop-chip action-chip" onclick="AudioEngine.clearAllBeats()">ล้างจุดจังหวะ</button>
          <span style="font-size:0.7rem;color:var(--text-dim);white-space:nowrap;">แตะจุดสีแดงบนไม้บรรทัดเพื่อกระโดดข้ามช็อต</span>
        `;
      } else {
        bar.innerHTML = `<div class="inspector-hint">
          <svg class="ico" style="width:14px;height:14px;color:var(--cyan)" viewBox="0 0 24 24"><polygon points="12 2 22 12 12 22 2 12 12 2"/></svg>
          <span>แตะเลือกคลิปบนไทม์ไลน์ หรือกด "เทมเพลต" เพื่อจัดฉากสำเร็จรูป</span>
        </div>`;
      }
      return;
    }

    const tr = Renderer.getClipTransform(c);
    const kfCount = (c.keyframes && c.keyframes.length) || 0;
    const kfJumpHtml = kfCount > 0 ? `
      <div class="prop-chip" style="gap:5px;border-color:rgba(0,240,255,0.35);">
        <button type="button" class="mini-kf-btn" title="จุดก่อนหน้า" onclick="Animation.jumpKeyframe(-1)">◀</button>
        <span style="color:var(--cyan);font-weight:800;">◆ ${kfCount}</span>
        <button type="button" class="mini-kf-btn" title="จุดถัดไป" onclick="Animation.jumpKeyframe(1)">▶</button>
      </div>
    ` : '';

    const hasColor = typeof c.color === 'object' && (c.color.preset !== 'none' || c.color.brightness !== 100 || c.color.contrast !== 100 || c.color.saturate !== 100 || c.color.blur > 0);
    const hasFx = c.fx && c.fx.type !== 'none';
    const hasChroma = c.chroma && c.chroma.enabled;

    if (c.track === 'main' || c.track === 'overlay') {
      const videoAudioTools = c.mediaType === 'video' ? `
        <button type="button" class="prop-chip action-chip" onclick="AudioEngine.extractAudioFromVideo()">แยกเสียง</button>
        <button type="button" class="prop-chip action-chip ${c.muted ? 'chip-on' : ''}" onclick="Timeline.toggleVideoMute()">${c.muted ? 'เปิดเสียง' : 'ปิดเสียง'}</button>
      ` : '';

      bar.innerHTML = `
        ${kfJumpHtml}
        <button type="button" class="prop-chip action-chip ${hasColor ? 'chip-on' : ''}" onclick="Effects.openModal('color')">ปรับสี</button>
        <button type="button" class="prop-chip action-chip ${hasFx ? 'chip-on' : ''}" onclick="Effects.openModal('fx')">เอฟเฟกต์</button>
        <button type="button" class="prop-chip action-chip ${hasChroma ? 'chip-on' : ''}" onclick="Effects.openModal('chroma')">ลบฉาก</button>
        ${videoAudioTools}
        <div class="prop-chip">ซูม <input type="range" min="0.2" max="3" step="0.02" value="${tr.scale}" oninput="Timeline.updateTransform('scale', +this.value)"></div>
        <div class="prop-chip">แกน X <input type="range" min="-250" max="250" step="2" value="${tr.x}" oninput="Timeline.updateTransform('x', +this.value)"></div>
        <div class="prop-chip">แกน Y <input type="range" min="-350" max="350" step="2" value="${tr.y}" oninput="Timeline.updateTransform('y', +this.value)"></div>
        <div class="prop-chip">หมุน <input type="range" min="-180" max="180" step="2" value="${tr.rotation}" oninput="Timeline.updateTransform('rotation', +this.value)"></div>
        <div class="prop-chip">โปร่งแสง <input type="range" min="0" max="1" step="0.02" value="${tr.opacity ?? 1}" oninput="Timeline.updateTransform('opacity', +this.value)"></div>
        <div class="prop-chip">เร็ว <input type="range" min="0.25" max="3" step="0.25" value="${c.speed || 1}" oninput="Timeline.updateSpeed(+this.value)"></div>
        <div class="prop-chip">ยาว(วิ) <input type="range" min="0.5" max="30" step="0.5" value="${c.duration}" oninput="Timeline.updateClipProp('duration', +this.value)"></div>
      `;
    } else if (c.track === 'text') {
      const animOptions = (typeof Templates !== 'undefined')
        ? Object.entries(Templates.TEXT_ANIMS).map(([k, v]) =>
            `<option value="${k}" ${(c.textAnim || 'none') === k ? 'selected' : ''}>${v.label}</option>`
          ).join('')
        : '<option value="none">ปกติ</option>';
      const fillVal = c.textColor || (typeof c.color === 'string' ? c.color : '#ffffff');

      bar.innerHTML = `
        ${kfJumpHtml}
        <div class="prop-chip">แอนิเมชัน <select class="mini-select" onchange="Timeline.updateClipProp('textAnim', this.value)">${animOptions}</select></div>
        <button type="button" class="prop-chip action-chip ${hasFx ? 'chip-on' : ''}" onclick="Effects.openModal('fx')">เอฟเฟกต์</button>
        <div class="prop-chip"><input type="text" value="${c.text}" oninput="Timeline.updateClipProp('text', this.value)"></div>
        <div class="prop-chip">สี <input type="color" value="${fillVal}" oninput="Timeline.updateClipProp('textColor', this.value)"></div>
        <div class="prop-chip">แสง <input type="color" value="${c.glowColor || '#00f0ff'}" oninput="Timeline.updateClipProp('glowColor', this.value)"></div>
        <div class="prop-chip">ขนาด <input type="range" min="16" max="72" value="${c.fontSize}" oninput="Timeline.updateClipProp('fontSize', +this.value)"></div>
        <div class="prop-chip">แกน X <input type="range" min="-220" max="220" step="2" value="${tr.x}" oninput="Timeline.updateTransform('x', +this.value)"></div>
        <div class="prop-chip">แกน Y <input type="range" min="-400" max="140" step="2" value="${tr.y}" oninput="Timeline.updateTransform('y', +this.value)"></div>
        <div class="prop-chip">หมุน <input type="range" min="-180" max="180" step="2" value="${tr.rotation}" oninput="Timeline.updateTransform('rotation', +this.value)"></div>
        <div class="prop-chip">โปร่งแสง <input type="range" min="0" max="1" step="0.02" value="${tr.opacity ?? 1}" oninput="Timeline.updateTransform('opacity', +this.value)"></div>
        <div class="prop-chip">ยาว(วิ) <input type="range" min="0.5" max="20" step="0.5" value="${c.duration}" oninput="Timeline.updateClipProp('duration', +this.value)"></div>
      `;
    } else if (c.track === 'audio') {
      bar.innerHTML = `
        <div class="prop-chip">ดัง <input type="range" min="0" max="1.5" step="0.05" value="${c.volume ?? 1}" oninput="Timeline.updateClipProp('volume', +this.value)"></div>
        <div class="prop-chip">ค่อยๆ ดัง (Fade In) <input type="range" min="0" max="5" step="0.1" value="${c.fadeIn || 0}" oninput="Timeline.updateClipProp('fadeIn', +this.value)"></div>
        <div class="prop-chip">ค่อยๆ เบา (Fade Out) <input type="range" min="0" max="5" step="0.1" value="${c.fadeOut || 0}" oninput="Timeline.updateClipProp('fadeOut', +this.value)"></div>
        <div class="prop-chip">เริ่ม(วิ) <input type="range" min="0" max="30" step="0.5" value="${c.start}" oninput="Timeline.updateClipProp('start', +this.value)"></div>
        <div class="prop-chip">ยาว(วิ) <input type="range" min="1" max="60" step="0.5" value="${c.duration}" oninput="Timeline.updateClipProp('duration', +this.value)"></div>
      `;
    }
  },

  updateClipProp(key, val) {
    const c = Store.getSelected();
    if (c) {
      c[key] = val;
      this.refresh();
    }
  },

  updateTransform(key, val) {
    const c = Store.getSelected();
    if (!c) return;
    if (this.hasAnim('onTransformInput')) {
      Animation.onTransformInput(c, key, val);
    } else {
      if (!c.transform) c.transform = { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 };
      c.transform[key] = val;
      Renderer.render();
    }
  },

  updateSpeed(newSpeed) {
    const c = Store.getSelected();
    if (!c) return;
    c.duration *= (c.speed || 1) / newSpeed;
    c.speed = newSpeed;
    if (c.el && c.mediaType === 'video') c.el.playbackRate = newSpeed;
    this.refresh();
  },

  handleScroll() {
    if (this.isSyncingScroll) return;
    Store.currentTime = Math.max(
      0,
      Math.min(Store.totalDuration, document.getElementById('timelineScroll').scrollLeft / Store.pxPerSec)
    );
    this.syncMedia(false);
    this.renderBeatMarkers();
    this.renderKeyframeMarkers();
    if (Store.getSelected() && Store.getSelected().keyframes && Store.getSelected().keyframes.length > 0) {
      this.renderInspector();
    }
    Renderer.render();
  },

  syncMedia(playing) {
    Store.clips.forEach(c => {
      if (!c.el || (c.mediaType !== 'video' && c.mediaType !== 'audio')) return;
      const active = Store.currentTime >= c.start && Store.currentTime < c.start + c.duration;
      if (active) {
        const targetT = (c.trimStart || 0) + (Store.currentTime - c.start) * (c.speed || 1);
        if (Math.abs(c.el.currentTime - targetT) > 0.25) c.el.currentTime = targetT;
        if (c.mediaType === 'video') {
          c.el.muted = Boolean(c.muted);
        } else if (c.mediaType === 'audio') {
          c.el.volume = (typeof AudioEngine !== 'undefined')
            ? AudioEngine.getEffectiveVolume(c, Store.currentTime)
            : Math.min(1, c.volume ?? 1);
        }
        if (playing && c.el.paused) c.el.play().catch(() => {});
        if (!playing && !c.el.paused) c.el.pause();
      } else if (!c.el.paused) {
        c.el.pause();
      }
    });
  },

  togglePlay() {
    Store.isPlaying = !Store.isPlaying;
    document.getElementById('playBtn').textContent = Store.isPlaying ? '⏸' : '▶';
    if (Store.isPlaying) {
      if (Store.currentTime >= Store.totalDuration - 0.1) Store.currentTime = 0;
      this.lastTick = performance.now();
      this.syncMedia(true);
      requestAnimationFrame(t => this.loop(t));
    } else {
      this.syncMedia(false);
      this.renderBeatMarkers();
      this.renderInspector();
    }
  },

  loop(now) {
    if (!Store.isPlaying) return;
    const dt = (now - this.lastTick) / 1000;
    this.lastTick = now;
    Store.currentTime += dt;
    if (Store.currentTime >= Store.totalDuration) {
      Store.currentTime = 0;
      this.togglePlay();
      return;
    }
    this.isSyncingScroll = true;
    document.getElementById('timelineScroll').scrollLeft = Store.currentTime * Store.pxPerSec;
    this.isSyncingScroll = false;
    this.syncMedia(true);
    Renderer.render();
    requestAnimationFrame(t => this.loop(t));
  }
};

document.addEventListener('DOMContentLoaded', () => Timeline.init());
