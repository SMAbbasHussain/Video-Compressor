import { app, BrowserWindow, ipcMain, dialog } from 'electron';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { probeFile, runCompression, runParallelCompression, getRecommendedSettings, execCapture, getFfmpegPath, isHwAccelerated, CompressionSettings, FileInfo, CompressionProgress, FileAnalysis } from './ffmpeg';
import { finalizeCompressionOutput, getDownscaleOutputPath, getTemporaryOutputPath } from './output';

let mainWindow: BrowserWindow | null = null;
let currentCancel: (() => void) | null = null;
let scanCancelled = false;

const VIDEO_EXTENSIONS = new Set([
  '.mp4', '.mkv', '.mov', '.avi', '.webm', '.flv', '.wmv', '.m4v',
  '.mpg', '.mpeg', '.m2ts', '.mts', '.ts', '.ogv', '.3gp', '.vob', '.divx', '.asf',
]);
const MAX_SCAN_FILES = 20000;
const SKIPPED_DIRS = new Set(['node_modules', '$RECYCLE.BIN', 'System Volume Information']);

interface ScannedVideo {
  path: string;
  name: string;
  relativePath: string;
  size: number;
  width: number;
  height: number;
  duration: number;
  codec: string;
  fps?: number;
  bitrate: number;
  audioBitrate?: number;
  audioCodec?: string;
}

function collectVideoFiles(dir: string, out: string[], depth = 0): void {
  if (scanCancelled || depth > 24 || out.length >= MAX_SCAN_FILES) return;
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    if (scanCancelled || out.length >= MAX_SCAN_FILES) return;
    if (entry.name.startsWith('.')) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIPPED_DIRS.has(entry.name)) continue;
      collectVideoFiles(full, out, depth + 1);
    } else if (entry.isFile() && VIDEO_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      out.push(full);
    }
  }
}

function moveToFailedFolder(filePath: string): void {
  try {
    const dir = path.dirname(filePath);
    const failedDir = path.join(dir, 'failed');
    if (!fs.existsSync(failedDir)) fs.mkdirSync(failedDir, { recursive: true });
    let dest = path.join(failedDir, path.basename(filePath));
    if (fs.existsSync(dest)) {
      const ext = path.extname(filePath);
      const name = path.basename(filePath, ext);
      let n = 1;
      while (fs.existsSync(dest)) {
        dest = path.join(failedDir, `${name}_${n}${ext}`);
        n++;
      }
    }
    fs.renameSync(filePath, dest);
  } catch {}
}

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 920,
    height: 700,
    minWidth: 600,
    minHeight: 500,
    backgroundColor: '#0c0c0e',
    autoHideMenuBar: true,
    title: 'Compressor',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: false,
    },
  });
  if (process.env.NODE_ENV === 'development') {
    mainWindow.loadURL('http://localhost:5173');
    mainWindow.webContents.openDevTools({ mode: 'right' });
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
  mainWindow.on('closed', () => { mainWindow = null; });
}

app.whenReady().then(createWindow);
app.on('window-all-closed', () => {
  if (currentCancel) { currentCancel(); currentCancel = null; }
  if (process.platform !== 'darwin') app.quit();
});
app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });

