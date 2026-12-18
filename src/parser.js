// Reads the text of a Unity project's C# and works out its assemblies, folders, types and the links between them.
// Runs unchanged in a browser and in Node, so it never touches files itself: callers hand it the text.
//
// Parsing is lexical, not Roslyn. A reference counts when an identifier matches a type visible from that
// spot (namespace, usings, asmdef references), so a local that shares a visible type's name still counts.
// Preprocessor blocks keep only their first branch (the #if side).
(function () {
'use strict';

const WANTED = /\.(cs|asmdef|asmref|asmdef\.meta)$/;
const dirOf = p => p.slice(0, p.lastIndexOf('/'));

/** Whether a folder can hold code Unity compiles. `parents`: the names of the folders above it. */
function isCodeFolder(name, parents) {
  if (name.startsWith('.') || name.endsWith('~')) return false; // Unity ignores both
  if (parents.includes('Assets') || parents.includes('Packages')) return true;
  return !['Library', 'Temp', 'Logs', 'Obj', 'obj', 'UserSettings', 'ProjectSettings', 'node_modules'].includes(name);
}

/**
 * Finds the project inside whatever folder was picked: the project itself, its Assets, or a folder above or below.
 * Takes [path, value] pairs and returns { name, files: Map } with paths from the project root.
 */
function locate(entries) {
  let root = null;
  for (const [p] of entries) {
    const parts = p.split('/'), at = parts.indexOf('Assets');
    if (at >= 0 && at < parts.length - 1 && (!root || at < root.length)) root = parts.slice(0, at);
  }
  const files = new Map();
  if (!root) {
    for (const [p, value] of entries) files.set('Assets/' + p, value);
    return { name: '', files };
  }
  const prefix = root.map(part => part + '/').join('');
  for (const [p, value] of entries) {
    const rest = p.startsWith(prefix) ? p.slice(prefix.length) : '';
    if (/^(Assets|Packages)\//.test(rest)) files.set(rest, value);
  }
  return { name: root[root.length - 1] || '', files };
}

/** files: Map of project path ("Assets/Scripts/Player.cs") to text. Returns the data the viewer draws. */
function build(files, { name = '' } = {}) {
const warnings = [];
// Node leaves a byte-order mark in, which would hide the file's first word.
const textOf = f => files.get(f).replace(/^\uFEFF/, '');
const csFiles = [...files.keys()].filter(f => f.endsWith('.cs')).sort();

// ---------- assemblies ----------

const asms = new Map();
const guidToAsm = new Map();
const readJson = f => {
  try { return JSON.parse(textOf(f)); } catch { warnings.push(`${f} isn't valid JSON and was skipped`); return null; }
};
const asmFolders = [];
for (const f of [...files.keys()].filter(f => f.endsWith('.asmdef')).sort()) {
  const j = readJson(f);
  if (!j || !j.name) continue;
  const refs = j.references || [];
  const a = {
    name: j.name, dir: dirOf(f), refsRaw: refs,
    defines: j.defineConstraints || [], platforms: j.includePlatforms || [],
    autoRef: j.autoReferenced !== false, implicit: false,
    test: (j.optionalUnityReferences || []).includes('TestAssemblies')
      || (j.precompiledReferences || []).includes('nunit.framework.dll')
      || refs.some(r => /TestRunner/.test(r)),
  };
  asms.set(a.name, a);
  asmFolders.push([a.dir, a]);
  const g = /guid:\s*(\w+)/.exec(files.get(f + '.meta') || '');
  if (g) guidToAsm.set(g[1], a.name);
}
const refName = r => (r.startsWith('GUID:') ? guidToAsm.get(r.slice(5)) : r);
for (const a of asms.values()) a.refs = new Set(a.refsRaw.map(refName).filter(Boolean));
for (const f of [...files.keys()].filter(f => f.endsWith('.asmref'))) {
  const a = asms.get(refName((readJson(f) || {}).reference || ''));
  if (a) asmFolders.push([dirOf(f), a]);
}
asmFolders.sort((x, y) => y[0].length - x[0].length);

// What Unity compiles without an asmdef, each with the implicit ones it sees.
const IMPLICIT = {
  'Assembly-CSharp-firstpass': [],
  'Assembly-CSharp': ['Assembly-CSharp-firstpass'],
  'Assembly-CSharp-Editor-firstpass': ['Assembly-CSharp-firstpass'],
  'Assembly-CSharp-Editor': ['Assembly-CSharp', 'Assembly-CSharp-firstpass', 'Assembly-CSharp-Editor-firstpass'],
};
function ownerOf(file) {
  for (const [dir, a] of asmFolders) if (file.startsWith(dir + '/')) return a;
  if (!file.startsWith('Assets/')) return null; // Unity ignores package code without an asmdef
  const editor = /\/Editor\//.test(file);
  const first = /^Assets\/(Plugins|Standard Assets|Pro Standard Assets)\//.test(file);
  const name = `Assembly-CSharp${editor ? '-Editor' : ''}${first ? '-firstpass' : ''}`;
  if (!asms.has(name)) {
    asms.set(name, {
      name, dir: 'Assets', refs: new Set(IMPLICIT[name]), defines: [],
      platforms: editor ? ['Editor'] : [], autoRef: false, implicit: true, test: false,
    });
  }
  return asms.get(name);
}

// The implicit assemblies see every auto-referenced asmdef.
const canSee = (from, to) => from === to || from.refs.has(to.name) || (from.implicit && !to.implicit && to.autoRef);

// ---------- lexing ----------

function skipChar(s, i) {
  let j = i + 1;
  if (s[j] === '\\') { j += 2; while (j < s.length && s[j] !== "'" && s[j] !== '\n') j++; } else j++;
  return s[j] === "'" ? j + 1 : i + 1;
}

function skipString(s, i) {
  let interp = false, verb = false;
  while (s[i] === '$' || s[i] === '@') { if (s[i] === '$') interp = true; else verb = true; i++; }
  if (s.startsWith('"""', i)) {
    let q = 0; while (s[i + q] === '"') q++;
    const e = s.indexOf('"'.repeat(q), i + q);
    return e < 0 ? s.length : e + q;
  }
  i++;
  let depth = 0;
  while (i < s.length) {
    const c = s[i];
    if (depth === 0) {
      if (!verb && c === '\\') { i += 2; continue; }
      if (c === '"') { if (verb && s[i + 1] === '"') { i += 2; continue; } return i + 1; }
      if (interp && c === '{') { if (s[i + 1] === '{') { i += 2; continue; } depth = 1; i++; continue; }
      if (!verb && c === '\n') return i;
      i++;
    } else {
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '"' || ((c === '$' || c === '@') && /["$@]/.test(s[i + 1]))) { i = skipString(s, i); continue; }
      else if (c === "'") { i = skipChar(s, i); continue; }
      i++;
    }
  }
  return i;
}

/** Blanks comments, string/char contents and preprocessor lines, preserving offsets. */
function strip(src) {
  const n = src.length, out = src.split('');
  const pp = [];
  const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n' && out[k] !== '\r') out[k] = ' '; };
  const lineEnd = i => { const e = src.indexOf('\n', i); return e < 0 ? n : e; };
  let i = 0, lineStart = true;
  while (i < n) {
    if (lineStart) {
      lineStart = false;
      let j = i; while (j < n && (src[j] === ' ' || src[j] === '\t')) j++;
      if (src[j] === '#') {
        const e = lineEnd(j), d = (/^#\s*(\w+)/.exec(src.slice(j, e)) || [])[1];
        if (d === 'if') pp.push(true);
        else if ((d === 'elif' || d === 'else') && pp.length) pp[pp.length - 1] = false;
        else if (d === 'endif') pp.pop();
        blank(i, e); i = e; continue;
      }
      if (pp.includes(false)) { const e = lineEnd(i); blank(i, e); i = e; continue; }
    }
    const c = src[i];
    if (c === '\n') { lineStart = true; i++; continue; }
    if (c === '/' && src[i + 1] === '/') { const e = lineEnd(i); blank(i, e); i = e; continue; }
    if (c === '/' && src[i + 1] === '*') { let e = src.indexOf('*/', i + 2); e = e < 0 ? n : e + 2; blank(i, e); i = e; continue; }
    if (c === '"' || ((c === '$' || c === '@') && (src[i + 1] === '"' || ((src[i + 1] === '$' || src[i + 1] === '@') && src[i + 2] === '"')))) {
      const e = skipString(src, i); blank(i, e);
      if (e - i >= 2) { out[i] = '"'; out[e - 1] = '"'; }
      i = e; continue;
    }
    if (c === "'") { const e = skipChar(src, i); blank(i, e); i = e; continue; }
    i++;
  }
  return out.join('');
}

const isIdStart = c => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c > 127;
const isIdPart = c => isIdStart(c) || (c >= 48 && c <= 57);
const PUNCT3 = new Set(['??=', '<<=']);
const PUNCT2 = new Set(['=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '::', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=']);

function tokenize(s) {
  const toks = [], n = s.length;
  let i = 0;
  while (i < n) {
    const c = s.charCodeAt(i);
    if (c <= 32) { i++; continue; }
    if (isIdStart(c) || (c === 64 && isIdStart(s.charCodeAt(i + 1)))) {
      let j = i + 1; while (j < n && isIdPart(s.charCodeAt(j))) j++;
      toks.push({ t: c === 64 ? s.slice(i + 1, j) : s.slice(i, j), p: i, id: true });
      i = j; continue;
    }
    if (c >= 48 && c <= 57) {
      let j = i + 1;
      while (j < n && (isIdPart(s.charCodeAt(j)) || (s[j] === '.' && /\d/.test(s[j + 1] || '')))) j++;
      toks.push({ t: s.slice(i, j), p: i }); i = j; continue;
    }
    const three = s.substr(i, 3), two = s.substr(i, 2);
    if (PUNCT3.has(three)) { toks.push({ t: three, p: i }); i += 3; continue; }
    if (PUNCT2.has(two)) { toks.push({ t: two, p: i }); i += 2; continue; }
    toks.push({ t: s[i], p: i }); i++;
  }
  return toks;
}

// ---------- parsing ----------

const DECL = new Set(['class', 'struct', 'interface', 'enum', 'record', 'delegate']);
const VIS = ['public', 'protected', 'internal', 'private'];
const MODS = new Set([...VIS, 'static', 'abstract', 'sealed', 'partial', 'readonly', 'ref', 'unsafe', 'new',
  'file', 'virtual', 'override', 'extern', 'async', 'const', 'volatile', 'required']);
const FLAG_MODS = { static: 's', abstract: 'a', override: 'o', virtual: 'v', const: 'c', readonly: 'r' };

const types = [];
const typeByKey = new Map();

function parseFile(file) {
  const asm = ownerOf(file);
  if (!asm) return;
  const s = strip(textOf(file));
  const toks = tokenize(s);
  const nl = [];
  for (let i = 0; i < s.length; i++) if (s.charCodeAt(i) === 10) nl.push(i);
  const lineAt = p => { let lo = 0, hi = nl.length; while (lo < hi) { const m = (lo + hi) >> 1; if (nl[m] < p) lo = m + 1; else hi = m; } return lo + 1; };
  const T = i => (toks[i] ? toks[i].t : undefined);
  const text = (a, b) => s.slice(toks[a].p, toks[b].p + toks[b].t.length).replace(/\s+/g, ' ').trim();
  const usings = new Set();
  const stack = [{ kind: 'root', ns: '', type: null }];
  let header = [];

  function ref(ty, ns, i, inherit) {
    const tk = toks[i];
    if (!tk.id) return;
    const prev = T(i - 1);
    if (prev === '?.') return;
    let key = tk.t;
    if (prev === '.') { const q = toks[i - 2]; if (!q || !q.id) return; key += '\u0001' + q.t; }
    const k = file + '|' + ns;
    let c = ty.chunks.get(k);
    if (!c) ty.chunks.set(k, (c = { usings, ns, asm, uses: new Map(), inh: new Map() }));
    const m = inherit ? c.inh : c.uses;
    m.set(key, (m.get(key) || 0) + 1);
  }

  function analyze(h) {
    let a = 0;
    const names = [];
    while (a < h.length && T(h[a]) === '[') {
      let d = 0;
      for (; a < h.length; a++) {
        const t = T(h[a]);
        if (t === '[') d++;
        else if (t === ']') { if (--d === 0) { a++; break; } }
        else if (d === 1 && toks[h[a]].id && ['[', ',', ':'].includes(T(h[a] - 1))) names.push(t);
      }
    }
    let decl = -1, init = false, d = 0;
    for (let k = a; k < h.length; k++) {
      const t = T(h[k]);
      if (t === '(' || t === '[') d++;
      else if (t === ')' || t === ']') d--;
      else if (d === 0) {
        if (t === '=' || t === '=>') init = true;
        else if (decl < 0 && !init && DECL.has(t)) {
          const p = k === a ? null : T(h[k - 1]);
          if (p === null || MODS.has(p) || p === 'record') decl = k;
        }
      }
    }
    return { a, names, decl, init };
  }

  const nsName = h => h.slice(1).map(T).join('');
  const joinNs = (a, b) => (a ? a + '.' + b : b);

  function declare(h, info, sc) {
    let k = info.decl;
    let kind = T(h[k]);
    if (kind === 'record' && (T(h[k + 1]) === 'struct' || T(h[k + 1]) === 'class')) { if (T(h[k + 1]) === 'struct') kind = 'record struct'; k++; }
    let ni = k + 1;
    if (kind === 'delegate') {
      let d = 0;
      for (let j = k + 1; j < h.length; j++) {
        const t = T(h[j]);
        if (t === '<') d++; else if (t === '>') d--; else if (t === '(' && d === 0) { ni = j - 1; break; }
      }
      if (T(h[ni]) === '>') { let d2 = 0; for (; ni > k; ni--) { const t = T(h[ni]); if (t === '>') d2++; else if (t === '<' && --d2 === 0) { ni--; break; } } }
    }
    const nameTok = toks[h[ni]];
    if (!nameTok || !nameTok.id) return null;
    let j = ni + 1, gen = '';
    if (kind !== 'delegate' && T(h[j]) === '<') {
      const st = j; let d = 0;
      for (; j < h.length; j++) { const t = T(h[j]); if (t === '<') d++; else if (t === '>' && --d === 0) { j++; break; } }
      gen = text(h[st], h[j - 1]).replace(/\s+/g, '');
    }
    if (T(h[j]) === '(') { let d = 0; for (; j < h.length; j++) { const t = T(h[j]); if (t === '(') d++; else if (t === ')' && --d === 0) { j++; break; } } }
    const bases = [];
    if (kind !== 'delegate' && T(h[j]) === ':') {
      let d = 0, cur = [];
      for (j++; j < h.length; j++) {
        const t = T(h[j]);
        if (d === 0 && t === 'where') break;
        if (t === '<' || t === '(') d++; else if (t === '>' || t === ')') d--;
        if (d === 0 && t === ',') { if (cur.length) bases.push(cur); cur = []; continue; }
        cur.push(h[j]);
      }
      if (cur.length) bases.push(cur);
    }
    const name = nameTok.t;
    const outer = sc.type;
    const arity = gen ? gen.split(',').length : 0;
    const full = (outer ? outer.full + '+' : sc.ns ? sc.ns + '.' : '') + name + (arity ? '`' + arity : '');
    const key = asm.name + '|' + full;
    let ty = typeByKey.get(key);
    if (!ty) {
      ty = { key, asm, name, gen, full, ns: sc.ns, outer, kind, mods: new Set(), bases: [], baseNames: [], attrs: new Set(), files: [], members: [], nested: [], chunks: new Map() };
      typeByKey.set(key, ty);
      types.push(ty);
      if (outer) outer.nested.push(ty);
    }
    for (let m = info.a; m < info.decl; m++) if (MODS.has(T(h[m]))) ty.mods.add(T(h[m]));
    info.names.forEach(n => ty.attrs.add(n));
    // The base's own name token is inheritance; generic arguments inside a base are plain uses.
    const inhTok = new Set();
    for (const b of bases) {
      let d = 0, last = -1;
      for (const i of b) { const t = T(i); if (t === '<') d++; else if (t === '>') d--; else if (d === 0 && toks[i].id) last = i; }
      if (last >= 0) inhTok.add(last);
      const disp = text(b[0], b[b.length - 1]);
      if (!ty.bases.includes(disp)) { ty.bases.push(disp); ty.baseNames.push(last >= 0 ? T(last) : disp); }
    }
    const fileRec = { path: file, line: lineAt(nameTok.p), end: lineAt(nameTok.p) };
    ty.files.push(fileRec);
    for (const i of h) if (i !== h[ni]) ref(ty, sc.ns, i, inhTok.has(i));
    return { ty, fileRec, fi: ty.files.length - 1 };
  }

  function addMember(sc, h, term, info) {
    const ty = sc.type;
    for (const i of h) ref(ty, sc.ns, i, false);
    const a = info.a;
    let end = h.length, d = 0, arrow = false;
    for (let k = a; k < h.length; k++) {
      const t = T(h[k]);
      if (t === '(' || t === '[') d++;
      else if (t === ')' || t === ']') d--;
      else if (d === 0 && (t === '=' || t === '=>')) { end = k; arrow = t === '=>'; break; }
    }
    if (end - a < 2) return;
    const tl = h.slice(a, end).map(T);
    const isId = k => toks[h[a + k]] && toks[h[a + k]].id;
    let kind, name, call = -1;
    d = 0;
    for (let k = 0; k < tl.length; k++) {
      if (tl[k] === '(' && d === 0) {
        let q = k - 1;
        if (tl[q] === '>') { let g = 0; for (; q >= 0; q--) { if (tl[q] === '>') g++; else if (tl[q] === '<' && --g === 0) { q--; break; } } }
        if (q >= 0 && isId(q) && !MODS.has(tl[q])) { call = q; break; }
      }
      if (tl[k] === '(' || tl[k] === '[') d++; else if (tl[k] === ')' || tl[k] === ']') d--;
    }
    const lastId = () => { for (let k = tl.length - 1; k >= 0; k--) if (isId(k) && !MODS.has(tl[k])) return tl[k]; return ''; };
    if (tl.includes('event')) { kind = 'event'; name = lastId(); }
    else if (tl.includes('operator')) { kind = 'method'; name = 'operator'; }
    else if (tl.includes('this') && tl.includes('[') && (call < 0 || tl.indexOf('[') < call)) { kind = 'property'; name = 'this[]'; }
    else if (call >= 0) { name = tl[call]; kind = name === ty.name ? 'ctor' : 'method'; }
    else if (term === '{' || arrow) { kind = 'property'; name = lastId(); }
    else { kind = tl.includes('const') ? 'const' : 'field'; name = lastId(); }
    if (!name) return;
    const vis = [];
    for (const v of VIS) if (tl.includes(v)) vis.push(v);
    let flags = tl.filter(t => FLAG_MODS[t]).map(t => FLAG_MODS[t]).join('');
    if (info.names.includes('SerializeField') || info.names.includes('SerializeReference')) flags += 'S';
    ty.members.push([kind, vis.join(' ') || (ty.kind === 'interface' ? 'public' : 'private'), text(h[a], h[end - 1]), lineAt(toks[h[a]].p), flags, sc.fi, name]);
  }

  function endStatement(sc) {
    let h = header;
    if (!h.length) return;
    if (T(h[0]) === 'global') h = h.slice(1);
    const h0 = T(h[0]);
    if (sc.kind !== 'type' && h0 === 'using') {
      if (T(h[1]) !== 'static' && !h.some(k => T(k) === '=') && h.length > 1) usings.add(h.slice(1).map(T).join(''));
      return;
    }
    if (sc.kind !== 'type' && h0 === 'namespace') { sc.ns = joinNs(sc.ns, nsName(h)); return; }
    const info = analyze(h);
    if (info.decl >= 0) { declare(h, info, sc); return; }
    if (sc.kind === 'type') addMember(sc, h, ';', info);
  }

  for (let i = 0; i < toks.length; i++) {
    const t = toks[i].t;
    const sc = stack[stack.length - 1];
    const inHeader = sc.kind === 'root' || sc.kind === 'ns' || sc.kind === 'type';
    if (t === '{') {
      const inner = { kind: 'block', ns: sc.ns, type: sc.type, fi: sc.fi };
      if (inHeader) {
        if (header.length && T(header[0]) === 'namespace') { stack.push({ kind: 'ns', ns: joinNs(sc.ns, nsName(header)), type: null }); header = []; continue; }
        const info = analyze(header);
        if (info.decl >= 0) {
          const r = declare(header, info, sc);
          header = [];
          stack.push(r ? { kind: r.ty.kind === 'enum' ? 'enum' : 'type', ns: sc.ns, type: r.ty, fileRec: r.fileRec, fi: r.fi } : inner);
          continue;
        }
        if (sc.kind === 'type' && info.init) { inner.keep = true; stack.push(inner); continue; }
        if (sc.kind === 'type') { addMember(sc, header, '{', info); inner.kind = 'member'; }
        header = [];
      }
      stack.push(inner);
      continue;
    }
    if (t === '}') {
      if (stack.length === 1) { header = []; continue; }
      const top = stack.pop();
      if (top.fileRec) top.fileRec.end = lineAt(toks[i].p);
      if (!top.keep) header = [];
      continue;
    }
    if (inHeader) {
      if (t === ';') { endStatement(sc); header = []; } else header.push(i);
      continue;
    }
    if (toks[i].id && sc.type) {
      const p = T(i - 1);
      if (sc.kind === 'enum' && (p === '{' || p === ',' || p === ']')) sc.type.members.push(['value', 'public', toks[i].t, lineAt(toks[i].p), '', sc.fi, toks[i].t]);
      else ref(sc.type, sc.ns, i, false);
    }
  }
}

for (const f of csFiles) parseFile(f);

// ---------- resolution ----------

const byName = new Map();
for (const ty of types) { if (!byName.has(ty.name)) byName.set(ty.name, []); byName.get(ty.name).push(ty); }
const topOf = ty => { while (ty.outer) ty = ty.outer; return ty; };
const within = (ty, outer) => { for (let x = ty; x; x = x.outer) if (x === outer) return true; return false; };
const nsVisible = (ns, c) => ns === '' || c.ns === ns || c.ns.startsWith(ns + '.') || c.usings.has(ns);

function resolve(name, qual, chunk, from) {
  const cands = byName.get(name);
  if (!cands) return null;
  let list = cands.filter(c => canSee(chunk.asm, c.asm));
  if (qual !== undefined) list = list.filter(c => c.ns === qual || c.ns.endsWith('.' + qual) || (c.outer && c.outer.name === qual));
  else list = list.filter(c => (c.outer ? within(from, c.outer) : nsVisible(c.ns, chunk)));
  if (list.length > 1) { const same = list.filter(c => c.asm === chunk.asm); if (same.length) list = same; }
  return list[0] || null;
}

const edges = new Map();
for (const ty of types) {
  const a = topOf(ty);
  for (const c of ty.chunks.values()) {
    for (const [m, inh] of [[c.uses, false], [c.inh, true]]) {
      for (const [key, n] of m) {
        const [name, qual] = key.split('\u0001');
        const r = resolve(name, qual, c, ty);
        if (!r) continue;
        const b = topOf(r);
        if (b === a) continue;
        const k = a.key + '\n' + b.key;
        let e = edges.get(k);
        if (!e) edges.set(k, (e = [a, b, 0, 0]));
        e[2] += n;
        if (inh) e[3] += n;
      }
    }
  }
}

// ---------- Unity category ----------

const UNITY = {
  NetworkBehaviour: 'net', MonoBehaviour: 'mono', ScriptableObject: 'so', UIBehaviour: 'mono', Graphic: 'mono',
  MaskableGraphic: 'mono', Selectable: 'mono', Button: 'mono', Image: 'mono', RawImage: 'mono', LayoutGroup: 'mono',
  HorizontalOrVerticalLayoutGroup: 'mono', BaseMeshEffect: 'mono', TMP_Text: 'mono', TextMeshProUGUI: 'mono',
  StateMachineBehaviour: 'so', Editor: 'editor', EditorWindow: 'editor', PropertyDrawer: 'editor',
  DecoratorDrawer: 'editor', AssetPostprocessor: 'editor', ScriptableWizard: 'editor', ScriptableSingleton: 'editor',
};
function category(ty, depth = 0) {
  if (ty.cat) return ty.cat;
  let cat = { interface: 'iface', enum: 'enum', struct: 'struct', 'record struct': 'struct', delegate: 'delegate' }[ty.kind];
  if (!cat && ty.baseNames.length && depth < 12) {
    const b = ty.baseNames[0];
    if (UNITY[b]) cat = UNITY[b];
    else {
      const chunk = [...ty.chunks.values()].find(c => c.inh.size) || [...ty.chunks.values()][0];
      const r = chunk && resolve(b, undefined, chunk, ty);
      if (r && r !== ty && (r.kind === 'class' || r.kind === 'record')) {
        const rc = category(r, depth + 1);
        if (rc === 'mono' || rc === 'net' || rc === 'so' || rc === 'editor') cat = rc;
      }
    }
  }
  return (ty.cat = cat || (ty.mods.has('static') ? 'static' : 'class'));
}

// ---------- hierarchy ----------

const roleOf = a => (a.test || /(^|\/)Tests?(\/|$)/.test(a.dir) ? 'test'
  : a.platforms.length === 1 && a.platforms[0] === 'Editor' ? 'editor' : 'runtime');

const tops = types.filter(t => !t.outer);
const tree = new Map();
function dirNode(asm, relDir) {
  const id = relDir ? `d:${asm.name}/${relDir}` : `a:${asm.name}`;
  let d = tree.get(id);
  if (d) return d;
  const segs = relDir ? relDir.split('/') : [];
  // Folders joined through an .asmref live outside the assembly's own folder and keep their full path.
  const outside = /^(Assets|Packages)(\/|$)/.test(relDir);
  d = { id, name: relDir ? segs[segs.length - 1] : asm.name, path: !relDir ? asm.dir : outside ? relDir : `${asm.dir}/${relDir}`, asm, dirs: [], types: [] };
  tree.set(id, d);
  if (relDir) dirNode(asm, segs.slice(0, -1).join('/')).dirs.push(d);
  return d;
}
for (const ty of tops) {
  for (const f of ty.files) f.lines = f.end - f.line + 1;
  const home = ty.files.find(f => f.path.endsWith(`/${ty.name}.cs`))
    || ty.files.reduce((x, y) => (y.lines > x.lines ? y : x));
  const dir = dirOf(home.path);
  dirNode(ty.asm, dir === ty.asm.dir ? '' : dir.startsWith(ty.asm.dir + '/') ? dir.slice(ty.asm.dir.length + 1) : dir).types.push(ty);
}

// A folder holding nothing but one subfolder reads as one box ("UI/Desktop").
function collapse(d) {
  if (!d.id.startsWith('a:')) {
    while (!d.types.length && d.dirs.length === 1) {
      const c = d.dirs[0];
      d.name += '/' + c.name; d.path = c.path; d.dirs = c.dirs; d.types = c.types;
    }
  }
  d.dirs.forEach(collapse);
}

const nodes = [];
const nodeIndex = new Map();
const add = n => { nodeIndex.set(n.id, nodes.length); nodes.push(n); };
const byNameSort = (x, y) => x.name.localeCompare(y.name);

function emitType(ty, parent) {
  ty.id = `t:${ty.asm.name}:${ty.full}`;
  const files = ty.files.map(f => [f.path, f.line, f.lines]);
  const nestedMembers = [];
  for (const n of ty.nested) {
    const fi = ty.files.findIndex(f => f.path === n.files[0].path);
    nestedMembers.push(['nested', [...n.mods].filter(m => VIS.includes(m)).join(' ') || 'private', `${n.kind} ${n.name}${n.gen}`, n.files[0].line, '', Math.max(0, fi), n.name]);
  }
  const mem = [...ty.members, ...nestedMembers].sort((x, y) => x[5] - y[5] || x[3] - y[3]);
  add({
    id: ty.id, p: parent, k: 't', n: ty.name + ty.gen, full: ty.full.replace(/`\d+/g, ''), ns: ty.ns,
    kind: ty.kind, cat: category(ty), mods: [...ty.mods].join(' '), bases: ty.bases, attrs: [...ty.attrs],
    files, lines: files.reduce((s, f) => s + f[2], 0), m: mem,
  });
}
function emitDir(d, parent) {
  if (d.id.startsWith('a:')) {
    const a = d.asm;
    add({ id: d.id, p: null, k: 'a', n: a.name, path: a.dir, role: roleOf(a), refs: [...a.refs].sort(), defines: a.defines, platforms: a.platforms });
  } else {
    add({ id: d.id, p: parent, k: 'd', n: d.name, path: d.path });
  }
  d.dirs.sort(byNameSort).forEach(c => emitDir(c, d.id));
  d.types.sort(byNameSort).forEach(t => emitType(t, d.id));
}
const roots = [...tree.values()].filter(d => d.id.startsWith('a:'));
const roleOrder = { runtime: 0, editor: 1, test: 2 };
roots.sort((x, y) => roleOrder[roleOf(x.asm)] - roleOrder[roleOf(y.asm)] || x.name.localeCompare(y.name));
for (const r of roots) { collapse(r); emitDir(r, null); }

const edgeList = [...edges.values()].map(([a, b, w, wi]) => [nodeIndex.get(a.id), nodeIndex.get(b.id), w, wi]);

return { name, generated: new Date().toISOString(), nodes, edges: edgeList, warnings,
  summary: `${csFiles.length} files, ${tops.length} types (${types.length - tops.length} nested), ${edgeList.length} links` };
}

/** Turns the page into one offline file around `data`. `read` returns the text of a file the page loads. */
async function bundle(page, data, read) {
  const parts = page.split(/(<script\b[^>]*\bsrc="[^"]+"[^>]*><\/script>)/);
  for (let i = 1; i < parts.length; i += 2) {
    // The parser is only for reading projects, which a saved map doesn't do.
    if (/\bdata-live\b/.test(parts[i])) { parts[i] = ''; continue; }
    const text = await read(/\bsrc="([^"]+)"/.exec(parts[i])[1]);
    parts[i] = `<script>\n${text.replace(/<\/script/gi, '<\\/script')}\n</script>`;
  }
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return parts.join('').replace(/(<script id="codemap-data"[^>]*>)[^<]*(<\/script>)/, (_, open, close) => open + json + close);
}

globalThis.CodeMap = { WANTED, isCodeFolder, locate, build, bundle };
})();
