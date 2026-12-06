const Store = {
  PROJECTS_KEY: 'laycut_projects_v1',
  project: null,
  clips: [],
  selectedClipId: null,
  currentTime: 0,
  totalDuration: 10,
  pxPerSec: 60,
  isPlaying: false,
  undoStack: [],
  redoStack: [],

  init() {
    const activeId = localStorage.getItem('laycut_active_project_id');
    const all = JSON.parse(localStorage.getItem(this.PROJECTS_KEY) || '[]');
    this.project = all.find(p => p.id === activeId) || {
      id: 'proj_temp',
      name: 'LAYCUT Studio',
      ratio: '9:16',
      fps: 60,
      clips: [],
      beats: []
    };
    if (!Array.isArray(this.project.beats)) this.project.beats = [];

    document.getElementById('headerProjName').textContent = this.project.name;
    document.getElementById('headerProjSpec').textContent = `${this.project.ratio} • ${this.project.fps}FPS`;
    Renderer.applyAspectRatio(this.project.ratio);
    this.clips = (this.project.clips || []).filter(c => c.mediaType === 'text');
    this.updateUndoButtons();
  },

  toast(msg, isError = false) {
    const box = document.getElementById('toastContainer');
    if (!box) return;
    const el = document.createElement('div');
    el.className = 'toast' + (isError ? ' error' : '');
    el.textContent = msg;
    box.appendChild(el);
    setTimeout(() => el.remove(), 2500);
  },

  snapshot() {
    const clean = this.clips.map(c => {
      const copy = { ...c };
      delete copy.el;
      return copy;
    });
    this.undoStack.push(JSON.stringify(clean));
    if (this.undoStack.length > 30) this.undoStack.shift();
    this.redoStack = [];
    this.updateUndoButtons();
    this.autoSave();
  },

  restoreSnapshot(jsonStr) {
    const parsed = JSON.parse(jsonStr);
    const mediaMap = {};
    this.clips.forEach(c => {
      if (c.el) mediaMap[c.id] = c.el;
    });
    this.clips = parsed.map(c => {
      const restored = { ...c, el: mediaMap[c.id] || null };
      if (restored.el && restored.mediaType === 'video') {
        restored.el.muted = Boolean(restored.muted);
      }
      return restored;
    });
    Timeline.refresh();
    this.autoSave();
  },

  undo() {
    if (this.undoStack.length === 0) return;
    this.redoStack.push(JSON.stringify(this.clips.map(c => { const x = { ...c }; delete x.el; return x; })));
    this.restoreSnapshot(this.undoStack.pop());
    this.updateUndoButtons();
    this.toast('ย้อนกลับ (Undo)');
  },

  redo() {
    if (this.redoStack.length === 0) return;
    this.undoStack.push(JSON.stringify(this.clips.map(c => { const x = { ...c }; delete x.el; return x; })));
    this.restoreSnapshot(this.redoStack.pop());
    this.updateUndoButtons();
    this.toast('ทำซ้ำ (Redo)');
  },

  updateUndoButtons() {
    const undoEl = document.getElementById('undoBtn');
    const redoEl = document.getElementById('redoBtn');
    if (undoEl) undoEl.disabled = this.undoStack.length === 0;
    if (redoEl) redoEl.disabled = this.redoStack.length === 0;
  },

  autoSave() {
    if (!this.project) return;
    const all = JSON.parse(localStorage.getItem(this.PROJECTS_KEY) || '[]');
    const idx = all.findIndex(p => p.id === this.project.id);
    if (idx !== -1) {
      all[idx].updatedAt = Date.now();
      all[idx].clips = this.clips.filter(c => c.mediaType === 'text');
      all[idx].beats = Array.isArray(this.project.beats) ? this.project.beats : [];
      localStorage.setItem(this.PROJECTS_KEY, JSON.stringify(all));
    }
  },

  getSelected() {
    return this.clips.find(c => c.id === this.selectedClipId) || null;
  }
};

function goBackHome() {
  try {
    if (typeof Store !== 'undefined' && Store.project) {
      Store.autoSave();
    }
  } catch (e) {}
  window.location.href = './index.html';
}

function openExportPreviewModal() {
  document.getElementById('exportModal').classList.remove('hidden');
}

function selectExportPill(groupId, el) {
  document.querySelectorAll(`#${groupId} .option-pill`).forEach(p => p.classList.remove('active'));
  el.classList.add('active');
}

function quickPreviewRender() {
  document.getElementById('exportModal').classList.add('hidden');
  Store.toast('ระบบส่งออก 4K 60fps ตัวเต็มจะปลดล็อกในเฟส 7 ครับ!');
}
