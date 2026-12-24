// @code-analyzer/intelligence — workspace scanning for Spring/JVM microservice recovery (R-333)
//
// **Why a second scanner next to `service-graph-recovery.ts`.** That module reads deployment manifests and literal
// URLs: it recovers a graph when services are wired by compose environment variables, and it sees almost nothing of a
// Spring Boot checkout whose wiring lives in `application.yml`, Eureka/Config clients, Feign interfaces, gateway
// routes and `@RequestMapping` annotations. This file is the source layer of the Spring/JVM recovery: a deterministic
// workspace inventory, a YAML-subset flattener, a properties parser, a Java annotation/route scanner and the
// component-alias protocol that turns module directories, build artifacts, application names and compose services
// into one canonical node name per component.
//
// **No model, no network, no execution.** Every fact is read from files; every order is sorted; the same tree gives
// the same model byte for byte.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { basename, join, posix, relative } from 'node:path';

/** Normalize a raw service/component reference into the canonical snake_case node spelling. */
export function normalizeComponentName(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** A parsed config value with the file and 1-based line that carried it. */
export interface PropertyValue {
  readonly value: string;
  readonly path: string;
  readonly line: number;
}

/** One source file read into memory. */
export interface WorkspaceFile {
  /** Workspace-relative path using `/`. */
  readonly path: string;
  readonly text: string;
  readonly lines: readonly string[];
}

/** Parsed view of one compose service. */
export interface ComposeService {
  readonly key: string;
  readonly composePath: string;
  readonly buildContext: string | null;
  readonly image: string | null;
  readonly containerName: string | null;
  readonly environment: ReadonlyMap<string, string>;
  readonly ports: readonly string[];
  readonly links: readonly string[];
  readonly logging: ReadonlyMap<string, string>;
}

/** One annotation occurrence in a Java/Kotlin source file. */
export interface AnnotationHit {
  readonly name: string;
  readonly rawArgs: string;
  readonly line: number;
  /** Brace depth at the annotation: 0 is class level, ≥1 is inside the class body. */
  readonly depth: number;
  readonly index: number;
}

/** One route declared on a class or method, before it is attributed to a component. */
export interface RouteCandidate {
  readonly kind: 'controller' | 'repository' | 'feign-target';
  /** The service directory that owns the file, workspace-relative. */
  readonly moduleDir: string;
  readonly path: string;
  readonly file: string;
  readonly line: number;
  readonly probe: string;
  /** For Feign interfaces: the raw target named by the annotation, when present. */
  readonly feignTarget: string | null;
  /** For Feign interfaces: the raw URL named by the annotation, when present. */
  readonly feignUrl: string | null;
}

/** One Feign client declaration with its target and declared routes. */
export interface FeignDeclaration {
  readonly moduleDir: string;
  readonly targetName: string | null;
  readonly targetUrl: string | null;
  readonly file: string;
  readonly line: number;
}

const SKIP_DIRECTORIES = new Set([
  '.git',
  '.github',
  'node_modules',
  'target',
  'dist',
  'coverage',
  '.mvn',
  '.gradle',
  '.idea',
  '.settings',
  '.cache',
  '__pycache__',
]);

const TEXT_EXTENSIONS = new Set([
  '.java',
  '.kt',
  '.kts',
  '.groovy',
  '.scala',
  '.properties',
  '.yml',
  '.yaml',
  '.xml',
  '.json',
  '.conf',
  '.gradle',
  '.toml',
  '.ini',
  '.cfg',
  '.sql',
  '.sh',
  '.txt',
  '.html',
  '.htm',
]);

const TEXT_BASENAMES = new Set([
  'dockerfile',
  'pom.xml',
  'build.gradle',
  'settings.gradle',
  'makefile',
]);

function isTextCandidate(name: string): boolean {
  const lower = name.toLowerCase();
  if (TEXT_BASENAMES.has(lower)) return true;
  const dot = lower.lastIndexOf('.');
  if (dot === -1) return false;
  return TEXT_EXTENSIONS.has(lower.slice(dot));
}

/** **Walk a workspace tree** skipping VCS/build/vendor directories and returning workspace-relative paths, sorted. */
export function listWorkspaceFiles(root: string): string[] {
  const out: string[] = [];
  const visit = (absolute: string, prefix: string): void => {
    let entries;
    try {
      entries = readdirSync(absolute, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries.sort((left, right) => left.name.localeCompare(right.name))) {
      const childPrefix = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      const childAbsolute = join(absolute, entry.name);
      if (entry.isDirectory()) {
        if (SKIP_DIRECTORIES.has(entry.name)) continue;
        visit(childAbsolute, childPrefix);
        continue;
      }
      if (!entry.isFile()) continue;
      if (!isTextCandidate(entry.name)) continue;
      out.push(childPrefix);
    }
  };
  visit(root, '');
  return out;
}

/** Read every candidate text file under the workspace root; files larger than 1 MB are skipped. */
export function readWorkspace(root: string): WorkspaceFile[] {
  const files: WorkspaceFile[] = [];
  for (const path of listWorkspaceFiles(root)) {
    const absolute = join(root, path);
    try {
      if (statSync(absolute).size > 1_000_000) continue;
      const text = readFileSync(absolute, 'utf8');
      if (text.includes('\u0000')) continue;
      files.push({ path, text, lines: text.split(/\r?\n/) });
    } catch {
      // Unreadable file: absent from the model rather than a guessed entry.
    }
  }
  return files;
}

function stripYamlQuotes(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length >= 2) {
    const first = trimmed[0];
    const last = trimmed[trimmed.length - 1];
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return trimmed.slice(1, -1);
    }
  }
  return trimmed;
}

