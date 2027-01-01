// The few things the control panel can ask the app to do.
const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("isaacApp", {
  logins: () => ipcRenderer.sendSync("logins"),
  saveLogins: (o) => ipcRenderer.sendSync("save-logins", o),
  ask: async (what, value) => { try { return await ipcRenderer.invoke("ask", what, value); } catch (e) { throw new Error(String(e.message).replace(/^Error invoking remote method 'ask': (Error: )?/, "")); } },
  onUpdate: (fn) => ipcRenderer.on("update", (_e, u) => fn(u)),
});
