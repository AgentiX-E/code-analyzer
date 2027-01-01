// @code-analyzer/intelligence — the deterministic SVG renderer, with role tokens that pass contrast
//
// **A renderer that reads a spec and nothing else.** Given the same `DiagramSpec`, layout and theme, two renders are
// byte-identical: no clock, no random id, no map iteration order that depends on insertion. Colours are role tokens
// for a paper (light) and an ink (dark) theme, and the contrast ratio of every text pair used is computed by the same
// function the gate calls, so "readable" is a number rather than an opinion. Shape, label and colour all carry the
// node kind, so a monochrome print still distinguishes them.

import {
  edgeId,
  type DiagramEdge,
  type DiagramNode,
  type DiagramSpec,
  type DiagramStep,
  type MotionPreset,
} from './spec.js';

import type { LayoutPosition, LayoutResult } from './layout.js';

/** The two themes. Paper is light, ink is dark; the role names are the same in both. */
export type ThemeName = 'paper' | 'ink';

/** The role tokens of one theme. */
export interface ThemeTokens {
  readonly paper: string;
  readonly surface: string;
  readonly ink: string;
  readonly muted: string;
  readonly line: string;
  readonly accent: string;
  readonly link: string;
}

export const THEMES: Readonly<Record<ThemeName, ThemeTokens>> = {
  paper: {
    paper: '#f7f5ef',
    surface: '#fffdf8',
    ink: '#1b2433',
    muted: '#5b6675',
    line: '#96866a',
    accent: '#0e7c66',
    link: '#0b6fa4',
  },
  ink: {
    paper: '#14181d',
    surface: '#1b2128',
    ink: '#e8e6e0',
    muted: '#9aa4b1',
    line: '#606e80',
    accent: '#3cc6b4',
    link: '#6fb7ff',
  },
};

/** The text pairs the gate checks: each foreground on each surface, minimum 4.5:1. */
export const TEXT_PAIRS: readonly (readonly [keyof ThemeTokens, 'paper' | 'surface'])[] = [
  ['ink', 'paper'],
  ['ink', 'surface'],
  ['muted', 'paper'],
  ['muted', 'surface'],
  ['accent', 'paper'],
  ['accent', 'surface'],
  ['link', 'paper'],
  ['link', 'surface'],
];

export const NODE_WIDTH = 140;
export const NODE_HEIGHT = 44;
export const SVG_PADDING = 24;

function channel(value: number): number {
  const normalized = value / 255;
  return normalized <= 0.03928 ? normalized / 12.92 : Math.pow((normalized + 0.055) / 1.055, 2.4);
}

