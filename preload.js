'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const names = ['template', 'snapshot', 'status', 'labels', 'setLabel', 'newAddress', 'depositAddress', 'lookForCoins', 'copy', 'connection', 'testConnection', 'setConnection', 'servers', 'setServer', 'testServer', 'exportLabels', 'importLabels', 'preview', 'prepare', 'confirm', 'hideLost', 'info', 'rename', 'closeWallet', 'changePassword', 'showPhrase', 'showFile', 'about', 'checkUpdate', 'autoUpdate', 'showUpdate'];
contextBridge.exposeInMainWorld('wallet', { ...Object.fromEntries(names.map((n) => [n, (...args) => ipcRenderer.invoke(n, ...args)])), onWake: (f) => { ipcRenderer.on('wake', () => f()); } });
