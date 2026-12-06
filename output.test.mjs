import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  finalizeCompressionOutput,
  getDownscaleOutputPath,
  getTemporaryOutputPath,
} from './electron/output.ts';

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'compressor-output-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('downscaling keeps the basename and applies only the container extension', (t) => {
  const dir = makeTempDir(t);
  const input = path.join(dir, 'clip.mov');
  assert.equal(getDownscaleOutputPath(input, 'h264', 'aac'), path.join(dir, 'clip.mp4'));
  assert.equal(getDownscaleOutputPath(input, 'av1', 'aac'), path.join(dir, 'clip.mkv'));
  assert.equal(getDownscaleOutputPath(input, 'h265', 'opus'), path.join(dir, 'clip.mkv'));
});

test('temporary output stays beside the final file and keeps its extension', (t) => {
  const dir = makeTempDir(t);
  const finalPath = path.join(dir, 'clip.mp4');
  const temporaryPath = getTemporaryOutputPath(finalPath);
  assert.equal(path.dirname(temporaryPath), dir);
  assert.equal(path.extname(temporaryPath), '.mp4');
  assert.match(path.basename(temporaryPath), /^clip_compressed_.+\.mp4$/);
  assert.notEqual(temporaryPath, finalPath);
});

test('a smaller temporary result replaces the original under the same filename', (t) => {
  const dir = makeTempDir(t);
  const inputPath = path.join(dir, 'clip.mp4');
  const temporaryPath = getTemporaryOutputPath(inputPath);
  fs.writeFileSync(inputPath, 'original video contents');
  fs.writeFileSync(temporaryPath, 'small');

  const result = finalizeCompressionOutput(inputPath, temporaryPath, inputPath, 23);

  assert.equal(fs.readFileSync(inputPath, 'utf8'), 'small');
  assert.equal(fs.existsSync(temporaryPath), false);
  assert.deepEqual(result, { outputSize: 5, originalKept: false });
});

test('an equal or larger result leaves the original untouched', (t) => {
  const dir = makeTempDir(t);
  const inputPath = path.join(dir, 'clip.mp4');
  const temporaryPath = getTemporaryOutputPath(inputPath);

  for (const encodedContents of ['12345', '123456']) {
    fs.writeFileSync(inputPath, '12345');
    fs.writeFileSync(temporaryPath, encodedContents);

    const result = finalizeCompressionOutput(inputPath, temporaryPath, inputPath, 5);

    assert.equal(fs.readFileSync(inputPath, 'utf8'), '12345');
    assert.equal(fs.existsSync(temporaryPath), false);
    assert.deepEqual(result, { outputSize: 5, originalKept: true });
  }
});

test('a smaller result with a new extension removes the original', (t) => {
  const dir = makeTempDir(t);
  const inputPath = path.join(dir, 'clip.avi');
  const finalPath = path.join(dir, 'clip.mp4');
  fs.writeFileSync(inputPath, 'original video contents');
  fs.writeFileSync(finalPath, 'small');

  const result = finalizeCompressionOutput(inputPath, finalPath, finalPath, 23);

  assert.equal(fs.existsSync(inputPath), false);
  assert.equal(fs.readFileSync(finalPath, 'utf8'), 'small');
  assert.deepEqual(result, { outputSize: 5, originalKept: false });
});
