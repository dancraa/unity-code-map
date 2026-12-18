'use strict';
const $ = id => document.getElementById(id);

// ---------- model ----------
let D = null, N = [], byId = new Map(), outRaw = new Map(), inRaw = new Map();
let expanded = new Set(), filters = {}, settings = {};
const push = (m, k, v) => { let a = m.get(k); if (!a) m.set(k, a = []); a.push(v); };

// Where bought or downloaded code usually sits.
const USUAL_THIRD_PARTY = ['Assets/Plugins', 'Assets/TextMesh Pro', 'Assets/Samples', 'Assets/ThirdParty', 'Assets/Third Party', 'Assets/Standard Assets'];

// Kept per project, since one page opens many. Picking Assets alone gives no project name, so its first file stands in.
const store = {
  key: k => `codemap.${D.name || N.find(n => n.k === 't').files[0][0]}.${k}`,
  get(k, d) { try { const v = localStorage.getItem(store.key(k)); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(store.key(k), JSON.stringify(v)); } catch {} },
};

function setData(data) {
  D = data;
  N = D.nodes;
  byId = new Map(); outRaw = new Map(); inRaw = new Map();
  N.forEach((n, i) => { n.i = i; byId.set(n.id, n); });
  for (const n of N) {
    n.parent = n.p ? byId.get(n.p) : null;
    if (n.parent) (n.parent.kids ||= []).push(n);
    n.chain = n.parent ? [...n.parent.chain, n] : [n]; // nodes are emitted parent-first
  }
  for (const e of D.edges) { push(outRaw, e[0], e); push(inRaw, e[1], e); }
  expanded = new Set(store.get('expanded', []).filter(id => byId.get(id)?.kids));
  filters = Object.assign({ editor: true, tests: false, third: false, inhOnly: false, minW: 1, links: 'auto', layout: 'grid' }, store.get('filters', {}));
  if (!['grid', 'organic'].includes(filters.layout)) filters.layout = 'grid';
  if (!['auto', 'all', 'focus'].includes(filters.links)) filters.links = 'auto';
  settings = Object.assign({ third: USUAL_THIRD_PARTY, highlight: '', editor: D.root ? 'vscode' : '', root: D.root || '' }, D.settings, store.get('settings', {}));
  applySettings();
}

const inFolder = (p, folder) => p === folder || p.startsWith(folder + '/');
function applySettings() {
  for (const n of N) {
    const p = n.k === 't' ? n.files[0][0] : n.path;
    n.third = settings.third.some(folder => inFolder(p, folder)) || !!n.parent?.third;
    n.rel = !!settings.highlight && inFolder(p, settings.highlight);
  }
  $('l-highlight').hidden = !settings.highlight;
  $('l-highlight-name').textContent = settings.highlight;
}

// Types and lines in each box, without what the Third-party filter hides.
function recount() {
  for (const n of N) {
    const on = n.k === 't' && (!n.third || filters.third);
    n.types = on ? 1 : 0;
    n.tl = on ? n.lines : 0;
  }
  for (let i = N.length - 1; i >= 0; i--) if (N[i].parent) { N[i].parent.types += N[i].types; N[i].parent.tl += N[i].tl; }
}

const AUTO_LINK_LIMIT = 40;
const save = () => { store.set('expanded', [...expanded]); store.set('filters', filters); };

const hidden = n => n.types === 0 || (n.role === 'test' && !filters.tests) || (n.role === 'editor' && !filters.editor);
const shownKids = n => (n.kids || []).filter(k => !hidden(k));
const isOpen = n => expanded.has(n.id) && shownKids(n).length > 0;

function visibleNodes() {
  const out = [];
  const go = n => { out.push(n); if (isOpen(n)) shownKids(n).forEach(go); };
  N.filter(n => !n.parent && !hidden(n)).forEach(go);
  return out;
}
// The box a type is drawn inside right now: its outermost closed ancestor.
let reprCache = new Map();
function repr(n) {
  let r = reprCache.get(n.i);
  if (r !== undefined) return r;
  r = null;
  if (!n.chain.some(hidden)) for (const a of n.chain) if (!isOpen(a)) { r = a; break; }
  reprCache.set(n.i, r);
  return r;
}
function aggregate() {
  const m = new Map();
  for (const e of D.edges) {
    const a = repr(N[e[0]]), b = repr(N[e[1]]);
    if (!a || !b || a === b) continue;
    const w = filters.inhOnly ? e[3] : e[2];
    if (!w) continue;
    const k = a.i + ',' + b.i;
    let g = m.get(k);
    if (!g) m.set(k, g = { s: a, t: b, w: 0, wi: 0, n: 0 });
    g.w += w; g.wi += e[3]; g.n++;
  }
  return [...m.values()].filter(g => g.w >= filters.minW);
}

