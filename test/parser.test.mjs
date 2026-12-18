import test from 'node:test';
import assert from 'node:assert/strict';
import '../src/parser.js';

const { CodeMap } = globalThis;
const build = files => CodeMap.build(new Map(Object.entries(files)));
const typeNamed = (data, name) => data.nodes.find(n => n.k === 't' && n.n === name);
const links = (data, from, to) => data.edges.some(e => data.nodes[e[0]].n === from && data.nodes[e[1]].n === to);
const assemblyOf = (data, name) => {
  let n = typeNamed(data, name);
  while (n.p) n = data.nodes.find(x => x.id === n.p);
  return n.n;
};

test('links types and marks inheritance', () => {
  const data = build({
    'Assets/Enemy.cs': 'public class Enemy : UnityEngine.MonoBehaviour { public int Hp; }',
    'Assets/Boss.cs': 'public class Boss : Enemy { }',
    'Assets/Spawner.cs': 'public class Spawner { Enemy next; /* Boss */ string s = "Boss"; }',
  });
  assert.equal(typeNamed(data, 'Enemy').cat, 'mono');
  assert.ok(data.edges.find(e => data.nodes[e[0]].n === 'Boss' && data.nodes[e[1]].n === 'Enemy')[3]);
  assert.ok(links(data, 'Spawner', 'Enemy'));
  assert.ok(!links(data, 'Spawner', 'Boss'), 'comments and strings are not references');
});

test('assembly definitions decide who sees whom, by name or GUID', () => {
  const data = build({
    'Assets/Core/Core.asmdef': '{"name":"Core"}',
    'Assets/Core/Core.asmdef.meta': 'guid: abc123',
    'Assets/Core/Health.cs': 'public class Health {}',
    'Assets/Ui/Ui.asmdef': '{"name":"Ui","references":["GUID:abc123"]}',
    'Assets/Ui/Bar.cs': 'class Bar { Health h; }',
    'Assets/Alone/Alone.asmdef': '{"name":"Alone"}',
    'Assets/Alone/Other.cs': 'class Other { Health h; }',
  });
  assert.ok(links(data, 'Bar', 'Health'));
  assert.ok(!links(data, 'Other', 'Health'));
});

test('an asmref adds its folder to the assembly it names', () => {
  const data = build({
    'Assets/Core/Core.asmdef': '{"name":"Core"}',
    'Assets/Core/Health.cs': 'public class Health {}',
    'Assets/Extra/Core.asmref': '{"reference":"Core"}',
    'Assets/Extra/Armor.cs': 'public class Armor { Health h; }',
  });
  assert.equal(assemblyOf(data, 'Armor'), 'Core');
  assert.ok(links(data, 'Armor', 'Health'));
});

test('scripts without an assembly definition land where Unity puts them', () => {
  const data = build({
    'Assets/Player.cs': 'class Player {}',
    'Assets/Tools/Editor/Window.cs': 'class Window { Player p; }',
    'Assets/Plugins/Tween.cs': 'public class Tween {}',
    'Packages/com.loose/Loose.cs': 'class Loose {}',
  });
  assert.equal(assemblyOf(data, 'Player'), 'Assembly-CSharp');
  assert.equal(assemblyOf(data, 'Window'), 'Assembly-CSharp-Editor');
  assert.equal(assemblyOf(data, 'Tween'), 'Assembly-CSharp-firstpass');
  assert.equal(typeNamed(data, 'Loose'), undefined);
  assert.ok(links(data, 'Window', 'Player'));
});

test('a broken assembly definition is reported, not fatal', () => {
  const data = build({ 'Assets/Bad.asmdef': '{', 'Assets/A.cs': 'class A {}' });
  assert.equal(data.warnings.length, 1);
  assert.ok(typeNamed(data, 'A'));
});

test('a byte-order mark does not hide the first word', () => {
  const data = build({ 'Assets/A.cs': '\uFEFFclass A {}', 'Assets/B.asmdef': '\uFEFF{"name":"B"}' });
  assert.ok(typeNamed(data, 'A'));
  assert.equal(data.warnings.length, 0);
});

test('locate finds the project from any folder around it', () => {
  const paths = picked => [...CodeMap.locate(picked.map(p => [p, ''])).files.keys()];
  assert.deepEqual(paths(['Game/Assets/A.cs', 'Game/Packages/p/B.cs', 'Game/Other/C.cs']), ['Assets/A.cs', 'Packages/p/B.cs']);
  assert.deepEqual(paths(['Assets/A.cs']), ['Assets/A.cs']);
  assert.deepEqual(paths(['repo/client/Assets/A.cs']), ['Assets/A.cs']);
  assert.deepEqual(paths(['Scripts/A.cs']), ['Assets/Scripts/A.cs']);
  assert.equal(CodeMap.locate([['Game/Assets/A.cs', '']]).name, 'Game');
});

test('a saved map can hold any text without breaking the page', async () => {
  const page = '<script id="codemap-data" type="application/json"></script><script src="a.js"></script><script src="b.js" data-live></script>';
  const html = await CodeMap.bundle(page, { name: "</script><b>$&$'" }, async () => 'const x = "</script>";');
  assert.equal(html.match(/<\/script>/g).length, 2);
  assert.equal(JSON.parse(/application\/json">(.*?)<\/script>/.exec(html)[1]).name, "</script><b>$&$'");
});
