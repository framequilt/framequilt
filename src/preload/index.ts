import { contextBridge, ipcRenderer } from 'electron';
import { IpcChannel, type FramequiltApi } from '../shared/ipc';

const api: FramequiltApi = {
  getVersion: () => ipcRenderer.invoke(IpcChannel.appVersion) as Promise<string>,
};

contextBridge.exposeInMainWorld('framequilt', api);
