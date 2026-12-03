const PX = 12;
const VV = "http://127.0.0.1:50021";

let state = {
  media: [],
  clips: [],
  lines: [],
  sel: null,
  playhead: 0,
  playing: false,
  speakers: []
};

const $ = (id) => document.getElementById(id);
const preview = $("preview");
const audioEls = {};
let loadedClipId = null;
let rafId = null;

function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function esc(s) { return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); }
function baseName(p) { return p.split(/[\\/]/).pop(); }
function fmt(t) { return (Math.round(t * 10) / 10).toFixed(1); }

function showToast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove("show"), 2400);
}

function save() {
  try { localStorage.setItem("video-editor-project-v1", JSON.stringify({ media: state.media, clips: state.clips, lines: state.lines })); } catch (e) {}
}
function load() {
  try {
    const d = JSON.parse(localStorage.getItem("video-editor-project-v1") || "null");
    if (d) { state.media = d.media || []; state.clips = d.clips || []; state.lines = d.lines || []; }
  } catch (e) {}
}

function totalDuration() {
  return state.clips.reduce((a, c) => a + c.duration, 0);
}
function clipStarts() {
  let t = 0;
  return state.clips.map((c) => { const s = t; t += c.duration; return s; });
}
function timelineWidth() {
  const end = Math.max(totalDuration(), state.lines.reduce((a, l) => Math.max(a, (l.start || 0) + (l.duration || 0)), 0), 30);
  return Math.ceil(end + 10) * PX;
}

function renderMedia() {
  $("mediaList").innerHTML = state.media.map((m) =>
    `<div class="media-item" onclick="addToTimeline('${m.id}')"><span class="nm">${esc(m.name)}</span><span class="dur">${fmt(m.duration)}s</span></div>`
  ).join("");
}

function renderTimeline() {
  const w = timelineWidth();
  const ruler = $("ruler");
  ruler.style.width = w + "px";
  let ticks = "";
  for (let s = 0; s * PX < w; s += 5) ticks += `<div class="tick" style="left:${s * PX}px">${s}</div>`;
  ruler.innerHTML = ticks;

  const starts = clipStarts();
  $("videoTrack").style.width = w + "px";
  $("videoTrack").innerHTML = state.clips.map((c, i) =>
    `<div class="clip ${state.sel && state.sel.kind === 'clip' && state.sel.id === c.id ? 'sel' : ''}" style="left:${starts[i] * PX}px;width:${Math.max(c.duration * PX - 2, 8)}px" onclick="selectClip('${c.id}')">${esc(c.name)}</div>`
  ).join("");

  $("audioTrack").style.width = w + "px";
  $("audioTrack").innerHTML = state.lines.map((l) =>
    `<div class="clip audio ${state.sel && state.sel.kind === 'line' && state.sel.id === l.id ? 'sel' : ''}" style="left:${(l.start || 0) * PX}px;width:${Math.max((l.duration || 2) * PX - 2, 8)}px" onclick="selectLine('${l.id}')">${esc(l.text)}</div>`
  ).join("");

  updatePlayheadUI();
}

function renderLines() {
  $("lineList").innerHTML = state.lines.map((l, i) =>
    `<div class="line-item ${state.sel && state.sel.kind === 'line' && state.sel.id === l.id ? 'sel' : ''}" onclick="selectLine('${l.id}')">
      <div class="tx">${esc(l.text)}</div>
      <div class="meta"><span>${fmt(l.start || 0)}s 〜</span><span>${l.audioPath ? "音声あり" : "音声なし"}</span></div>
    </div>`
  ).join("");
}

