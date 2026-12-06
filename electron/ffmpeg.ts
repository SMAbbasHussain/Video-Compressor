import { execFile, ChildProcess } from 'child_process';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { app } from 'electron';

let ffmpegPath: string | null = null;
let ffprobePath: string | null = null;

export function getFfmpegPath(): string {
  if (ffmpegPath) return ffmpegPath;
  try { const s = require('ffmpeg-static'); ffmpegPath = s as string; return ffmpegPath; } catch {}
  if (app.isPackaged) {
    const sd = path.join(process.resourcesPath, 'ffmpeg-static');
    if (fs.existsSync(sd)) {
      const files = fs.readdirSync(sd);
      const exe = files.find(f => f.startsWith('ffmpeg') && (f.endsWith('.exe') || !f.includes('.')));
      if (exe) { ffmpegPath = path.join(sd, exe); return ffmpegPath; }
    }
  }
  ffmpegPath = 'ffmpeg'; return ffmpegPath;
}

function getFfprobePath(): string {
  if (ffprobePath) return ffprobePath;
  try { const s: any = require('@derhuerst/ffprobe-static'); const p = s.path || s; if (typeof p === 'string' && fs.existsSync(p)) { ffprobePath = p; return ffprobePath; } } catch {}
  try { const pm = require('ffmpeg-static'); const pp = (pm as string).replace('ffmpeg', 'ffprobe'); if (fs.existsSync(pp)) { ffprobePath = pp; return ffprobePath; } } catch {}
  ffprobePath = 'ffprobe'; return ffprobePath;
}

export interface CompressionSettings {
  inputPath: string; outputPath: string;
  codec: 'auto' | 'h265' | 'av1' | 'h264';
  quality: number; preset: 'slow' | 'medium' | 'fast';
  resolution: 'original' | '2160p' | '1440p' | '1080p' | '720p' | '480p';
  audioMode: 'optimize' | 'copy' | 'remove';
  parallel: boolean; parallelJobs: number; hwAccel: boolean;
}

export interface CompressionProgress {
  percent: number; fps: number; speed: string;
  outputSize: string; eta: string; segmentInfo?: string;
}

export interface FileInfo {
  duration: number; width: number; height: number;
  size: number; codec: string; codecProfile?: string;
  bitrate: number; fps?: number;
  audioCodec?: string; audioBitrate?: number; audioChannels?: number;
  pixelFormat?: string;
}

export interface FileAnalysis {
  recommended: {
    codec: 'h265' | 'av1' | 'h264';
    quality: number;
    preset: 'slow' | 'medium' | 'fast';
    resolution: 'original' | '2160p' | '1440p' | '1080p' | '720p' | '480p';
    audioMode: 'optimize' | 'copy' | 'remove';
    hwAccel: boolean;
  };
  estimatedReduction: number;
  willIncrease: boolean;
  reasoning: string;
  warnings: string[];
}

export interface EncoderCapabilities {
  hwAv1: 'av1_nvenc' | 'av1_qsv' | 'av1_amf' | null;
  hwHevc: 'hevc_nvenc' | 'hevc_qsv' | 'hevc_amf' | null;
  hwH264: 'h264_nvenc' | 'h264_qsv' | 'h264_amf' | null;
  hasSvtAv1: boolean;
  hasLibOpus: boolean;
}

let cachedCaps: EncoderCapabilities | null = null;
let capsPromise: Promise<EncoderCapabilities> | null = null;

function testEncoder(encoder: string): Promise<boolean> {
  return new Promise((resolve) => {
    execFile(
      getFfmpegPath(),
      ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x256:d=0.1', '-frames:v', '1', '-c:v', encoder, '-f', 'null', '-'],
      { timeout: 6000 },
      (err) => resolve(!err)
    );
  });
}

let encoderListCache: string | null = null;
async function getEncoderList(): Promise<string> {
  if (encoderListCache !== null) return encoderListCache;
  try { encoderListCache = await execCapture(getFfmpegPath(), ['-hide_banner', '-encoders']); }
  catch { encoderListCache = ''; }
  return encoderListCache;
}

