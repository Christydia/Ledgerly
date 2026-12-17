'use strict'

/**
 * Narrow bridge between the sandboxed renderer and the desktop shell.
 * The app itself never needs these APIs; only the first-run setup screen does.
 */
const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('ledgerlyDesktop', {
  submitSetup: (payload) => ipcRenderer.invoke('desktop:setup', payload),
  cancelSetup: () => ipcRenderer.invoke('desktop:cancel-setup'),
  info: () => ipcRenderer.invoke('desktop:info'),
  openDataFolder: () => ipcRenderer.invoke('desktop:open-data-folder'),
  openLogs: () => ipcRenderer.invoke('desktop:open-logs'),
  isDesktop: true,
})