function renderProps() {
  const body = $("propsBody");
  if (!state.sel) { body.innerHTML = `<div class="hint">クリップかセリフを選んでください</div>`; return; }
  if (state.sel.kind === "clip") {
    const c = state.clips.find((x) => x.id === state.sel.id);
    if (!c) { body.innerHTML = ""; return; }
    const idx = state.clips.indexOf(c);
    body.innerHTML = `
      <div class="prop-row"><div class="lbl" style="width:auto">${esc(c.name)}</div></div>
      <div class="prop-row">開始位置（元の動画の） <span class="v">${fmt(c.start)}s</span>
        <input type="range" min="0" max="${Math.max(c.full - c.duration, 0)}" step="0.1" value="${c.start}" oninput="clipSet('${c.id}','start',this.value)"></div>
      <div class="prop-row">長さ <span class="v">${fmt(c.duration)}s</span>
        <input type="range" min="0.5" max="${Math.max(c.full - c.start, 0.5)}" step="0.1" value="${c.duration}" oninput="clipSet('${c.id}','duration',this.value)"></div>
      <div class="prop-row" style="display:flex;gap:6px">
        <button class="btn small" onclick="clipMove('${c.id}',-1)" ${idx === 0 ? "disabled" : ""}>◀ 前へ</button>
        <button class="btn small" onclick="clipMove('${c.id}',1)" ${idx === state.clips.length - 1 ? "disabled" : ""}>後へ ▶</button>
        <button class="btn small danger" onclick="clipDelete('${c.id}')">削除</button>
      </div>`;
  } else {
    const l = state.lines.find((x) => x.id === state.sel.id);
    if (!l) { body.innerHTML = ""; return; }
    body.innerHTML = `
      <div class="prop-row"><div style="line-height:1.5">${esc(l.text)}</div></div>
      <div class="prop-row">開始 <span class="v">${fmt(l.start || 0)}s</span>
        <input type="range" min="0" max="${Math.max(totalDuration(), 30)}" step="0.1" value="${l.start || 0}" oninput="lineSet('${l.id}','start',this.value)"></div>
      <div class="prop-row">長さ <span class="v">${fmt(l.duration || 0)}s</span>（音声の長さ）</div>
      <div class="prop-row" style="display:flex;gap:6px">
        <button class="btn small" onclick="synthLine('${l.id}')">合成し直す</button>
        <button class="btn small danger" onclick="lineDelete('${l.id}')">削除</button>
      </div>`;
  }
}

function renderAll() { renderMedia(); renderTimeline(); renderLines(); renderProps(); save(); }

function selectClip(id) { state.sel = { kind: "clip", id }; renderTimeline(); renderLines(); renderProps(); }
function selectLine(id) { state.sel = { kind: "line", id }; renderTimeline(); renderLines(); renderProps(); }

function probeDuration(path) {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => resolve(v.duration || 0);
    v.onerror = () => resolve(0);
    v.src = window.api.fileUrl(path);
  });
}

async function addMedia() {
  const paths = await window.api.pickVideos();
  for (const p of paths) {
    if (state.media.some((m) => m.path === p)) continue;
    const dur = await probeDuration(p);
    state.media.push({ id: uid(), path: p, name: baseName(p), duration: dur });
  }
  renderMedia(); save();
}

function addToTimeline(mediaId) {
  const m = state.media.find((x) => x.id === mediaId);
  if (!m) return;
  const c = { id: uid(), path: m.path, name: m.name, start: 0, duration: m.duration, full: m.duration };
  state.clips.push(c);
  state.sel = { kind: "clip", id: c.id };
  renderAll();
}

function clipSet(id, key, v) {
  const c = state.clips.find((x) => x.id === id);
  if (!c) return;
  c[key] = parseFloat(v);
  renderTimeline(); renderProps(); save();
}
function clipMove(id, dir) {
  const i = state.clips.findIndex((x) => x.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= state.clips.length) return;
  const t = state.clips[i]; state.clips[i] = state.clips[j]; state.clips[j] = t;
  renderAll();
}
function clipDelete(id) {
  state.clips = state.clips.filter((x) => x.id !== id);
  state.sel = null;
  renderAll();
}
function lineSet(id, key, v) {
  const l = state.lines.find((x) => x.id === id);
  if (!l) return;
  l[key] = parseFloat(v);
  renderTimeline(); renderLines(); renderProps(); save();
}
function lineDelete(id) {
  state.lines = state.lines.filter((x) => x.id !== id);
  state.sel = null;
  renderAll();
}