export async function detectCapabilities(probeHardware = true): Promise<EncoderCapabilities> {
  if (!probeHardware) {
    // Software encoding only needs the encoder list. The hardware test encodes below cost
    // up to a second per candidate, so skip them entirely when the GPU is not in use.
    const encoderList = await getEncoderList();
    return {
      hwAv1: null, hwHevc: null, hwH264: null,
      hasSvtAv1: /\blibsvtav1\b/.test(encoderList),
      hasLibOpus: /\blibopus\b/.test(encoderList),
    };
  }
  if (cachedCaps) return cachedCaps;
  if (capsPromise) return capsPromise;

  capsPromise = (async () => {
    const encoderList = await getEncoderList();

    const has = (name: string) => new RegExp(`\\b${name}\\b`).test(encoderList);
    const hasSvtAv1 = has('libsvtav1');
    const hasLibOpus = has('libopus');

    const av1Candidates = (['av1_nvenc', 'av1_qsv', 'av1_amf'] as const).filter(has);
    const hevcCandidates = (['hevc_nvenc', 'hevc_qsv', 'hevc_amf'] as const).filter(has);
    const h264Candidates = (['h264_nvenc', 'h264_qsv', 'h264_amf'] as const).filter(has);

    const allCandidates = [...av1Candidates, ...hevcCandidates, ...h264Candidates];
    const results = await Promise.all(allCandidates.map(async (enc) => [enc, await testEncoder(enc)] as const));
    const working = new Set(results.filter(([, ok]) => ok).map(([enc]) => enc));

    cachedCaps = {
      hwAv1: av1Candidates.find((e) => working.has(e)) ?? null,
      hwHevc: hevcCandidates.find((e) => working.has(e)) ?? null,
      hwH264: h264Candidates.find((e) => working.has(e)) ?? null,
      hasSvtAv1,
      hasLibOpus,
    };
    return cachedCaps;
  })();

  return capsPromise;
}

function getHwEncoderForCodec(caps: EncoderCapabilities, codec: CompressionSettings['codec']): string | null {
  switch (codec) {
    case 'av1': return caps.hwAv1;
    case 'h265': return caps.hwHevc;
    case 'h264': return caps.hwH264;
    case 'auto': return caps.hwAv1;
    default: return null;
  }
}

export async function isHwAccelerated(codec: CompressionSettings['codec'], hwAccel: boolean): Promise<boolean> {
  if (!hwAccel) return false;
  const caps = await detectCapabilities();
  return getHwEncoderForCodec(caps, codec) !== null;
}

export function probeFile(inputPath: string): Promise<FileInfo> {
  return new Promise((resolve, reject) => {
    execFile(getFfprobePath(), ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', inputPath],
      { timeout: 30000, windowsHide: true }, (err, stdout) => {
        if (err) { reject(new Error(`FFprobe failed: ${err.message}`)); return; }
        try {
          const d = JSON.parse(stdout);
          const vs = d.streams?.find((s: any) => s.codec_type === 'video');
          const as = d.streams?.find((s: any) => s.codec_type === 'audio');

          const dur = parseFloat(d.format?.duration || '0');
          const size = parseInt(d.format?.size || '0');
          const bitrate = parseInt(d.format?.bit_rate || '0');

          let fps: number | undefined;
          if (vs?.r_frame_rate) {
            const parts = vs.r_frame_rate.split('/');
            fps = parts.length === 2 && parseFloat(parts[1]) > 0 ? parseFloat(parts[0]) / parseFloat(parts[1]) : undefined;
          }

          resolve({
            duration: dur,
            width: vs?.width || 0, height: vs?.height || 0,
            size, codec: vs?.codec_name || 'unknown',
            codecProfile: vs?.profile || undefined,
            bitrate: bitrate || (dur > 0 ? Math.round(size * 8 / dur) : 0),
            fps,
            audioCodec: as?.codec_name || undefined,
            audioBitrate: as?.bit_rate ? parseInt(as.bit_rate) : undefined,
            audioChannels: as?.channels || undefined,
            pixelFormat: vs?.pix_fmt || undefined,
          });
        } catch { reject(new Error('Failed to parse ffprobe output')); }
      });
  });
}

// ─── Intelligent Recommendation Engine ──────────────────────────────────────────

const EFFICIENCY: Record<string, number> = {
  av1: 1.0, hevc: 0.75, h265: 0.75, vp9: 0.7,
  h264: 0.5, vp8: 0.4, mpeg4: 0.3, msmpeg4: 0.3, wmv3: 0.3,
};

const TARGET_SHORT_SIDE: Record<string, number> = {
  '480p': 480, '720p': 720, '1080p': 1080, '1440p': 1440, '2160p': 2160,
};

/** "1080p" means 1080 on the short side, so portrait video is handled like landscape. */
function getSourceShortSide(fi: FileInfo): number {
  return Math.min(fi.width || 0, fi.height || 0);
}

function getBpp(fi: FileInfo): number {
  if (!fi.width || !fi.height || !fi.fps) return 0;
  return fi.bitrate / (fi.width * fi.height * fi.fps);
}

function normalizeCodec(codec: string): string {
  const m: Record<string, string> = {
    'hevc': 'hevc', 'h265': 'h265', 'h.265': 'h265',
    'h264': 'h264', 'h.264': 'h264', 'avc1': 'h264',
    'av01': 'av1', 'libaom-av1': 'av1', 'av1': 'av1',
    'vp9': 'vp9', 'vp8': 'vp8',
    'mpeg4': 'mpeg4', 'msmpeg4': 'msmpeg4', 'wmv3': 'wmv3',
  };
  return m[codec.toLowerCase()] || codec;
}

