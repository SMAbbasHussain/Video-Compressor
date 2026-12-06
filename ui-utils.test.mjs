import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const require = createRequire(import.meta.url);
const Module = require('node:module');
const ts = require('typescript');

function loadRepoTsModule(modulePath) {
  const repoRoot = path.resolve(__dirname);
  const prevTsExtension = Module._extensions['.ts'];
  Module._extensions['.ts'] = function (mod, filename) {
    const resolved = path.resolve(filename);
    if (resolved !== repoRoot && !resolved.startsWith(repoRoot + path.sep)) {
      if (prevTsExtension) {
        return prevTsExtension(mod, filename);
      }
      throw new Error(`Unexpected external .ts module: ${filename}`);
    }
    const source = fs
      .readFileSync(filename, 'utf8')
      .replace(/\bimport\.meta\b/g, '(globalThis.__importMetaMock__)');
    const { outputText } = ts.transpileModule(source, {
      fileName: filename,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
        esModuleInterop: true,
      },
    });
    mod._compile(outputText, filename);
  };

  try {
    return require(modulePath);
  } finally {
    if (prevTsExtension) {
      Module._extensions['.ts'] = prevTsExtension;
    } else {
      delete Module._extensions['.ts'];
    }
  }
}

const utils = loadRepoTsModule(path.join(__dirname, 'src', 'utils.ts'));
const bridgeModule = loadRepoTsModule(path.join(__dirname, 'src', 'services', 'electronBridge.ts'));

const {
  getBasename,
  clampPercent,
  clampUnit,
  isSupportedVideoFile,
  estimateDownscale,
  formatSize,
  formatDuration,
} = utils;

const {
  getRuntimeMode,
  isElectronEnvironment,
  isInteractivePreview,
  probeBrowserFiles,
  loadSampleQueue,
  loadSampleScan,
  disposePreviewTasks,
  electronBridge,
} = bridgeModule;

function withBrowserGlobals(t, overrides) {
  const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');

  const restoreProp = (key, desc) => {
    if (desc) {
      Object.defineProperty(globalThis, key, desc);
    } else {
      delete globalThis[key];
    }
  };

  t.after(() => {
    disposePreviewTasks();
    restoreProp('window', originalWindow);
    restoreProp('navigator', originalNavigator);
  });

  if ('window' in overrides) {
    if (overrides.window === undefined) {
      delete globalThis.window;
    } else {
      Object.defineProperty(globalThis, 'window', {
        value: overrides.window,
        configurable: true,
        writable: true,
      });
    }
  }

  if ('navigator' in overrides) {
    if (overrides.navigator === undefined) {
      delete globalThis.navigator;
    } else {
      Object.defineProperty(globalThis, 'navigator', {
        value: overrides.navigator,
        configurable: true,
        writable: true,
      });
    }
  }
}

// ---- src/utils.ts tests ----

test('getBasename handles Windows, POSIX, trailing separators, and empty inputs', () => {
  assert.equal(getBasename('C:\\Videos\\Vacation\\clip.mp4'), 'clip.mp4');
  assert.equal(getBasename('/home/user/media/sample.mkv'), 'sample.mkv');
  assert.equal(getBasename('C:\\Videos\\Folder\\'), 'Folder');
  assert.equal(getBasename('/tmp/output///'), 'output');
  assert.equal(getBasename('standalone.mov'), 'standalone.mov');
  assert.equal(getBasename(''), '');
});

test('clampPercent and clampUnit clamp out-of-range and non-finite numbers', () => {
  assert.equal(clampPercent(42.5), 42.5);
  assert.equal(clampPercent(0), 0);
  assert.equal(clampPercent(100), 100);
  assert.equal(clampPercent(-12), 0);
  assert.equal(clampPercent(135), 100);
  assert.equal(clampPercent(Number.NaN), 0);
  assert.equal(clampPercent(Number.POSITIVE_INFINITY), 0);
  assert.equal(clampPercent(Number.NEGATIVE_INFINITY), 0);

  assert.equal(clampUnit(0.35), 0.35);
  assert.equal(clampUnit(0), 0);
  assert.equal(clampUnit(1), 1);
  assert.equal(clampUnit(-0.5), 0);
  assert.equal(clampUnit(2.4), 1);
  assert.equal(clampUnit(Number.NaN), 0);
  assert.equal(clampUnit(Number.POSITIVE_INFINITY), 0);
});