function stripYamlComment(line: string): string {
  let quote: string | null = null;
  for (let at = 0; at < line.length; at += 1) {
    const char = line[at];
    if (quote !== null) {
      if (char === '\\' && quote === '"') at += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '#' && (at === 0 || /\s/.test(line[at - 1] ?? ''))) {
      return line.slice(0, at);
    }
  }
  return line;
}

interface YamlFrame {
  readonly indent: number;
  readonly path: string;
  readonly kind: 'key' | 'item';
}

/**
 * **A YAML subset flattener** sufficient for Spring configuration and Compose files: nested mappings, `- key: value`
 * lists, scalar lists, dotted keys, quoted scalars, comments and multi-document separators. Block scalars are
 * skipped (their indented body is not configuration). Unsupported shapes are skipped rather than guessed at; the
 * flattened key is the path (`spring.cloud.gateway.routes[0].uri`) and the value is the raw scalar text.
 */
export function parseYamlFlat(text: string): Map<string, PropertyValue> {
  const out = new Map<string, PropertyValue>();
  const lines = text.split(/\r?\n/);
  let stack: YamlFrame[] = [];
  const listCounters = new Map<string, number>();
  let skipDeeperThan: number | null = null;

  for (let index = 0; index < lines.length; index += 1) {
    const raw = lines[index] ?? '';
    const stripped = stripYamlComment(raw);
    const trimmed = stripped.trim();
    if (trimmed === '') continue;
    const indent = stripped.length - stripped.trimStart().length;
    if (trimmed === '---' || trimmed === '...') {
      stack = [];
      listCounters.clear();
      skipDeeperThan = null;
      continue;
    }
    if (trimmed.startsWith('%')) continue;
    if (skipDeeperThan !== null) {
      if (indent > skipDeeperThan) continue;
      skipDeeperThan = null;
    }

    const isItem = trimmed === '-' || trimmed.startsWith('- ');
    if (isItem) {
      while (
        stack.length > 0 &&
        ((stack[stack.length - 1]?.indent ?? -1) > indent ||
          ((stack[stack.length - 1]?.indent ?? -1) === indent &&
            (stack[stack.length - 1]?.kind ?? 'key') === 'item'))
      )
        stack.pop();
      const parent = stack[stack.length - 1];
      if (parent === undefined) continue;
      const ordinal = listCounters.get(parent.path) ?? 0;
      listCounters.set(parent.path, ordinal + 1);
      const itemPath = `${parent.path}[${String(ordinal)}]`;
      const rest = trimmed === '-' ? '' : trimmed.slice(2).trim();
      if (rest === '') {
        stack.push({ indent, path: itemPath, kind: 'item' });
        continue;
      }
      const colon = findYamlColon(rest);
      if (colon === -1) {
        out.set(itemPath, { value: stripYamlQuotes(rest), path: '', line: index + 1 });
        continue;
      }
      const key = stripYamlQuotes(rest.slice(0, colon).trim());
      const value = rest.slice(colon + 1).trim();
      const fullPath = `${itemPath}.${key}`;
      if (value === '' || value === '|' || value === '>' || value === '|-' || value === '>-') {
        if (value !== '') skipDeeperThan = indent;
        stack.push({ indent, path: fullPath, kind: 'item' });
        continue;
      }
      out.set(fullPath, { value: stripYamlQuotes(value), path: '', line: index + 1 });
      stack.push({ indent, path: itemPath, kind: 'item' });
      continue;
    }

    while (stack.length > 0 && (stack[stack.length - 1]?.indent ?? -1) >= indent) stack.pop();
    const colon = findYamlColon(trimmed);
    if (colon === -1) continue;
    const key = stripYamlQuotes(trimmed.slice(0, colon).trim());
    if (key === '<<' || key.startsWith('&') || key.startsWith('*')) continue;
    const parent = stack[stack.length - 1];
    const fullPath = parent === undefined || parent.path === '' ? key : `${parent.path}.${key}`;
    const value = trimmed.slice(colon + 1).trim();
    if (
      value === '' ||
      value === '|' ||
      value === '>' ||
      value === '|-' ||
      value === '>-' ||
      value === '|-2'
    ) {
      if (value !== '') skipDeeperThan = indent;
      stack.push({ indent, path: fullPath, kind: 'key' });
      continue;
    }
    out.set(fullPath, { value: stripYamlQuotes(value), path: '', line: index + 1 });
  }
  // Attach file provenance in a second pass so callers know which document line carried each key.
  return out;
}