function codecIsModern(nc: string): boolean {
  return nc === 'hevc' || nc === 'h265' || nc === 'av1' || nc === 'vp9';
}

function rateBitrate(fi: FileInfo): 'very_low' | 'low' | 'medium' | 'high' | 'very_high' {
  const bpp = getBpp(fi);
  if (bpp <= 0) return 'medium';
  const nc = normalizeCodec(fi.codec);
  const isHevc = nc === 'h265' || nc === 'hevc' || nc === 'av1' || nc === 'vp9';
  if (isHevc) {
    if (bpp < 0.03) return 'very_low';
    if (bpp < 0.06) return 'low';
    if (bpp < 0.12) return 'medium';
    if (bpp < 0.20) return 'high';
    return 'very_high';
  }
  if (bpp < 0.05) return 'very_low';
  if (bpp < 0.10) return 'low';
  if (bpp < 0.18) return 'medium';
  if (bpp < 0.30) return 'high';
  return 'very_high';
}

export function getRecommendedSettings(fi: FileInfo, userQualityBias?: number): FileAnalysis {
  const warnings: string[] = [];
  const nc = normalizeCodec(fi.codec);
  const br = rateBitrate(fi);
  const isModern = codecIsModern(nc);

  // ── Codec decision (default to AV1) ─────────────────────────────────
  let codec: 'h265' | 'av1' | 'h264' = 'av1';
  if (nc === 'av1') {
    warnings.push('Source is already AV1 — re-encoding may increase size or reduce quality');
  } else if (isModern && (br === 'very_low' || br === 'low')) {
    warnings.push('File is already efficiently encoded — savings may be minimal');
  }

  // ── Quality decision ────────────────────────────────────────────────
  let quality: number;
  const bias = userQualityBias !== undefined ? (userQualityBias - 50) / 50 : 0;

  if (warnings.length > 0 && (br === 'very_low' || br === 'low')) {
    quality = 85 + bias * 5;
  } else if (isModern && br === 'very_low') {
    quality = 88;
  } else if (isModern && br === 'low') {
    quality = 80;
  } else if (br === 'very_high') {
    quality = 60;
  } else if (br === 'high') {
    quality = 65;
  } else if (br === 'medium') {
    quality = 72;
  } else {
    quality = 78;
  }
  quality = Math.max(35, Math.min(95, Math.round(quality + bias * 10)));

  // ── Preset decision ────────────────────────────────────────────────
  let preset: 'slow' | 'medium' | 'fast';
  if (fi.duration > 300 || warnings.length > 0) preset = 'fast';
  else if (quality >= 80) preset = 'medium';
  else preset = 'fast';

  // ── Resolution decision ────────────────────────────────────────────
  let resolution: 'original' | '2160p' | '1440p' | '1080p' | '720p' | '480p';
  const srcShortSide = getSourceShortSide(fi);
  if (srcShortSide > 2160) resolution = '2160p';
  else if (srcShortSide > 1080 && br !== 'very_high' && br !== 'high') resolution = '1080p';
  else resolution = 'original';

  // ── Audio decision (default to copy original) ──────────────────────
  const audioMode: 'optimize' | 'copy' | 'remove' =
    (!fi.audioCodec || fi.audioCodec === 'none') ? 'remove' : 'copy';

  // ── HW Accel decision ──────────────────────────────────────────────
  const hwAccel = true;

  // ── Same-codec detection ─────────────────────────────────────────
  const cs: string = codec;
  const targetSameAsSource = isModern && (
    cs === 'h265' && (nc === 'hevc' || nc === 'h265')
    || cs === 'h264' && nc === 'h264'
    || cs === 'av1' && nc === 'av1');
  if (targetSameAsSource && br !== 'very_high' && br !== 'high') {
    warnings.push('Source is already efficiently encoded - re-encoding same codec may increase file size');
  }

  // ── Size estimation ────────────────────────────────────────────────
  let estimatedReduction = estimateReduction(fi, codec, quality, resolution, audioMode);
  let willIncrease = estimatedReduction < 0 || (targetSameAsSource && br !== 'very_high' && br !== 'high');

  if (willIncrease) {
    if (targetSameAsSource) {
      warnings.push('Copying original stream to avoid bloat');
      quality = Math.max(quality, 95);
      resolution = 'original';
      estimatedReduction = 0;
      willIncrease = false;
    } else {
      warnings.push('Compression is likely to increase file size — consider lowering quality or keeping original');
      quality = Math.min(95, quality + 10);
      resolution = 'original';
      estimatedReduction = estimateReduction(fi, codec, quality, resolution, audioMode);
      willIncrease = estimatedReduction < 0;
    }
  }

  // ── Reasoning string ───────────────────────────────────────────────
  const parts: string[] = [];
  if (nc !== normalizeCodec(codec)) {
    const fromName = fi.codec.toUpperCase();
    parts.push(`Converting ${fromName} → AV1`);
  } else {
    parts.push(`Re-encoding in ${fi.codec.toUpperCase()}`);
  }
  parts.push(`quality ${quality}`);
  if (resolution !== 'original') parts.push(`scaling to ${resolution}`);
  if (audioMode === 'remove') parts.push('removing audio');
  const reductionPct = Math.round(estimatedReduction * 100);
  const sign = reductionPct >= 0 ? '-' : '+';
  parts.push(`est. ${sign}${Math.abs(reductionPct)}% size`);

  return {
    recommended: { codec, quality, preset, resolution, audioMode, hwAccel },
    estimatedReduction, willIncrease,
    reasoning: parts.join(', '),
    warnings: [...new Set(warnings)],
  };
}