test('isSupportedVideoFile validates extensions case-insensitively and ignores whitespace', () => {
  assert.equal(isSupportedVideoFile('C:\\Videos\\clip.mp4'), true);
  assert.equal(isSupportedVideoFile('  /tmp/CLIP.MKV  '), true);
  assert.equal(isSupportedVideoFile('stream.M2TS'), true);
  assert.equal(isSupportedVideoFile('archive.webm'), true);
  assert.equal(isSupportedVideoFile('mobile.3gp'), true);

  assert.equal(isSupportedVideoFile('readme.txt'), false);
  assert.equal(isSupportedVideoFile('photo.jpg'), false);
  assert.equal(isSupportedVideoFile('clip.mp4.bak'), false);
  assert.equal(isSupportedVideoFile('noextension'), false);
  assert.equal(isSupportedVideoFile('mp4'), false);
  assert.equal(isSupportedVideoFile(''), false);
});

test('estimateDownscale projects savings using short side, tolerance, and audio fraction', () => {
  const landscape4k = {
    path: 'C:\\Videos\\4k.mp4',
    name: '4k.mp4',
    relativePath: '4k.mp4',
    size: 100_000_000,
    width: 3840,
    height: 2160,
    duration: 60,
    codec: 'h264',
    bitrate: 10_000_000,
    audioBitrate: 500_000,
  };
  const down1080 = estimateDownscale(landscape4k, '1080p');
  assert.equal(down1080.above, true);
  assert.equal(down1080.shortSide, 2160);
  assert.equal(down1080.projectedSize, 28_750_000);
  assert.equal(down1080.savingBytes, 71_250_000);
  assert.ok(Math.abs(down1080.savingPercent - 0.7125) < 1e-9);

  // Portrait video uses short side (1440) rather than height (2560)
  const portrait1440 = { ...landscape4k, width: 1440, height: 2560 };
  const down720 = estimateDownscale(portrait1440, '720p');
  assert.equal(down720.above, true);
  assert.equal(down720.shortSide, 1440);
  assert.ok(down720.savingBytes > 0);

  // Height tolerance (24px): 1088 is treated as already at 1080p; 1105 is above
  const padded1080 = { ...landscape4k, width: 1920, height: 1088 };
  const at1080 = estimateDownscale(padded1080, '1080p');
  assert.equal(at1080.above, false);
  assert.equal(at1080.projectedSize, padded1080.size);
  assert.equal(at1080.savingBytes, 0);
  assert.equal(at1080.savingPercent, 0);

  const aboveTolerance = estimateDownscale({ ...landscape4k, width: 1920, height: 1105 }, '1080p');
  assert.equal(aboveTolerance.above, true);

  // Audio bitrate ratio is capped at 0.4 and fallback 0.08 is used when missing
  const audioHeavy = { ...landscape4k, bitrate: 1_000_000, audioBitrate: 900_000 };
  const cappedEst = estimateDownscale(audioHeavy, '1080p');
  assert.equal(cappedEst.projectedSize, 55_000_000); // 100M * (0.6 * 0.25 + 0.4)

  const noAudioMeta = { ...landscape4k, bitrate: 0, audioBitrate: undefined };
  const fallbackEst = estimateDownscale(noAudioMeta, '1080p');
  assert.equal(fallbackEst.projectedSize, 31_000_000); // 100M * (0.92 * 0.25 + 0.08)

  // Zero size yields zero savings
  const zeroSize = estimateDownscale({ ...landscape4k, size: 0 }, '720p');
  assert.equal(zeroSize.savingBytes, 0);
  assert.equal(zeroSize.savingPercent, 0);
});