// ---------- graph ----------
const css = k => getComputedStyle(document.documentElement).getPropertyValue('--' + k).trim();
function styles() {
  const solid = (k, ink = '#fff') => ({ 'background-color': css(k), 'border-color': css(k), color: ink });
  return [
    { selector: 'node', style: {
      label: 'data(label)', 'font-family': 'system-ui, -apple-system, "Segoe UI", sans-serif', 'font-size': 10,
      color: css('ink'), 'text-valign': 'center', 'text-halign': 'center', 'text-wrap': 'wrap',
      'text-max-width': 'data(tw)', width: 'data(w)', height: 'data(h)', shape: 'round-rectangle',
      'border-width': 1, 'border-color': css('line'), 'background-color': css('plain'), 'min-zoomed-font-size': 5 } },
    { selector: 'node.g', style: { 'background-color': css('group'), 'border-color': css('group-line'),
      'border-width': 1.5, 'font-size': 12, 'font-weight': 600, 'line-height': 1.35 } },
    { selector: 'node.g.asm', style: { 'font-size': 13, 'border-width': 2 } },
    { selector: 'node.gx', style: { 'background-color': css('group-open'), 'background-opacity': 0.75,
      'border-color': css('group-line'), 'border-width': 1.5, 'text-valign': 'top', 'text-halign': 'center',
      'text-margin-y': 24, 'font-size': 12, 'font-weight': 600, color: css('muted'), padding: 30 } },
    { selector: 'node.t', style: { 'font-size': 10.5 } },
    { selector: '.c-mono', style: solid('mono') },
    { selector: '.c-net', style: solid('net') },
    { selector: '.c-so', style: solid('so') },
    { selector: '.c-editor', style: solid('editor') },
    { selector: '.c-static', style: solid('static') },
    { selector: '.c-class', style: { 'background-color': css('plain'), 'border-color': css('plain'), color: css('ink') } },
    { selector: '.c-iface', style: { 'background-color': css('panel'), 'border-color': css('muted'), 'border-width': 1.5, 'font-style': 'italic' } },
    { selector: '.c-enum, .c-struct, .c-delegate', style: { 'background-color': css('small'), 'border-color': css('small'), color: css('ink') } },
    { selector: 'node.full', style: { 'border-color': css('full'), 'border-width': 2.5, 'border-style': 'dashed' } },
    { selector: 'edge', style: { 'curve-style': 'bezier', width: 'data(width)', 'line-color': css('edge'),
      'target-arrow-color': css('edge'), 'target-arrow-shape': 'triangle', 'arrow-scale': 0.8, opacity: 0.5 } },
    { selector: 'edge.inh', style: { 'line-color': css('inh'), 'target-arrow-color': css('inh'), 'target-arrow-fill': 'hollow', 'arrow-scale': 1.1 } },
    { selector: 'edge.remote', style: { opacity: 0.12, width: 1 } },
    { selector: '.faded', style: { opacity: 0.13 } },
    { selector: '.dim', style: { opacity: 0.4 } },
    { selector: 'edge.faded, edge.dim', style: { opacity: 0.04 } },
    { selector: 'edge.hl-out, edge.hl-in, edge.hov-out, edge.hov-in', style: { display: 'element', opacity: 1, 'z-index': 20, label: 'data(w)', 'font-size': 10,
      color: css('ink'), 'text-background-color': css('panel'), 'text-background-opacity': 1, 'text-background-padding': 2 } },
    { selector: 'edge.hl-out, edge.hov-out', style: { 'line-color': css('out'), 'target-arrow-color': css('out') } },
    { selector: 'edge.hl-in, edge.hov-in', style: { 'line-color': css('in'), 'target-arrow-color': css('in') } },
    { selector: 'node:selected', style: { 'border-color': css('out'), 'border-width': 3, 'border-style': 'solid' } },
  ];
}

function nodeView(n) {
  const full = n.rel ? ' full' : '';
  if (n.k === 't') {
    const h = Math.round(20 + Math.sqrt(n.lines || 1) * 0.75);
    const w = Math.round(Math.max(n.n.length * 6.4 + 16, h * 1.5));
    return { data: { id: n.id, label: n.n, w, h, tw: w - 6 }, classes: `t c-${n.cat}${full}` };
  }
  if (isOpen(n)) return { data: { id: n.id, label: n.n, w: 10, h: 10, tw: 600 }, classes: 'gx' + full };
  const label = `${n.n}\n${n.types} type${n.types === 1 ? '' : 's'}`;
  const w = Math.round(Math.min(340, Math.max(n.n.length * 7.8 + 26, 70 + Math.sqrt(n.tl || 1) * 0.6)));
  return { data: { id: n.id, label, w, h: Math.round(Math.max(46, w * 0.5)), tw: w - 12 },
    classes: `g${n.k === 'a' ? ' asm' : ''}${full}` };
}

let cy, layout, firstLayout = true, viewEdges = [], edgesByNode = new Map(), linksDormant = false;
const hasFcose = typeof cytoscapeFcose !== 'undefined';

