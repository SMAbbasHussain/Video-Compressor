import fs from 'fs';
import path from 'path';

const MP4_AUDIO_CODECS = new Set(['aac', 'mp3', 'ac2', 'ac3', 'eac3', 'alac', 'mp2']);

export function getDownscaleOutputPath(inputPath: string, codec: 'h265' | 'av1' | 'h264', audioCodec?: string): string {
  const srcExt = path.extname(inputPath).toLowerCase();
  const mp4Family = srcExt === '.mp4' || srcExt === '.m4v' || srcExt === '.mov';
  const audioOk = !audioCodec || MP4_AUDIO_CODECS.has(audioCodec.toLowerCase());
  const ext = codec !== 'av1' && mp4Family && audioOk ? '.mp4' : '.mkv';
  return `${inputPath.replace(/\.[^.]+$/, '')}${ext}`;
}

export function getTemporaryOutputPath(finalPath: string): string {
  const parsed = path.parse(finalPath);
  const suffix = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  return path.join(parsed.dir, `${parsed.name}_compressed_${suffix}${parsed.ext}`);
}

export function finalizeCompressionOutput(
  inputPath: string,
  encodedPath: string,
  finalPath: string,
  originalSize: number,
): { outputSize: number; originalKept: boolean } {
  const compressedSize = fs.statSync(encodedPath).size;
  if (compressedSize >= originalSize) {
    fs.unlinkSync(encodedPath);
    return { outputSize: originalSize, originalKept: true };
  }

  if (path.resolve(inputPath) === path.resolve(finalPath)) {
    fs.renameSync(encodedPath, finalPath);
  } else {
    fs.unlinkSync(inputPath);
  }
  return { outputSize: compressedSize, originalKept: false };
}