function estimateReduction(
  fi: FileInfo, codec: 'h265' | 'av1' | 'h264',
  quality: number, resolution: string, audioMode: string
): number {
  const nc = normalizeCodec(fi.codec);
  const srcEff = EFFICIENCY[nc] || 0.3;
  const dstEff = codec === 'av1' ? 1.0 : codec === 'h265' ? 0.75 : 0.5;

  // Higher destination efficiency -> smaller output size (srcEff / dstEff < 1)
  const codecRatio = srcEff / dstEff;

  // Higher quality slider -> larger file size; 70 is ~1.0 baseline
  const qualityRatio = Math.pow(Math.max(20, quality) / 70, 1.2);

  let resRatio = 1;
  const srcShort = getSourceShortSide(fi);
  const targetShort = TARGET_SHORT_SIDE[resolution] || 0;
  if (resolution !== 'original' && srcShort > 0 && targetShort > 0 && targetShort < srcShort) {
    // Scaling keeps the aspect ratio, so the pixel (and bitrate) ratio is the squared
    // ratio of the short sides — correct for portrait, ultrawide and 4:3 sources.
    resRatio = (targetShort / srcShort) ** 2;
  }

  let audioRatio = 1;
  const audioFrac = fi.audioBitrate && fi.bitrate ? Math.min(0.4, fi.audioBitrate / fi.bitrate) : 0.1;
  if (audioMode === 'remove') {
    audioRatio = 1 - audioFrac;
  } else if (audioMode === 'optimize') {
    const oldAudio = fi.audioBitrate || 128000;
    const newAudio = 96000;
    const audioSavings = fi.audioCodec ? Math.max(0, 1 - newAudio / oldAudio) : 0;
    audioRatio = 1 - audioFrac * audioSavings;
  }

  const videoFrac = 1 - audioFrac;
  const overall = videoFrac * codecRatio * qualityRatio * resRatio + audioFrac * audioRatio;
  return Math.max(-0.5, Math.min(0.9, 1 - overall));
}

function getTargetDimensions(res: string, w: number, h: number): { width: number; height: number; filter: string | null } {
  const targetShort = TARGET_SHORT_SIDE[res];
  if (res === 'original' || !w || !h || !targetShort) return { width: w, height: h, filter: null };
  const srcShort = Math.min(w, h);
  // Never upscale, and don't re-scale a file that is already at (or below) the target.
  if (srcShort <= targetShort) return { width: w, height: h, filter: null };
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);
  const landscape = w >= h;
  const width = landscape ? even(w * (targetShort / h)) : targetShort;
  const height = landscape ? targetShort : even(h * (targetShort / w));
  // "1080p" constrains the frame's short side, so the branch must follow the frame FFmpeg
  // actually decodes: rotation metadata can turn a probe-sized 1920x1080 stream into a
  // 1080x1920 portrait frame before the filter runs. -2 keeps the auto side even.
  const filter = `scale=w=if(gte(iw\\,ih)\\,-2\\,${targetShort}):h=if(gte(iw\\,ih)\\,${targetShort}\\,-2)`;
  return { width, height, filter };
}

function getAomTiles(width: number, height: number): string {
  const maxDim = Math.max(width, height);
  if (maxDim >= 3840) return '4x2';
  if (maxDim >= 1920) return '2x2';
  if (maxDim >= 1280) return '2x1';
  return '1x1';
}

function getGopSize(fps?: number): number {
  const f = fps && fps > 0 && fps <= 240 ? fps : 30;
  return Math.min(240, Math.max(60, Math.round(f * 5)));
}