// Wheel zoom eases toward a target instead of Cytoscape's fixed steps.
let zoomTarget = null, zoomAnchor = null, zoomRaf = 0;
function cancelZoom() { zoomTarget = null; if (zoomRaf) cancelAnimationFrame(zoomRaf); zoomRaf = 0; }
function zoomStep() {
  const z = cy.zoom(), next = z + (zoomTarget - z) * 0.22;
  const done = Math.abs(next - zoomTarget) / zoomTarget < 0.002;
  cy.zoom({ level: done ? zoomTarget : next, renderedPosition: zoomAnchor });
  if (done) { zoomTarget = null; zoomRaf = 0; } else zoomRaf = requestAnimationFrame(zoomStep);
}
function installNavigation(el) {
  el.addEventListener('wheel', e => {
    e.preventDefault();
    cy.stop();
    const r = el.getBoundingClientRect();
    zoomAnchor = { x: e.clientX - r.left, y: e.clientY - r.top };
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 400 : e.deltaY;
    zoomTarget = Math.min(cy.maxZoom(), Math.max(cy.minZoom(), (zoomTarget ?? cy.zoom()) * Math.exp(-dy * 0.0016)));
    if (!zoomRaf) zoomRaf = requestAnimationFrame(zoomStep);
  }, { passive: false });
  // Middle-button drag pans from anywhere, including over boxes.
  // Pointer capture keeps moves flowing to the map for the whole drag.
  el.addEventListener('pointerdown', e => {
    if (e.button !== 1) return;
    e.preventDefault();
    e.stopPropagation();
    el.setPointerCapture(e.pointerId);
    let x = e.clientX, y = e.clientY;
    const move = ev => { cy.panBy({ x: ev.clientX - x, y: ev.clientY - y }); x = ev.clientX; y = ev.clientY; };
    const end = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      el.style.cursor = '';
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.style.cursor = 'grabbing';
  }, true);
  // A middle mousedown's default action is the browser's autoscroll, which swallows moves until release.
  el.addEventListener('mousedown', e => { if (e.button === 1) { e.preventDefault(); e.stopPropagation(); } }, true);
  el.addEventListener('auxclick', e => { if (e.button === 1) e.preventDefault(); });
}

function render(focusId, selectId) {
  recount();
  const vis = visibleNodes();
  const visIds = new Set(vis.map(n => n.id));
  const pos = new Map();
  cy.nodes().forEach(el => pos.set(el.id(), { ...el.position() }));
  const wasParent = new Set(cy.nodes(':parent').map(el => el.id()));
  reprCache = new Map();
  cy.batch(() => {
    cy.edges().remove();
    cy.nodes().filter(el => !visIds.has(el.id())).remove();
    const ext = cy.extent(), center = { x: (ext.x1 + ext.x2) / 2, y: (ext.y1 + ext.y2) / 2 };
    const spread = new Map();
    for (const n of vis) {
      const v = nodeView(n);
      const parent = n.parent && visIds.has(n.parent.id) ? n.parent.id : null;
      let el = cy.getElementById(n.id);
      if (el.empty()) {
        let anchor = null;
        for (let a = n.parent; a && !anchor; a = a.parent) anchor = pos.get(a.id);
        anchor ||= center;
        const k = spread.get(parent) || 0;
        spread.set(parent, k + 1);
        const r = 22 * Math.sqrt(k), ang = k * 2.39996; // golden-angle spiral around the opened box
        cy.add({ group: 'nodes', data: { ...v.data, parent: parent ?? undefined }, classes: v.classes,
          position: { x: anchor.x + r * Math.cos(ang), y: anchor.y + r * Math.sin(ang) } });
      } else {
        if ((el.data('parent') ?? null) !== parent) { el.move({ parent }); el = cy.getElementById(n.id); }
        el.data(v.data);
        el.classes(v.classes);
        if (wasParent.has(n.id) && !isOpen(n)) el.position(pos.get(n.id));
      }
    }
    viewEdges = aggregate();
    linksDormant = filters.links === 'focus' || (filters.links === 'auto' && viewEdges.length > AUTO_LINK_LIMIT);
    edgesByNode = new Map();
    viewEdges.forEach((g, i) => {
      push(edgesByNode, g.s.id, i);
      push(edgesByNode, g.t.id, i);
      if (!linksDormant) addEdge(i);
    });
    const thirdHidden = filters.third ? 0 : N.filter(n => n.k === 't' && n.third).length;
    document.getElementById('stats').textContent = `${vis.length} boxes · ${viewEdges.length} links`
      + (thirdHidden ? ` · ${thirdHidden} third-party types hidden` : '')
      + (linksDormant ? ' · hover or select a box to see its links' : '');
  });
  if (selectedId && !visIds.has(selectedId)) selectedId = null;
  save();
  runLayout(focusId, selectId);
}

