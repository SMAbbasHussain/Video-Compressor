const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const ffmpeg = require('ffmpeg-static');
const ffprobeModule = require('@derhuerst/ffprobe-static');
const ffprobe = ffprobeModule.path || ffprobeModule;
const { buildFullArgs } = require('./dist-electron/ffmpeg.js');

const dir = path.join(__dirname, '_verify_scale');
fs.rmSync(dir, { recursive: true, force: true });
fs.mkdirSync(dir, { recursive: true });

function make(name, size, extra = []) {
  const out = path.join(dir, name);
  execFileSync(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-f', 'lavfi',
    '-i', `testsrc2=size=${size}:duration=1:rate=10`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
    ...extra, '-y', out]);
  return out;
}

function dims(file) {
  const out = execFileSync(ffprobe, ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height', '-of', 'csv=p=0', file]).toString().trim();
  return out;
}

async function runCase(label, input, probeW, probeH, target, expected) {
  const output = path.join(dir, `out_${label}.mp4`);
  const settings = {
    inputPath: input, outputPath: output, codec: 'h264', quality: 75, preset: 'fast',
    resolution: target, audioMode: 'remove', parallel: false, parallelJobs: 2, hwAccel: false,
  };
  const fi = { width: probeW, height: probeH, duration: 1, fps: 10, codec: 'h264', size: 1, bitrate: 1, audioCodec: 'none' };
  const args = await buildFullArgs(settings, fi);
  const vf = args.includes('-vf') ? args[args.indexOf('-vf') + 1] : '(none)';
  execFileSync(ffmpeg, args, { stdio: 'pipe' });
  const actual = dims(output);
  const ok = actual === expected;
  console.log(`${ok ? 'PASS' : 'FAIL'} ${label}: filter=${vf} -> ${actual} (expected ${expected})`);
  return ok;
}

(async () => {
  const results = [];
  results.push(await runCase('portrait', make('portrait.mp4', '1080x1920'), 1080, 1920, '720p', '720,1280'));
  results.push(await runCase('landscape', make('landscape.mp4', '1920x1080'), 1920, 1080, '720p', '1280,720'));
  results.push(await runCase('ultrawide', make('ultrawide.mp4', '3840x1080'), 3840, 1080, '720p', '2560,720'));
  results.push(await runCase('fourthree', make('fourthree.mp4', '1440x1080'), 1440, 1080, '720p', '960,720'));
  results.push(await runCase('portrait1080', make('portrait1080.mp4', '1080x1920'), 1080, 1920, '1080p', '1080,1920'));

  // Rotation metadata: probe still reports 1920x1080 but FFmpeg decodes a 1080x1920 frame.
  const rotated = path.join(dir, 'rotated.mp4');
  execFileSync(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error', '-display_rotation:v:0', '90',
    '-i', path.join(dir, 'landscape.mp4'), '-c', 'copy', '-y', rotated]);
  results.push(await runCase('rotated', rotated, 1920, 1080, '720p', '720,1280'));

  // No upscale and no re-scale when the short side already matches the target.
  const atTarget = make('attarget.mp4', '720x1280');
  const out = path.join(dir, 'out_attarget.mp4');
  const args = await buildFullArgs({
    inputPath: atTarget, outputPath: out, codec: 'h264', quality: 75, preset: 'fast',
    resolution: '720p', audioMode: 'remove', parallel: false, parallelJobs: 2, hwAccel: false,
  }, { width: 720, height: 1280, duration: 1, fps: 10, codec: 'h264', size: 1, bitrate: 1, audioCodec: 'none' });
  const noFilter = !args.includes('-vf');
  console.log(`${noFilter ? 'PASS' : 'FAIL'} at-target 720x1280: no scale filter (${noFilter})`);
  results.push(noFilter);

  console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
  fs.rmSync(dir, { recursive: true, force: true });
  process.exit(results.every(Boolean) ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
