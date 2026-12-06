import { contextBridge, ipcRenderer, webUtils } from 'electron';

contextBridge.exposeInMainWorld('electronAPI', {
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  getCpuCount: () => ipcRenderer.invoke('get-cpu-count'),
  selectFile: () => ipcRenderer.invoke('select-file'),
  selectFiles: () => ipcRenderer.invoke('select-files'),
  selectOutput: (defaultName: string) => ipcRenderer.invoke('select-output', defaultName),
  probeFile: (filePath: string) => ipcRenderer.invoke('probe-file', filePath),
  startCompression: (settings: any) => ipcRenderer.invoke('start-compression', settings),
  startBatchCompression: (files: any[], settings: any) => ipcRenderer.invoke('start-batch-compression', files, settings),
  cancelCompression: () => ipcRenderer.invoke('cancel-compression'),
  onProgress: (callback: (progress: any) => void) => {
    const handler = (_event: any, progress: any) => callback(progress);
    ipcRenderer.on('compression-progress', handler);
    return () => ipcRenderer.removeListener('compression-progress', handler);
  },
  onComplete: (callback: (result: any) => void) => {
    const handler = (_event: any, result: any) => callback(result);
    ipcRenderer.on('compression-complete', handler);
    return () => ipcRenderer.removeListener('compression-complete', handler);
  },
  onBatchProgress: (callback: (progress: any) => void) => {
    const handler = (_event: any, progress: any) => callback(progress);
    ipcRenderer.on('batch-progress', handler);
    return () => ipcRenderer.removeListener('batch-progress', handler);
  },
  onBatchComplete: (callback: (result: any) => void) => {
    const handler = (_event: any, result: any) => callback(result);
    ipcRenderer.on('batch-complete', handler);
    return () => ipcRenderer.removeListener('batch-complete', handler);
  },
  selectFolder: () => ipcRenderer.invoke('select-folder'),
  scanFolder: (folderPath: string) => ipcRenderer.invoke('scan-folder', folderPath),
  cancelScan: () => ipcRenderer.invoke('cancel-scan'),
  onScanProgress: (callback: (progress: any) => void) => {
    const handler = (_event: any, progress: any) => callback(progress);
    ipcRenderer.on('scan-progress', handler);
    return () => ipcRenderer.removeListener('scan-progress', handler);
  },
  startDownscale: (files: { path: string; info?: any }[], target: string) => ipcRenderer.invoke('start-downscale', files, target),
  onDownscaleProgress: (callback: (progress: any) => void) => {
    const handler = (_event: any, progress: any) => callback(progress);
    ipcRenderer.on('downscale-progress', handler);
    return () => ipcRenderer.removeListener('downscale-progress', handler);
  },
  onDownscaleComplete: (callback: (result: any) => void) => {
    const handler = (_event: any, result: any) => callback(result);
    ipcRenderer.on('downscale-complete', handler);
    return () => ipcRenderer.removeListener('downscale-complete', handler);
  },
  getFileSize: (filePath: string) => ipcRenderer.invoke('get-file-size', filePath),
  getRecommendations: (files: { path: string; info?: any }[], qualityBias?: number) => ipcRenderer.invoke('get-recommendations', files, qualityBias),
});