// Links that aren't drawn aren't added either: Cytoscape walks hidden edges on every frame.
function addEdge(i) {
  if (cy.getElementById('e' + i).nonempty()) return;
  const g = viewEdges[i];
  // Siblings in one box are the view's subject; links crossing a box border are context.
  const remote = g.s.parent !== g.t.parent && (g.s.parent || g.t.parent);
  const inh = filters.inhOnly || (g.s.k === 't' && g.t.k === 't' && g.wi > 0);
  cy.add({ group: 'edges', data: { id: 'e' + i, source: g.s.id, target: g.t.id, w: g.w, g: i,
    width: Math.min(7, 0.8 + Math.log2(g.w) * 0.7) }, classes: (inh ? 'inh' : '') + (remote ? ' remote' : '') });
}
function ensureEdges(id) { (edgesByNode.get(id) || []).forEach(addEdge); }
function pruneEdges() {
  if (!linksDormant) return;
  const keep = new Set(selectedId ? edgesByNode.get(selectedId) || [] : []);
  cy.edges().filter(e => !keep.has(e.data('g'))).remove();
}

function runLayout(focusId, selectId) {
  if (layout) layout.stop();
  const fn = v => () => v;
  cancelZoom();
  cy.stop();
  if (filters.layout === 'grid') { gridLayout(focusId, selectId); return; }
  const opts = hasFcose ? {
    name: 'fcose', quality: 'default', randomize: firstLayout, animate: !firstLayout, animationDuration: 450,
    fit: firstLayout, padding: 40, nodeDimensionsIncludeLabels: true, packComponents: true,
    nodeRepulsion: fn(7000), idealEdgeLength: fn(80), edgeElasticity: fn(0.3), nestingFactor: 0.12,
    gravity: 0.3, gravityRangeCompound: 1.5, gravityCompound: 1.2, numIter: 2500,
    tile: true, tilingPaddingVertical: 14, tilingPaddingHorizontal: 14,
  } : { name: 'cose', animate: false, fit: firstLayout, randomize: firstLayout, nodeDimensionsIncludeLabels: true, padding: 40 };
  firstLayout = false;
  layout = cy.layout(opts);
  layout.one('layoutstop', () => {
    const el = focusId && cy.getElementById(focusId);
    if (el && el.nonempty()) cy.animate({ fit: { eles: el.union(el.descendants()), padding: 60 } }, { duration: 350 });
    if (selectId) select(selectId); else highlight(selectedEl(), false);
  });
  layout.run();
}

// ---------- grid layout ----------
// Each open box packs its children into rows; sizes are computed bottom-up, so nothing can overlap.
const GAP = 16, PAD = 30; // PAD must match the compound 'padding' style
function orderSiblings(list) {
  const set = new Set(list), score = new Map(list.map(n => [n, 0]));
  for (const g of viewEdges) if (set.has(g.s) && set.has(g.t)) {
    score.set(g.s, score.get(g.s) + Math.log2(1 + g.w));
    score.set(g.t, score.get(g.t) - Math.log2(1 + g.w));
  }
  return list.slice().sort((a, b) => score.get(b) - score.get(a) || a.n.localeCompare(b.n));
}
function pack(list, aspect) {
  const items = orderSiblings(list).map(n => {
    if (isOpen(n)) { const inner = pack(shownKids(n), 1.6); return { n, inner, w: inner.w + 2 * PAD, h: inner.h + 2 * PAD }; }
    const d = nodeView(n).data;
    return { n, w: d.w + 2, h: d.h + 2 };
  });
  const area = items.reduce((a, it) => a + (it.w + GAP) * (it.h + GAP), 0);
  const target = Math.max(...items.map(it => it.w), Math.sqrt(area * aspect));
  let x = 0, y = 0, rowH = 0, w = 0, row = [];
  const flush = () => { for (const it of row) it.y = y + (rowH - it.h) / 2; w = Math.max(w, x - GAP); };
  for (const it of items) {
    if (row.length && x + it.w > target) { flush(); y += rowH + GAP; x = 0; rowH = 0; row = []; }
    it.x = x; row.push(it); x += it.w + GAP; rowH = Math.max(rowH, it.h);
  }
  flush();
  return { items, w, h: y + rowH };
}
function place(p, ox, oy, pos, boxes) {
  for (const it of p.items) {
    const x = ox + it.x, y = oy + it.y;
    boxes.set(it.n.id, { x1: x, y1: y, x2: x + it.w, y2: y + it.h });
    if (it.inner) place(it.inner, x + PAD, y + PAD, pos, boxes);
    else pos[it.n.id] = { x: x + it.w / 2, y: y + it.h / 2 };
  }
}
function gridLayout(focusId, selectId) {
  const roots = N.filter(n => !n.parent && !hidden(n));
  if (!roots.length) return;
  const pos = {}, boxes = new Map();
  place(pack(roots, Math.max(1, cy.width() / Math.max(1, cy.height()))), 0, 0, pos, boxes);
  const first = firstLayout;
  firstLayout = false;
  const all = { x1: 0, y1: 0, x2: 0, y2: 0 };
  for (const b of boxes.values()) { all.x2 = Math.max(all.x2, b.x2); all.y2 = Math.max(all.y2, b.y2); }
  const focus = (focusId && boxes.get(focusId)) || (first ? all : null);
  layout = cy.nodes(':childless').layout({ name: 'preset', positions: el => pos[el.id()], fit: false,
    animate: !first, animationDuration: 380, animationEasing: 'ease-out-cubic' });
  layout.run();
  if (focus) camera(focus, first ? 0 : 380);
  if (selectId) select(selectId); else highlight(selectedEl(), false);
}
// Fits a box, but never zooms in past a comfortable reading size.
function camera(b, duration) {
  const p = 50, w = b.x2 - b.x1, h = b.y2 - b.y1;
  const zoom = Math.min(1.25, (cy.width() - 2 * p) / w, (cy.height() - 2 * p) / h);
  const pan = { x: cy.width() / 2 - zoom * (b.x1 + w / 2), y: cy.height() / 2 - zoom * (b.y1 + h / 2) };
  if (duration) cy.animate({ zoom, pan }, { duration, easing: 'ease-out-cubic' }); else cy.viewport({ zoom, pan });
}

