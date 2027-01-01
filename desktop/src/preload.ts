// The only bridge between the panel and the main process. The panel gets no Node or Electron access.
import { contextBridge, ipcRenderer } from "electron";
import type { AppState, BrowserEntry, BrowserSetupResult, Profile, ToMain } from "./shared/types";

const api = {
  send: (msg: ToMain) => ipcRenderer.send("hepi:send", msg),
  state: (): Promise<AppState> => ipcRenderer.invoke("hepi:state"),
  onState: (cb: (s: AppState) => void) => ipcRenderer.on("hepi:state", (_e, s: AppState) => cb(s)),
  onOpen: (cb: (open: boolean) => void) => ipcRenderer.on("hepi:open", (_e, o: boolean) => cb(o)),
  settings: () => ipcRenderer.invoke("hepi:settings"),
  saveSettings: (patch: Record<string, unknown>) => ipcRenderer.invoke("hepi:saveSettings", patch),
  saveProfile: (p: Partial<Profile>) => ipcRenderer.invoke("hepi:saveProfile", p),
  testKey: () => ipcRenderer.invoke("hepi:testKey"),
  importExport: () => ipcRenderer.invoke("hepi:import"),
  deleteAll: () => ipcRenderer.invoke("hepi:deleteAll"),
  browsers: (): Promise<BrowserEntry[]> => ipcRenderer.invoke("hepi:browsers"),
  setUpBrowser: (id: string): Promise<BrowserSetupResult> => ipcRenderer.invoke("hepi:setUpBrowser", id),
  autoBrowserSetup: (id: string): Promise<void> => ipcRenderer.invoke("hepi:autoBrowserSetup", id),
  showExtensionFolder: (): Promise<string> => ipcRenderer.invoke("hepi:showExtensionFolder"),
  dismissBrowserOffer: (): Promise<void> => ipcRenderer.invoke("hepi:dismissBrowserOffer"),
};

contextBridge.exposeInMainWorld("hepi", api);
export type HepiApi = typeof api;
