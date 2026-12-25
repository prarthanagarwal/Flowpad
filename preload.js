const { contextBridge, ipcRenderer } = require('electron');

// Expose protected methods that allow the renderer process to use
// the ipcRenderer without exposing the entire object
contextBridge.exposeInMainWorld('electronAPI', {
  // Note operations
  saveNote: (noteData) => ipcRenderer.invoke('save-note', noteData),
  loadNotes: () => ipcRenderer.invoke('load-notes'),
  deleteNote: (noteId) => ipcRenderer.invoke('delete-note', noteId),
  exportNote: (note) => ipcRenderer.invoke('export-note', note),
  
  // Folder operations
  getFolders: () => ipcRenderer.invoke('get-folders'),
  saveFolder: (folderData) => ipcRenderer.invoke('save-folder', folderData),
  deleteFolder: (folderId) => ipcRenderer.invoke('delete-folder', folderId),
  
  // Migration
  triggerMigration: () => ipcRenderer.invoke('trigger-migration'),
  
  // Settings
  getAppSettings: () => ipcRenderer.invoke('get-app-settings'),
  saveAppSettings: (settings) => ipcRenderer.invoke('save-app-settings', settings),
  updateTitleBarTheme: (theme) => ipcRenderer.invoke('update-title-bar-theme', theme),
  
  // Window bounds
  getWindowBounds: () => ipcRenderer.invoke('get-window-bounds'),
  saveWindowBounds: (bounds) => ipcRenderer.invoke('save-window-bounds', bounds),
  
  // Native paste, so the menu item and the shortcut share one code path
  paste: () => ipcRenderer.invoke('paste'),

  // App control
  closeApp: () => ipcRenderer.invoke('close-app'),
  minimizeWindow: () => ipcRenderer.invoke('minimize-window'),
  
  // Menu event listeners
  onNewNote: (callback) => ipcRenderer.on('new-note', () => callback()),
  onExportNote: (callback) => ipcRenderer.on('export-note', () => callback()),
  onFindInNote: (callback) => ipcRenderer.on('find-in-note', () => callback()),
  onSaveNote: (callback) => ipcRenderer.on('save-note', () => callback()),
  onToggleHistory: (callback) => ipcRenderer.on('toggle-history', () => callback()),
  onToggleFullscreen: (callback) => ipcRenderer.on('toggle-fullscreen', () => callback()),
  
  // File operations
  openNotesFolder: () => ipcRenderer.invoke('open-notes-folder'),
  openExternalLink: (url) => ipcRenderer.invoke('open-external-link', url),
  
  onBeforeClose: callback => ipcRenderer.on('before-close', () => callback()),
  finishClose: saved => ipcRenderer.send('finish-close', saved)
}); 