function qualityValue(codec: 'av1' | 'h265' | 'h264', quality: number, isHw: boolean): number {
  const q = Math.max(0, Math.min(100, quality));
  if (isHw) {
    switch (codec) {
      case 'av1': return Math.max(20, Math.min(48, Math.round(48 - (q / 100) * 28)));
      case 'h265': return Math.max(18, Math.min(40, Math.round(40 - (q / 100) * 22)));
      case 'h264': return Math.max(16, Math.min(35, Math.round(35 - (q / 100) * 19)));
    }
  }
  switch (codec) {
    case 'av1': return Math.max(20, Math.min(48, Math.round(48 - (q / 100) * 28)));
    case 'h265': return Math.max(18, Math.min(34, Math.round(34 - (q / 100) * 16)));
    case 'h264': return Math.max(16, Math.min(28, Math.round(28 - (q / 100) * 12)));
  }
}

function buildVideoArgs(
  settings: CompressionSettings,
  fi: FileInfo,
  caps: EncoderCapabilities,
  threads?: number
): { args: string[]; useHwDecode: boolean } {
  const resolvedCodec: 'av1' | 'h265' | 'h264' = settings.codec === 'auto' ? 'av1' : settings.codec;
  const hwEncoder = settings.hwAccel ? getHwEncoderForCodec(caps, resolvedCodec) : null;
  const { width, height, filter } = getTargetDimensions(settings.resolution, fi.width, fi.height);
  const qVal = qualityValue(resolvedCodec, settings.quality, hwEncoder !== null);
  const gop = getGopSize(fi.fps);
  const args: string[] = [];

  if (hwEncoder) {
    args.push('-c:v', hwEncoder);
    if (hwEncoder.endsWith('_nvenc')) {
      const nvPreset = settings.preset === 'slow' ? 'p7' : settings.preset === 'medium' ? 'p5' : 'p4';
      args.push('-rc', 'vbr', '-cq', qVal.toString(), '-b:v', '0', '-preset', nvPreset, '-g', gop.toString());
    } else if (hwEncoder.endsWith('_qsv')) {
      args.push('-global_quality', qVal.toString(), '-preset', settings.preset, '-g', gop.toString());
    } else if (hwEncoder.endsWith('_amf')) {
      const amfQuality = settings.preset === 'slow' ? 'quality' : settings.preset === 'medium' ? 'balanced' : 'speed';
      args.push('-rc', 'cqp', '-qp_i', qVal.toString(), '-qp_p', qVal.toString(), '-quality', amfQuality, '-g', gop.toString());
    }
    if (resolvedCodec === 'h265') args.push('-tag:v', 'hvc1');
    else if (resolvedCodec === 'h264') args.push('-profile:v', 'high');
    if (filter) args.push('-vf', filter);
    return { args, useHwDecode: true };
  }

  // Software encoding
  if (resolvedCodec === 'av1') {
    if (caps.hasSvtAv1) {
      const svtPreset = settings.preset === 'slow' ? '4' : settings.preset === 'medium' ? '6' : '8';
      args.push(
        '-c:v', 'libsvtav1',
        '-crf', qVal.toString(),
        '-preset', svtPreset,
        '-g', gop.toString(),
        '-pix_fmt', 'yuv420p',
        // tune=0 (visual quality); fast-decode trades compression away, which is wrong for a compressor.
        '-svtav1-params', 'tune=0'
      );
    } else {
      const cpuUsed = settings.preset === 'slow' ? '4' : settings.preset === 'medium' ? '6' : '8';
      const lagInFrames = settings.preset === 'fast' ? '16' : '25';
      const tiles = getAomTiles(width || 1920, height || 1080);
      args.push(
        '-c:v', 'libaom-av1',
        '-crf', qVal.toString(),
        '-b:v', '0',
        '-cpu-used', cpuUsed,
        '-usage', 'good',
        '-row-mt', '1',
        '-tiles', tiles,
        '-aq-mode', '1',
        '-lag-in-frames', lagInFrames,
        '-g', gop.toString(),
        '-pix_fmt', 'yuv420p'
      );
    }
  } else if (resolvedCodec === 'h265') {
    args.push(
      '-c:v', 'libx265',
      '-crf', qVal.toString(),
      '-preset', settings.preset,
      '-tag:v', 'hvc1',
      '-pix_fmt', 'yuv420p',
      '-x265-params', 'log-level=error'
    );
  } else {
    args.push(
      '-c:v', 'libx264',
      '-crf', qVal.toString(),
      '-preset', settings.preset,
      '-profile:v', 'high',
      '-pix_fmt', 'yuv420p'
    );
  }

  if (threads && threads > 0) {
    args.push('-threads', threads.toString());
  }
  if (filter) args.push('-vf', filter);
  return { args, useHwDecode: false };
}

const MP4_AUDIO_CODECS = new Set(['aac', 'mp3', 'mp2', 'ac3', 'eac3', 'alac']);

function isMp4Container(filePath: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  return ext === '.mp4' || ext === '.m4v' || ext === '.mov';
}

