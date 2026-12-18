#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import './src/parser.js';

const HELP = `Usage: unity-code-map [project folder] [options]

Writes a map of a Unity project's C# as one HTML file that opens offline.

  -o, --out <file>         Where to write it (default: Library/CodeMap.html in the project)
      --open               Open it when done
      --third-party <dir>  A folder to hide as third-party, such as Assets/Plugins (repeatable)
      --highlight <dir>    A folder to outline
      --with-path          Include the project's full path, so files open in VS Code. Don't share such a map.
  -h, --help               Show this help`;

const { CodeMap } = globalThis;
const isProject = dir => fs.existsSync(path.join(dir, 'Assets')) && fs.existsSync(path.join(dir, 'ProjectSettings'));

function fail(text) {
  console.error(text);
  process.exit(1);
}

function findProject(from) {
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    if (isProject(dir)) return dir;
    if (dir === path.dirname(dir)) return null;
  }
}

function readFiles(root) {
  const files = new Map();
  const walk = (dir, parts) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (CodeMap.isCodeFolder(entry.name, parts)) walk(full, [...parts, entry.name]);
      } else if (CodeMap.WANTED.test(entry.name)) {
        files.set([...parts, entry.name].join('/'), fs.readFileSync(full, 'utf8'));
      }
    }
  };
  for (const top of ['Assets', 'Packages']) if (fs.existsSync(path.join(root, top))) walk(path.join(root, top), [top]);
  return files;
}

let args;
try {
  args = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: 'string', short: 'o' },
      open: { type: 'boolean' },
      'third-party': { type: 'string', multiple: true },
      highlight: { type: 'string' },
      'with-path': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
} catch (error) {
  fail(`${error.message}\n\n${HELP}`);
}
const { values, positionals } = args;
if (values.help) {
  console.log(HELP);
  process.exit(0);
}

const root = findProject(positionals[0] ?? '.');
if (!root) fail('No Unity project here. Run this inside one, or pass its folder.');

const started = Date.now();
const data = CodeMap.build(readFiles(root), { name: path.basename(root) });
data.warnings.forEach(text => console.warn(`Warning: ${text}`));
if (!data.nodes.length) fail('No C# types were found in that project.');

const folder = text => text.replace(/\\/g, '/').replace(/\/+$/, '');
data.settings = {};
if (values['third-party']) data.settings.third = values['third-party'].map(folder);
if (values.highlight) data.settings.highlight = folder(values.highlight);
if (values['with-path']) data.root = folder(root);

const here = path.dirname(fileURLToPath(import.meta.url));
const read = file => fs.readFileSync(path.join(here, file), 'utf8');
const out = path.resolve(values.out ?? path.join(root, 'Library', 'CodeMap.html'));
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, await CodeMap.bundle(read('index.html'), data, read));
console.log(`${data.summary}, ${Date.now() - started} ms\n→ ${out}`);

if (values.open) {
  const [command, options] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', out]]
    : process.platform === 'darwin' ? ['open', [out]] : ['xdg-open', [out]];
  spawn(command, options, { detached: true, stdio: 'ignore' }).unref();
}