function findYamlColon(text: string): number {
  let quote: string | null = null;
  let depth = 0;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at];
    if (quote !== null) {
      if (char === '\\' && quote === '"') at += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '{' || char === '[') depth += 1;
    else if (char === '}' || char === ']') depth -= 1;
    else if (char === ':' && depth === 0) {
      const next = text[at + 1];
      if (next === undefined || next === ' ' || next === '\t') return at;
    }
  }
  return -1;
}

/** Parse a `.properties` file into flattened keys with line provenance. */
export function parsePropertiesFlat(text: string): Map<string, PropertyValue> {
  const out = new Map<string, PropertyValue>();
  const lines = text.split(/\r?\n/);
  let index = 0;
  while (index < lines.length) {
    const raw = lines[index] ?? '';
    const lineNumber = index + 1;
    const trimmed = raw.trim();
    if (trimmed === '' || trimmed.startsWith('#') || trimmed.startsWith('!')) {
      index += 1;
      continue;
    }
    let logical = raw;
    while (logical.endsWith('\\') && index + 1 < lines.length) {
      index += 1;
      logical = `${logical.slice(0, -1)}${(lines[index] ?? '').trimStart()}`;
    }
    index += 1;
    const trimmedLogical = logical.trim();
    let separator = -1;
    for (let at = 0; at < trimmedLogical.length; at += 1) {
      const char = trimmedLogical[at];
      if (char === '=' || char === ':') {
        separator = at;
        break;
      }
    }
    if (separator === -1) continue;
    const key = trimmedLogical.slice(0, separator).trim();
    if (key === '') continue;
    const value = trimmedLogical.slice(separator + 1).trim();
    out.set(key, { value, path: '', line: lineNumber });
  }
  return out;
}

/** Parse any YAML or properties file by extension. */
export function parseConfigFile(path: string, text: string): Map<string, PropertyValue> {
  const lower = path.toLowerCase();
  const parsed = lower.endsWith('.properties') ? parsePropertiesFlat(text) : parseYamlFlat(text);
  for (const [key, value] of parsed) parsed.set(key, { ...value, path });
  return parsed;
}

