// @code-analyzer/intelligence — the interactive diagram viewer: controls over one rendered SVG
//
// **A diagram that answers questions.** The renderer draws one deterministic frame; this module wraps that frame in
// the controls a reader needs — step through, replay, autoplay, still, hover trace, passport, path, lens, minimap,
// zoom, fullscreen, theme, export (SVG / PNG), copy link — as one self-contained HTML fragment plus one inline
// script and one stylesheet. No external request, no framework, no clock in the markup: the same spec, layout and
// options produce byte-identical HTML.
//
// **The state is the address.** `#step=2&focus=n1&path=n1,n3&lens=function&theme=ink&still=1` survives a reload, and
// every export is built from that state: the SVG end frame carries a `<metadata>` block naming every citation, so an
// exported picture cannot lose the lines that justify it.

import { edgeId } from './spec.js';
import {
  NODE_HEIGHT,
  NODE_WIDTH,
  SVG_PADDING,
  THEMES,
  escapeXml,
  renderDiagramSvg,
} from './svg.js';

import type { LayoutPosition, LayoutResult } from './layout.js';
import type { DiagramEdge, DiagramSpec } from './spec.js';
import type { ThemeName, ThemeTokens } from './svg.js';

/** One citation printed in a passport and stored in an exported SVG's metadata. */
export interface ViewerEvidence {
  readonly filePath: string;
  readonly line: number;
}