test('formatSize and formatDuration format boundary and multi-unit values', () => {
  assert.equal(formatSize(0), '0 B');
  assert.equal(formatSize(0.5), '0.5 B');
  assert.equal(formatSize(512), '512 B');
  assert.equal(formatSize(1024), '1 KB');
  assert.equal(formatSize(1536), '1.5 KB');
  assert.equal(formatSize(1024 * 1024), '1 MB');
  assert.equal(formatSize(1024 * 1024 * 1024), '1 GB');
  assert.equal(formatSize(1024 ** 4), '1 TB');
  assert.equal(formatSize(1024 ** 5), '1024 TB');
  assert.equal(formatSize(-100), '0 B');
  assert.equal(formatSize(Number.NaN), '0 B');
  assert.equal(formatSize(Number.POSITIVE_INFINITY), '0 B');

  assert.equal(formatDuration(0), '0s');
  assert.equal(formatDuration(-5), '0s');
  assert.equal(formatDuration(Number.NaN), '0s');
  assert.equal(formatDuration(Number.POSITIVE_INFINITY), '0s');
  assert.equal(formatDuration(59.9), '59s');
  assert.equal(formatDuration(60), '1m 0s');
  assert.equal(formatDuration(142), '2m 22s');
  assert.equal(formatDuration(3661), '1h 1m 1s');
});

// ---- src/services/electronBridge.ts tests ----

test('getRuntimeMode, isElectronEnvironment, and isInteractivePreview distinguish browser-unsupported, preview, preload-error, and electron', (t) => {
  withBrowserGlobals(t, {
    window: undefined,
    navigator: { userAgent: 'Mozilla/5.0 Chrome/130.0', hardwareConcurrency: 6 },
  });
  assert.equal(getRuntimeMode(), 'browser-unsupported');
  assert.equal(isElectronEnvironment(), false);
  assert.equal(isInteractivePreview(), false);

  withBrowserGlobals(t, {
    window: { location: { search: '' } },
    navigator: { userAgent: 'Mozilla/5.0 Chrome/130.0', hardwareConcurrency: 6 },
  });
  assert.equal(getRuntimeMode(), 'browser-unsupported');
  assert.equal(isElectronEnvironment(), false);
  assert.equal(isInteractivePreview(), false);

  withBrowserGlobals(t, {
    window: { location: { search: '?preview=1' } },
    navigator: { userAgent: 'Mozilla/5.0 Chrome/130.0', hardwareConcurrency: 6 },
  });
  assert.equal(getRuntimeMode(), 'preview');
  assert.equal(isElectronEnvironment(), false);
  assert.equal(isInteractivePreview(), true);

  withBrowserGlobals(t, {
    window: {},
    navigator: { userAgent: 'Mozilla/5.0 Electron/33.2.0 Safari/537.36' },
  });
  assert.equal(getRuntimeMode(), 'electron-preload-error');
  assert.equal(isElectronEnvironment(), false);
  assert.equal(isInteractivePreview(), false);

  const fakeApi = { getCpuCount: async () => 12 };
  withBrowserGlobals(t, {
    window: { electronAPI: fakeApi },
    navigator: { userAgent: 'Mozilla/5.0 Electron/33.2.0 Safari/537.36' },
  });
  assert.equal(getRuntimeMode(), 'electron');
  assert.equal(isElectronEnvironment(), true);
  assert.equal(isInteractivePreview(), false);
});