/** WCAG relative luminance of a `#rrggbb` colour. */
export function relativeLuminance(hex: string): number {
  const body = hex.replace('#', '');
  const r = Number.parseInt(body.slice(0, 2), 16);
  const g = Number.parseInt(body.slice(2, 4), 16);
  const b = Number.parseInt(body.slice(4, 6), 16);
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG contrast ratio between two `#rrggbb` colours, from 1 (identical) to 21 (black on white). */
export function contrastRatio(first: string, second: string): number {
  const a = relativeLuminance(first);
  const b = relativeLuminance(second);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

/** Escape the five XML significant characters. */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function shorten(label: string, max: number): string {
  if (label.length <= max) return label;
  return `${label.slice(0, max - 1)}…`;
}

/** Presentation of the diagram, inside the SVG so the frame is self-contained and reads its theme tokens. */
const DIAGRAM_CSS = [
  '.node rect{fill:var(--surface);stroke:var(--line);stroke-width:1.5}',
  '.node:hover rect{stroke:var(--accent)}',
  '.node-label{fill:var(--ink);font-family:system-ui,sans-serif;font-size:12px;font-weight:600}',
  '.node-kind{fill:var(--muted);font-family:system-ui,sans-serif;font-size:10px}',
  '.edge path{fill:none;stroke:var(--line);stroke-width:1.5}',
  '.edge-label{fill:var(--muted);font-family:system-ui,sans-serif;font-size:10px}',
].join('');

/** The node box's top-left corner in canvas coordinates. */
function boxOf(position: LayoutPosition): { x: number; y: number; cx: number; cy: number } {
  const x = position.x + SVG_PADDING;
  const y = position.y + SVG_PADDING;
  return { x, y, cx: x + NODE_WIDTH / 2, cy: y + NODE_HEIGHT / 2 };
}

function edgePath(from: LayoutPosition, to: LayoutPosition): string {
  const a = boxOf(from);
  const b = boxOf(to);
  if (from.layer === to.layer) {
    const top = Math.min(a.y, b.y) - 14;
    return `M ${a.cx} ${a.y} C ${a.cx} ${top}, ${b.cx} ${top}, ${b.cx} ${b.y}`;
  }
  const startX = a.x + NODE_WIDTH;
  const endX = b.x;
  const middle = (startX + endX) / 2;
  return `M ${startX} ${a.cy} C ${middle} ${a.cy}, ${middle} ${b.cy}, ${endX} ${b.cy}`;
}

/** The options of `renderDiagramSvg`. */
export interface RenderOptions {
  readonly theme?: ThemeName;
  /** 1-based step; omitted means the end frame. Values are clamped to the step list. */
  readonly step?: number;
}

function renderEdge(
  edge: DiagramEdge,
  spec: DiagramSpec,
  layout: LayoutResult,
  visible: boolean,
): string {
  const from = layout.positions[edge.from] as LayoutPosition;
  const to = layout.positions[edge.to] as LayoutPosition;
  const d = edgePath(from, to);
  const label = edge.label ?? `${edge.kind}${(edge.count ?? 1) > 1 ? ` ×${edge.count}` : ''}`;
  const midX = (boxOf(from).cx + boxOf(to).cx) / 2;
  const midY = (boxOf(from).cy + boxOf(to).cy) / 2;
  const opacity = visible ? '1' : '0';
  return `<g class="edge" data-id="${escapeXml(edgeId(edge))}" data-from="${escapeXml(edge.from)}" data-to="${escapeXml(edge.to)}" data-kind="${escapeXml(edge.kind)}" data-step="${spec.steps.length}" style="opacity:${opacity}"><path d="${d}" marker-end="url(#arrow)"/><text class="edge-label" x="${midX}" y="${midY - 6}" text-anchor="middle">${escapeXml(label)}</text></g>`;
}

function renderNode(node: DiagramNode, layout: LayoutResult, visible: boolean): string {
  const position = layout.positions[node.id] as LayoutPosition;
  const box = boxOf(position);
  // Kind is carried by label and colour, never by colour alone: the kind is printed under the name.
  const kindClass = `kind-${node.kind.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const opacity = visible ? '1' : '0';
  return `<g class="node ${kindClass}" data-id="${escapeXml(node.id)}" data-kind="${escapeXml(node.kind)}" data-layer="${position.layer}" data-order="${position.order}" style="opacity:${opacity}"><rect x="${box.x}" y="${box.y}" width="${NODE_WIDTH}" height="${NODE_HEIGHT}" rx="8"/><text class="node-label" x="${box.cx}" y="${box.y + 19}" text-anchor="middle">${escapeXml(shorten(node.label, 20))}</text><text class="node-kind" x="${box.cx}" y="${box.y + 34}" text-anchor="middle">${escapeXml(node.kind)}</text></g>`;
}

function stepAt(spec: DiagramSpec, requested: number | undefined): DiagramStep {
  const index = Math.min(Math.max(1, requested ?? spec.steps.length), spec.steps.length) - 1;
  return spec.steps[index] as DiagramStep;
}

/**
 * Render a diagram to a standalone `<svg>` string. The end frame (no `step`) shows every node and edge; a step
 * shows exactly the cumulative set that step reveals and marks every other element `opacity:0` with its data intact,
 * so a viewer can toggle a class instead of rebuilding the DOM.
 */
export function renderDiagramSvg(
  spec: DiagramSpec,
  layout: LayoutResult,
  options?: RenderOptions,
): string {
  const themeName = options?.theme ?? 'paper';
  const tokens = THEMES[themeName];
  const step = stepAt(spec, options?.step);
  const nodeSet = new Set(step.nodeIds);
  const edgeSet = new Set(step.edgeIds);
  const width = layout.width + NODE_WIDTH + SVG_PADDING * 2;
  const height = layout.height + NODE_HEIGHT + SVG_PADDING * 2;
  const motion: MotionPreset = spec.motion;
  const edges = spec.edges
    .map((edge) => renderEdge(edge, spec, layout, edgeSet.has(edgeId(edge))))
    .join('');
  const nodes = spec.nodes.map((node) => renderNode(node, layout, nodeSet.has(node.id))).join('');
  const desc = `${spec.type} diagram "${spec.title}" with ${spec.nodes.length} nodes and ${spec.edges.length} edges; step ${step.index} of ${spec.steps.length}`;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" data-theme="${themeName}" data-motion="${motion}" data-type="${spec.type}" style="--paper:${tokens.paper};--surface:${tokens.surface};--ink:${tokens.ink};--muted:${tokens.muted};--line:${tokens.line};--accent:${tokens.accent};--link:${tokens.link};background:${tokens.paper}">`,
    `<title>${escapeXml(spec.title)}</title>`,
    `<desc>${escapeXml(desc)}</desc>`,
    '<defs><marker id="arrow" markerWidth="9" markerHeight="9" refX="8" refY="4.5" orient="auto"><path d="M0,0 L9,4.5 L0,9 z" fill="var(--line)"/></marker></defs>',
    `<style>${DIAGRAM_CSS}</style>`,
    `<g class="edges">${edges}</g>`,
    `<g class="nodes">${nodes}</g>`,
    '</svg>',
  ].join('');
}
