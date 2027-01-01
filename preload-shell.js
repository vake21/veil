'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('shell', { ...Object.fromEntries(['tabs', 'select', 'detect', 'begin', 'create', 'cancel', 'restore', 'page', 'home', 'download', 'open', 'unlock', 'protect', 'changePassword', 'strength', 'words', 'addWords', 'close'].map((n) => [n, (...a) => ipcRenderer.invoke('shell:' + n, ...a)])), onTabs: (f) => { ipcRenderer.on('tabs', (_e, t) => f(t)); } });