test('browser-unsupported mode fails closed without sample data or mock timers', async (t) => {
  withBrowserGlobals(t, {
    window: { location: { search: '' } },
    navigator: { userAgent: 'Mozilla/5.0 Chrome/130.0', hardwareConcurrency: 8 },
  });

  assert.equal(getRuntimeMode(), 'browser-unsupported');
  assert.equal(isElectronEnvironment(), false);
  assert.equal(isInteractivePreview(), false);

  assert.equal(await electronBridge.getCpuCount(), 4);
  assert.equal(await electronBridge.selectFile(), null);
  assert.deepEqual(await electronBridge.selectFiles(), []);
  assert.equal(await electronBridge.selectOutput('out.mp4'), null);
  assert.equal(await electronBridge.selectFolder(), null);
  assert.equal(await electronBridge.getFileSize('C:\\Videos\\Vacation_4K_Sunset.mp4'), 0);
  assert.deepEqual(await electronBridge.getRecommendations([{ path: 'clip.mp4' }]), []);
  assert.deepEqual(
    await probeBrowserFiles([{ name: 'Holiday_4K.mp4', size: 400_000_000 }]),
    []
  );
  await assert.rejects(() => loadSampleQueue(), /Desktop Electron runtime is required/i);
  await assert.rejects(() => loadSampleScan(), /Desktop Electron runtime is required/i);

  const probeResult = await electronBridge.probeFile('C:\\Videos\\Vacation_4K_Sunset.mp4');
  assert.ok('error' in probeResult);
  assert.match(probeResult.error, /Desktop Electron runtime is required/i);

  await assert.rejects(
    () =>
      electronBridge.startCompression({
        inputPath: 'in.mp4',
        outputPath: 'out.mp4',
        codec: 'h265',
        quality: 70,
        preset: 'medium',
        resolution: 'original',
        audioMode: 'copy',
        parallel: false,
        parallelJobs: 2,
        hwAccel: false,
      }),
    /Desktop Electron runtime is required/i
  );
  await assert.rejects(
    () => electronBridge.startBatchCompression([], {}),
    /Desktop Electron runtime is required/i
  );
  await assert.rejects(
    () => electronBridge.scanFolder('C:\\Videos'),
    /Desktop Electron runtime is required/i
  );
  await assert.rejects(
    () => electronBridge.startDownscale([], '720p'),
    /Desktop Electron runtime is required/i
  );

  // Listener registration in browser-unsupported returns safe no-op unsubscribers
  assert.equal(typeof electronBridge.onProgress(() => {}), 'function');
  assert.equal(typeof electronBridge.onComplete(() => {}), 'function');
  assert.equal(typeof electronBridge.onBatchProgress(() => {}), 'function');
  assert.equal(typeof electronBridge.onBatchComplete(() => {}), 'function');
  assert.equal(typeof electronBridge.onScanProgress(() => {}), 'function');
  assert.equal(typeof electronBridge.onDownscaleProgress(() => {}), 'function');
  assert.equal(typeof electronBridge.onDownscaleComplete(() => {}), 'function');
});

test('electron-preload-error mode blocks fallback into preview fixtures or timers', async (t) => {
  withBrowserGlobals(t, {
    window: {},
    navigator: { userAgent: 'Electron/33.2.0' },
  });

  assert.equal(await electronBridge.getCpuCount(), 4);
  assert.equal(await electronBridge.selectFile(), null);
  assert.deepEqual(await electronBridge.selectFiles(), []);
  assert.equal(await electronBridge.selectOutput('out.mp4'), null);
  assert.equal(await electronBridge.selectFolder(), null);
  assert.equal(await electronBridge.getFileSize('C:\\Videos\\Vacation_4K_Sunset.mp4'), 0);
  assert.deepEqual(await electronBridge.getRecommendations([{ path: 'clip.mp4' }]), []);

  const probeResult = await electronBridge.probeFile('C:\\Videos\\Vacation_4K_Sunset.mp4');
  assert.ok('error' in probeResult);
  assert.match(probeResult.error, /preload bridge failed/i);

  await assert.rejects(
    () =>
      electronBridge.startCompression({
        inputPath: 'in.mp4',
        outputPath: 'out.mp4',
        codec: 'h265',
        quality: 70,
        preset: 'medium',
        resolution: 'original',
        audioMode: 'copy',
        parallel: false,
        parallelJobs: 2,
        hwAccel: false,
      }),
    /preload bridge failed/i
  );
  await assert.rejects(() => electronBridge.startBatchCompression([], {}), /preload bridge failed/i);
  await assert.rejects(() => electronBridge.scanFolder('C:\\Videos'), /preload bridge failed/i);
  await assert.rejects(() => electronBridge.startDownscale([], '720p'), /preload bridge failed/i);

  // Listener registration in preload-error returns safe no-op unsubscribers
  assert.equal(typeof electronBridge.onProgress(() => {}), 'function');
  assert.equal(typeof electronBridge.onComplete(() => {}), 'function');
  assert.equal(typeof electronBridge.onScanProgress(() => {}), 'function');
  assert.equal(typeof electronBridge.onDownscaleComplete(() => {}), 'function');
});