async function vvConnect() {
  try {
    const r = await fetch(VV + "/speakers");
    if (!r.ok) throw new Error();
    const data = await r.json();
    state.speakers = [];
    for (const sp of data) for (const st of sp.styles) state.speakers.push({ label: sp.name + "（" + st.name + "）", id: st.id });
    $("speakerSel").innerHTML = state.speakers.map((s) => `<option value="${s.id}">${esc(s.label)}</option>`).join("");
    $("vvStatus").textContent = "接続OK";
  } catch (e) {
    $("vvStatus").textContent = "未接続（VOICEVOXを起動してください）";
  }
}

async function synthLine(id) {
  const l = state.lines.find((x) => x.id === id);
  if (!l) return;
  const speaker = parseInt($("speakerSel").value || "3", 10);
  try {
    showToast("合成中…");
    const q = await fetch(VV + "/audio_query?text=" + encodeURIComponent(l.text) + "&speaker=" + speaker, { method: "POST" });
    if (!q.ok) throw new Error();
    const query = await q.json();
    const r = await fetch(VV + "/synthesis?speaker=" + speaker, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(query)
    });
    if (!r.ok) throw new Error();
    const buf = await r.arrayBuffer();
    l.audioPath = await window.api.saveWav(l.id + ".wav", buf);
    const actx = new (window.AudioContext || window.webkitAudioContext)();
    const decoded = await actx.decodeAudioData(buf.slice(0));
    l.duration = decoded.duration;
    if (l.start === undefined || l.start === null) l.start = 0;
    showToast("音声を作りました");
    renderAll();
  } catch (e) {
    showToast("合成できませんでした（VOICEVOX起動中か確認）");
  }
}

async function addLine() {
  const text = $("lineText").value.trim();
  if (!text) return;
  const prev = state.lines[state.lines.length - 1];
  const l = { id: uid(), text, start: prev ? (prev.start || 0) + (prev.duration || 2) + 0.3 : 0, duration: 0, audioPath: null };
  state.lines.push(l);
  $("lineText").value = "";
  state.sel = { kind: "line", id: l.id };
  renderAll();
  await synthLine(l.id);
}

function packLines() {
  let t = 0;
  for (const l of state.lines) { l.start = t; t += (l.duration || 2) + 0.3; }
  renderAll();
}

function currentSegment() {
  const starts = clipStarts();
  for (let i = 0; i < state.clips.length; i++) {
    if (state.playhead >= starts[i] && state.playhead < starts[i] + state.clips[i].duration) {
      return { clip: state.clips[i], offset: state.playhead - starts[i] };
    }
  }
  return null;
}

function syncPreview() {
  const seg = currentSegment();
  if (!seg) {
    preview.style.display = "none";
    $("noVideo").style.display = state.clips.length ? "none" : "block";
    if (state.clips.length) $("noVideo").style.display = "none";
    loadedClipId = null;
    return;
  }
  $("noVideo").style.display = "none";
  preview.style.display = "block";
  if (loadedClipId !== seg.clip.id) {
    loadedClipId = seg.clip.id;
    preview.src = window.api.fileUrl(seg.clip.path);
    preview.currentTime = seg.clip.start + seg.offset;
    if (state.playing) preview.play().catch(() => {});
  }
}

function updatePlayheadUI() {
  const ph = $("playhead");
  ph.style.left = (64 + state.playhead * PX) + "px";
  $("timeLabel").textContent = fmt(state.playhead) + " / " + fmt(totalDuration());
  const l = state.lines.find((x) => state.playhead >= (x.start || 0) && state.playhead < (x.start || 0) + (x.duration || 0));
  $("subtitle").textContent = l ? l.text : "";
}