// ---------- focus highlight ----------
let selectedId = null;
function highlight(el) {
  cy.elements().removeClass('dim hl-out hl-in');
  pruneEdges();
  if (!el || el.empty() || el.isParent()) return;
  ensureEdges(el.id());
  const outE = el.outgoers('edge'), inE = el.incomers('edge');
  const keep = el.union(outE).union(inE).union(outE.targets()).union(inE.sources());
  cy.elements().not(keep.union(keep.ancestors())).addClass('dim');
  outE.addClass('hl-out');
  inE.addClass('hl-in');
}
const selectedEl = () => (selectedId ? cy.getElementById(selectedId) : null);

function select(id) {
  const el = cy.getElementById(id);
  cy.$(':selected').unselect();
  if (el.nonempty()) el.select();
  selectedId = el.nonempty() ? id : null;
  highlight(selectedEl(), false);
  const n = byId.get(id);
  try { history.replaceState(null, '', '#' + encodeURIComponent(n ? n.n : '')); } catch {}
  showNode(n);
}

// ---------- actions ----------
function open(n) { if (n.kids) { expanded.add(n.id); render(n.id, n.id); } }
function close(n) {
  if (!n) return;
  for (const id of [...expanded]) if (byId.get(id).chain.includes(n)) expanded.delete(id);
  render(null, n.id);
}
function openAllInside(n) {
  const go = x => { if (x.kids && x.k !== 't') { expanded.add(x.id); x.kids.forEach(go); } };
  go(n);
  render(n.id, n.id);
}
function reveal(n, memberLine) {
  const a = n.chain[0];
  if (a.role === 'test') filters.tests = true;
  if (a.role === 'editor') filters.editor = true;
  if (n.third) filters.third = true;
  syncFilterInputs();
  for (const x of n.chain) if (x !== n) expanded.add(x.id);
  pendingMember = memberLine;
  render(n.parent ? n.parent.id : n.id, n.id);
}
let pendingMember = null;

// ---------- details ----------
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
function fileUrl(p, line) {
  if (settings.editor === 'rider') {
    const project = D.name || settings.root.split('/').pop();
    return `jetbrains://rider/navigate/reference?project=${encodeURIComponent(project)}&path=${encodeURIComponent(p)}${line ? ':' + line : ''}`;
  }
  return settings.editor && settings.root ? encodeURI(`${settings.editor}://file/${settings.root}/${p}${line ? ':' + line : ''}`) : '';
}
const href = (p, line) => { const url = fileUrl(p, line); return url ? ` href="${esc(url)}"` : ''; };
const CAT = { mono: 'MonoBehaviour', net: 'NetworkBehaviour', so: 'ScriptableObject', editor: 'Editor tooling',
  static: 'Static class', class: 'Class', iface: 'Interface', enum: 'Enum', struct: 'Struct', delegate: 'Delegate' };
const where = n => n.chain.slice(0, -1).map(x => x.n).join(' / ');
const details = document.getElementById('details');

function listRows(rows, empty) {
  if (!rows.length) return `<div class="muted">${empty}</div>`;
  return `<div class="list">${rows.join('')}</div>`;
}

function showNode(n) {
  if (!n) { details.innerHTML = `<div class="empty">Click a box to open it. Click a class to see its members and links.</div>`; return; }
  details.innerHTML = n.k === 't' ? typeHtml(n) : groupHtml(n);
  if (pendingMember != null) {
    const el = details.querySelector(`[data-line="${pendingMember}"]`);
    if (el) { el.closest('details').open = true; el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); }
    pendingMember = null;
  } else details.scrollTop = 0;
}

