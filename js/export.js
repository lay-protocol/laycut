const ExportEngine = {
  isExporting: false,
  cancelRequested: false,
  blobUrl: null,
  fileName: 'laycut-video.webm',

  getSelectedConfig() {
    const resEl = document.querySelector('#resPills .option-pill.active');
    const fpsEl = document.querySelector('#fpsExportPills .option-pill.active');
    const res = Number((resEl && resEl.dataset.res) || 1080);
    const fps = Math.min(60, Math.max(24, Number((fpsEl && fpsEl.dataset.fps) || 60)));
    const ratio = (Store.project && Store.project.ratio) || '9:16';

    // กำหนดขนาดความละเอียดตามสัดส่วน (จำกัดเพดานสูงสุดไม่ให้เบราว์เซอร์มือถือ/แท็บเล็ตค้าง)
    const maxSide = res >= 2160 ? 1280 : res >= 1080 ? 960 : 720;
    const ratioMap = {
      '9:16': [Math.round(maxSide * 9 / 16), maxSide],
      '16:9': [maxSide, Math.round(maxSide * 9 / 16)],
      '1:1':  [maxSide, maxSide],
      '4:3':  [maxSide, Math.round(maxSide * 3 / 4)]
    };
    const [width, height] = ratioMap[ratio] || ratioMap['9:16'];
    return { res, fps, ratio, width, height };
  },

  pickMimeType() {
    const candidates = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm;codecs=vp9',
      'video/webm;codecs=vp8',
      'video/webm',
      'video/mp4'
    ];
    if (typeof MediaRecorder === 'undefined') return '';
    for (const mime of candidates) {
      if (MediaRecorder.isTypeSupported(mime)) return mime;
    }
    return '';
  },

  async startRender() {
    if (this.isExporting) return;
    if (typeof MediaRecorder === 'undefined') {
      return Store.toast('เบราว์เซอร์นี้ไม่รองรับการส่งออกวิดีโอ', true);
    }

    if (Store.isPlaying) Timeline.togglePlay();

    const cfg = this.getSelectedConfig();
    const duration = Math.max(1, Store.totalDuration || 10);
    const mimeType = this.pickMimeType();

    this.isExporting = true;
    this.cancelRequested = false;
    this.revokeUrl();

    this.showProgressUI(cfg);

    const outCanvas = document.createElement('canvas');
    outCanvas.width = cfg.width;
    outCanvas.height = cfg.height;
    const outCtx = outCanvas.getContext('2d');

    const canvasStream = outCanvas.captureStream(cfg.fps);
    const combinedTracks = [...canvasStream.getVideoTracks()];

    // ผสมแทร็กเสียงจากคลิป Audio เข้ากับ Stream ด้วย Web Audio API
    let audioCtx = null;
    let audioDest = null;
    const activeAudioElements = [];

    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      const audioClips = Store.clips.filter(c => c.track === 'audio' && c.el);
      if (Ctx && audioClips.length > 0) {
        audioCtx = new Ctx();
        audioDest = audioCtx.createMediaStreamDestination();
        audioClips.forEach(ac => {
          try {
            const srcNode = audioCtx.createMediaElementSource(ac.el);
            const gainNode = audioCtx.createGain();
            srcNode.connect(gainNode);
            gainNode.connect(audioDest);
            gainNode.connect(audioCtx.destination);
            activeAudioElements.push({ clip: ac, gainNode });
          } catch (e) {}
        });
        combinedTracks.push(...audioDest.stream.getAudioTracks());
      }
    } catch (e) {}

    const finalStream = new MediaStream(combinedTracks);
    const chunks = [];
    let recorder;

    try {
      const bitrate = cfg.res >= 2160 ? 8000000 : cfg.res >= 1080 ? 5000000 : 2500000;
      recorder = mimeType
        ? new MediaRecorder(finalStream, { mimeType, videoBitsPerSecond: bitrate })
        : new MediaRecorder(finalStream, { videoBitsPerSecond: bitrate });
    } catch (e) {
      recorder = new MediaRecorder(finalStream);
    }

    const usedMime = recorder.mimeType || mimeType || 'video/webm';
    this.fileName = usedMime.includes('mp4')
      ? `laycut-${cfg.res}p-${cfg.fps}fps.mp4`
      : `laycut-${cfg.res}p-${cfg.fps}fps.webm`;

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) chunks.push(ev.data);
    };

    const donePromise = new Promise((resolve) => {
      recorder.onstop = () => resolve();
      recorder.onerror = () => resolve();
    });

    const prevTime = Store.currentTime;
    recorder.start(200);

    const startWall = performance.now();
    let simTime = 0;
    let lastFrameWall = startWall;

    while (simTime < duration && !this.cancelRequested) {
      const nowWall = performance.now();
      const dt = Math.min(0.05, (nowWall - lastFrameWall) / 1000);
      lastFrameWall = nowWall;
      simTime = Math.min(duration, simTime + dt);

      Store.currentTime = simTime;
      Timeline.syncMedia(true);

      // อัปเดตระดับเสียงและ Fade ของแต่ละแทร็กเสียง
      activeAudioElements.forEach(({ clip, gainNode }) => {
        const vol = (typeof AudioEngine !== 'undefined')
          ? AudioEngine.getEffectiveVolume(clip, simTime)
          : (clip.volume ?? 1);
        gainNode.gain.value = vol;
      });

      Renderer.render();
      outCtx.clearRect(0, 0, outCanvas.width, outCanvas.height);
      outCtx.drawImage(Renderer.canvas, 0, 0, outCanvas.width, outCanvas.height);

      const pct = Math.min(99, Math.round((simTime / duration) * 100));
      const elapsedSec = ((nowWall - startWall) / 1000).toFixed(1);
      this.updateProgressUI(pct, `กำลังเรนเดอร์ ${simTime.toFixed(1)}s / ${duration.toFixed(1)}s (${elapsedSec}s)`);

      await new Promise(r => requestAnimationFrame(r));
    }

    // หยุดสื่อทั้งหมดที่กำลังเล่น
    Store.clips.forEach(c => {
      if (c.el && c.el.pause) c.el.pause();
    });

    if (recorder.state !== 'inactive') recorder.stop();
    await donePromise;

    combinedTracks.forEach(t => t.stop());
    if (audioCtx && audioCtx.state !== 'closed') {
      audioCtx.close().catch(() => {});
    }

    Store.currentTime = prevTime;
    Timeline.syncMedia(false);
    Renderer.render();

    this.isExporting = false;

    if (this.cancelRequested) {
      this.hideModal();
      Store.toast('ยกเลิกการส่งออกวิดีโอแล้ว');
      return;
    }

    const blob = new Blob(chunks, { type: usedMime });
    this.blobUrl = URL.createObjectURL(blob);
    this.showCompleteUI(blob.size);
    Store.toast('ส่งออกวิดีโอสำเร็จแล้ว!');
  },

  cancelExport() {
    this.cancelRequested = true;
    const statusEl = document.getElementById('exportStatusText');
    if (statusEl) statusEl.textContent = 'กำลังยกเลิก...';
  },

  showProgressUI(cfg) {
    document.getElementById('exportSetupView').classList.add('hidden');
    document.getElementById('exportDoneView').classList.add('hidden');
    document.getElementById('exportProgressView').classList.remove('hidden');
    document.getElementById('exportSpecBadge').textContent = `${cfg.width}×${cfg.height} • ${cfg.fps} FPS`;
    this.updateProgressUI(0, 'กำลังเตรียมเฟรมและแทร็กเสียง...');
  },

  updateProgressUI(pct, statusText) {
    const bar = document.getElementById('exportProgressBar');
    const pctText = document.getElementById('exportPctText');
    const stText = document.getElementById('exportStatusText');
    if (bar) bar.style.width = `${pct}%`;
    if (pctText) pctText.textContent = `${pct}%`;
    if (stText) stText.textContent = statusText;
  },

  showCompleteUI(bytes) {
    document.getElementById('exportProgressView').classList.add('hidden');
    document.getElementById('exportDoneView').classList.remove('hidden');
    const mb = (bytes / (1024 * 1024)).toFixed(2);
    const infoEl = document.getElementById('exportFileInfo');
    if (infoEl) infoEl.textContent = `${this.fileName} • ขนาดประมาณ ${mb} MB`;
  },

  downloadFile() {
    if (!this.blobUrl) return Store.toast('ไม่พบไฟล์วิดีโอสำหรับดาวน์โหลด', true);
    const a = document.createElement('a');
    a.href = this.blobUrl;
    a.download = this.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    Store.toast(`กำลังดาวน์โหลด ${this.fileName}`);
  },

  revokeUrl() {
    if (this.blobUrl) {
      URL.revokeObjectURL(this.blobUrl);
      this.blobUrl = null;
    }
  },

  resetToSetup() {
    if (this.isExporting) return;
    this.revokeUrl();
    document.getElementById('exportDoneView').classList.add('hidden');
    document.getElementById('exportProgressView').classList.add('hidden');
    document.getElementById('exportSetupView').classList.remove('hidden');
  },

  hideModal() {
    if (this.isExporting) {
      this.cancelExport();
      return;
    }
    this.revokeUrl();
    document.getElementById('exportModal').classList.add('hidden');
    document.getElementById('exportDoneView').classList.add('hidden');
    document.getElementById('exportProgressView').classList.add('hidden');
    document.getElementById('exportSetupView').classList.remove('hidden');
  }
};