test('electron mode delegates calls and getPathForFile to window.electronAPI', async (t) => {
  const calls = [];
  const fakeApi = {
    getCpuCount: async () => {
      calls.push('getCpuCount');
      return 16;
    },
    probeFile: async (fp) => {
      calls.push(['probeFile', fp]);
      return { duration: 10, width: 1920, height: 1080, size: 1000, codec: 'h264', bitrate: 800 };
    },
    getFileSize: async (fp) => {
      calls.push(['getFileSize', fp]);
      return 999;
    },
    getPathForFile: (file) => (file.name === 'web-utils.mp4' ? 'D:\\web-utils.mp4' : ''),
  };

  withBrowserGlobals(t, {
    window: { electronAPI: fakeApi },
    navigator: { userAgent: 'Electron/33.2.0' },
  });

  assert.equal(await electronBridge.getCpuCount(), 16);
  assert.equal((await electronBridge.probeFile('D:\\a.mp4')).width, 1920);
  assert.equal(await electronBridge.getFileSize('D:\\a.mp4'), 999);
  assert.equal(electronBridge.getPathForFile({ name: 'web-utils.mp4' }), 'D:\\web-utils.mp4');
  assert.equal(
    electronBridge.getPathForFile({ name: 'legacy.mp4', path: 'D:\\legacy.mp4' }),
    'D:\\legacy.mp4'
  );
  assert.deepEqual(calls, ['getCpuCount', ['probeFile', 'D:\\a.mp4'], ['getFileSize', 'D:\\a.mp4']]);
});

test('probeBrowserFiles, loadSampleQueue, and loadSampleScan produce cloned preview data', async (t) => {
  withBrowserGlobals(t, {
    window: { location: { search: '?preview=1' } },
    navigator: { userAgent: 'Mozilla/5.0 Chrome/130.0', hardwareConcurrency: 8 },
  });

  const probed = await probeBrowserFiles([
    { name: 'notes.txt', size: 100 },
    { name: 'Holiday_4K.mp4', size: 400_000_000 },
    { name: 'clip_qhd.mkv', size: 150_000_000 },
    { name: 'web_clip.webm', size: 10_000_000 },
  ]);

  assert.equal(probed.length, 3);
  assert.equal(probed[0].path, '/preview/Holiday_4K.mp4');
  assert.equal(probed[0].info.width, 3840);
  assert.equal(probed[0].info.height, 2160);
  assert.equal(probed[0].info.codec, 'h264');

  assert.equal(probed[1].info.width, 2560);
  assert.equal(probed[1].info.height, 1440);
  assert.equal(probed[1].info.codec, 'hevc');

  assert.equal(probed[2].info.width, 1920);
  assert.equal(probed[2].info.height, 1080);
  assert.equal(probed[2].info.codec, 'vp9');

  const queueA = await loadSampleQueue();
  assert.equal(queueA.length, 3);
  queueA[0].info.width = 123;
  const queueB = await loadSampleQueue();
  assert.equal(queueB[0].info.width, 3840);

  const scanA = await loadSampleScan();
  assert.equal(scanA.folder, 'C:\\Videos\\Camera Roll');
  assert.equal(scanA.summary.cancelled, false);
  assert.equal(scanA.summary.files.length, 5);
  scanA.summary.files[0].width = 111;
  const scanB = await loadSampleScan();
  assert.equal(scanB.summary.files[0].width, 3840);

  // Preview probeFile handles sample, generic video, and unsupported files
  const sampleProbe = await electronBridge.probeFile(queueB[0].path);
  assert.equal(sampleProbe.width, 3840);
  const badProbe = await electronBridge.probeFile('C:\\Videos\\document.pdf');
  assert.ok('error' in badProbe);
});