function typeHtml(n) {
  const out = (outRaw.get(n.i) || []).slice().sort((a, b) => b[2] - a[2]);
  const inc = (inRaw.get(n.i) || []).slice().sort((a, b) => b[2] - a[2]);
  const row = (other, e) => `<div data-reveal="${other.i}"><span>${esc(other.n)} <small>${esc(where(other))}</small></span><span class="w">${e[3] ? 'inherits · ' : ''}${e[2]}</span></div>`;
  const groups = [['Fields', ['const', 'field']], ['Properties', ['property']], ['Events', ['event']],
    ['Constructors', ['ctor']], ['Methods', ['method']], ['Values', ['value']], ['Nested types', ['nested']]];
  const glyph = { public: '+', protected: '#', internal: '~', private: '−' };
  const mems = groups.map(([title, kinds]) => {
    const ms = n.m.filter(m => kinds.includes(m[0]));
    if (!ms.length) return '';
    const rows = ms.map(m => `<a class="mem" data-line="${m[5]}:${m[3]}"${href(n.files[m[5]][0], m[3])} title="${esc(m[1])}${m[4].includes('S') ? ' · serialized' : ''}"><span class="v">${glyph[m[1].split(' ')[0]] || ''}</span><span>${esc(m[2])}</span></a>`).join('');
    return `<details${title === 'Methods' || ms.length <= 12 ? ' open' : ''}><summary>${title} (${ms.length})</summary>${rows}</details>`;
  }).join('');
  return `<h2>${esc(n.n)}</h2>
    <div class="badges"><span class="badge">${CAT[n.cat] || n.kind}</span>${n.mods ? `<span class="badge">${esc(n.mods)}</span>` : ''}${n.rel ? `<span class="badge rel">${esc(settings.highlight)}</span>` : ''}</div>
    <div class="kv">${esc(n.ns || '(global namespace)')} · ${esc(n.chain[0].n)} · ${n.lines} lines</div>
    ${n.bases.length ? `<div class="kv">: ${esc(n.bases.join(', '))}</div>` : ''}
    ${n.attrs.length ? `<div class="kv">[${esc(n.attrs.join(', '))}]</div>` : ''}
    ${filesHtml(n.files)}
    <h3>Uses (${out.length})</h3>${listRows(out.map(e => row(N[e[1]], e)), 'Nothing in the project.')}
    <h3>Used by (${inc.length})</h3>${listRows(inc.map(e => row(N[e[0]], e)), 'Nothing in the project.')}
    ${mems ? `<h3>Members</h3>${mems}` : ''}`;
}

function filesHtml(files) {
  const rows = files.map(f => {
    const cut = f[0].lastIndexOf('/');
    return `<div class="file"><a${href(f[0], f[1])} title="${esc(f[0])}">${esc(f[0].slice(cut + 1))}</a> <span class="muted">${f[2]} lines · ${esc(f[0].slice(0, cut))}</span></div>`;
  }).join('');
  return files.length > 4 ? `<details><summary>Files (${files.length})</summary>${rows}</details>` : `<h3>Files</h3>${rows}`;
}

function groupHtml(n) {
  const cats = {};
  const walk = x => { if (x.k === 't') cats[x.cat] = (cats[x.cat] || 0) + 1; else (x.kids || []).forEach(walk); };
  walk(n);
  const mine = viewEdges.map((g, i) => [g, i]);
  const out = mine.filter(([g]) => g.s === n).sort((a, b) => b[0].w - a[0].w);
  const inc = mine.filter(([g]) => g.t === n).sort((a, b) => b[0].w - a[0].w);
  const row = (other, g, i) => `<div data-edge="${i}"><span>${esc(other.n)} <small>${esc(where(other))}</small></span><span class="w">${g.w}</span></div>`;
  const opened = isOpen(n);
  const asm = n.k === 'a' ? `
    <div class="kv">${n.role}${n.third ? ' · third-party' : ''}${n.platforms.length ? ' · ' + esc(n.platforms.join(', ')) : ''}</div>
    ${n.defines.length ? `<div class="kv">Define constraints: ${esc(n.defines.join(', '))}</div>` : ''}
    ${n.refs.length ? `<div class="kv">References: ${esc(n.refs.join(', '))}</div>` : ''}` : '';
  return `<h2>${esc(n.n)}</h2>
    <div class="badges"><span class="badge">${n.k === 'a' ? 'Assembly' : 'Folder'}</span>${n.rel ? `<span class="badge rel">${esc(settings.highlight)}</span>` : ''}</div>
    <div class="kv">${esc(n.path)} · ${n.types} types · ${n.tl.toLocaleString()} lines</div>${asm}
    <div class="badges">${Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([c, k]) => `<span class="badge">${CAT[c]} ${k}</span>`).join('')}</div>
    <div class="actions">
      ${opened ? `<button data-close="${n.i}">Close</button>` : `<button data-open="${n.i}">Open</button>`}
      <button data-openall="${n.i}">Open everything inside</button>
    </div>
    ${opened ? '<div class="muted">Links are drawn from the boxes inside.</div>' : `
    <h3>Depends on (${out.length})</h3>${listRows(out.map(([g, i]) => row(g.t, g, i)), 'No links in the current view.')}
    <h3>Used by (${inc.length})</h3>${listRows(inc.map(([g, i]) => row(g.s, g, i)), 'No links in the current view.')}`}`;
}

