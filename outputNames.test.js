const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const ts = require('typescript');

function loadUtils() {
  const filename = path.join(__dirname, 'src', 'utils.ts');
  const source = fs.readFileSync(filename, 'utf8');
  const output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const loaded = new Module(filename, module);
  loaded.filename = filename;
  loaded.paths = Module._nodeModulePaths(path.dirname(filename));
  loaded._compile(output, filename);
  return loaded.exports;
}

const { getDefaultOutputPath } = loadUtils();

test('compression keeps the original basename for MP4 codecs', () => {
  assert.equal(getDefaultOutputPath('C:\\videos\\clip.mp4', 'h264'), 'C:\\videos\\clip.mp4');
  assert.equal(getDefaultOutputPath('C:\\videos\\clip.mkv', 'h265'), 'C:\\videos\\clip.mp4');
});

test('compression keeps the original basename when AV1 selects MKV', () => {
  assert.equal(getDefaultOutputPath('C:\\videos\\clip.mp4', 'av1'), 'C:\\videos\\clip.mkv');
});
