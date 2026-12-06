const Renderer = {
  canvas: document.getElementById('previewCanvas'),
  ctx: document.getElementById('previewCanvas').getContext('2d'),

  applyAspectRatio(ratio) {
    const map = { '9:16': [360, 640], '16:9': [640, 360], '1:1': [480, 480], '4:3': [480, 360] };
    const [w, h] = map[ratio] || [360, 640];
    this.canvas.width = w;
    this.canvas.height = h;
    this.render();
  },

  getClipTransform(clip) {
    if (typeof Animation !== 'undefined' && clip.keyframes && clip.keyframes.length > 0) {
      return Animation.evaluateTransform(clip, Store.currentTime);
    }
    return clip.transform || { x: 0, y: 0, scale: 1, rotation: 0, opacity: 1 };
  },

  render() {
    const { ctx, canvas } = this;
    const t = Store.currentTime;
    ctx.filter = 'none';
    ctx.shadowBlur = 0;
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    const mainClip = Store.clips.find(c => c.track === 'main' && t >= c.start && t < c.start + c.duration);
    if (mainClip) this.drawVisualClip(mainClip);

    Store.clips
      .filter(c => c.track === 'overlay' && t >= c.start && t < c.start + c.duration)
      .forEach(ov => this.drawVisualClip(ov));

    Store.clips
      .filter(c => c.track === 'text' && t >= c.start && t < c.start + c.duration)
      .forEach(tx => this.drawTextClip(tx));

    document.getElementById('curTimeText').textContent = this.formatTime(t);
    document.getElementById('totTimeText').textContent = this.formatTime(Store.totalDuration);
  },

  drawVisualClip(clip) {
    if (!clip.el) return;
    const { ctx, canvas } = this;
    const tr = this.getClipTransform(clip);
    const fx = (typeof Effects !== 'undefined')
      ? Effects.evaluateEffectOffset(clip, Store.currentTime)
      : { dx: 0, dy: 0, dScale: 0, dRot: 0, flashAlpha: 0 };

    const sourceEl = (typeof Effects !== 'undefined')
      ? Effects.processVisualSource(clip)
      : clip.el;
    if (!sourceEl) return;

    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, tr.opacity ?? 1));
    ctx.filter = (typeof Effects !== 'undefined') ? Effects.getCanvasFilterString(clip) : 'none';

    ctx.translate(canvas.width / 2 + (tr.x || 0) + fx.dx, canvas.height / 2 + (tr.y || 0) + fx.dy);
    ctx.rotate((((tr.rotation || 0) + fx.dRot) * Math.PI) / 180);

    const iw = clip.el.videoWidth || clip.el.width || canvas.width;
    const ih = clip.el.videoHeight || clip.el.height || canvas.height;
    const finalScale = Math.max(0.05, (tr.scale || 1) + fx.dScale);
    const scale = Math.min(canvas.width / iw, canvas.height / ih) * finalScale;
    const dw = iw * scale;
    const dh = ih * scale;

    ctx.drawImage(sourceEl, -dw / 2, -dh / 2, dw, dh);
    ctx.filter = 'none';

    if (fx.flashAlpha > 0) {
      ctx.fillStyle = `rgba(255, 255, 255, ${fx.flashAlpha})`;
      ctx.fillRect(-dw / 2, -dh / 2, dw, dh);
    }

    if (clip.id === Store.selectedClipId) {
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#00f0ff';
      ctx.lineWidth = 1.8;
      ctx.strokeRect(-dw / 2, -dh / 2, dw, dh);
    }
    ctx.restore();
  },

  drawTextClip(clip) {
    const { ctx, canvas } = this;
    const tr = this.getClipTransform(clip);
    const fx = (typeof Effects !== 'undefined')
      ? Effects.evaluateEffectOffset(clip, Store.currentTime)
      : { dx: 0, dy: 0, dScale: 0, dRot: 0, flashAlpha: 0 };

    const motion = (typeof Templates !== 'undefined')
      ? Templates.evaluateTextMotion(clip, Store.currentTime)
      : { visibleText: clip.text, offsetX: 0, offsetY: 0, scaleMult: 1, alphaMult: 1, glowBlur: 0 };

    const fillCol = clip.textColor || (typeof clip.color === 'string' ? clip.color : '#ffffff');

    ctx.save();
    const baseAlpha = tr.opacity ?? 1;
    ctx.globalAlpha = Math.max(0, Math.min(1, baseAlpha * motion.alphaMult));
    ctx.filter = (typeof Effects !== 'undefined' && typeof clip.color === 'object')
      ? Effects.getCanvasFilterString(clip)
      : 'none';

    ctx.translate(
      canvas.width / 2 + (tr.x || 0) + fx.dx + motion.offsetX,
      canvas.height * 0.78 + (tr.y || 0) + fx.dy + motion.offsetY
    );
    ctx.rotate((((tr.rotation || 0) + fx.dRot) * Math.PI) / 180);
    const finalScale = Math.max(0.05, ((tr.scale || 1) + fx.dScale) * motion.scaleMult);
    ctx.scale(finalScale, finalScale);

    const fontSize = clip.fontSize || 28;
    ctx.font = `800 ${fontSize}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    if (motion.glowBlur > 0 && clip.glowColor) {
      ctx.shadowColor = clip.glowColor;
      ctx.shadowBlur = motion.glowBlur;
    }

    ctx.lineWidth = 4;
    ctx.strokeStyle = '#000000';
    ctx.strokeText(motion.visibleText, 0, 0);
    ctx.fillStyle = fillCol;
    ctx.fillText(motion.visibleText, 0, 0);

    ctx.shadowBlur = 0;
    ctx.filter = 'none';

    if (clip.id === Store.selectedClipId) {
      const metrics = ctx.measureText(clip.text || motion.visibleText);
      const bw = metrics.width + 24;
      const bh = fontSize * 1.3;
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#a855f7';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(-bw / 2, -bh / 2, bw, bh);
    }
    ctx.restore();
  },

  formatTime(sec) {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = (sec % 60).toFixed(1).padStart(4, '0');
    return `${m}:${s}`;
  }
};