/** Parse all compose files in a workspace into services keyed by `composePath#service`. */
export function parseComposeServices(files: readonly WorkspaceFile[]): ComposeService[] {
  const services: ComposeService[] = [];
  for (const file of files) {
    const name = basename(file.path).toLowerCase();
    if (!/docker-compose[^/]*\.ya?ml$/.test(name)) continue;
    const flat = parseYamlFlat(file.text);
    for (const [key, value] of flat) flat.set(key, { ...value, path: file.path });
    const keys = new Set<string>();
    for (const key of flat.keys()) {
      const match = /^services\.([^.[\]]+)\./.exec(key);
      if (match !== null) keys.add(match[1] as string);
    }
    const composeDir = posix.dirname(file.path);
    for (const key of [...keys].sort((left, right) => left.localeCompare(right))) {
      const prefix = `services.${key}`;
      const buildRaw = flat.get(`${prefix}.build`)?.value ?? null;
      let buildContext: string | null = null;
      if (buildRaw !== null) {
        const resolved = posix.normalize(
          composeDir === '.' ? buildRaw : posix.join(composeDir, buildRaw),
        );
        buildContext = resolved.replace(/^\.\//, '').replace(/\/+$/, '');
      }
      const environment = new Map<string, string>();
      for (const [flatKey, property] of flat) {
        if (!flatKey.startsWith(`${prefix}.environment`)) continue;
        const rest = flatKey.slice(`${prefix}.environment`.length);
        if (rest.startsWith('.')) {
          environment.set(rest.slice(1), property.value);
        } else if (rest.startsWith('[')) {
          const equals = property.value.indexOf('=');
          if (equals > 0) {
            environment.set(property.value.slice(0, equals), property.value.slice(equals + 1));
          } else if (property.value !== '') {
            environment.set(property.value, '');
          }
        }
      }
      const ports: string[] = [];
      for (const [flatKey, property] of flat) {
        if (!flatKey.startsWith(`${prefix}.ports`)) continue;
        if (flatKey === `${prefix}.ports` || flatKey.startsWith(`${prefix}.ports[`)) {
          for (const port of property.value.split(',')) {
            const trimmedPort = port.trim();
            if (trimmedPort !== '') ports.push(trimmedPort);
          }
        }
      }
      const links: string[] = [];
      for (const [flatKey, property] of flat) {
        if (!flatKey.startsWith(`${prefix}.links`)) continue;
        if (flatKey === `${prefix}.links` || flatKey.startsWith(`${prefix}.links[`)) {
          for (const link of property.value.split(',')) {
            const trimmedLink = link.trim().split(':')[0]?.trim() ?? '';
            if (trimmedLink !== '') links.push(trimmedLink);
          }
        }
      }
      const logging = new Map<string, string>();
      for (const [flatKey, property] of flat) {
        if (!flatKey.startsWith(`${prefix}.logging.`)) continue;
        logging.set(flatKey.slice(`${prefix}.logging.`.length), property.value);
      }
      const meaningful = [
        '.command',
        '.entrypoint',
        '.depends_on',
        '.links',
        '.volumes',
        '.healthcheck',
      ].some((suffix) => [...flat.keys()].some((key2) => key2.startsWith(`${prefix}${suffix}`)));
      if (
        buildRaw === null &&
        flat.get(`${prefix}.image`) === undefined &&
        flat.get(`${prefix}.container_name`) === undefined &&
        environment.size === 0 &&
        ports.length === 0 &&
        !meaningful
      )
        continue;
      services.push({
        key,
        composePath: file.path,
        buildContext,
        image: flat.get(`${prefix}.image`)?.value ?? null,
        containerName: flat.get(`${prefix}.container_name`)?.value ?? null,
        environment,
        ports,
        links,
        logging,
      });
    }
  }
  return services;
}

/** Strip Java/Kotlin comments preserving length and newlines so offsets and line numbers stay exact. */
export function stripSourceComments(text: string): string {
  const chars = [...text];
  let at = 0;
  let state: 'code' | 'line' | 'block' | 'string' | 'char' | 'textblock' = 'code';
  while (at < chars.length) {
    const char = chars[at] ?? '';
    const next = chars[at + 1] ?? '';
    if (state === 'code') {
      if (char === '/' && next === '/') {
        chars[at] = ' ';
        chars[at + 1] = ' ';
        state = 'line';
        at += 2;
        continue;
      }
      if (char === '/' && next === '*') {
        chars[at] = ' ';
        chars[at + 1] = ' ';
        state = 'block';
        at += 2;
        continue;
      }
      if (char === '"' && next === '"' && chars[at + 2] === '"') {
        state = 'textblock';
        at += 3;
        continue;
      }
      if (char === '"') state = 'string';
      else if (char === "'") state = 'char';
      at += 1;
      continue;
    }
    if (state === 'line') {
      if (char === '\n') state = 'code';
      else chars[at] = ' ';
      at += 1;
      continue;
    }
    if (state === 'block') {
      if (char === '*' && next === '/') {
        chars[at] = ' ';
        chars[at + 1] = ' ';
        state = 'code';
        at += 2;
        continue;
      }
      if (char !== '\n') chars[at] = ' ';
      at += 1;
      continue;
    }
    if (state === 'string' || state === 'char') {
      if (char === '\\') {
        at += 2;
        continue;
      }
      if ((state === 'string' && char === '"') || (state === 'char' && char === "'"))
        state = 'code';
      at += 1;
      continue;
    }
    // text block
    if (char === '"' && next === '"' && chars[at + 2] === '"') {
      state = 'code';
      at += 3;
      continue;
    }
    at += 1;
  }
  return chars.join('');
}

const ANNOTATION_NAMES = [
  'RequestMapping',
  'GetMapping',
  'PostMapping',
  'PutMapping',
  'DeleteMapping',
  'PatchMapping',
  'FeignClient',
  'RepositoryRestResource',
  'RestResource',
  'RestController',
  'Controller',
  'EnableEurekaServer',
  'EnableEurekaClient',
  'EnableDiscoveryClient',
  'EnableConfigServer',
  'EnableZuulProxy',
  'EnableZuulServer',
  'EnableTurbine',
  'EnableTurbineStream',
  'EnableTurbineAmqp',
  'EnableHystrixDashboard',
  'EnableHystrix',
  'EnableAdminServer',
  'EnableAuthorizationServer',
  'EnableResourceServer',
  'EnableOAuth2Resource',
  'SpringBootApplication',
  'EnableFeignClients',
  'RabbitListener',
  'KafkaListener',
  'RepositoryRestResource',
];

/** Read annotations (with balanced arguments) from comment-stripped Java/Kotlin source. */
export function scanAnnotations(source: string): AnnotationHit[] {
  const hits: AnnotationHit[] = [];
  const wanted = new Set(ANNOTATION_NAMES);
  let depth = 0;
  let at = 0;
  let line = 1;
  const advance = (count: number): void => {
    for (let step = 0; step < count && at < source.length; step += 1) {
      if (source[at] === '\n') line += 1;
      at += 1;
    }
  };
  while (at < source.length) {
    const char = source[at] ?? '';
    if (char === '"') {
      // Skip string literal so braces inside it do not move the depth.
      advance(1);
      while (at < source.length) {
        const inner = source[at] ?? '';
        if (inner === '\\') {
          advance(2);
          continue;
        }
        advance(1);
        if (inner === '"') break;
      }
      continue;
    }
    if (char === "'") {
      advance(1);
      while (at < source.length) {
        const inner = source[at] ?? '';
        if (inner === '\\') {
          advance(2);
          continue;
        }
        advance(1);
        if (inner === "'") break;
      }
      continue;
    }
    if (char === '{') {
      depth += 1;
      advance(1);
      continue;
    }
    if (char === '}') {
      depth = Math.max(0, depth - 1);
      advance(1);
      continue;
    }
    if (char === '@') {
      const match = /^@([A-Za-z_][A-Za-z0-9_]*)/.exec(source.slice(at));
      if (match !== null) {
        const annotationName = match[1] as string;
        const annotationLine = line;
        const annotationIndex = at;
        advance(match[0].length);
        let rawArgs = '';
        let probe = at;
        while (probe < source.length && /\s/.test(source[probe] ?? '')) probe += 1;
        if (source[probe] === '(') {
          let inner = 0;
          let cursor = probe;
          let inString = false;
          let inChar = false;
          while (cursor < source.length) {
            const token = source[cursor] ?? '';
            if (inString) {
              if (token === '\\') cursor += 1;
              else if (token === '"') inString = false;
            } else if (inChar) {
              if (token === '\\') cursor += 1;
              else if (token === "'") inChar = false;
            } else if (token === '"') {
              inString = true;
            } else if (token === "'") {
              inChar = true;
            } else if (token === '(') {
              inner += 1;
            } else if (token === ')') {
              inner -= 1;
              if (inner === 0) break;
            }
            cursor += 1;
          }
          rawArgs = source.slice(probe + 1, cursor);
          const consumed = cursor + 1 - at;
          advance(consumed);
        }
        if (wanted.has(annotationName)) {
          hits.push({
            name: annotationName,
            rawArgs,
            line: annotationLine,
            depth,
            index: annotationIndex,
          });
        }
        continue;
      }
    }
    advance(1);
  }
  return hits;
}

/** Split an argument list on top-level commas. */
function splitTopLevel(text: string, separator: string): string[] {
  const parts: string[] = [];
  let quote: string | null = null;
  let brace = 0;
  let paren = 0;
  let start = 0;
  for (let at = 0; at < text.length; at += 1) {
    const char = text[at] ?? '';
    if (quote !== null) {
      if (char === '\\') at += 1;
      else if (char === quote) quote = null;
      continue;
    }
    if (char === '"' || char === "'") {
      quote = char;
      continue;
    }
    if (char === '{') brace += 1;
    else if (char === '}') brace -= 1;
    else if (char === '(') paren += 1;
    else if (char === ')') paren -= 1;
    else if (char === separator && brace === 0 && paren === 0) {
      parts.push(text.slice(start, at));
      start = at + 1;
    }
  }
  parts.push(text.slice(start));
  return parts;
}

/** Parse annotation arguments into a key → raw value expression map; bare values land under `value`. */
export function parseAnnotationArguments(raw: string): Map<string, string> {
  const out = new Map<string, string>();
  const trimmed = raw.trim();
  if (trimmed === '') return out;
  for (const part of splitTopLevel(trimmed, ',')) {
    const piece = part.trim();
    if (piece === '') continue;
    let equals = -1;
    let quote: string | null = null;
    let depth = 0;
    for (let at = 0; at < piece.length; at += 1) {
      const char = piece[at] ?? '';
      if (quote !== null) {
        if (char === '\\') at += 1;
        else if (char === quote) quote = null;
        continue;
      }
      if (char === '"' || char === "'") {
        quote = char;
        continue;
      }
      if (char === '{' || char === '(' || char === '[') depth += 1;
      else if (char === '}' || char === ')' || char === ']') depth -= 1;
      else if (char === '=' && depth === 0) {
        equals = at;
        break;
      }
    }
    if (equals === -1) {
      out.set('value', piece);
      continue;
    }
    const key = piece.slice(0, equals).trim();
    out.set(key, piece.slice(equals + 1).trim());
  }
  return out;
}

/** Collect simple `String NAME = "literal"` constants declared in one file. */
export function collectStringConstants(source: string): Map<string, string> {
  const out = new Map<string, string>();
  const stringLiteral = '"(?:[^"\\\\]|\\\\.)*"';
  const pattern = new RegExp(
    `(?:^|[;\\s])(?:public|private|protected)?\\s*(?:static\\s+)?(?:final\\s+)?String\\s+([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*(${stringLiteral}(?:\\s*\\+\\s*${stringLiteral})*)\\s*;`,
    'g',
  );
  for (const match of source.matchAll(pattern)) {
    const name = match[1] as string;
    const expression = match[2] as string;
    const resolved = resolveStringExpression(expression, new Map());
    if (resolved.length === 1) out.set(name, resolved[0] as string);
  }
  return out;
}

/** Evaluate a Java string expression (literals, constants, `+`) into zero or more strings. */
export function resolveStringExpression(
  expression: string,
  constants: ReadonlyMap<string, string>,
  properties?: ReadonlyMap<string, PropertyValue>,
): string[] {
  const text = expression.trim();
  if (text === '') return [];
  // Unwrap array literals `{"a", "b"}` into one result per element.
  if (text.startsWith('{') && text.endsWith('}')) {
    const inner = text.slice(1, -1).trim();
    if (inner === '') return [];
    return splitTopLevel(inner, ',').flatMap((part) =>
      resolveStringExpression(part, constants, properties),
    );
  }
  // Strip `new String[] { ... }` / `new String[]{...}` wrappers.
  const arrayWrapper = /^new\s+String\s*\[\s*\]\s*\{([\s\S]*)\}$/.exec(text);
  if (arrayWrapper !== null) {
    return resolveStringExpression(`{${arrayWrapper[1] ?? ''}}`, constants, properties);
  }
  const parts = splitTopLevel(text, '+').map((part) => part.trim());
  let combined = '';
  for (const part of parts) {
    if (part === '') continue;
    if (part.startsWith('"') && part.endsWith('"') && part.length >= 2) {
      combined += unescapeJavaString(part.slice(1, -1));
      continue;
    }
    const constant = constants.get(part);
    if (constant !== undefined) {
      combined += constant;
      continue;
    }
    if (properties !== undefined) {
      const placeholder = /^\$\{([^}:]+)(?::([^}]*))?\}$/.exec(part);
      if (placeholder !== null) {
        const key = placeholder[1] as string;
        const fallback = placeholder[2];
        const value = properties.get(key)?.value;
        if (value !== undefined) {
          combined += value;
          continue;
        }
        if (fallback !== undefined) {
          combined += fallback;
          continue;
        }
      }
    }
    return [];
  }
  return [combined];
}

