import {
    contextBridge,
    ipcRenderer,
    webUtils
} from "electron";
import type {
    DesktopApi,
    ImportProgress
} from "@knowledge/shared";

const api: DesktopApi = {
    getSettings: () => ipcRenderer.invoke("settings:get"),
    chooseKnowledgeRoot: () => ipcRenderer.invoke("settings:choose-root"),
    listProjects: () => ipcRenderer.invoke("projects:list"),
    getAccount: () => ipcRenderer.invoke("account:get"),
    startBrowserLogin: () => ipcRenderer.invoke("account:login-browser"),
    startDeviceLogin: () => ipcRenderer.invoke("account:login-device"),
    waitForLogin: (loginId) => ipcRenderer.invoke("account:login-wait", loginId),
    cancelLogin: (loginId) => ipcRenderer.invoke("account:login-cancel", loginId),
    getRateLimits: () => ipcRenderer.invoke("account:rate-limits"),
    logout: () => ipcRenderer.invoke("account:logout"),
    chooseFiles: () => ipcRenderer.invoke("files:choose"),
    inspectDroppedFiles: (files) => {
        const filePaths = files.map((file) => webUtils.getPathForFile(file)).filter(Boolean);
        return ipcRenderer.invoke("files:inspect", filePaths);
    },
    importFiles: (request) => ipcRenderer.invoke("import:run", request),
    importPublicUrls: (request) => ipcRenderer.invoke("import:urls", request),
    cancelImport: (batchId) => ipcRenderer.invoke("import:cancel", batchId),
    listHistory: (limit) => ipcRenderer.invoke("history:list", limit),
    retryHistory: (request) => ipcRenderer.invoke("history:retry", request),
    readExtraction: (filePath) => ipcRenderer.invoke("extraction:read", filePath),
    readMarkdown: (filePath) => ipcRenderer.invoke("markdown:read", filePath),
    openPath: (filePath) => ipcRenderer.invoke("path:open", filePath),
    onImportProgress(listener) {
        const wrapped = (_event: Electron.IpcRendererEvent, progress: ImportProgress) => {
            listener(progress);
        };
        ipcRenderer.on("import:progress", wrapped);
        return () => {
            ipcRenderer.removeListener("import:progress", wrapped);
        };
    }
};

contextBridge.exposeInMainWorld("knowledgeApi", api);