test('preview compression completes and cancelCompression emits Cancelled without further ticks', async (t) => {
  withBrowserGlobals(t, {
    window: { location: { search: '?preview=1' } },
    navigator: { userAgent: 'Mozilla/5.0 Chrome/130.0', hardwareConcurrency: 8 },
  });

  const progressEvents = [];
  const completeEvents = [];
  const unsubProgress = electronBridge.onProgress((p) => progressEvents.push(p));
  const unsubComplete = electronBridge.onComplete((r) => completeEvents.push(r));
  t.after(() => {
    unsubProgress();
    unsubComplete();
  });

  const settings = {
    inputPath: 'C:\\Videos\\Vacation_4K_Sunset.mp4',
    outputPath: 'C:\\Videos\\Vacation_4K_Sunset.mp4',
    codec: 'h265',
    quality: 70,
    preset: 'medium',
    resolution: 'original',
    audioMode: 'copy',
    parallel: false,
    parallelJobs: 2,
    hwAccel: true,
  };

  await electronBridge.startCompression(settings);
  assert.deepEqual(
    progressEvents.map((p) => p.percent),
    [15, 35, 60, 85, 100]
  );
  assert.equal(completeEvents.length, 1);
  assert.deepEqual(completeEvents[0], {
    success: true,
    inputSize: 120_000_000,
    outputSize: 42_000_000,
  });

  // Now verify cancelCompression stops an in-flight compression deterministically
  progressEvents.length = 0;
  completeEvents.length = 0;
  let resolveFirstTick;
  const firstTickSeen = new Promise((r) => {
    resolveFirstTick = r;
  });
  const unsubFirstTick = electronBridge.onProgress(() => resolveFirstTick());
  const pending = electronBridge.startCompression(settings);
  await firstTickSeen;
  unsubFirstTick();
  await electronBridge.cancelCompression();
  await pending;

  const countAtCancel = progressEvents.length;
  assert.ok(countAtCancel >= 1 && countAtCancel < 5);
  assert.equal(completeEvents.length, 1);
  assert.deepEqual(completeEvents[0], { success: false, error: 'Cancelled' });

  await new Promise((r) => setTimeout(r, 200));
  assert.equal(progressEvents.length, countAtCancel);
});