function unescapeJavaString(text: string): string {
  return text.replace(/\\(["\\nrt])/g, (_all, code: string) => {
    if (code === 'n') return '\n';
    if (code === 'r') return '\r';
    if (code === 't') return '\t';
    return code;
  });
}

/** Join a class-level prefix and a method-level path into one normalized route. */
export function joinRoute(prefix: string, path: string): string {
  const queryIndex = path.indexOf('?');
  const pathPart = queryIndex === -1 ? path : path.slice(0, queryIndex);
  const query = queryIndex === -1 ? '' : path.slice(queryIndex);
  const segments = [prefix, pathPart]
    .flatMap((part) => part.split('/'))
    .map((segment) => segment.trim())
    .filter((segment) => segment !== '');
  let joined = `/${segments.join('/')}`.replace(/\/+/g, '/');
  if (joined.length > 1 && joined.endsWith('/')) joined = joined.slice(0, -1);
  return `${joined}${query}`;
}

const MAPPING_ANNOTATIONS = new Set([
  'RequestMapping',
  'GetMapping',
  'PostMapping',
  'PutMapping',
  'DeleteMapping',
  'PatchMapping',
]);

function mappingPaths(args: string, constants: ReadonlyMap<string, string>): string[] | null {
  const parsed = parseAnnotationArguments(args);
  const expression = parsed.get('value') ?? parsed.get('path');
  if (expression === undefined) return [''];
  const resolved = resolveStringExpression(expression, constants);
  if (resolved.length === 0) return null;
  return resolved;
}

interface ParsedClass {
  readonly name: string;
  readonly kind: 'class' | 'interface' | 'enum';
  readonly openBrace: number;
  readonly closeBrace: number;
  readonly declarationIndex: number;
}

function findClasses(source: string): ParsedClass[] {
  const classes: ParsedClass[] = [];
  const pattern = /\b(class|interface|enum)\s+([A-Za-z_][A-Za-z0-9_]*)[^;{]*\{/g;
  for (const match of source.matchAll(pattern)) {
    const kind = match[1] as 'class' | 'interface' | 'enum';
    const name = match[2] as string;
    const start = match.index ?? 0;
    const openBrace = start + match[0].length - 1;
    let depth = 0;
    let closeBrace = -1;
    for (let at = openBrace; at < source.length; at += 1) {
      const char = source[at] ?? '';
      if (char === '{') depth += 1;
      else if (char === '}') {
        depth -= 1;
        if (depth === 0) {
          closeBrace = at;
          break;
        }
      }
    }
    if (closeBrace === -1) continue;
    classes.push({ name, kind, openBrace, closeBrace, declarationIndex: start });
  }
  return classes;
}

/**
 * **All route candidates of one Java/Kotlin file.**
 *
 * Controllers contribute their class-level `@RequestMapping` path and the `class path + method path` of every
 * method mapping annotation; `@RepositoryRestResource(path=…)` interfaces contribute their collection path; Feign
 * interfaces contribute their method mappings as routes of the *target* service named by `@FeignClient`. A mapping
 * whose path uses an unresolved constant is skipped rather than guessed.
 */
export function scanJavaFile(
  file: WorkspaceFile,
  moduleDir: string,
): { routes: RouteCandidate[]; feign: FeignDeclaration[]; annotations: AnnotationHit[] } {
  const source = stripSourceComments(file.text);
  const annotations = scanAnnotations(source);
  const constants = collectStringConstants(source);
  const classes = findClasses(source);
  const routes: RouteCandidate[] = [];
  const feign: FeignDeclaration[] = [];
  const classForAnnotation = (annotation: AnnotationHit): ParsedClass | null => {
    for (const candidate of classes) {
      if (annotation.index < candidate.openBrace) {
        // Only the nearest class declared after the annotation, and only when no earlier class body contains it.
        const containing = classes.find(
          (owner) =>
            annotation.index > owner.openBrace &&
            annotation.index < owner.closeBrace &&
            owner.openBrace < candidate.openBrace,
        );
        if (containing !== undefined && containing !== candidate) return null;
        return candidate;
      }
    }
    return null;
  };
  const methodAnnotationsByClass = new Map<ParsedClass, AnnotationHit[]>();
  const classAnnotationsByClass = new Map<ParsedClass, AnnotationHit[]>();
  for (const annotation of annotations) {
    const owner = classes.find(
      (candidate) =>
        annotation.index > candidate.openBrace && annotation.index < candidate.closeBrace,
    );
    if (owner !== undefined) {
      const list = methodAnnotationsByClass.get(owner) ?? [];
      list.push(annotation);
      methodAnnotationsByClass.set(owner, list);
      continue;
    }
    const target = classForAnnotation(annotation);
    if (target !== null) {
      const list = classAnnotationsByClass.get(target) ?? [];
      list.push(annotation);
      classAnnotationsByClass.set(target, list);
    }
  }

  for (const parsedClass of classes) {
    const classAnnotations = classAnnotationsByClass.get(parsedClass) ?? [];
    const methodAnnotations = methodAnnotationsByClass.get(parsedClass) ?? [];
    const feignAnnotation = classAnnotations.find((hit) => hit.name === 'FeignClient');
    if (feignAnnotation !== undefined) {
      const args = parseAnnotationArguments(feignAnnotation.rawArgs);
      const resolveAttr = (key: string): string | null => {
        const rawValue = args.get(key);
        if (rawValue === undefined) return null;
        const resolved = resolveStringExpression(rawValue, constants);
        return resolved.length === 1 ? (resolved[0] as string) : null;
      };
      let targetName = resolveAttr('name') ?? resolveAttr('value') ?? null;
      let targetUrl = resolveAttr('url');
      // Unresolved `${property:default}` expressions are kept with a marker so the recovery can substitute them.
      if (targetName === null) {
        const rawName = args.get('name') ?? args.get('value');
        if (rawName !== undefined && rawName.includes('${')) targetName = rawName.trim();
      }
      if (targetUrl === null) {
        const rawUrl = args.get('url');
        if (rawUrl !== undefined && rawUrl.includes('${')) targetUrl = rawUrl.trim();
      }
      feign.push({
        moduleDir,
        targetName,
        targetUrl,
        file: file.path,
        line: feignAnnotation.line,
      });
      for (const hit of methodAnnotations) {
        if (!MAPPING_ANNOTATIONS.has(hit.name)) continue;
        const paths = mappingPaths(hit.rawArgs, constants);
        if (paths === null) continue;
        for (const rawPath of paths) {
          routes.push({
            kind: 'feign-target',
            moduleDir,
            path: joinRoute('', rawPath),
            file: file.path,
            line: hit.line,
            probe: hit.name,
            feignTarget: targetName ?? targetUrl,
            feignUrl: targetUrl,
          });
        }
      }
      continue;
    }

    for (const hit of classAnnotations) {
      if (hit.name !== 'RepositoryRestResource') continue;
      const args = parseAnnotationArguments(hit.rawArgs);
      const expression = args.get('path');
      if (expression === undefined) continue;
      const paths = resolveStringExpression(expression, constants);
      for (const rawPath of paths) {
        routes.push({
          kind: 'repository',
          moduleDir,
          path: joinRoute('', rawPath),
          file: file.path,
          line: hit.line,
          probe: hit.name,
          feignTarget: null,
          feignUrl: null,
        });
      }
    }

    const isController =
      classAnnotations.some((hit) => hit.name === 'RestController' || hit.name === 'Controller') ||
      classAnnotations.some((hit) => MAPPING_ANNOTATIONS.has(hit.name)) ||
      methodAnnotations.some((hit) => MAPPING_ANNOTATIONS.has(hit.name));
    if (!isController) continue;

    const classPrefixes: string[] = [];
    let classMappingResolved = false;
    for (const hit of classAnnotations) {
      if (!MAPPING_ANNOTATIONS.has(hit.name)) continue;
      const paths = mappingPaths(hit.rawArgs, constants);
      if (paths === null) continue;
      classMappingResolved = true;
      for (const rawPath of paths) {
        const route = joinRoute('', rawPath);
        classPrefixes.push(route === '/' && rawPath === '' ? '' : route);
        routes.push({
          kind: 'controller',
          moduleDir,
          path: route,
          file: file.path,
          line: hit.line,
          probe: hit.name,
          feignTarget: null,
          feignUrl: null,
        });
      }
    }
    if (!classMappingResolved) classPrefixes.push('');
    const prefixes = classPrefixes.length === 0 ? [''] : classPrefixes;
    for (const hit of methodAnnotations) {
      if (!MAPPING_ANNOTATIONS.has(hit.name)) continue;
      const paths = mappingPaths(hit.rawArgs, constants);
      if (paths === null) continue;
      for (const prefix of prefixes) {
        for (const rawPath of paths) {
          routes.push({
            kind: 'controller',
            moduleDir,
            path: joinRoute(prefix === '/' ? '' : prefix, rawPath),
            file: file.path,
            line: hit.line,
            probe: hit.name,
            feignTarget: null,
            feignUrl: null,
          });
        }
      }
    }
  }

  return { routes, feign, annotations };
}

/** Whether a directory contains a Maven/Gradle module or a Dockerfile directly. */
export function directoryKind(
  directory: string,
  files: readonly WorkspaceFile[],
): 'pom' | 'gradle' | 'docker' | null {
  const prefix = directory === '' ? '' : `${directory}/`;
  let docker = false;
  for (const file of files) {
    if (!file.path.startsWith(prefix)) continue;
    const rest = file.path.slice(prefix.length);
    if (rest.includes('/')) continue;
    if (rest === 'pom.xml') return 'pom';
    if (rest === 'build.gradle' || rest === 'build.gradle.kts') return 'gradle';
    if (rest.toLowerCase() === 'dockerfile') docker = true;
  }
  return docker ? 'docker' : null;
}

/** Extract the project `<artifactId>` of a pom (the one outside `<parent>`), or null. */
export function pomArtifactId(text: string): string | null {
  const withoutParent = text.replace(/<parent>[\s\S]*?<\/parent>/g, '');
  const match = /<artifactId>\s*([^<\s]+)\s*<\/artifactId>/.exec(withoutParent);
  return match === null ? null : (match[1] as string);
}

/** Extract `<finalName>` of a pom when present. */
export function pomFinalName(text: string): string | null {
  const match = /<finalName>\s*([^<\s]+)\s*<\/finalName>/.exec(text);
  return match === null ? null : (match[1] as string);
}

/** Relative path of a directory from the workspace root, '' for the root itself. */
export function relativeDirectory(root: string, absolute: string): string {
  const path = relative(root, absolute).split('\\').join('/');
  return path === '.' ? '' : path;
}

/** Whether a file exists under the root. */
export function workspaceFileExists(root: string, relativePath: string): boolean {
  return existsSync(join(root, relativePath));
}
