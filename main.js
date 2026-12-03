const { app, BrowserWindow, ipcMain, dialog } = require("electron");
const path = require("path");
const fs = require("fs");
const { spawn } = require("child_process");

let ffmpegPath = null;
try {
  ffmpegPath = require("ffmpeg-static");
  if (app.isPackaged) ffmpegPath = ffmpegPath.replace("app.asar", "app.asar.unpacked");
} catch (e) {}

function audioDir() {
  const dir = path.join(app.getPath("userData"), "narration");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    backgroundColor: "#111111",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.setMenu(null);
  win.loadFile(path.join(__dirname, "src", "index.html"));
}

app.whenReady().then(createWindow);
app.on("window-all-closed", () => app.quit());

ipcMain.handle("pick-videos", async () => {
  const r = await dialog.showOpenDialog({
    properties: ["openFile", "multiSelections"],
    filters: [{ name: "動画", extensions: ["mp4", "mov", "mkv", "webm", "avi"] }]
  });
  if (r.canceled) return [];
  return r.filePaths;
});

ipcMain.handle("save-wav", async (e, name, arrayBuffer) => {
  const file = path.join(audioDir(), name);
  fs.writeFileSync(file, Buffer.from(arrayBuffer));
  return file;
});

ipcMain.handle("pick-export", async () => {
  const r = await dialog.showSaveDialog({
    defaultPath: "video.mp4",
    filters: [{ name: "MP4", extensions: ["mp4"] }]
  });
  if (r.canceled) return null;
  return r.filePath;
});

function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, args);
    let err = "";
    p.stderr.on("data", (d) => { err += d.toString(); });
    p.on("error", reject);
    p.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(err.slice(-1500)));
    });
  });
}

ipcMain.handle("export-video", async (e, project, outPath) => {
  if (!ffmpegPath) throw new Error("ffmpeg が見つかりません");
  const clips = project.clips;
  if (!clips.length) throw new Error("映像クリップがありません");
  const args = ["-y"];
  for (const c of clips) {
    args.push("-ss", String(c.start), "-t", String(c.duration), "-i", c.path);
  }
  const lines = (project.lines || []).filter((l) => l.audioPath);
  for (const l of lines) args.push("-i", l.audioPath);

  const W = project.width || 1080;
  const H = project.height || 1920;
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
  args.push("-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "160k", "-movflags", "+faststart", outPath);
  await runFfmpeg(args);

  const srtPath = outPath.replace(/\.mp4$/i, "") + ".srt";
  const srt = (project.lines || []).map((l, i) => {
    const fmt = (t) => {
      const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = Math.floor(t % 60), ms = Math.round((t % 1) * 1000);
      const p = (n, l2) => String(n).padStart(l2, "0");
      return p(h, 2) + ":" + p(m, 2) + ":" + p(s, 2) + "," + p(ms, 3);
    };
    return (i + 1) + "\n" + fmt(l.start || 0) + " --> " + fmt((l.start || 0) + (l.duration || 2)) + "\n" + l.text + "\n";
  }).join("\n");
  if ((project.lines || []).length) fs.writeFileSync(srtPath, srt, "utf-8");
  return { outPath, srtPath: (project.lines || []).length ? srtPath : null };
});