ipcMain.handle('get-cpu-count', () => os.cpus().length);
ipcMain.handle('select-file', async () => {
  const r = await dialog.showOpenDialog(mainWindow!, { properties: ['openFile'],
    filters: [{ name: 'Video Files', extensions: ['mp4', 'mkv', 'mov', 'avi', 'webm', 'flv', 'wmv', 'm4v'] }, { name: 'All Files', extensions: ['*'] }] });
  return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0];
});
ipcMain.handle('select-files', async () => {
  const r = await dialog.showOpenDialog(mainWindow!, { properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Video Files', extensions: ['mp4', 'mkv', 'mov', 'avi', 'webm', 'flv', 'wmv', 'm4v'] }, { name: 'All Files', extensions: ['*'] }] });
  return r.canceled ? [] : r.filePaths;
});
ipcMain.handle('select-output', async (_e, name: string) => {
  const r = await dialog.showSaveDialog(mainWindow!, { defaultPath: name,
    filters: [{ name: 'MP4 Video', extensions: ['mp4'] }, { name: 'MKV Video', extensions: ['mkv'] }] });
  return r.canceled || !r.filePath ? null : r.filePath;
});
ipcMain.handle('probe-file', async (_e, fp: string) => {
  try { return await probeFile(fp); } catch (err: any) { return { error: err.message }; }
});

ipcMain.handle('select-folder', async () => {
  const r = await dialog.showOpenDialog(mainWindow!, { properties: ['openDirectory'] });
  return r.canceled || r.filePaths.length === 0 ? null : r.filePaths[0];
});

ipcMain.handle('scan-folder', async (_e, folderPath: string) => {
  scanCancelled = false;
  if (!folderPath || !fs.existsSync(folderPath) || !fs.statSync(folderPath).isDirectory()) {
    throw new Error('Folder does not exist');
  }

  const paths: string[] = [];
  collectVideoFiles(folderPath, paths);
  const total = paths.length;

  const files: ScannedVideo[] = [];
  let scanned = 0;
  let unreadable = 0;
  let cursor = 0;
  const concurrency = Math.max(2, Math.min(6, os.cpus().length));

  const worker = async () => {
    while (!scanCancelled) {
      const idx = cursor++;
      if (idx >= paths.length) return;
      const fp = paths[idx];
      try {
        const info = await probeFile(fp);
        if (info.width > 0 && info.height > 0) {
          files.push({
            path: fp,
            name: path.basename(fp),
            relativePath: path.relative(folderPath, fp),
            size: info.size,
            width: info.width,
            height: info.height,
            duration: info.duration,
            codec: info.codec,
            fps: info.fps,
            bitrate: info.bitrate,
            audioBitrate: info.audioBitrate,
            audioCodec: info.audioCodec,
          });
        } else {
          unreadable++;
        }
      } catch {
        unreadable++;
      }
      scanned++;
      mainWindow?.webContents.send('scan-progress', { scanned, total, videoCount: files.length, currentFile: fp });
    }
  };

  await Promise.all(Array.from({ length: concurrency }, worker));

  return { files, videoCount: files.length, scannedCount: scanned, unreadable, cancelled: scanCancelled };
});

ipcMain.handle('cancel-scan', () => { scanCancelled = true; });

// ─── Resolution reduction ───────────────────────────────────────────────────────

type DownscaleTarget = '2160p' | '1440p' | '1080p' | '720p' | '480p';

/** Keep the source codec so the result stays compatible and can use the recorder's hardware encoder. */
function pickDownscaleCodec(fi: FileInfo): 'h265' | 'av1' | 'h264' {
  const nc = (fi.codec || '').toLowerCase();
  if (nc.includes('av1') || nc.includes('av01')) return 'av1';
  if (nc.includes('265') || nc.includes('hevc')) return 'h265';
  return 'h264';
}

ipcMain.handle('start-downscale', async (_e, files: { path: string; info?: FileInfo }[], target: DownscaleTarget) => {
  type Result = { path: string; outputPath: string; success: boolean; outputSize?: number; inputSize?: number; originalKept?: boolean; error?: string };
  const results: Result[] = [];
  const cpuCount = os.cpus().length;

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    let outputPath = '';
    mainWindow?.webContents.send('downscale-progress', { currentIndex: i, totalCount: files.length, currentFilePath: f.path });
    try {
      const fi: FileInfo = f.info || await probeFile(f.path);
      const codec = pickDownscaleCodec(fi);
      const finalOutput = getDownscaleOutputPath(f.path, codec, fi.audioCodec);
      outputPath = path.resolve(f.path) === path.resolve(finalOutput)
        ? getTemporaryOutputPath(finalOutput)
        : finalOutput;
      const settings: CompressionSettings = {
        inputPath: f.path,
        outputPath,
        codec,
        quality: 75,
        preset: 'fast',
        resolution: target,
        audioMode: 'copy',
        parallel: true,
        parallelJobs: Math.max(2, Math.min(4, cpuCount)),
        hwAccel: true,
      };
      const prog = (p: CompressionProgress) => {
        mainWindow?.webContents.send('downscale-progress', { currentIndex: i, totalCount: files.length, currentFilePath: f.path, compression: p });
      };
      const useHw = await isHwAccelerated(codec, true);

      await new Promise<void>((resolve, reject) => {
        currentCancel = null;
        const handle = (ok: boolean, err?: string) => {
          currentCancel = null;
          if (!ok) {
            reject(new Error(err || 'Unknown error'));
            return;
          }
          try {
            const finalized = finalizeCompressionOutput(f.path, outputPath, finalOutput, fi.size);
            results.push({
              path: f.path,
              outputPath: finalized.originalKept ? f.path : finalOutput,
              success: true,
              inputSize: fi.size,
              outputSize: finalized.outputSize,
              originalKept: finalized.originalKept,
            });
            resolve();
          } catch (e: any) {
            reject(new Error(e?.message || 'Failed to finalize output'));
          }
        };

        if (!useHw && fi.duration >= 30 && settings.parallelJobs >= 2) {
          runParallelCompression(settings, fi, prog, handle, (fn) => { currentCancel = fn; });
        } else {
          runCompression(settings, fi, prog, handle, (fn) => { currentCancel = fn; });
        }
      });
    } catch (e: any) {
      try { if (outputPath && fs.existsSync(outputPath)) fs.unlinkSync(outputPath); } catch {}
      results.push({ path: f.path, outputPath, success: false, error: e.message });
      if (e.message === 'Cancelled') break;
    }
  }

  currentCancel = null;
  mainWindow?.webContents.send('downscale-complete', {
    files: results,
    target,
    cancelled: results.some(r => r.error === 'Cancelled'),
  });
});

ipcMain.handle('start-compression', async (_e, settings: CompressionSettings) => {
  try {
    const fi: FileInfo = await probeFile(settings.inputPath);
    const finalOutput = settings.outputPath;
    const encodedOutput = path.resolve(settings.inputPath) === path.resolve(finalOutput)
      ? getTemporaryOutputPath(finalOutput)
      : finalOutput;
    const runSettings = { ...settings, outputPath: encodedOutput };
    const prog = (p: CompressionProgress) => mainWindow?.webContents.send('compression-progress', p);
    const done = (ok: boolean, err?: string) => {
      currentCancel = null;
      if (ok) {
        const finalized = finalizeCompressionOutput(settings.inputPath, encodedOutput, finalOutput, fi.size);
        mainWindow?.webContents.send('compression-complete', { success: true, outputSize: finalized.outputSize, inputSize: fi.size });
      } else {
        try { if (fs.existsSync(encodedOutput)) fs.unlinkSync(encodedOutput); } catch {}
        mainWindow?.webContents.send('compression-complete', { success: false, error: err || 'Unknown error' });
      }
    };

    const useHw = await isHwAccelerated(settings.codec, settings.hwAccel);
    const run = !useHw && settings.parallel && settings.parallelJobs >= 2 && fi.duration >= 30 ? runParallelCompression : runCompression;
    return new Promise<void>((resolve, reject) => {
      currentCancel = null;
      run(runSettings, fi, prog, (ok, err) => {
        done(ok, err);
        if (ok || err === 'Cancelled') resolve(); else reject(new Error(err));
      }, (fn) => { currentCancel = fn; });
    });
  } catch (e: any) {
    mainWindow?.webContents.send('compression-complete', { success: false, error: e.message });
  }
});

interface BatchFileEntry { path: string; outputPath: string; name?: string; info?: FileInfo; recommendedCodec?: 'h265' | 'av1' | 'h264'; recommendedQuality?: number; recommendedPreset?: 'slow' | 'medium' | 'fast'; recommendedResolution?: 'original' | '2160p' | '1440p' | '1080p' | '720p' | '480p'; recommendedAudioMode?: 'optimize' | 'copy' | 'remove'; recommendedHwAccel?: boolean; }

ipcMain.handle('start-batch-compression', async (_e, files: BatchFileEntry[], settings: CompressionSettings) => {
  type FileResult = { path: string; success: boolean; outputSize?: number; inputSize?: number; compressedSize?: number; error?: string; originalKept?: boolean };
  const results: FileResult[] = [];
  const fiCache = new Map<string, FileInfo>();

  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    let encodedOutput = '';
    console.log(`[Batch] Processing file ${i + 1}/${files.length}: ${f.path}`);
    mainWindow?.webContents.send('batch-progress', { currentIndex: i, totalCount: files.length, currentFilePath: f.path });

    try {
      let fi = fiCache.get(f.path);
      if (!fi) {
        // The renderer already probed these files when they were added to the queue.
        fi = f.info || await probeFile(f.path);
        fiCache.set(f.path, fi);
      }

      // Apply per-file recommendations if present
      const finalOutput = f.outputPath;
      encodedOutput = path.resolve(f.path) === path.resolve(finalOutput)
        ? getTemporaryOutputPath(finalOutput)
        : finalOutput;
      let compressSettings: CompressionSettings = { ...settings, inputPath: f.path, outputPath: encodedOutput };
      if (f.recommendedCodec) compressSettings.codec = f.recommendedCodec;
      if (f.recommendedQuality !== undefined) compressSettings.quality = f.recommendedQuality;
      if (f.recommendedPreset) compressSettings.preset = f.recommendedPreset;
      if (f.recommendedResolution) compressSettings.resolution = f.recommendedResolution;
      if (f.recommendedAudioMode) compressSettings.audioMode = f.recommendedAudioMode;
      if (f.recommendedHwAccel !== undefined) compressSettings.hwAccel = f.recommendedHwAccel;

      // Safety check: re-encoding same codec on already-efficient files causes bloat
      const nc = (fi.codec || '').toLowerCase();
      const sameCodec =
        ((nc.includes('265') || nc.includes('hevc')) && compressSettings.codec === 'h265')
        || ((nc.includes('av1') || nc.includes('av01')) && compressSettings.codec === 'av1')
        || (nc.includes('264') && compressSettings.codec === 'h264');
      // A stream copy cannot downscale or drop audio, so it must not short-circuit those requests.
      const copyOnly = compressSettings.resolution === 'original' && compressSettings.audioMode !== 'remove';
      if (copyOnly && sameCodec && (compressSettings.quality >= 75 || fi.size > 100 * 1024 * 1024)) {
        mainWindow?.webContents.send('compression-progress', { percent: 0, fps: 0, speed: '0x', outputSize: '0 KB', eta: '', segmentInfo: 'Already efficient, copying...' });
        await execCapture(getFfmpegPath(), ['-i', f.path, '-c', 'copy', '-y', encodedOutput]);
        const compressedSize = fs.statSync(encodedOutput).size;
        const finalized = finalizeCompressionOutput(f.path, encodedOutput, finalOutput, fi.size);
        results.push({
          path: f.path,
          success: true,
          outputSize: finalized.outputSize,
          inputSize: fi.size,
          compressedSize,
          originalKept: finalized.originalKept,
        });
        continue;
      }
      const prog = (p: CompressionProgress) => {
        mainWindow?.webContents.send('compression-progress', p);
        mainWindow?.webContents.send('batch-progress', { currentIndex: i, totalCount: files.length, currentFilePath: f.path, compression: p });
      };

      const useHw = await isHwAccelerated(compressSettings.codec, compressSettings.hwAccel);

      await new Promise<void>((resolve, reject) => {
        currentCancel = null;

        const handleResult = (ok: boolean, err?: string) => {
          currentCancel = null;
          if (ok) {
            try {
              const compressedSize = fs.statSync(encodedOutput).size;
              const finalized = finalizeCompressionOutput(f.path, encodedOutput, finalOutput, fi!.size);
              results.push({
                path: f.path,
                success: true,
                outputSize: finalized.outputSize,
                inputSize: fi!.size,
                compressedSize,
                originalKept: finalized.originalKept,
              });
              resolve();
            } catch (e: any) {
              reject(e);
            }
          } else {
            console.log(`[Batch] File FAILED: ${f.path} - ${err}`);
            results.push({ path: f.path, success: false, error: err });
            reject(new Error(err || 'Unknown error'));
          }
        };

        const compressFile = () => {
          runCompression(compressSettings, fi!, prog, handleResult, (fn) => { currentCancel = fn; });
        };

        if (!useHw && compressSettings.parallel && fi!.duration >= 30 && compressSettings.parallelJobs >= 2) {
          runParallelCompression(compressSettings, fi!, prog, handleResult, (fn) => { currentCancel = fn; });
        } else {
          compressFile();
        }
      });
    } catch (e: any) {
      console.log(`[Batch] Catch: ${f.path} - ${e.message}`);
      // Always remove the partial output; only quarantine the source on a real failure.
      try { if (encodedOutput && fs.existsSync(encodedOutput)) fs.unlinkSync(encodedOutput); } catch {}
      if (e.message !== 'Cancelled') moveToFailedFolder(f.path);
      if (!results.some(r => r.path === f.path)) {
        results.push({ path: f.path, success: false, error: e.message });
      }
      if (e.message === 'Cancelled') break;
    }
  }

  currentCancel = null;
  console.log(`[Batch] Complete. ${results.filter(r => r.success).length}/${results.length} succeeded`);
  mainWindow?.webContents.send('batch-complete', { files: results });
});

ipcMain.handle('get-recommendations', async (_e, files: { path: string; info?: FileInfo }[], qualityBias?: number): Promise<FileAnalysis[]> => {
  const results: FileAnalysis[] = [];
  for (const f of files) {
    try {
      let fi = f.info;
      if (!fi) fi = await probeFile(f.path);
      results.push(getRecommendedSettings(fi, qualityBias));
    } catch {
      results.push({
        recommended: { codec: 'av1', quality: 70, preset: 'fast', resolution: 'original', audioMode: 'copy', hwAccel: true },
        estimatedReduction: 0, willIncrease: false, reasoning: 'Could not analyze file', warnings: [],
      });
    }
  }
  return results;
});

ipcMain.handle('cancel-compression', async () => {
  if (currentCancel) { currentCancel(); currentCancel = null; }
});

ipcMain.handle('get-file-size', async (_e, fp: string) => {
  try { return fs.statSync(fp).size; } catch { return 0; }
});
