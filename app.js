const PX = 12;
const VV = "http://127.0.0.1:50021";

const PROJECT_ID = new URLSearchParams(location.search).get("id") || "default";
function veDB(){return new Promise((res,rej)=>{const r=indexedDB.open("video-editor",1);r.onupgradeneeded=()=>{r.result.createObjectStore("files")};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})}
async function idbPut(k,v){try{const db=await veDB();return new Promise((res,rej)=>{const t=db.transaction("files","readwrite");t.objectStore("files").put(v,k);t.oncomplete=res;t.onerror=()=>rej(t.error)})}catch(e){}}
async function idbGet(k){try{const db=await veDB();return new Promise((res)=>{const rq=db.transaction("files").objectStore("files").get(k);rq.onsuccess=()=>res(rq.result||null);rq.onerror=()=>res(null)})}catch(e){return null}}
async function idbDel(k){try{const db=await veDB();return new Promise((res)=>{const t=db.transaction("files","readwrite");t.objectStore("files").delete(k);t.oncomplete=res;t.onerror=res})}catch(e){}}
let saveTimer = null;
function saveProject(){
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      const data = {
        clips: state.clips.map((c) => ({ id: c.id, mediaId: c.mediaId, name: c.name, start: c.start, duration: c.duration, full: c.full })),
        lines: state.lines.map((l) => ({ id: l.id, text: l.text, start: l.start, duration: l.duration })),
        size: $("sizeSel").value
      };
      localStorage.setItem("video-editor-project:" + PROJECT_ID, JSON.stringify(data));
      const list = JSON.parse(localStorage.getItem("video-editor-projects-v1") || "[]");
      const p = list.find((x) => x.id === PROJECT_ID);
      if (p) {
        const now = new Date();
        p.updated = now.getFullYear() + "/" + (now.getMonth() + 1) + "/" + now.getDate();
        localStorage.setItem("video-editor-projects-v1", JSON.stringify(list));
      }
    } catch (e) {}
  }, 300);
}
async function loadProject(){
  let data = null;
  try { data = JSON.parse(localStorage.getItem("video-editor-project:" + PROJECT_ID) || "null"); } catch (e) {}
  if (!data) { renderAll(); return; }
  if (data.size) $("sizeSel").value = data.size;
  const mediaById = {};
  for (const cm of data.clips || []) {
    if (!mediaById[cm.mediaId]) {
      const f = await idbGet(PROJECT_ID + ":m:" + cm.mediaId);
      if (f) {
        const url = URL.createObjectURL(f);
        const m = { id: cm.mediaId, file: f, url, name: f.name, duration: cm.full };
        state.media.push(m);
        mediaById[cm.mediaId] = m;
      } else {
        mediaById[cm.mediaId] = null;
      }
    }
    const m = mediaById[cm.mediaId];
    if (m) state.clips.push({ id: cm.id, mediaId: cm.mediaId, file: m.file, url: m.url, name: cm.name, start: cm.start, duration: cm.duration, full: cm.full });
  }
  for (const lm of data.lines || []) {
    const l = { id: lm.id, text: lm.text, start: lm.start, duration: lm.duration, wavBuf: null, audioUrl: null };
    const wav = await idbGet(PROJECT_ID + ":w:" + lm.id);
    if (wav) {
      l.wavBuf = wav;
      l.audioUrl = URL.createObjectURL(new Blob([wav], { type: "audio/wav" }));
    }
    state.lines.push(l);
  }
  renderAll();
}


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
function fmt(t) { return (Math.round(t * 10) / 10).toFixed(1); }

