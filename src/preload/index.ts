import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';
import { folderNewsChannel, menuActionChannel, type FramequiltApi } from '../shared/ipc';
import type { MenuActionId } from '../shared/menu';

// Main validates every payload; the preload only forwards and never exposes ipcRenderer or the event.
const api: FramequiltApi = {
  getVersion: () => ipcRenderer.invoke('app:version'),
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (patch) => ipcRenderer.invoke('settings:set', patch),
  setMenuState: (state) => ipcRenderer.invoke('menu:setState', state),
  rasteriseSvg: (bytes) => ipcRenderer.invoke('svg:rasterise', bytes),
  decodeHeic: (bytes) => ipcRenderer.invoke('heic:decode', bytes),
  listElements: () => ipcRenderer.invoke('elements:list'),
  saveElement: (element) => ipcRenderer.invoke('elements:save', element),
  removeElement: (request) => ipcRenderer.invoke('elements:remove', request),
  chooseFolder: () => ipcRenderer.invoke('folder:choose'),
  nextFolderFile: () => ipcRenderer.invoke('folder:next'),
  refreshFolder: () => ipcRenderer.invoke('folder:refresh'),
  stopFolder: () => ipcRenderer.invoke('folder:stop'),
  takeCapture: (source) => ipcRenderer.invoke('capture:take', source),
  onFolderNews: (listener) => {
    const forward = (): void => {
      listener();
    };
    ipcRenderer.on(folderNewsChannel, forward);
    return () => {
      ipcRenderer.off(folderNewsChannel, forward);
    };
  },
  onMenuAction: (listener) => {
    const forward = (_event: IpcRendererEvent, id: MenuActionId): void => {
      listener(id);
    };
    ipcRenderer.on(menuActionChannel, forward);
    return () => {
      ipcRenderer.off(menuActionChannel, forward);
    };
  },
};

contextBridge.exposeInMainWorld('framequilt', api);
