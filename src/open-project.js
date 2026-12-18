'use strict';
// The live page's start screen: reads a project folder in the browser and shows its map.
(function () {
let folder = null; // a directory handle, which can be read again; only some browsers give one

async function fromHandle(handle, parents = [], out = []) {
  const here = [...parents, handle.name];
  for await (const [name, child] of handle.entries()) {
    if (child.kind === 'directory') {
      if (CodeMap.isCodeFolder(name, here)) await fromHandle(child, here, out);
    } else if (CodeMap.WANTED.test(name)) {
      out.push([[...here, name].join('/'), () => child.getFile()]);
    }
  }
  return out;
}

async function fromEntry(entry, parents = [], out = []) {
  const here = [...parents, entry.name];
  if (entry.isFile) {
    if (CodeMap.WANTED.test(entry.name)) out.push([here.join('/'), () => new Promise((ok, no) => entry.file(ok, no))]);
    return out;
  }
  if (parents.length && !CodeMap.isCodeFolder(entry.name, parents)) return out;
  const reader = entry.createReader();
  // readEntries hands a folder over in batches until an empty one.
  for (;;) {
    const batch = await new Promise((ok, no) => reader.readEntries(ok, no));
    if (!batch.length) return out;
    for (const child of batch) await fromEntry(child, here, out);
  }
}

const fromInput = files => [...files]
  .filter(f => {
    const parts = f.webkitRelativePath.split('/');
    return CodeMap.WANTED.test(f.name)
      && parts.slice(1, -1).every((name, i) => CodeMap.isCodeFolder(name, parts.slice(0, i + 1)));
  })
  .map(f => [f.webkitRelativePath, async () => f]);

function say(text, bad = false) {
  $('status').textContent = text;
  $('status').classList.toggle('bad', bad);
}

async function openProject(list) {
  try {
    say('Looking for scripts…');
    const { name, files } = CodeMap.locate(await list());
    if (![...files.keys()].some(p => p.endsWith('.cs'))) {
      say('There are no C# scripts in that folder. Choose the folder that contains Assets.', true);
      return;
    }
    const texts = new Map(), all = [...files];
    for (let i = 0; i < all.length; i += 64) {
      say(`Reading ${Math.min(i + 64, all.length)} of ${all.length} files…`);
      await Promise.all(all.slice(i, i + 64).map(async ([p, get]) => texts.set(p, await (await get()).text())));
    }
    say('Drawing the map…');
    await new Promise(done => setTimeout(done, 30)); // lets the message paint before the parser blocks
    const data = CodeMap.build(texts, { name });
    data.warnings.forEach(text => console.warn(text));
    if (!data.nodes.length) { say('No classes were found in those scripts.', true); return; }
    showMap(data);
    say('');
    $('b-other').hidden = false;
    $('b-refresh').hidden = !folder;
    // A page opened straight from disk can't read its own files to bundle them.
    $('b-save').hidden = location.protocol === 'file:';
  } catch (error) {
    console.error(error);
    say(`That folder couldn't be read: ${error.message}`, true);
  }
}

function startScreen() {
  $('start').hidden = false;
  $('bar').hidden = $('map').hidden = true;
}

$('b-pick').addEventListener('click', async () => {
  if (!window.showDirectoryPicker) { $('pick').click(); return; }
  try {
    folder = await showDirectoryPicker();
  } catch (error) {
    if (error.name !== 'AbortError') $('pick').click();
    return;
  }
  openProject(() => fromHandle(folder));
});
$('pick').addEventListener('change', () => {
  if (!$('pick').files.length) return;
  const files = fromInput($('pick').files);
  $('pick').value = '';
  folder = null;
  openProject(async () => files);
});
$('b-other').addEventListener('click', startScreen);
$('b-refresh').addEventListener('click', () => { startScreen(); openProject(() => fromHandle(folder)); });

const drop = $('drop');
for (const type of ['dragover', 'drop']) document.addEventListener(type, event => event.preventDefault());
drop.addEventListener('dragover', () => drop.classList.add('over'));
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', event => {
  drop.classList.remove('over');
  const entry = event.dataTransfer.items[0]?.webkitGetAsEntry?.();
  if (!entry?.isDirectory) { say('Drop the project folder itself, not files from it.', true); return; }
  folder = null;
  openProject(() => fromEntry(entry));
});

$('b-save').addEventListener('click', async () => {
  const read = async path => {
    const response = await fetch(path);
    if (!response.ok) throw new Error(`${path}: ${response.status}`);
    return response.text();
  };
  try {
    const { name, generated, nodes, edges } = D;
    // The viewer adds its own working fields to the nodes; only what the parser wrote is saved.
    const plain = nodes.map(({ i, parent, kids, chain, third, rel, types, tl, ...node }) => node);
    const { third, highlight } = settings;
    const html = await CodeMap.bundle(await read('index.html'), { name, generated, nodes: plain, edges, settings: { third, highlight } }, read);
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([html], { type: 'text/html' }));
    link.download = `${D.name || 'Unity'} code map.html`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
  } catch (error) {
    alert(`The map couldn't be saved. ${error.message}`);
  }
});
})();