function showToast(msg) {
  const t = $("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove("show"), 2400);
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
  $("lineList").innerHTML = state.lines.map((l) =>
    `<div class="line-item ${state.sel && state.sel.kind === 'line' && state.sel.id === l.id ? 'sel' : ''}" onclick="selectLine('${l.id}')">
      <div class="tx">${esc(l.text)}</div>
      <div class="meta"><span>${fmt(l.start || 0)}s 〜</span><span>${l.wavBuf ? "音声あり" : "音声なし"}</span></div>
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

function renderAll() { renderMedia(); renderTimeline(); renderLines(); renderProps(); saveProject(); }

function selectClip(id) { state.sel = { kind: "clip", id }; renderTimeline(); renderLines(); renderProps(); }
function selectLine(id) { state.sel = { kind: "line", id }; renderTimeline(); renderLines(); renderProps(); }

function probeDuration(url) {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => resolve(v.duration || 0);
    v.onerror = () => resolve(0);
    v.src = url;
  });
}

async function addMediaFiles(files) {
  for (const f of files) {
    const url = URL.createObjectURL(f);
    const dur = await probeDuration(url);
    const m = { id: uid(), file: f, url, name: f.name, duration: dur };
    state.media.push(m);
    idbPut(PROJECT_ID + ":m:" + m.id, f);
  }
  renderMedia();
}

function addToTimeline(mediaId) {
  const m = state.media.find((x) => x.id === mediaId);
  if (!m) return;
  const c = { id: uid(), mediaId: m.id, file: m.file, url: m.url, name: m.name, start: 0, duration: m.duration, full: m.duration };
  state.clips.push(c);
  state.sel = { kind: "clip", id: c.id };
  renderAll();
}

function clipSet(id, key, v) {
  const c = state.clips.find((x) => x.id === id);
  if (!c) return;
  c[key] = parseFloat(v);
  renderTimeline(); renderProps();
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
  renderTimeline(); renderLines(); renderProps();
}
function lineDelete(id) {
  idbDel(PROJECT_ID + ":w:" + id);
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
    l.wavBuf = buf;
    idbPut(PROJECT_ID + ":w:" + l.id, buf);
    if (l.audioUrl) URL.revokeObjectURL(l.audioUrl);
    l.audioUrl = URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
    delete audioEls[l.id];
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
  const l = { id: uid(), text, start: prev ? (prev.start || 0) + (prev.duration || 2) + 0.3 : 0, duration: 0, wavBuf: null, audioUrl: null };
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
    loadedClipId = null;
    return;
  }
  $("noVideo").style.display = "none";
  preview.style.display = "block";
  if (loadedClipId !== seg.clip.id) {
    loadedClipId = seg.clip.id;
    preview.src = seg.clip.url;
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
    if (!l.audioUrl) continue;
    const el = audioEls[l.id];
    if (state.playhead >= (l.start || 0) && state.playhead < (l.start || 0) + (l.duration || 0)) {
      if (!el) {
        const a = new Audio(l.audioUrl);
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

let ffmpeg = null;
async function loadFfmpeg(log) {
  if (ffmpeg) return ffmpeg;
  const { FFmpeg } = FFmpegWASM;
  const { toBlobURL } = FFmpegUtil;
  ffmpeg = new FFmpeg();
  ffmpeg.on("log", ({ message }) => log(message));
  const base = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.6/dist/esm";
  await ffmpeg.load({
    coreURL: await toBlobURL(base + "/ffmpeg-core.js", "text/javascript"),
    wasmURL: await toBlobURL(base + "/ffmpeg-core.wasm", "application/wasm")
  });
  return ffmpeg;
}

function srtText() {
  const fmtT = (t) => {
    const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60), ms = Math.round((t % 1) * 1000);
    const p = (n, l2) => String(n).padStart(l2, "0");
    return p(h, 2) + ":" + p(m, 2) + ":" + p(s, 2) + "," + p(ms, 3);
  };
  return state.lines.map((l, i) => (i + 1) + "\n" + fmtT(l.start || 0) + " --> " + fmtT((l.start || 0) + (l.duration || 2)) + "\n" + l.text + "\n").join("\n");
}

function download(blob, name) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

async function doExport() {
  if (!state.clips.length) { showToast("映像クリップがありません"); return; }
  const logEl = $("exportLog");
  const log = (m) => { logEl.textContent = m; };
  try {
    log("ffmpeg読み込み中…（初回は時間がかかります）");
    const ff = await loadFfmpeg(log);
    const clips = state.clips;
    const lines = state.lines.filter((l) => l.wavBuf);
    for (let i = 0; i < clips.length; i++) {
      await ff.writeFile("in" + i + ".mp4", new Uint8Array(await clips[i].file.arrayBuffer()));
    }
    for (let j = 0; j < lines.length; j++) {
      await ff.writeFile("line" + j + ".wav", new Uint8Array(lines[j].wavBuf));
    }
    const [W, H] = $("sizeSel").value.split("x").map(Number);
    const args = [];
    clips.forEach((c, i) => { args.push("-ss", String(c.start), "-t", String(c.duration), "-i", "in" + i + ".mp4"); });
    lines.forEach((l, j) => { args.push("-i", "line" + j + ".wav"); });
    const filters = [];
    clips.forEach((c, i) => {
      filters.push("[" + i + ":v]scale=" + W + ":" + H + ":force_original_aspect_ratio=decrease,pad=" + W + ":" + H + ":(ow-iw)/2:(oh-ih)/2:black,setsar=1,fps=30[v" + i + "]");
    });
    let concatIn = "";
    clips.forEach((c, i) => { concatIn += "[v" + i + "]"; });
    const totalDur = clips.reduce((a, c) => a + c.duration, 0);
    if (lines.length) {
      const mixIn = [];
      lines.forEach((l, j) => {
        const idx = clips.length + j;
        const ms = Math.round((l.start || 0) * 1000);
        filters.push("[" + idx + ":a]adelay=" + ms + "|" + ms + "[a" + j + "]");
        mixIn.push("[a" + j + "]");
      });
      filters.push(concatIn + "concat=n=" + clips.length + ":v=1:a=0[vout]");
      filters.push(mixIn.join("") + "amix=inputs=" + lines.length + ":duration=longest,apad,atrim=0:" + totalDur + "[aout]");
      args.push("-filter_complex", filters.join(";"), "-map", "[vout]", "-map", "[aout]");
    } else {
      filters.push(concatIn + "concat=n=" + clips.length + ":v=1:a=0[vout]");
      args.push("-filter_complex", filters.join(";"), "-map", "[vout]");
    }
    args.push("-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", "out.mp4");
    log("書き出し中…");
    await ff.exec(args);
    const data = await ff.readFile("out.mp4");
    download(new Blob([data.buffer], { type: "video/mp4" }), "video.mp4");
    if (state.lines.length) download(new Blob([srtText()], { type: "text/plain" }), "video.srt");
    log("書き出しました");
    showToast("書き出しました");
  } catch (e) {
    log("失敗: " + (e.message || e));
  }
}

document.querySelectorAll(".tab").forEach((b) => {
  b.addEventListener("click", () => {
    document.querySelectorAll(".tab").forEach((x) => x.classList.remove("active"));
    document.querySelectorAll("#side .panel").forEach((x) => x.classList.remove("active"));
    b.classList.add("active");
    $("panel-" + b.dataset.panel).classList.add("active");
  });
});
$("addMediaBtn").addEventListener("click", () => $("mediaInput").click());
$("mediaInput").addEventListener("change", (e) => { addMediaFiles(e.target.files); e.target.value = ""; });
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

loadProject();
vvConnect();