function stopAudios() {
  for (const k in audioEls) { try { audioEls[k].pause(); } catch (e) {} }
}

function tick() {
  if (!state.playing) return;
  const seg = currentSegment();
  if (seg && loadedClipId === seg.clip.id && !preview.paused) {
    const starts = clipStarts();
    const idx = state.clips.indexOf(seg.clip);
    state.playhead = starts[idx] + Math.max(0, preview.currentTime - seg.clip.start);
  }
  if (state.playhead >= totalDuration() && totalDuration() > 0) { pause(); state.playhead = totalDuration(); }
  for (const l of state.lines) {
    if (!l.audioPath) continue;
    const el = audioEls[l.id];
    if (state.playhead >= (l.start || 0) && state.playhead < (l.start || 0) + (l.duration || 0)) {
      if (!el) {
        const a = new Audio(window.api.fileUrl(l.audioPath));
        audioEls[l.id] = a;
        a.currentTime = Math.max(0, state.playhead - (l.start || 0));
        a.play().catch(() => {});
      } else if (el.paused && !el.ended) {
        el.play().catch(() => {});
      }
    } else if (el && !el.paused) {
      el.pause();
    }
  }
  syncPreview();
  updatePlayheadUI();
  rafId = requestAnimationFrame(tick);
}

function play() {
  if (!state.clips.length) return;
  if (state.playhead >= totalDuration()) state.playhead = 0;
  state.playing = true;
  $("playBtn").textContent = "停止";
  syncPreview();
  if (loadedClipId) preview.play().catch(() => {});
  rafId = requestAnimationFrame(tick);
}
function pause() {
  state.playing = false;
  $("playBtn").textContent = "再生";
  preview.pause();
  stopAudios();
  if (rafId) cancelAnimationFrame(rafId);
}

function seek(t) {
  pause();
  state.playhead = Math.max(0, t);
  loadedClipId = null;
  syncPreview();
  const seg = currentSegment();
  if (seg) preview.currentTime = seg.clip.start + seg.offset;
  updatePlayheadUI();
}

async function doExport() {
  const out = await window.api.pickExport();
  if (!out) return;
  const [w, h] = $("sizeSel").value.split("x").map(Number);
  $("exportLog").textContent = "書き出し中…（時間がかかります）";
  try {
    const project = { clips: state.clips, lines: state.lines, width: w, height: h };
    const r = await window.api.exportVideo(project, out);
    $("exportLog").textContent = "完了: " + r.outPath + (r.srtPath ? "\n字幕: " + r.srtPath : "");
    showToast("書き出しました");
  } catch (e) {
    $("exportLog").textContent = "失敗: " + (e.message || e);
  }
}

document.querySelectorAll(".rail-btn").forEach((b) => {
  b.addEventListener("click", () => {
    document.querySelectorAll(".rail-btn").forEach((x) => x.classList.remove("active"));
    document.querySelectorAll("#side .panel").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    $("panel-" + b.dataset.panel).classList.add("active");
  });
});
$("addMediaBtn").addEventListener("click", addMedia);
$("addLineBtn").addEventListener("click", addLine);
$("packLinesBtn").addEventListener("click", packLines);
$("vvReload").addEventListener("click", vvConnect);
$("exportBtn").addEventListener("click", doExport);
$("playBtn").addEventListener("click", () => (state.playing ? pause() : play()));
$("toStartBtn").addEventListener("click", () => seek(0));
$("timeline").addEventListener("click", (e) => {
  if (e.target.closest(".clip")) return;
  const tl = $("timeline");
  const rect = tl.getBoundingClientRect();
  const x = e.clientX - rect.left + tl.scrollLeft - 64;
  if (x >= 0) seek(x / PX);
});
preview.addEventListener("ended", () => { if (state.playing) { state.playhead = totalDuration(); pause(); updatePlayheadUI(); } });

load();
renderAll();
vvConnect();
