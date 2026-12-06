const AudioEngine = {
  audioCtx: null,
  mediaRecorder: null,
  recChunks: [],
  recStream: null,
  recTimerId: null,
  recStartAt: 0,
  recTimelinePos: 0,
  isRecording: false,

  getAudioContext() {
    if (!this.audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) this.audioCtx = new Ctx();
    }
    return this.audioCtx;
  },

  ensureBeatsArray() {
    if (!Store.project) return [];
    if (!Array.isArray(Store.project.beats)) Store.project.beats = [];
    return Store.project.beats;
  },

  // ปักหรือลบจุดมาร์กจังหวะ (Beat Marker) ณ เวลาปัจจุบัน (กดปักตามจังหวะเพลงขณะเล่นได้)
  toggleBeat() {
    const beats = this.ensureBeatsArray();
    const t = Number(Store.currentTime.toFixed(2));
    const nearIdx = beats.findIndex(b => Math.abs(b - t) <= 0.14);

    if (nearIdx !== -1) {
      beats.splice(nearIdx, 1);
      Store.toast('ลบจุดมาร์กจังหวะออกแล้ว');
    } else {
      beats.push(t);
      beats.sort((a, b) => a - b);
      Store.toast(`ปักจุดจังหวะที่ ${t.toFixed(1)}s`);
    }

    Store.autoSave();
    if (typeof Timeline !== 'undefined' && Timeline.renderBeatMarkers) {
      Timeline.renderBeatMarkers();
    }
  },

  // กระโดดไปยังจุดมาร์กจังหวะก่อนหน้า (-1) หรือถัดไป (+1)
  jumpBeat(dir) {
    const beats = [...this.ensureBeatsArray()].sort((a, b) => a - b);
    if (beats.length === 0) {
      return Store.toast('ยังไม่มีจุดมาร์กจังหวะบนไทม์ไลน์', true);
    }

    const cur = Store.currentTime;
    let target = null;
    if (dir < 0) {
      for (let i = beats.length - 1; i >= 0; i--) {
        if (beats[i] < cur - 0.08) { target = beats[i]; break; }
      }
    } else {
      for (let i = 0; i < beats.length; i++) {
        if (beats[i] > cur + 0.08) { target = beats[i]; break; }
      }
    }

    if (target === null) {
      return Store.toast(dir < 0 ? 'อยู่ที่จุดมาร์กแรกสุดแล้ว' : 'อยู่ที่จุดมาร์กสุดท้ายแล้ว');
    }

    Store.currentTime = Math.max(0, Math.min(Store.totalDuration, target));
    const scrollEl = document.getElementById('timelineScroll');
    if (scrollEl) {
      Timeline.isSyncingScroll = true;
      scrollEl.scrollLeft = Store.currentTime * Store.pxPerSec;
      Timeline.isSyncingScroll = false;
    }
    Timeline.syncMedia(false);
    Timeline.renderKeyframeMarkers();
    Renderer.render();
  },

  clearAllBeats() {
    if (!Store.project) return;
    Store.project.beats = [];
    Store.autoSave();
    if (typeof Timeline !== 'undefined' && Timeline.renderBeatMarkers) {
      Timeline.renderBeatMarkers();
    }
    Store.toast('ล้างจุดมาร์กจังหวะทั้งหมดแล้ว');
  },

  // คำนวณระดับเสียงจริงรวมผลของ Fade In / Fade Out
  getEffectiveVolume(clip, globalTime) {
    const baseVol = Math.max(0, Math.min(1, clip.volume ?? 1));
    const localT = globalTime - clip.start;
    if (localT < 0 || localT > clip.duration) return 0;

    let mult = 1;
    const fadeIn = Math.max(0, clip.fadeIn || 0);
    const fadeOut = Math.max(0, clip.fadeOut || 0);

    if (fadeIn > 0 && localT < fadeIn) {
      mult = Math.min(mult, localT / fadeIn);
    }
    const timeLeft = clip.duration - localT;
    if (fadeOut > 0 && timeLeft < fadeOut) {
      mult = Math.min(mult, Math.max(0, timeLeft / fadeOut));
    }
    return Math.max(0, Math.min(1, baseVol * mult));
  },

  // สร้างกราฟคลื่นเสียง (Waveform Peaks) จากไฟล์เสียงจริง
  async extractWaveform(clip, url) {
    try {
      const ctx = this.getAudioContext();
      if (!ctx) throw new Error('No AudioContext');
      const res = await fetch(url);
      const buf = await res.arrayBuffer();
      const audioBuf = await ctx.decodeAudioData(buf);
      const raw = audioBuf.getChannelData(0);
      const barCount = 56;
      const blockSize = Math.max(1, Math.floor(raw.length / barCount));
      const peaks = [];

      for (let i = 0; i < barCount; i++) {
        let sum = 0;
        const start = i * blockSize;
        for (let j = 0; j < blockSize; j += 4) {
          sum += Math.abs(raw[start + j] || 0);
        }
        const avg = sum / Math.max(1, Math.floor(blockSize / 4));
        peaks.push(avg);
      }

      const maxPeak = Math.max(0.01, ...peaks);
      clip.peaks = peaks.map(p => Math.max(0.16, Math.min(1, Number((p / maxPeak).toFixed(2)))));
    } catch {
      // Fallback คลื่นเสียงจำลองกรณีเบราว์เซอร์ไม่รองรับการถอดรหัสไฟล์ฟอร์แมตพิเศษ
      clip.peaks = Array.from({ length: 48 }, (_, i) =>
        Number((0.25 + 0.65 * Math.abs(Math.sin(i * 0.55) * Math.cos(i * 0.23))).toFixed(2))
      );
    }

    if (typeof Timeline !== 'undefined') Timeline.refresh();
  },

  // แยกเสียงออกจากคลิปวิดีโอลงแทร็ก Audio
  extractAudioFromVideo() {
    const clip = Store.getSelected();
    if (!clip || clip.mediaType !== 'video' || !clip.el) {
      return Store.toast('แตะเลือกคลิปวิดีโอก่อนแยกเสียง', true);
    }

    Store.snapshot();
    clip.muted = true;
    clip.el.muted = true;

    const srcUrl = clip.el.src;
    const aud = new Audio(srcUrl);
    const audioClip = {
      id: 'aud_ext_' + Date.now(),
      track: 'audio',
      mediaType: 'audio',
      name: `เสียง: ${clip.name}`,
      el: aud,
      start: clip.start,
      duration: clip.duration,
      trimStart: clip.trimStart || 0,
      speed: clip.speed || 1,
      volume: 1,
      fadeIn: 0,
      fadeOut: 0,
      peaks: []
    };

    Store.clips.push(audioClip);
    Store.selectedClipId = audioClip.id;
    this.extractWaveform(audioClip, srcUrl);
    Timeline.refresh();
    Store.toast('แยกเสียงลงแทร็ก Audio เรียบร้อย');
  },

  // เปิดหน้าต่างอัดเสียงพากย์สด
  openVoiceoverModal() {
    if (Store.isPlaying) Timeline.togglePlay();
    this.recTimelinePos = Number(Store.currentTime.toFixed(2));
    const posLabel = document.getElementById('voStartTimeLabel');
    const timerLabel = document.getElementById('voTimerText');
    const btn = document.getElementById('voRecordBtn');
    const ring = document.getElementById('voMicRing');

    if (posLabel) posLabel.textContent = `${this.recTimelinePos.toFixed(1)}s`;
    if (timerLabel) timerLabel.textContent = '00:00.0';
    if (btn) btn.textContent = 'เริ่มอัดเสียง';
    if (ring) ring.classList.remove('recording');

    document.getElementById('voiceoverModal').classList.remove('hidden');
  },

  async toggleRecording() {
    if (this.isRecording) {
      this.stopRecording();
    } else {
      await this.startRecording();
    }
  },

  async startRecording() {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        return Store.toast('เบราว์เซอร์นี้ไม่รองรับการอัดเสียงไมโครโฟน', true);
      }
      this.recStream = await navigator.mediaDevices.getUserMedia({ audio: true });
      this.recChunks = [];
      this.mediaRecorder = new MediaRecorder(this.recStream);

      this.mediaRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) this.recChunks.push(ev.data);
      };

      this.mediaRecorder.onstop = () => {
        const blob = new Blob(this.recChunks, { type: this.mediaRecorder.mimeType || 'audio/webm' });
        const url = URL.createObjectURL(blob);
        const dur = Math.max(0.5, Number(((performance.now() - this.recStartAt) / 1000).toFixed(2)));
        const aud = new Audio(url);

        Store.snapshot();
        const voClip = {
          id: 'vo_' + Date.now(),
          track: 'audio',
          mediaType: 'audio',
          name: `เสียงพากย์ (${dur.toFixed(1)}s)`,
          el: aud,
          start: this.recTimelinePos,
          duration: dur,
          trimStart: 0,
          volume: 1,
          fadeIn: 0.1,
          fadeOut: 0.1,
          peaks: []
        };

        Store.clips.push(voClip);
        Store.selectedClipId = voClip.id;
        this.extractWaveform(voClip, url);
        Timeline.refresh();
        Store.toast('บันทึกเสียงพากย์ลงไทม์ไลน์แล้ว');
      };

      this.mediaRecorder.start();
      this.isRecording = true;
      this.recStartAt = performance.now();

      const btn = document.getElementById('voRecordBtn');
      const ring = document.getElementById('voMicRing');
      if (btn) btn.textContent = 'หยุดและบันทึก';
      if (ring) ring.classList.add('recording');

      this.recTimerId = setInterval(() => {
        const elapsed = (performance.now() - this.recStartAt) / 1000;
        const m = String(Math.floor(elapsed / 60)).padStart(2, '0');
        const s = (elapsed % 60).toFixed(1).padStart(4, '0');
        const timerLabel = document.getElementById('voTimerText');
        if (timerLabel) timerLabel.textContent = `${m}:${s}`;
      }, 100);
    } catch {
      Store.toast('ไม่สามารถเข้าถึงไมโครโฟนได้ กรุณาอนุญาตสิทธิ์การใช้ไมค์', true);
    }
  },

  stopRecording() {
    if (!this.isRecording) return;
    this.isRecording = false;
    clearInterval(this.recTimerId);
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
    }
    if (this.recStream) {
      this.recStream.getTracks().forEach(t => t.stop());
      this.recStream = null;
    }
    document.getElementById('voiceoverModal').classList.add('hidden');
  },

  closeVoiceoverModal() {
    if (this.isRecording) {
      this.stopRecording();
    } else {
      document.getElementById('voiceoverModal').classList.add('hidden');
    }
  }
};