/** A node as the viewer reads it: what it is, where it sits and what justifies it. */
export interface ViewerNode {
  readonly id: string;
  readonly label: string;
  readonly kind: string;
  readonly evidence: readonly ViewerEvidence[];
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** An edge as the viewer reads it. */
export interface ViewerEdge {
  readonly id: string;
  readonly from: string;
  readonly to: string;
  readonly kind: string;
  readonly label: string;
}

/** The JSON payload embedded in the viewer fragment. */
export interface ViewerData {
  readonly title: string;
  readonly type: string;
  readonly steps: number;
  readonly startStep: number;
  readonly theme: ThemeName;
  readonly themes: Readonly<Record<ThemeName, ThemeTokens>>;
  readonly nodes: readonly ViewerNode[];
  readonly edges: readonly ViewerEdge[];
  readonly elementStep: Readonly<Record<string, number>>;
  readonly width: number;
  readonly height: number;
}

/** Options of `viewerData` and `renderDiagramViewer`. */
export interface ViewerOptions {
  /** 1-based step the page opens on; defaults to the first step. */
  readonly step?: number;
  /** Theme the page opens on; defaults to paper. */
  readonly theme?: ThemeName;
  /** First step each element appears in; derived from the spec's steps when omitted. */
  readonly elementStep?: Readonly<Record<string, number>>;
  /** Caption printed above the controls. */
  readonly caption?: string;
}

/** The controls the viewer answers to, in toolbar order. The browser gate clicks every one. */
export const VIEWER_ACTIONS = [
  'prev',
  'next',
  'play',
  'replay',
  'still',
  'path',
  'zoom-out',
  'fit',
  'zoom-in',
  'fullscreen',
  'theme',
  'export-svg',
  'export-png',
  'copy-link',
] as const;

/** The keyboard shortcuts the viewer binds. The browser gate presses each one. */
export const VIEWER_KEYS: readonly string[] = [
  'ArrowLeft',
  'ArrowRight',
  'r',
  ' ',
  's',
  'p',
  'l',
  'm',
  '+',
  '-',
  '0',
  'f',
  't',
  'e',
];

/** The longest inline viewer script the budget allows. */
export const VIEWER_SCRIPT_BUDGET = 22_000;

function clampStep(spec: DiagramSpec, step: number | undefined): number {
  const total = Math.max(1, spec.steps.length);
  const wanted = step === undefined ? 1 : Math.trunc(step);
  return Math.min(Math.max(1, wanted), total);
}

/** The first step that shows each node and edge, derived from the spec's cumulative steps. */
export function elementSteps(spec: DiagramSpec): Record<string, number> {
  const first: Record<string, number> = {};
  spec.steps.forEach((step, index) => {
    for (const id of step.nodeIds) if (first[id] === undefined) first[id] = index + 1;
    for (const id of step.edgeIds) if (first[id] === undefined) first[id] = index + 1;
  });
  return first;
}

function edgeText(edge: DiagramEdge): string {
  if (edge.label !== undefined) return edge.label;
  const count = edge.count ?? 1;
  return count > 1 ? `${edge.kind} ×${count}` : edge.kind;
}

/** The JSON payload embedded with the viewer: every node's box and evidence, every edge's endpoints, both themes. */
export function viewerData(
  spec: DiagramSpec,
  layout: LayoutResult,
  options: ViewerOptions = {},
): ViewerData {
  const nodes: ViewerNode[] = spec.nodes.map((node) => {
    const position = layout.positions[node.id] as LayoutPosition;
    return {
      id: node.id,
      label: node.label,
      kind: node.kind,
      evidence: node.evidence.map((entry) => ({ filePath: entry.filePath, line: entry.line })),
      x: position.x + SVG_PADDING,
      y: position.y + SVG_PADDING,
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
    };
  });
  const edges: ViewerEdge[] = spec.edges.map((edge) => ({
    id: edgeId(edge),
    from: edge.from,
    to: edge.to,
    kind: edge.kind,
    label: edgeText(edge),
  }));
  return {
    title: spec.title,
    type: spec.type,
    steps: Math.max(1, spec.steps.length),
    startStep: clampStep(spec, options.step),
    theme: options.theme ?? 'paper',
    themes: { paper: THEMES.paper, ink: THEMES.ink },
    nodes,
    edges,
    elementStep: options.elementStep ?? elementSteps(spec),
    width: layout.width + NODE_WIDTH + SVG_PADDING * 2,
    height: layout.height + NODE_HEIGHT + SVG_PADDING * 2,
  };
}

/** JSON that is safe inside a `<script type="application/json">` element. */
export function embedJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/** The distinct node kinds in first-seen order: the options of the lens control. */
export function viewerKinds(data: ViewerData): readonly string[] {
  const seen: string[] = [];
  for (const node of data.nodes) {
    if (!seen.includes(node.kind)) seen.push(node.kind);
  }
  return seen;
}

function button(action: (typeof VIEWER_ACTIONS)[number], label: string, hint: string): string {
  return `<button type="button" data-viewer-action="${action}" aria-label="${escapeXml(hint)}">${escapeXml(label)}</button>`;
}

/** The toolbar of one viewer: every control, the lens select and the live status line. */
export function viewerControlsHtml(data: ViewerData): string {
  const kinds = viewerKinds(data);
  const options = [
    '<option value="all">All kinds</option>',
    ...kinds.map(
      (kind) =>
        `<option value="${escapeXml(kind)}">${escapeXml(kind)} (${String(data.nodes.filter((node) => node.kind === kind).length)})</option>`,
    ),
  ].join('');
  return [
    '<div class="viewer-controls" role="toolbar" aria-label="Diagram viewer controls">',
    button('prev', '‹ Prev', 'Previous step'),
    button('next', 'Next ›', 'Next step'),
    button('play', 'Play', 'Play the steps'),
    button('replay', 'Replay', 'Replay from the first step'),
    button('still', 'Still', 'Stop all motion at the end frame'),
    button('path', 'Path', 'Find the route between two nodes'),
    `<label class="viewer-select">Kind <select data-viewer-lens aria-label="Show only one kind">${options}</select></label>`,
    button('zoom-out', '−', 'Zoom out'),
    button('fit', 'Fit', 'Reset zoom and pan'),
    button('zoom-in', '+', 'Zoom in'),
    button('fullscreen', 'Full', 'Fullscreen the diagram'),
    button('theme', 'Theme', 'Switch paper and ink'),
    button('export-svg', 'SVG', 'Export the end frame as SVG'),
    button('export-png', 'PNG', 'Export the end frame as PNG'),
    button('copy-link', 'Link', 'Copy a link to this state'),
    `<span class="viewer-status" data-viewer-status aria-live="polite">Step ${String(data.startStep)} of ${String(data.steps)}</span>`,
    '<span class="viewer-lens-slot" data-viewer-lens-count aria-live="polite"></span>',
    '</div>',
    '<div class="viewer-route" data-viewer-route aria-live="polite"></div>',
  ].join('');
}

/** Everything beside the canvas: the passport, the minimap, the export panel and the embedded payload. */
export function viewerSideHtml(data: ViewerData): string {
  const mapRects = data.nodes
    .map(
      (node) =>
        `<rect class="viewer-map-node" data-map-id="${escapeXml(node.id)}" x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="8"><title>${escapeXml(node.label)}</title></rect>`,
    )
    .join('');
  return [
    '<div class="viewer-side">',
    '<aside class="viewer-passport" data-viewer-passport aria-live="polite"><p class="viewer-hint">Click a node to read its passport.</p></aside>',
    '<div class="viewer-map-wrap" data-viewer-map-wrap><div class="viewer-side-title">Map</div>',
    `<svg class="viewer-map" data-viewer-map viewBox="0 0 ${String(data.width)} ${String(data.height)}" role="img" aria-label="Diagram minimap">`,
    `<rect class="viewer-map-view" data-viewer-view x="0" y="0" width="${String(data.width)}" height="${String(data.height)}" rx="6"></rect>`,
    mapRects,
    '</svg></div>',
    '<div class="viewer-export" data-viewer-export hidden>',
    '<div class="viewer-side-title">Export</div>',
    '<textarea data-viewer-export-svg readonly aria-label="Exported SVG"></textarea>',
    '<a class="viewer-download" data-viewer-export-download download="diagram.svg" hidden>Download SVG</a>',
    '<img class="viewer-export-png" data-viewer-export-png alt="Exported PNG preview" hidden>',
    '<input class="viewer-link" data-viewer-link readonly aria-label="Link to this state">',
    '</div>',
    '</div>',
    `<script type="application/json" data-viewer-data>${embedJson(data)}</script>`,
  ].join('');
}

const VIEWER_CSS = [
  '.diagram-viewer{margin:28px 0 0;border:1px solid var(--line);border-radius:12px;padding:16px;background:var(--surface)}',
  '.diagram-viewer figcaption{color:var(--muted);font-size:13px;margin:0 0 10px}',
  '.viewer-controls{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:0 0 10px}',
  '.viewer-controls button,.viewer-controls select{font:inherit;font-size:13px;padding:4px 9px;border-radius:8px;border:1px solid var(--line);background:var(--paper);color:var(--ink);cursor:pointer}',
  '.viewer-controls button:hover,.viewer-controls select:hover{border-color:var(--accent)}',
  '.viewer-controls button:disabled{opacity:.4;cursor:default}',
  '.viewer-controls button[aria-pressed="true"]{border-color:var(--accent);color:var(--accent)}',
  '.viewer-select{display:inline-flex;align-items:center;gap:4px;font-size:12px;color:var(--muted)}',
  '.viewer-status{font-size:12px;color:var(--muted);margin-left:auto}',
  '.viewer-lens-slot{font-size:12px;color:var(--muted)}',
  '.viewer-route button{font:inherit;font-size:12px;padding:2px 8px;border-radius:6px;border:1px solid var(--line);background:var(--surface);color:var(--accent);cursor:pointer}',
  '.viewer-route{min-height:18px;font-size:13px;color:var(--muted);margin:0 0 8px}',
  '.viewer-route:empty{display:none}',
  '.viewer-canvas{overflow:hidden;border:1px solid var(--line);border-radius:10px;background:var(--paper);min-height:220px}',
  '.viewer-stage{transform-origin:0 0;transition:transform 120ms ease}',
  '.viewer-stage svg{display:block;width:100%;height:auto}',
  '.viewer-stage .node{cursor:pointer}',
  '.viewer-stage .is-focus rect{stroke:var(--accent);stroke-width:3}',
  '.viewer-stage .is-path rect{stroke:var(--accent);stroke-width:2.6}',
  '.viewer-stage .edge.is-path path{stroke:var(--accent);stroke-width:2.6}',
  '.diagram-viewer[data-still="true"] *,.diagram-viewer[data-still="true"] *::before{animation:none!important;transition:none!important}',
  '.viewer-side{display:grid;gap:10px;margin-top:10px}',
  '.viewer-side-title{font-size:11px;text-transform:uppercase;letter-spacing:.08em;color:var(--muted);margin:0 0 4px}',
  '.viewer-passport{border:1px solid var(--line);border-radius:10px;padding:10px 12px;font-size:13px;background:var(--paper)}',
  '.viewer-passport h4{margin:0 0 4px;font-size:14px}',
  '.viewer-passport ul{margin:4px 0 0;padding-left:16px}',
  '.viewer-passport code{font-size:12px;color:var(--link)}',
  '.viewer-hint{margin:0;color:var(--muted)}',
  '.viewer-map-wrap{border:1px solid var(--line);border-radius:10px;padding:8px;background:var(--paper)}',
  '.viewer-map-wrap[hidden]{display:none}',
  '.viewer-map{display:block;width:100%;height:auto;max-height:170px}',
  '.viewer-map-node{fill:var(--surface);stroke:var(--muted);stroke-width:4;cursor:pointer}',
  '.viewer-map-node:hover{stroke:var(--accent)}',
  '.viewer-map-view{fill:transparent;stroke:var(--accent);stroke-width:4;pointer-events:none}',
  '.viewer-export{border:1px solid var(--line);border-radius:10px;padding:8px;background:var(--paper)}',
  '.viewer-export[hidden]{display:none}',
  '.viewer-export textarea{width:100%;height:92px;font:12px/1.4 ui-monospace,monospace;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:6px}',
  '.viewer-download{display:inline-block;margin:6px 0 0;font-size:13px;color:var(--link)}',
  '.viewer-export-png{display:block;max-width:100%;margin:8px 0 0;border:1px solid var(--line);border-radius:6px}',
  '.viewer-link{width:100%;margin:8px 0 0;font:12px/1.4 ui-monospace,monospace;background:var(--surface);color:var(--ink);border:1px solid var(--line);border-radius:6px;padding:4px}',
  '@media (prefers-reduced-motion: reduce){.diagram-viewer *,.diagram-viewer *::before{animation:none!important;transition:none!important}}',
  '@media print{.viewer-controls,.viewer-side,.viewer-route{display:none!important}.viewer-stage{transform:none!important}.viewer-stage [data-id]{opacity:1!important}.diagram-viewer{border:0;padding:0}}',
].join('\n');

/** The viewer stylesheet; printed once per page that hosts a viewer. */
export function viewerStylesheet(): string {
  return VIEWER_CSS;
}

/**
 * The inline script that turns a rendered viewer fragment into working controls. One IIFE, no external request, no
 * evaluation, no timer left running at rest: a reader can step, replay, pause, trace, open a passport, find a path,
 * filter by kind, zoom, fit, go fullscreen, switch theme, export SVG or PNG, and share the state in the address bar.
 */
export function viewerScript(): string {
  return VIEWER_JS;
}

const VIEWER_JS = `(function(){
'use strict';
var root=document.querySelector('[data-viewer]');
if(!root){return;}
var dataEl=root.querySelector('[data-viewer-data]');
var data=dataEl?JSON.parse(dataEl.textContent||'{}'):{};
var svg=root.querySelector('.viewer-stage svg');
var stage=root.querySelector('.viewer-stage');
var canvas=root.querySelector('.viewer-canvas');
var items=Array.prototype.slice.call(svg.querySelectorAll('[data-id]'));
var nodeEls=items.filter(function(el){return el.classList.contains('node');});
var edgeEls=items.filter(function(el){return el.classList.contains('edge');});
var statusEl=root.querySelector('[data-viewer-status]');
var lensEl=root.querySelector('[data-viewer-lens]');
var routeEl=root.querySelector('[data-viewer-route]');
var passportEl=root.querySelector('[data-viewer-passport]');
var mapWrap=root.querySelector('[data-viewer-map-wrap]');
var mapView=root.querySelector('[data-viewer-view]');
var exportBox=root.querySelector('[data-viewer-export]');
var exportText=root.querySelector('[data-viewer-export-svg]');
var exportLink=root.querySelector('[data-viewer-export-download]');
var exportImg=root.querySelector('[data-viewer-export-png]');
var linkEl=root.querySelector('[data-viewer-link]');
function esc(value){return String(value).replace(/[&<>"']/g,function(ch){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch];});}
var nodesById={};var edgesById={};
(data.nodes||[]).forEach(function(n){nodesById[n.id]=n;});
(data.edges||[]).forEach(function(e){edgesById[e.id]=e;});
var kinds=(data.nodes||[]).map(function(n){return n.kind;}).filter(function(k,i,a){return a.indexOf(k)===i;});
var steps=Math.max(1,data.steps||1);
var state={step:Math.min(Math.max(1,data.startStep||1),steps),theme:data.theme||'paper',still:false,lens:'all',focus:'',path:[],playing:false,pathMode:false,pathFrom:null,zoom:1,tx:0,ty:0};
var timer=null;var walkTimer=null;var writing=false;
function elementStep(id){var v=(data.elementStep||{})[id];return typeof v==='number'?v:1;}
function elBy(id,list){for(var i=0;i<list.length;i++){if(list[i].getAttribute('data-id')===id)return list[i];}return null;}
function setOpacity(el,visible){el.style.opacity=visible?'1':'0';}
function visibleNodes(){
  var out={};
  (data.nodes||[]).forEach(function(n){
    var first=elementStep(n.id);
    out[n.id]=first<=state.step&&(state.lens==='all'||n.kind===state.lens);
  });
  return out;
}
function apply(){
  var nodesOk=visibleNodes();
  nodeEls.forEach(function(el){
    var id=el.getAttribute('data-id')||'';
    var first=elementStep(id);
    el.style.setProperty('--step',String(first));
    el.setAttribute('data-step',String(first));
    el.classList.toggle('is-focus',id===state.focus);
    el.classList.toggle('is-path',state.path.indexOf(id)>=0);
    setOpacity(el,nodesOk[id]===true);
  });
  edgeEls.forEach(function(el){
    var id=el.getAttribute('data-id')||'';
    var edge=edgesById[id]||{from:el.getAttribute('data-from')||'',to:el.getAttribute('data-to')||''};
    var first=elementStep(id);
    el.style.setProperty('--step',String(first));
    el.setAttribute('data-step',String(first));
    var onPath=state.path.indexOf(edge.from)>=0&&state.path.indexOf(edge.to)>=0&&Math.abs(state.path.indexOf(edge.from)-state.path.indexOf(edge.to))===1;
    el.classList.toggle('is-path',onPath);
    setOpacity(el,first<=state.step&&nodesOk[edge.from]===true&&nodesOk[edge.to]===true);
  });
  root.setAttribute('data-step',String(state.step));
  root.setAttribute('data-theme',state.theme);
  root.setAttribute('data-still',state.still?'true':'false');
  root.setAttribute('data-lens',state.lens);
  root.setAttribute('data-zoom',String(state.zoom));
  root.setAttribute('data-focus',state.focus);
  root.setAttribute('data-path',state.path.join(','));
  root.setAttribute('data-mode',state.pathMode?'path':'step');
  if(statusEl){statusEl.textContent='Step '+state.step+' of '+steps;}
  syncControls(nodesOk);
  applyView();
  syncHash();
}
function syncControls(nodesOk){
  var shown=0;var total=(data.nodes||[]).length;
  (data.nodes||[]).forEach(function(n){if(nodesOk[n.id])shown++;});
  var counter=root.querySelector('[data-viewer-lens-count]');
  if(counter){counter.textContent=shown+' of '+total+' nodes';}
  var buttons=root.querySelectorAll('[data-viewer-action]');
  for(var i=0;i<buttons.length;i++){
    var action=buttons[i].getAttribute('data-viewer-action');
    if(action==='prev'){buttons[i].disabled=state.step<=1;}
    if(action==='next'){buttons[i].disabled=state.step>=steps;}
    if(action==='play'){buttons[i].setAttribute('aria-pressed',state.playing?'true':'false');buttons[i].textContent=state.playing?'Pause':'Play';}
    if(action==='still'){buttons[i].setAttribute('aria-pressed',state.still?'true':'false');}
    if(action==='path'){buttons[i].setAttribute('aria-pressed',state.pathMode?'true':'false');}
  }
  if(lensEl&&lensEl.value!==state.lens){lensEl.value=state.lens;}
}
function applyView(){
  if(!stage){return;}
  stage.style.transform='translate('+state.tx+'px,'+state.ty+'px) scale('+state.zoom+')';
  if(mapView&&canvas){
    var vw=data.width||1;var vh=data.height||1;
    var cw=canvas.clientWidth||vw;var ch=canvas.clientHeight||vh;
    var scale=vw/cw;
    var left=(-state.tx)*scale/state.zoom;var top=(-state.ty)*scale/state.zoom;
    var w=cw*scale/state.zoom;var h=ch*scale/state.zoom;
    left=Math.max(0,Math.min(left,vw-1));top=Math.max(0,Math.min(top,vh-1));
    mapView.setAttribute('x',String(Math.round(left)));mapView.setAttribute('y',String(Math.round(top)));
    mapView.setAttribute('width',String(Math.round(Math.max(1,Math.min(w,vw-left)))));mapView.setAttribute('height',String(Math.round(Math.max(1,Math.min(h,vh-top)))));
  }
}
function setStep(next,measure){
  var clamped=Math.min(Math.max(1,next),steps);
  if(typeof performance==='undefined'||!measure){state.step=clamped;apply();return;}
  var start=performance.now();state.step=clamped;apply();
  root.setAttribute('data-last-step-ms',String(Math.round(performance.now()-start)));
}
function stopTimer(){if(timer!==null){clearInterval(timer);timer=null;}state.playing=false;}
function togglePlay(){
  if(state.playing){stopTimer();apply();return;}
  var reduce=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(reduce){setStep(steps,false);state.playing=false;apply();return;}
  if(state.step>=steps){state.step=1;}
  state.still=false;
  state.playing=true;var shown=state.step;apply();
  timer=setInterval(function(){
    if(shown>=steps){stopTimer();apply();return;}
    shown+=1;setStep(shown,true);
    if(shown>=steps){stopTimer();apply();}
  },2500);
  apply();
}
function replay(){
  stopTimer();
  var reduce=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  setStep(reduce?steps:1,false);
  if(reduce){return;}
  items.forEach(function(el){el.style.animation='none';void el.offsetWidth;el.style.animation='';});
}
function setStill(on){
  state.still=on;
  if(on){setStep(steps,false);if(svg&&svg.getAnimations){svg.getAnimations({subtree:true}).forEach(function(a){a.cancel();});}}
  apply();
}
function hover(id,on){
  if(!on){apply();return;}
  var lit={};lit[id]=true;
  (data.edges||[]).forEach(function(e){if(e.from===id||e.to===id){lit[e.from]=true;lit[e.to]=true;}});
  nodeEls.forEach(function(el){var nid=el.getAttribute('data-id')||'';el.style.opacity=lit[nid]?'1':'0.18';});
  edgeEls.forEach(function(el){
    var edge=edgesById[el.getAttribute('data-id')||'']||{from:el.getAttribute('data-from')||'',to:el.getAttribute('data-to')||''};
    el.style.opacity=(edge.from===id||edge.to===id)?'1':'0.18';
  });
}
function neighbours(nodeId){
  var list=[];
  (data.edges||[]).forEach(function(e){if(e.from===nodeId&&nodesById[e.to])list.push(e.to);});
  return list;
}
function shortestPath(from,to){
  if(from===to){return [from];}
  var queue=[[from]];var seen={};seen[from]=true;
  while(queue.length){
    var path=queue.shift();
    var tail=path[path.length-1];
    var next=neighbours(tail);
    for(var i=0;i<next.length;i++){
      var id=next[i];
      if(seen[id]){continue;}
      var grown=path.concat([id]);
      if(id===to){return grown;}
      seen[id]=true;queue.push(grown);
    }
  }
  return null;
}
function walkRoute(){
  stopWalk();
  if(state.path.length===0){return;}
  var index=0;
  function visit(){
    state.focus=state.path[index]||'';
    renderPassport(state.focus);
    focusOn(state.focus);
    apply();
    if(index>=state.path.length-1){stopWalk();return;}
    index+=1;walkTimer=setTimeout(visit,700);
  }
  visit();
}
function stopWalk(){if(walkTimer!==null){clearTimeout(walkTimer);walkTimer=null;}}
function focusOn(id){
  var node=nodesById[id];var svgRect=svg.getBoundingClientRect();
  var canvasRect=canvas.getBoundingClientRect();
  var scale=svgRect.width/(data.width||1);
  var cx=(node.x+node.width/2)*scale;var cy=(node.y+node.height/2)*scale;
  state.zoom=1.6;
  state.tx=Math.round(canvasRect.width/2-cx*state.zoom);
  state.ty=Math.round(canvasRect.height/2-cy*state.zoom);
}
function renderRoute(text,withPlay){
  if(!routeEl){return;}
  if(!text){routeEl.textContent='';return;}
  routeEl.textContent=text;
  if(withPlay){
    var play=document.createElement('button');
    play.type='button';play.setAttribute('data-viewer-action','walk');play.textContent='▶ Play';
    play.addEventListener('click',walkRoute);
    routeEl.appendChild(document.createTextNode(' '));routeEl.appendChild(play);
  }
}
function clearPath(){
  stopWalk();state.path=[];state.pathFrom=null;renderRoute('',false);apply();
}
function handlePathNode(id){
  if(state.pathFrom===null){state.pathFrom=id;renderRoute('Start '+((nodesById[id]||{}).label||id)+' — pick the end node',false);apply();return;}
  var route=shortestPath(state.pathFrom,id);
  state.pathMode=false;state.pathFrom=null;
  if(route===null){state.path=[];renderRoute('No path between those nodes',false);apply();return;}
  state.path=route;
  var labels=route.map(function(nodeId){return (nodesById[nodeId]||{}).label||nodeId;});
  renderRoute('Route: '+labels.join(' → ')+' ('+route.length+' stops)',true);
  apply();
}
function renderPassport(id){
  if(!passportEl){return;}
  var node=nodesById[id];
  if(!node){passportEl.innerHTML='<p class="viewer-hint">Click a node to read its passport.</p>';return;}
  var evidence=(node.evidence||[]).map(function(e){return '<li><code>'+esc(e.filePath+':'+e.line)+'</code></li>';}).join('');
  var incoming=(data.edges||[]).filter(function(e){return e.to===id;}).map(function(e){return '<li>from '+esc((nodesById[e.from]||{}).label||e.from)+' · '+esc(e.label)+'</li>';}).join('');
  var outgoing=(data.edges||[]).filter(function(e){return e.from===id;}).map(function(e){return '<li>to '+esc((nodesById[e.to]||{}).label||e.to)+' · '+esc(e.label)+'</li>';}).join('');
  passportEl.innerHTML='<h4>'+esc(node.label)+'</h4><p class="viewer-hint">'+esc(node.kind)+'</p>'+
    (evidence?'<div class="viewer-side-title">Evidence</div><ul>'+evidence+'</ul>':'')+
    (incoming?'<div class="viewer-side-title">Incoming</div><ul>'+incoming+'</ul>':'')+
    (outgoing?'<div class="viewer-side-title">Outgoing</div><ul>'+outgoing+'</ul>':'');
}
function setFocus(id,center){
  state.focus=id;renderPassport(id);
  if(center){focusOn(id);}
  apply();
}
function exportSvg(){
  var clone=svg.cloneNode(true);
  var all=clone.querySelectorAll('[data-id]');
  for(var i=0;i<all.length;i++){all[i].style.opacity='1';}
  clone.setAttribute('data-theme',state.theme);
  var ns='http://www.w3.org/2000/svg';
  var meta=document.createElementNS(ns,'metadata');
  meta.setAttribute('data-viewer','citations');
  var cites=document.createElementNS(ns,'citations');
  (data.nodes||[]).forEach(function(node){
    (node.evidence||[]).forEach(function(entry){
      var c=document.createElementNS(ns,'citation');
      c.setAttribute('file',entry.filePath);c.setAttribute('line',String(entry.line));
      cites.appendChild(c);
    });
  });
  meta.appendChild(cites);clone.appendChild(meta);
  return new XMLSerializer().serializeToString(clone);
}
function showExport(serialized){
  if(!exportBox){return;}
  exportBox.hidden=false;
  if(exportText){exportText.value=serialized;}
  if(exportLink){
    exportLink.hidden=false;
    exportLink.setAttribute('href','data:image/svg+xml;charset=utf-8,'+encodeURIComponent(serialized));
  }
  if(exportImg){exportImg.hidden=true;exportImg.removeAttribute('src');}
}
function exportPng(serialized){
  showExport(serialized);
  if(!exportImg||typeof Image==='undefined'){return;}
  var width=Math.max(1,Number(svg.getAttribute('width'))||600);
  var height=Math.max(1,Number(svg.getAttribute('height'))||240);
  var image=new Image();
  image.onload=function(){
    var c=document.createElement('canvas');c.width=width*2;c.height=height*2;
    var ctx=c.getContext('2d');
    if(!ctx){return;}
    ctx.scale(2,2);ctx.drawImage(image,0,0,width,height);
    exportImg.src=c.toDataURL('image/png');exportImg.hidden=false;
    root.setAttribute('data-export-png','ready');
  };
  image.onerror=function(){root.setAttribute('data-export-png','failed');};
  image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(serialized);
}
function hashParams(){
  var parts=[];
  if(state.step!==1){parts.push('step='+state.step);}
  if(state.focus){parts.push('focus='+encodeURIComponent(state.focus));}
  if(state.path.length){parts.push('path='+state.path.map(encodeURIComponent).join(','));}
  if(state.lens!=='all'){parts.push('lens='+encodeURIComponent(state.lens));}
  if(state.theme!==(data.theme||'paper')){parts.push('theme='+state.theme);}
  if(state.still){parts.push('still=1');}
  var raw=(location.hash||'').replace(/^#/,'');
  if(raw){
    raw.split('&').forEach(function(pair){
      var at=pair.indexOf('=');
      var key=at<0?decodeURIComponent(pair):decodeURIComponent(pair.slice(0,at));
      if(key&&['step','focus','path','lens','theme','still'].indexOf(key)<0){parts.push(pair);}
    });
  }
  return parts.join('&');
}
function syncHash(){
  var hash=hashParams();
  if((location.hash||'').replace(/^#/,'')===hash){return;}
  if(!hash&&!(location.hash||'')){return;}
  writing=true;
  try{history.replaceState(null,'',hash?'#'+hash:location.pathname+location.search);}
  catch(err){location.hash=hash;}
  writing=false;
}
function applyTheme(theme){
  if(theme!=='paper'&&theme!=='ink'){return;}
  state.theme=theme;
  var tokens=(data.themes||{})[theme]||{};
  Object.keys(tokens).forEach(function(key){
    svg.style.setProperty('--'+key,tokens[key]);
    document.documentElement.style.setProperty('--'+key,tokens[key]);
  });
  if(svg.setAttribute){svg.setAttribute('data-theme',theme);}
  apply();
}
function readHash(){
  var raw=(location.hash||'').replace(/^#/,'');
  if(!raw){return false;}
  var params={};
  raw.split('&').forEach(function(pair){var at=pair.indexOf('=');if(at<0){return;}params[decodeURIComponent(pair.slice(0,at))]=decodeURIComponent(pair.slice(at+1));});
  var touched=false;
  if(params.step!==undefined){var parsed=Number(params.step);if(Number.isInteger(parsed)&&parsed>=1&&parsed<=steps){state.step=parsed;touched=true;}}
  if(params.theme!==undefined&&(params.theme==='paper'||params.theme==='ink')){state.theme=params.theme;touched=true;}
  if(params.lens!==undefined&&(params.lens==='all'||kinds.indexOf(params.lens)>=0)){state.lens=params.lens;touched=true;}
  if(params.still!==undefined){state.still=params.still==='1'||params.still==='true';touched=true;}
  if(state.still&&params.step===undefined){state.step=steps;}
  if(params.focus!==undefined&&nodesById[params.focus]){state.focus=params.focus;renderPassport(state.focus);touched=true;}
  if(params.path!==undefined){
    var path=params.path.split(',').filter(function(id){return Boolean(nodesById[id]);});
    if(path.length>0){
      state.path=path;touched=true;
      var labels=path.map(function(nodeId){return (nodesById[nodeId]||{}).label||nodeId;});
      renderRoute('Route: '+labels.join(' \u2192 ')+' ('+path.length+' stops)',true);
    }
  }
  return touched;
}
function zoomBy(factor){state.zoom=Math.min(2.5,Math.max(0.75,Math.round(state.zoom*factor*100)/100));apply();}
function fit(){state.zoom=1;state.tx=0;state.ty=0;apply();}
function toggleFullscreen(){
  if(document.fullscreenElement){document.exitFullscreen&&document.exitFullscreen();return;}
  if(root.requestFullscreen){root.requestFullscreen().catch(function(){root.setAttribute('data-fullscreen','unavailable');});}
  else{root.setAttribute('data-fullscreen','unavailable');}
}
function cycleLens(){
  var options=['all'].concat(kinds);
  var index=options.indexOf(state.lens);
  state.lens=options[(index+1)%options.length];
  apply();
}
function copyLink(){
  var base=location.href.split('#')[0];
  var hash=hashParams();
  var url=base+(hash?'#'+hash:'');
  if(linkEl){linkEl.value=url;}
  if(exportBox){exportBox.hidden=false;}
  if(navigator.clipboard&&navigator.clipboard.writeText){navigator.clipboard.writeText(url).catch(function(){});}
}
function act(action){
  if(action==='prev'){stopTimer();setStep(state.step-1,true);return;}
  if(action==='next'){stopTimer();setStep(state.step+1,true);return;}
  if(action==='play'){togglePlay();return;}
  if(action==='replay'){replay();return;}
  if(action==='still'){setStill(!state.still);return;}
  if(action==='path'){state.pathMode=!state.pathMode;state.pathFrom=null;renderRoute(state.pathMode?'Pick a start node, then an end node':'',false);apply();return;}
  if(action==='zoom-in'){zoomBy(1.25);return;}
  if(action==='zoom-out'){zoomBy(0.8);return;}
  if(action==='fit'){fit();return;}
  if(action==='fullscreen'){toggleFullscreen();return;}
  if(action==='theme'){applyTheme(state.theme==='paper'?'ink':'paper');return;}
  if(action==='export-svg'){showExport(exportSvg());return;}
  if(action==='export-png'){exportPng(exportSvg());return;}
  if(action==='copy-link'){copyLink();return;}
  if(action==='walk'){walkRoute();}
}
root.addEventListener('click',function(event){
  var target=event.target;
  if(!target||!target.closest){return;}
  var button=target.closest('[data-viewer-action]');
  if(button){act(button.getAttribute('data-viewer-action'));return;}
  var mapNode=target.closest('[data-map-id]');
  if(mapNode){setFocus(mapNode.getAttribute('data-map-id'),true);return;}
  var nodeEl=target.closest('.node');
  if(nodeEl){
    var id=nodeEl.getAttribute('data-id')||'';
    if(state.pathMode){handlePathNode(id);}
    else{setFocus(id,false);}
  }
});
nodeEls.forEach(function(el){
  el.addEventListener('mouseenter',function(){hover(el.getAttribute('data-id')||'',true);});
  el.addEventListener('mouseleave',function(){hover('',false);});
});
if(lensEl){lensEl.addEventListener('change',function(){var value=lensEl.value;if(value==='all'||kinds.indexOf(value)>=0){state.lens=value;apply();}else{lensEl.value=state.lens;}});}
document.addEventListener('keydown',function(event){
  var tag=(event.target&&event.target.tagName)||'';
  if(tag==='INPUT'||tag==='TEXTAREA'||tag==='SELECT'||(event.target&&event.target.isContentEditable)){return;}
  var pan=document.querySelector('[data-panorama]');
  if(pan&&event.target&&pan.contains(event.target)){return;}
  var key=event.key;
  if(key==='ArrowLeft'){event.preventDefault();act('prev');}
  else if(key==='ArrowRight'){event.preventDefault();act('next');}
  else if(key==='r'||key==='R'){act('replay');}
  else if(key===' '){event.preventDefault();act('play');}
  else if(key==='s'||key==='S'){act('still');}
  else if(key==='p'||key==='P'){act('path');}
  else if(key==='l'||key==='L'){cycleLens();}
  else if(key==='m'||key==='M'){if(mapWrap){mapWrap.hidden=!mapWrap.hidden;}}
  else if(key==='+'||key==='='){act('zoom-in');}
  else if(key==='-'){act('zoom-out');}
  else if(key==='0'){act('fit');}
  else if(key==='f'||key==='F'){act('fullscreen');}
  else if(key==='t'||key==='T'){act('theme');}
  else if(key==='e'||key==='E'){act('export-svg');}
  else if(key==='Escape'){state.pathMode=false;state.pathFrom=null;renderRoute('',false);apply();}
});
window.addEventListener('hashchange',function(){if(writing){return;}if(readHash()){applyTheme(state.theme);apply();}});
var initial=readHash();
applyTheme(state.theme);
if(!state.focus){renderPassport('');}else{renderPassport(state.focus);}
if(data.motion==='none'){svg.setAttribute('data-motion','none');}
var reduced=window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches;
if(reduced&&!initial){state.step=steps;state.still=true;}
apply();
})();`;

/**
 * Render the interactive viewer for a diagram: the toolbar, the canvas with the one rendered SVG, the passport,
 * the minimap, the export panel and the embedded data payload. The stylesheet and the script are returned
 * separately so a page inlines each once no matter how many viewers it hosts.
 */
export function renderDiagramViewer(
  spec: DiagramSpec,
  layout: LayoutResult,
  options: ViewerOptions = {},
): {
  readonly html: string;
  readonly css: string;
  readonly script: string;
  readonly data: ViewerData;
} {
  const data = viewerData(spec, layout, options);
  const svg = renderDiagramSvg(spec, layout, { theme: data.theme });
  const caption =
    options.caption ??
    `${String(data.nodes.length)} nodes and ${String(data.edges.length)} edges · ${String(data.steps)} steps · click a node for its passport`;
  const html = [
    `<figure class="diagram-viewer" data-viewer data-steps="${String(data.steps)}" data-step="${String(data.startStep)}" data-theme="${data.theme}" data-motion="${spec.motion}" data-still="false" data-lens="all" data-zoom="1" data-focus="" data-path="" data-mode="step">`,
    `<figcaption>${escapeXml(caption)}</figcaption>`,
    viewerControlsHtml(data),
    `<div class="viewer-canvas"><div class="viewer-stage">${svg}</div></div>`,
    viewerSideHtml(data),
    '</figure>',
  ].join('');
  return { html, css: VIEWER_CSS, script: VIEWER_JS, data };
}

/** The keys a reader can press, as one line: shown in the report footer and asserted by the gate. */
export const VIEWER_KEY_HELP =
  'Keys: → next · ← previous · Space play/pause · R replay · S still · P path · L lens · M map · +/−/0 zoom · F fullscreen · T theme · E export';