function buildAudioArgs(settings: CompressionSettings, fi: FileInfo, caps: EncoderCapabilities): string[] {
  if (settings.audioMode === 'remove' || !fi.audioCodec || fi.audioCodec === 'none') {
    return ['-an'];
  }
  const mp4 = isMp4Container(settings.outputPath);
  if (settings.audioMode === 'copy') {
    // MP4 cannot store Opus/Vorbis/FLAC/DTS — copying there fails after the whole video
    // has been encoded, so fall through to a re-encode instead.
    if (!mp4 || MP4_AUDIO_CODECS.has((fi.audioCodec || '').toLowerCase())) {
      return ['-c:a', 'copy'];
    }
  }
  // Optimize mode (and incompatible copy): use libopus in MKV when available, AAC in MP4
  if (!mp4 && caps.hasLibOpus) {
    return ['-c:a', 'libopus', '-b:a', '96k'];
  }
  return ['-c:a', 'aac', '-b:a', '96k'];
}

export async function buildFullArgs(settings: CompressionSettings, fi: FileInfo): Promise<string[]> {
  const caps = await detectCapabilities(settings.hwAccel);
  const { args: videoArgs, useHwDecode } = buildVideoArgs(settings, fi, caps);
  const args: string[] = ['-nostdin', '-hide_banner'];
  if (useHwDecode) args.push('-hwaccel', 'auto');
  args.push('-i', settings.inputPath, ...videoArgs, ...buildAudioArgs(settings, fi, caps));
  if (isMp4Container(settings.outputPath)) {
    args.push('-movflags', '+faststart');
  }
  args.push('-y', settings.outputPath);
  return args;
}

let throttle = 0;
function shouldThrottle(): boolean {
  const n = Date.now();
  if (n - throttle < 250) return true;
  throttle = n; return false;
}

function parseProgress(line: string, totalDur: number): CompressionProgress | null {
  const fps = line.match(/fps=\s*([\d.]+)/);
  const sp = line.match(/speed=\s*([\d.]+x)/);
  const sz = line.match(/size=\s*(\d+)(kB|KiB|MB|MiB)/i);
  const tm = line.match(/time=\s*(\d+):(\d+):(\d+)\.(\d+)/);
  if (!tm) return null;
  const secs = parseInt(tm[1]) * 3600 + parseInt(tm[2]) * 60 + parseInt(tm[3]) + parseInt(tm[4]) / Math.pow(10, tm[4].length);
  let os = '0 KB';
  if (sz) {
    const v = parseInt(sz[1]);
    os = sz[2].toLowerCase().startsWith('m') ? `${v.toFixed(1)} MB` : `${v} KB`;
  }
  const pct = totalDur > 0 ? Math.min(99, (secs / totalDur) * 100) : 0;
  let eta = '';
  if (sp && totalDur > 0) {
    const sv = parseFloat(sp[1].replace('x', ''));
    if (sv > 0) { const es = Math.max(0, (totalDur - secs) / sv); eta = `${Math.floor(es / 60)}:${Math.floor(es % 60).toString().padStart(2, '0')}`; }
  }
  return { percent: pct, fps: fps ? parseFloat(fps[1]) : 0, speed: sp ? sp[1] : '0x', outputSize: os, eta };
}

export function runCompression(
  settings: CompressionSettings, fi: FileInfo,
  onProgress: (p: CompressionProgress) => void,
  onComplete: (ok: boolean, err?: string) => void,
  onCancel: (fn: () => void) => void
): void {
  let cancelled = false;
  let userCancelled = false;
  let proc: ChildProcess | null = null;

  onCancel(() => {
    userCancelled = true;
    cancelled = true;
    if (proc) { try { proc.kill('SIGKILL'); } catch {} }
  });

  buildFullArgs(settings, fi).then((args) => {
    if (cancelled) {
      onComplete(false, 'Cancelled');
      return;
    }
    proc = execFile(getFfmpegPath(), args, { maxBuffer: 1024 * 1024 * 100, windowsHide: true });
    let lastErr = '';

    proc.stderr?.on('data', (d: Buffer) => {
      const text = d.toString();
      lastErr = (lastErr + text).slice(-2000);
      if (cancelled || shouldThrottle()) return;
      for (const l of text.split(/[\r\n]+/)) {
        const p = parseProgress(l, fi.duration);
        if (p) onProgress(p);
      }
    });

    proc.on('close', (code) => {
      cancelled = true;
      setTimeout(() => {
        if (code === 0) onComplete(true);
        else if (userCancelled) onComplete(false, 'Cancelled');
        else onComplete(false, `FFmpeg exited with code ${code}`);
      }, 0);
    });
    proc.on('error', (e) => { cancelled = true; setTimeout(() => onComplete(false, e.message), 0); });
  }).catch((e: any) => {
    cancelled = true;
    onComplete(false, e?.message || 'Failed to build FFmpeg args');
  });
}