function showEdge(g) {
  const rows = D.edges.filter(e => repr(N[e[0]]) === g.s && repr(N[e[1]]) === g.t).sort((a, b) => b[2] - a[2]);
  details.innerHTML = `<h2>${esc(g.s.n)} → ${esc(g.t.n)}</h2>
    <div class="kv">${g.w} references across ${rows.length} class pair${rows.length === 1 ? '' : 's'}</div>
    <h3>Class pairs</h3>
    <div class="list">${rows.map(e => `<div data-reveal="${e[0]}"><span>${esc(N[e[0]].n)} → ${esc(N[e[1]].n)}</span><span class="w">${e[3] ? 'inherits · ' : ''}${e[2]}</span></div>`).join('')}</div>`;
  details.scrollTop = 0;
}

details.addEventListener('click', ev => {
  const t = ev.target.closest('[data-reveal],[data-edge],[data-open],[data-close],[data-openall]');
  if (!t) return;
  const d = t.dataset;
  if (d.reveal) reveal(N[+d.reveal]);
  else if (d.edge) showEdge(viewEdges[+d.edge]);
  else if (d.open) open(N[+d.open]);
  else if (d.close) close(N[+d.close]);
  else if (d.openall) openAllInside(N[+d.openall]);
});

// ---------- search ----------
const q = document.getElementById('q'), results = document.getElementById('results');
let hits = [], hitOn = 0;
function search(text) {
  text = text.trim().toLowerCase();
  if (!text) return [];
  const res = [];
  for (const n of N) {
    const name = n.n.toLowerCase(), at = name.indexOf(text);
    if (at >= 0) res.push({ n, score: (at === 0 ? 0 : 1) + (n.k === 't' ? 0 : 0.3) + name.length / 1000 });
  }
  if (text.length >= 3) {
    for (const n of N) if (n.k === 't') for (const m of n.m) {
      const at = m[6].toLowerCase().indexOf(text);
      if (at >= 0) res.push({ n, m, score: 2 + (at === 0 ? 0 : 1) + m[6].length / 1000 });
    }
  }
  return res.sort((a, b) => a.score - b.score).slice(0, 30);
}
function drawHits() {
  results.hidden = !hits.length;
  results.innerHTML = hits.map((h, i) => `<div data-i="${i}" class="${i === hitOn ? 'on' : ''}"><span>${esc(h.m ? h.n.n + '.' + h.m[6] : h.n.n)}</span><small>${esc(h.m ? h.m[0] : where(h.n) || 'assembly')}</small></div>`).join('');
}
function pick(h) {
  if (!h) return;
  results.hidden = true;
  q.blur();
  reveal(h.n, h.m ? `${h.m[5]}:${h.m[3]}` : null);
}
q.addEventListener('input', () => { hits = search(q.value); hitOn = 0; drawHits(); });
q.addEventListener('keydown', e => {
  if (e.key === 'ArrowDown') { hitOn = Math.min(hits.length - 1, hitOn + 1); drawHits(); e.preventDefault(); }
  else if (e.key === 'ArrowUp') { hitOn = Math.max(0, hitOn - 1); drawHits(); e.preventDefault(); }
  else if (e.key === 'Enter') pick(hits[hitOn]);
  else if (e.key === 'Escape') { results.hidden = true; q.blur(); }
});
q.addEventListener('focus', () => { if (hits.length) results.hidden = false; });
results.addEventListener('mousedown', e => { const d = e.target.closest('[data-i]'); if (d) { e.preventDefault(); pick(hits[+d.dataset.i]); } });
document.addEventListener('mousedown', e => { if (!e.target.closest('.search')) results.hidden = true; });
document.addEventListener('keydown', e => { if (e.key === '/' && document.activeElement !== q) { e.preventDefault(); q.focus(); q.select(); } });

// ---------- toolbar ----------
function syncFilterInputs() {
  $('f-editor').checked = filters.editor; $('f-tests').checked = filters.tests; $('f-third').checked = filters.third;
  $('f-inh').checked = filters.inhOnly; $('f-min').value = filters.minW; $('f-min-v').textContent = filters.minW;
  $('f-links').value = filters.links; $('f-layout').value = filters.layout;
}
for (const [id, key] of [['f-editor', 'editor'], ['f-tests', 'tests'], ['f-third', 'third'], ['f-inh', 'inhOnly']]) {
  $(id).addEventListener('change', e => { filters[key] = e.target.checked; render(); });
}
$('f-links').addEventListener('change', e => { filters.links = e.target.value; render(null, selectedId); });
$('f-layout').addEventListener('change', e => { filters.layout = e.target.value; firstLayout = true; render(); });
$('f-min').addEventListener('input', e => { filters.minW = +e.target.value; $('f-min-v').textContent = filters.minW; });
$('f-min').addEventListener('change', () => render());
$('b-fit').addEventListener('click', () => cancelZoom() || cy.animate({ fit: { eles: cy.elements(), padding: 40 } }, { duration: 300 }));
$('b-close').addEventListener('click', () => { expanded.clear(); firstLayout = true; render(); showNode(null); });
$('b-level').addEventListener('click', () => {
  for (const n of visibleNodes()) if (n.kids && !isOpen(n)) expanded.add(n.id);
  render();
});

