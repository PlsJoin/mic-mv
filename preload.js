const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("api", {
  pickVideos: () => ipcRenderer.invoke("pick-videos"),
  saveWav: (name, arrayBuffer) => ipcRenderer.invoke("save-wav", name, arrayBuffer),
  pickExport: () => ipcRenderer.invoke("pick-export"),
  exportVideo: (project, outPath) => ipcRenderer.invoke("export-video", project, outPath),
  fileUrl: (p) => "file:///" + p.replace(/\\/g, "/")
});
