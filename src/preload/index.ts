import { contextBridge } from 'electron';
import type { DisnodoApi } from './api';

const platform = process.platform;

const api: DisnodoApi = {
  platform:
    platform === 'darwin' || platform === 'linux' || platform === 'win32' ? platform : 'other',
};

contextBridge.exposeInMainWorld('disnodo', api);