test('preview scanFolder supports cancelScan and disposePreviewTasks silently aborts tasks', async (t) => {
  withBrowserGlobals(t, {
    window: { location: { search: '?preview=1' } },
    navigator: { userAgent: 'Mozilla/5.0 Chrome/130.0', hardwareConcurrency: 8 },
  });

  const scanEvents = [];
  const completeEvents = [];
  const downscaleCompleteEvents = [];
  const unsubScan = electronBridge.onScanProgress((p) => scanEvents.push(p));
  const unsubComplete = electronBridge.onComplete((r) => completeEvents.push(r));
  const unsubDownscale = electronBridge.onDownscaleComplete((r) => downscaleCompleteEvents.push(r));
  t.after(() => {
    unsubScan();
    unsubComplete();
    unsubDownscale();
  });

  // cancelScan returns partial results and cancelled: true
  let resolveFirstScan;
  const firstScanSeen = new Promise((r) => {
    resolveFirstScan = r;
  });
  const unsubFirstScan = electronBridge.onScanProgress(() => resolveFirstScan());
  const scanPromise = electronBridge.scanFolder('C:\\Videos\\Camera Roll');
  await firstScanSeen;
  unsubFirstScan();
  await electronBridge.cancelScan();
  const scanResult = await scanPromise;
  assert.equal(scanResult.cancelled, true);
  assert.ok(scanResult.files.length >= 1 && scanResult.files.length < 5);
  assert.equal(scanEvents.length, scanResult.files.length);

  // disposePreviewTasks silently cancels active compression, downscale, and scan tasks
  const silentScanPromise = electronBridge.scanFolder('C:\\Videos\\Camera Roll');
  const silentDownscalePromise = electronBridge.startDownscale(
    [{ path: 'C:\\Videos\\a.mp4' }, { path: 'C:\\Videos\\b.mp4' }],
    '720p'
  );
  await new Promise((r) => setTimeout(r, 20));
  disposePreviewTasks();

  const disposedScan = await silentScanPromise;
  await silentDownscalePromise;
  assert.equal(disposedScan.cancelled, true);
  assert.deepEqual(disposedScan.files, []);
  assert.equal(completeEvents.length, 0);
  assert.equal(downscaleCompleteEvents.length, 0);
});

test('preview startBatchCompression handles originalKept, pre-tick cancel, and mid-batch cancel', async (t) => {
  withBrowserGlobals(t, {
    window: { location: { search: '?preview=1' } },
    navigator: { userAgent: 'Mozilla/5.0 Chrome/130.0', hardwareConcurrency: 8 },
  });

  const batchProgressEvents = [];
  const batchCompleteEvents = [];
  const unsubProgress = electronBridge.onBatchProgress((p) => batchProgressEvents.push(p));
  const unsubComplete = electronBridge.onBatchComplete((r) => batchCompleteEvents.push(r));
  t.after(() => {
    unsubProgress();
    unsubComplete();
  });

  const sampleItems = await loadSampleQueue();
  const batchItems = sampleItems.map((item) => ({
    path: item.path,
    outputPath: item.path,
    name: item.name,
    info: item.info,
  }));
  const settings = {
    inputPath: '',
    outputPath: '',
    codec: 'av1',
    quality: 70,
    preset: 'fast',
    resolution: 'original',
    audioMode: 'copy',
    parallel: true,
    parallelJobs: 4,
    hwAccel: true,
  };

  // 1. Cancel before first tick ("Preparing encoder…" state)
  const preTickPromise = electronBridge.startBatchCompression(batchItems, settings);
  await electronBridge.cancelCompression();
  await preTickPromise;

  assert.equal(batchProgressEvents.length, 0);
  assert.equal(batchCompleteEvents.length, 1);
  assert.equal(batchCompleteEvents[0].files.length, 3);
  assert.ok(batchCompleteEvents[0].files.every((f) => f.success === false && f.error === 'Cancelled'));

  // 2. Complete full batch and verify originalKept on low-size HEVC item
  batchProgressEvents.length = 0;
  batchCompleteEvents.length = 0;
  await electronBridge.startBatchCompression(batchItems, settings);

  assert.equal(batchProgressEvents.length, 12); // 3 files * 4 steps
  assert.equal(batchCompleteEvents.length, 1);
  const completed = batchCompleteEvents[0].files;
  assert.equal(completed.length, 3);
  assert.equal(completed[0].success, true);
  assert.equal(completed[0].originalKept, false);
  assert.equal(completed[1].success, true);
  assert.equal(completed[1].originalKept, true);
  assert.equal(completed[1].outputSize, completed[1].inputSize);
  assert.equal(completed[2].success, true);
  assert.equal(completed[2].originalKept, false);

  // 3. Cancel mid-batch after first progress tick and verify no further ticks arrive
  batchProgressEvents.length = 0;
  batchCompleteEvents.length = 0;
  let resolveFirstTick;
  const firstTickSeen = new Promise((r) => {
    resolveFirstTick = r;
  });
  const unsubFirstTick = electronBridge.onBatchProgress(() => resolveFirstTick());
  const midCancelPromise = electronBridge.startBatchCompression(batchItems, settings);
  await firstTickSeen;
  unsubFirstTick();
  await electronBridge.cancelCompression();
  await midCancelPromise;

  const progressAtCancel = batchProgressEvents.length;
  assert.ok(progressAtCancel >= 1 && progressAtCancel < 12);
  assert.equal(batchCompleteEvents.length, 1);
  assert.ok(batchCompleteEvents[0].files.some((f) => f.error === 'Cancelled'));

  await new Promise((r) => setTimeout(r, 200));
  assert.equal(batchProgressEvents.length, progressAtCancel);
});