export function execCapture(cmd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 1024 * 1024 * 50, windowsHide: true }, (e, o) => e ? reject(e) : resolve(o));
  });
}

function extractAudio(inputPath: string, outputPath: string, settings: CompressionSettings, fi: FileInfo, caps: EncoderCapabilities): Promise<string | null> {
  if (settings.audioMode === 'remove' || !fi.audioCodec || fi.audioCodec === 'none') {
    return Promise.resolve(null);
  }
  const args = ['-i', inputPath, '-vn', ...buildAudioArgs(settings, fi, caps), '-y', outputPath];
  return execCapture(getFfmpegPath(), args).then(() => outputPath);
}

export async function runParallelCompression(
  settings: CompressionSettings, fi: FileInfo,
  onProgress: (p: CompressionProgress) => void,
  onComplete: (ok: boolean, err?: string) => void,
  onCancel: (fn: () => void) => void
): Promise<void> {
  const wd = path.dirname(settings.outputPath);
  const tmpDir = path.join(wd, `.compressor_tmp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
  let cancelled = false;
  const procs: ChildProcess[] = [];

  const killAll = () => {
    cancelled = true;
    procs.forEach(p => { try { p.kill('SIGKILL'); } catch {} });
  };
  onCancel(killAll);

  const cleanupTmp = () => {
    try {
      if (fs.existsSync(tmpDir)) fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  };

  try {
    const caps = await detectCapabilities();
    const resolvedCodec: 'av1' | 'h265' | 'h264' = settings.codec === 'auto' ? 'av1' : settings.codec;
    const useHw = settings.hwAccel && getHwEncoderForCodec(caps, resolvedCodec) !== null;

    if (fi.duration < 30 || !settings.parallel || settings.parallelJobs < 2 || useHw) {
      return new Promise<void>((resolve, reject) => {
        runCompression(settings, fi, onProgress, (ok, err) => {
          onComplete(ok, err);
          if (ok) resolve(); else reject(new Error(err || 'Failed'));
        }, (fn) => { onCancel(() => { cancelled = true; fn(); }); });
      });
    }

    fs.mkdirSync(tmpDir, { recursive: true });

    // 1. Extract audio once (sequential, fast; .mka supports all codecs for copy)
    let audioRaw: string | null = null;
    if (settings.audioMode !== 'remove' && fi.audioCodec && fi.audioCodec !== 'none') {
      onProgress({ percent: 0, fps: 0, speed: '0x', outputSize: '0 KB', eta: '', segmentInfo: 'Extracting audio...' });
      audioRaw = path.join(tmpDir, 'seg_audio.mka');
      await extractAudio(settings.inputPath, audioRaw, settings, fi, caps);
    }
    if (cancelled) throw new Error('Cancelled');

    // 2. Split into segments using segment muxer (keyframe-aligned, .mkv handles all codecs)
    const segTime = Math.max(5, Math.round(fi.duration / settings.parallelJobs));
    const segPattern = path.join(tmpDir, 'seg_raw_%03d.mkv');

    onProgress({ percent: 0, fps: 0, speed: '0x', outputSize: '0 KB', eta: '', segmentInfo: 'Splitting into segments...' });

    await execCapture(getFfmpegPath(), [
      '-i', settings.inputPath,
      '-c', 'copy',
      '-f', 'segment', '-segment_time', segTime.toString(),
      '-reset_timestamps', '1',
      '-map', '0:v:0',
      '-an', '-y', segPattern,
    ]);

    if (cancelled) throw new Error('Cancelled');

    // Find the created segments, sorted by index
    let segIdx = 0;
    const rawPaths: string[] = [];
    while (true) {
      const p = path.join(tmpDir, `seg_raw_${segIdx.toString().padStart(3, '0')}.mkv`);
      if (!fs.existsSync(p)) break;
      rawPaths.push(p);
      segIdx++;
    }

    if (rawPaths.length < 2) {
      cleanupTmp();
      return new Promise<void>((resolve, reject) => {
        runCompression(settings, fi, onProgress, (ok, err) => {
          onComplete(ok, err);
          if (ok) resolve(); else reject(new Error(err || 'Failed'));
        }, (fn) => { onCancel(() => { cancelled = true; fn(); }); });
      });
    }

    const maxConcurrency = Math.max(2, Math.min(settings.parallelJobs, rawPaths.length));
    const threadsPerJob = Math.max(1, Math.floor(os.cpus().length / maxConcurrency));

    onProgress({ percent: 0, fps: 0, speed: '0x', outputSize: '0 KB', eta: '', segmentInfo: `Compressing ${rawPaths.length} segments (${maxConcurrency}x parallel)...` });

    // 3. Compress segments with bounded concurrency pool + per-job thread cap
    const compPaths = rawPaths.map((_, i) => path.join(tmpDir, `seg_c_${i}.mkv`));
    const segDur = fi.duration / rawPaths.length;

    interface SegP { pct: number; fps: number; spd: number; szKB: number; active: boolean; }
    const segP: SegP[] = rawPaths.map(() => ({ pct: 0, fps: 0, spd: 0, szKB: 0, active: false }));
    const emitAgg = () => {
      if (shouldThrottle()) return;
      let tp = 0, tf = 0, tsz = 0, totalSpd = 0;
      for (const s of segP) {
        tp += s.pct;
        if (s.active) { tf += s.fps; totalSpd += s.spd; }
        tsz += s.szKB;
      }
      const ap = Math.min(99, tp / segP.length);
      const rem = fi.duration * (1 - ap / 100);
      const eta = totalSpd > 0 ? `${Math.floor(rem / totalSpd / 60)}:${Math.floor((rem / totalSpd) % 60).toString().padStart(2, '0')}` : '';
      const osText = tsz > 1024 ? `${(tsz / 1024).toFixed(1)} MB` : `${tsz} KB`;
      onProgress({
        percent: ap,
        fps: tf,
        speed: totalSpd > 0 ? `${totalSpd.toFixed(1)}x` : '0x',
        outputSize: osText,
        eta,
        segmentInfo: `${segP.filter(s => s.pct >= 100).length}/${segP.length} done`,
      });
    };

    const { args: videoArgs } = buildVideoArgs(settings, fi, caps, threadsPerJob);
    let nextIdx = 0;

    const runWorker = async (): Promise<void> => {
      while (nextIdx < rawPaths.length) {
        if (cancelled) throw new Error('Cancelled');
        const i = nextIdx++;
        const rp = rawPaths[i];
        const out = compPaths[i];
        segP[i].active = true;

        const args = ['-nostdin', '-hide_banner', '-i', rp, ...videoArgs, '-an', '-y', out];
        await new Promise<void>((resolve, reject) => {
          const proc = execFile(getFfmpegPath(), args, { maxBuffer: 1024 * 1024 * 100, windowsHide: true });
          procs.push(proc);
          proc.stderr?.on('data', (d: Buffer) => {
            if (cancelled) return;
            for (const l of d.toString().split(/[\r\n]+/)) {
              const p = parseProgress(l, segDur);
              if (p) { segP[i].pct = p.percent; segP[i].fps = p.fps; }
              const sp = l.match(/speed=\s*([\d.]+)x/); if (sp) segP[i].spd = parseFloat(sp[1]) || 0;
              const sz = l.match(/size=\s*(\d+)(kB|KiB|MB|MiB)/i);
              if (sz) segP[i].szKB = sz[2].toLowerCase().startsWith('m') ? parseInt(sz[1]) * 1024 : parseInt(sz[1]);
            }
            emitAgg();
          });
          proc.on('close', (code) => {
            segP[i].active = false;
            segP[i].pct = 100;
            emitAgg();
            if (cancelled) { reject(new Error('Cancelled')); return; }
            if (code === 0) resolve();
            else reject(new Error(`Seg ${i} code ${code}`));
          });
          proc.on('error', (err) => { segP[i].active = false; reject(err); });
        });
      }
    };

    await Promise.all(Array.from({ length: maxConcurrency }, () => runWorker()));

    if (cancelled) throw new Error('Cancelled');

    // 4. Concat + mux in single step
    onProgress({ percent: 99, fps: 0, speed: '0x', outputSize: '', eta: '', segmentInfo: 'Joining...' });

    const concatFile = path.join(tmpDir, 'seg_clist.txt');
    const escapeConcatPath = (p: string) => p.replace(/\\/g, '/').replace(/'/g, "'\\''");
    fs.writeFileSync(concatFile, compPaths.map(p => `file '${escapeConcatPath(p)}'`).join('\n'), 'utf-8');

    const concatArgs = ['-f', 'concat', '-safe', '0', '-i', concatFile];
    if (audioRaw && settings.audioMode !== 'remove') {
      concatArgs.push('-i', audioRaw, '-c:v', 'copy', '-c:a', 'copy', '-map', '0:v:0', '-map', '1:a:0');
    } else {
      concatArgs.push('-c', 'copy');
    }
    if (resolvedCodec === 'h265' && isMp4Container(settings.outputPath)) {
      // Per-segment tags do not survive the concat copy; without hvc1 strict players reject the MP4.
      concatArgs.push('-tag:v', 'hvc1');
    }
    if (isMp4Container(settings.outputPath)) {
      concatArgs.push('-movflags', '+faststart');
    }
    concatArgs.push('-y', settings.outputPath);

    await execCapture(getFfmpegPath(), concatArgs);

    cleanupTmp();
    onComplete(true);
  } catch (e: any) {
    cleanupTmp();
    if (cancelled || e.message === 'Cancelled') onComplete(false, 'Cancelled');
    else onComplete(false, e.message);
  }
}