// ---------- settings ----------
$('b-settings').addEventListener('click', () => {
  $('s-third').value = settings.third.join('\n');
  $('s-highlight').value = settings.highlight;
  $('s-editor').value = settings.editor;
  $('s-root').value = settings.root;
  $('settings').returnValue = '';
  $('settings').showModal();
});
$('settings').addEventListener('close', () => {
  if ($('settings').returnValue !== 'save') return;
  const folder = text => text.trim().replace(/\\/g, '/').replace(/\/+$/, '');
  settings = {
    third: $('s-third').value.split('\n').map(folder).filter(Boolean), highlight: folder($('s-highlight').value),
    editor: $('s-editor').value, root: folder($('s-root').value),
  };
  store.set('settings', settings);
  applySettings();
  render();
  showNode(selectedId ? byId.get(selectedId) : null);
});

// ---------- boot ----------
function createGraph() {
  if (hasFcose) cytoscape.use(cytoscapeFcose);
  cy = cytoscape({ container: $('cy'), style: styles(), minZoom: 0.03, maxZoom: 4, boxSelectionEnabled: false, userZoomingEnabled: false });
  // Known issue: Cytoscape's WebGL renderer (webgl: true) drops labels on real GPUs.
  // Known issue (Cytoscape 3.33): with no background image, drawNode's two image passes disagree, flip
  // _private.backgrounding twice per node per frame and call updateStyle, which in nested graphs re-styles
  // every ancestor and descendant. The map uses no images, so the flag is pinned to false.
  cy.on('add', 'node', e => Object.defineProperty(e.target._private, 'backgrounding', { get: () => false, set: () => {} }));
  installNavigation($('cy'));
  const tip = $('tip');
  const tipAt = (e, html) => {
    const p = e.renderedPosition;
    if (!p) return;
    tip.innerHTML = html; tip.style.display = 'block'; tip.style.left = (p.x + 14) + 'px'; tip.style.top = (p.y + 12) + 'px';
  };
  cy.on('tap', e => {
    const t = e.target;
    if (t === cy) { selectedId = null; highlight(null); return; }
    if (t.isEdge()) { showEdge(viewEdges[t.data('g')]); return; }
    const n = byId.get(t.id());
    if (n.kids && !isOpen(n)) open(n); else select(n.id);
  });
  cy.on('dbltap', e => { const t = e.target; if (t !== cy && t.isNode() && isOpen(byId.get(t.id()))) close(byId.get(t.id())); });
  cy.on('cxttap', e => {
    const t = e.target;
    if (t === cy || !t.isNode()) return;
    const n = byId.get(t.id());
    close(isOpen(n) ? n : n.parent);
  });
  cy.on('mouseover', e => {
    const t = e.target;
    if (t === cy) return;
    if (t.isEdge()) {
      const g = viewEdges[t.data('g')];
      tipAt(e, `${esc(g.s.n)} → ${esc(g.t.n)} · ${g.w} refs`);
      t.addClass('hov-out');
      return;
    }
    const n = byId.get(t.id());
    tipAt(e, n.k === 't' ? `${esc(n.n)} · ${CAT[n.cat]} · ${n.lines} lines` : `${esc(n.n)} · ${n.types} types · ${n.tl.toLocaleString()} lines`);
    // Hover only lights the node's own links; dimming the rest is reserved for selection so the map doesn't flash.
    if (!t.isParent()) { ensureEdges(t.id()); t.outgoers('edge').addClass('hov-out'); t.incomers('edge').addClass('hov-in'); }
  });
  cy.on('mouseout', e => {
    tip.style.display = 'none';
    if (e.target !== cy && e.target.isEdge()) { e.target.removeClass('hov-out'); return; }
    cy.edges('.hov-out, .hov-in').removeClass('hov-out hov-in');
    pruneEdges();
  });
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => cy.style(styles()));
}

function showMap(data) {
  $('start').hidden = true;
  $('bar').hidden = $('map').hidden = false;
  if (!cy) createGraph();
  cy.elements().remove();
  selectedId = null;
  firstLayout = true;
  setData(data);
  document.title = `${D.name || 'Unity project'} · Code Map`;
  $('title').textContent = D.name || 'Unity Code Map';
  cy.resize();
  syncFilterInputs();
  showNode(null);
  const key = decodeURIComponent(location.hash.slice(1));
  const target = key && (byId.get(key) || N.find(n => n.n === key) || N.find(n => n.n.startsWith(key + '<')));
  if (target) reveal(target); else render();
}

// A saved map carries its data; the live page opens a project instead (open-project.js).
const saved = $('codemap-data').textContent.trim();
if (saved) showMap(JSON.parse(saved)); else $('start').hidden = false;
