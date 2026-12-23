import { contextBridge, ipcRenderer } from 'electron';
import type { Bridge } from '../shared/api.ts';

const bridge: Bridge = {
  call: (side, method, args) => ipcRenderer.invoke(side === 'host' ? 'host' : 'service', method, args),
  on: (event, listener) => void ipcRenderer.on(`event:${event}`, (_, value) => listener(value)),
};
contextBridge.exposeInMainWorld('sienna', bridge);