test('preview startDownscale completes and supports pre-tick and mid-run cancelCompression', async (t) => {
  withBrowserGlobals(t, {
    window: { location: { search: '?preview=1' } },
    navigator: { userAgent: 'Mozilla/5.0 Chrome/130.0', hardwareConcurrency: 8 },
  });

  const dsProgressEvents = [];
  const dsCompleteEvents = [];
  const unsubProgress = electronBridge.onDownscaleProgress((p) => dsProgressEvents.push(p));
  const unsubComplete = electronBridge.onDownscaleComplete((r) => dsCompleteEvents.push(r));
  t.after(() => {
    unsubProgress();
    unsubComplete();
  });

  const files = [
    { path: 'C:\\Videos\\a.mp4', info: { duration: 60, width: 3840, height: 2160, size: 200_000_000, codec: 'h264', bitrate: 20_000_000 } },
    { path: 'C:\\Videos\\b.mp4', info: { duration: 40, width: 2560, height: 1440, size: 100_000_000, codec: 'h264', bitrate: 15_000_000 } },
  ];

  // 1. Pre-tick cancel ("Starting…" state)
  const preTickPromise = electronBridge.startDownscale(files, '1080p');
  await electronBridge.cancelCompression();
  await preTickPromise;

  assert.equal(dsProgressEvents.length, 0);
  assert.equal(dsCompleteEvents.length, 1);
  assert.equal(dsCompleteEvents[0].cancelled, true);
  assert.equal(dsCompleteEvents[0].target, '1080p');
  assert.equal(dsCompleteEvents[0].files.length, 2);
  assert.ok(dsCompleteEvents[0].files.every((f) => f.error === 'Cancelled'));

  // 2. Full completion
  dsProgressEvents.length = 0;
  dsCompleteEvents.length = 0;
  await electronBridge.startDownscale(files, '1080p');

  assert.equal(dsProgressEvents.length, 6); // 2 files * 3 steps
  assert.equal(dsCompleteEvents.length, 1);
  assert.equal(dsCompleteEvents[0].cancelled, false);
  assert.equal(dsCompleteEvents[0].files.length, 2);
  assert.ok(dsCompleteEvents[0].files.every((f) => f.success && !f.originalKept));
});

test('preview getRecommendations reflects quality bias and getPathForFile returns empty outside electron', async (t) => {
  withBrowserGlobals(t, {
    window: { location: { search: '?preview=1' } },
    navigator: { userAgent: 'Mozilla/5.0 Chrome/130.0', hardwareConcurrency: 8 },
  });

  assert.equal(electronBridge.getPathForFile({ name: 'clip.mp4', path: 'C:\\clip.mp4' }), '');

  const sampleItems = await loadSampleQueue();
  const recsLowQ = await electronBridge.getRecommendations(sampleItems, 40);
  const recsHighQ = await electronBridge.getRecommendations(sampleItems, 85);

  assert.equal(recsLowQ.length, 3);
  assert.equal(recsLowQ[0].willIncrease, false);
  assert.ok(recsLowQ[0].estimatedReduction > recsHighQ[0].estimatedReduction);
  assert.equal(recsLowQ[1].willIncrease, true); // low-bitrate HEVC
  assert.ok(recsLowQ[1].warnings.length > 0);
});
