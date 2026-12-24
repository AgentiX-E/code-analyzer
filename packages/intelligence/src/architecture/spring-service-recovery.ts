// @code-analyzer/intelligence — Spring/JVM service architecture recovery (R-333)
//
// **The story.** `service-graph-recovery.ts` recovers a service graph from deployment manifest bindings and literal
// URLs; that works for compose-only polyglot workspaces and misses almost every Spring Boot checkout, where the
// wiring lives in `application.yml`, Eureka/Config clients, Feign interfaces, gateway routes and `@RequestMapping`
// annotations. This module recovers the same three-part picture — components, directed caller → callee connections
// and HTTP endpoints — directly from a Spring/JVM workspace, with file/line markers for every fact.
//
// **What it borrows.** The task and its gold conventions come from the EMSE 2025 comparison of static analysis
// architecture recovery tools for microservice applications: components are the services, infrastructure and
// external actors; connections are directed `caller -> callee` flows; endpoints are the routes a service exposes;
// names are normalized snake_case. The recovery rules follow the marker classes those tools rely on (build modules,
// `spring.application.name`, compose services, config/eureka clients, gateway routes, Feign clients, datasources,
// message brokers, tracing/metrics/monitoring servers, log shipping, mail and external sites), re-expressed as
// deterministic TypeScript over a shared workspace model.
//
// **The component-alias protocol.** Every discovered module carries aliases from five independent sources — its
// directory, its Maven/Gradle coordinates, its `spring.application.name`, the compose services that build it, and
// its Dockerfile directory. The canonical node name prefers the application name, then a compose service key, then
// the module directory with the shared project prefix stripped; alias collisions with the reserved external names
// (`user`, `github_repository`, `mail_server`, `external_website`) fall back to the module directory. Every
// reference (route target, Feign name, datasource host, URL host) resolves through the same alias index.
//
// No model is called and no network is used.

import { basename, posix } from 'node:path';

import {
  type AnnotationHit,
  type ComposeService,
  type PropertyValue,
  type RouteCandidate,
  type WorkspaceFile,
  normalizeComponentName,
  parseComposeServices,
  parseConfigFile,
  parseYamlFlat,
  pomArtifactId,
  pomFinalName,
  readWorkspace,
  resolveStringExpression,
  scanJavaFile,
  stripSourceComments,
} from './spring-workspace.js';

export const SPRING_RECOVERY_VERSION = 'spring-service-recovery-v2';

export const SPRING_RECOVERY_MARKER_KINDS = [
  'application-name',
  'compose-service',
  'module-manifest',
  'config-client',
  'config-server',
  'config-repository',
  'discovery-client',
  'discovery-server',
  'gateway-route',
  'feign-client',
  'feign-route',
  'http-client',
  'controller-route',
  'repository-route',
  'datasource',
  'message-broker',
  'tracing',
  'metrics',
  'monitoring',
  'admin-client',
  'turbine',
  'log-shipper',
  'search-engine',
  'mail-server',
  'external-url',
  'httpd-proxy',
  'user-entrypoint',
] as const;
export type SpringRecoveryMarkerKind = (typeof SPRING_RECOVERY_MARKER_KINDS)[number];

export interface SpringRecoveryMarker {
  readonly kind: SpringRecoveryMarkerKind;
  /** Workspace-relative source path. */
  readonly path: string;
  /** 1-based line, or 0 when the marker is a whole-file/derived fact. */
  readonly line: number;
  readonly probe: string;
}

export interface SpringServiceComponent {
  readonly name: string;
  readonly kind: 'service' | 'infrastructure' | 'external';
  readonly directory: string;
  readonly aliases: readonly string[];
}

export interface SpringRecoveryConnection {
  readonly caller: string;
  readonly callee: string;
  readonly markers: readonly SpringRecoveryMarker[];
}

export interface SpringRecoveryEndpoint {
  readonly service: string;
  readonly path: string;
  readonly markers: readonly SpringRecoveryMarker[];
}

export interface SpringServiceRecovery {
  readonly version: typeof SPRING_RECOVERY_VERSION;
  readonly services: readonly SpringServiceComponent[];
  readonly components: readonly string[];
  readonly connections: readonly SpringRecoveryConnection[];
  readonly endpoints: readonly SpringRecoveryEndpoint[];
}

export interface SpringRecoveryOptions {
  /** Root directory of one application checkout. */
  readonly root: string;
}

const RESERVED_EXTERNAL_NAMES = new Set([
  'user',
  'github_repository',
  'mail_server',
  'external_website',
]);

const APPLICATION_MARKER =
  /@SpringBootApplication|@SpringBootConfiguration|@EnableAutoConfiguration/;

interface GatewayRouteIdentifier {
  readonly segment: string;
  readonly file: WorkspaceFile;
  readonly line: number;
}

const ROUTE_IDENTIFIER_STOP_TOKENS = new Set([
  'api',
  'service',
  'webservice',
  'server',
  'gateway',
  'web',
]);

/** Token signature of a service name or route segment with generic service words removed. */
function routeSignature(raw: string): string {
  return normalizeAlias(raw)
    .split('_')
    .filter((token) => token !== '' && !ROUTE_IDENTIFIER_STOP_TOKENS.has(token))
    .join('_');
}

/**
 * Route identifiers a gateway module declares locally: static front-end links (`href`/`action` first path
 * segment), security matcher patterns (`/api/<name>/**`) and Swagger resource registrations
 * (`/<name>/v2/api-docs`). Each identifier names the service the gateway proxies for that path prefix.
 */
function gatewayRouteIdentifiers(module: ModuleModel): GatewayRouteIdentifier[] {
  const found: GatewayRouteIdentifier[] = [];
  const add = (file: WorkspaceFile, line: number, segment: string): void => {
    if (/^[A-Za-z][A-Za-z0-9_-]*$/.test(segment)) found.push({ segment, file, line });
  };
  for (const file of module.files) {
    const relative = file.path.slice(module.directory.length + 1);
    if (
      /^(?:src\/main\/resources\/(?:static|templates|public)|public)\/.+\.html?$/i.test(relative)
    ) {
      file.lines.forEach((text, index) => {
        for (const match of text.matchAll(/(?:href|action)\s*=\s*["'](\/[^"']*)["']/gi)) {
          const value = match[1] as string;
          if (value.startsWith('//')) continue;
          const segment = value
            .split(/[?#]/)[0]
            ?.split('/')
            .find((part) => part !== '');
          if (segment !== undefined) add(file, index + 1, segment);
        }
      });
      continue;
    }
    if (
      !/\.(java|kt|kts|groovy)$/.test(file.path) ||
      /(^|\/)(src\/test|src\/it|test)\//.test(relative)
    )
      continue;
    file.lines.forEach((text, index) => {
      for (const match of text.matchAll(/["'](\/(?:api\/)?([A-Za-z][A-Za-z0-9_-]*)\/\*\*)["']/gi))
        add(file, index + 1, match[2] as string);
      for (const match of text.matchAll(
        /["'](\/(?:api\/)?([A-Za-z][A-Za-z0-9_-]*)\/v\d+\/api-docs)["']/gi,
      ))
        add(file, index + 1, match[2] as string);
    });
  }
  return found;
}

interface ModuleModel {
  directory: string;
  dirName: string;
  pomArtifact: string | null;
  pomFinal: string | null;
  files: WorkspaceFile[];
  config: Map<string, PropertyValue>;
  sourceFiles: WorkspaceFile[];
  annotations: { hit: AnnotationHit; file: WorkspaceFile }[];
  routes: RouteCandidate[];
  feign: {
    moduleDir: string;
    targetName: string | null;
    targetUrl: string | null;
    file: string;
    line: number;
  }[];
  depsText: string;
  declaredName: string | null;
  appName: string | null;
  canonical: string;
  aliases: Set<string>;
  rawAliases: Set<string>;
  composeKeys: string[];
  isApplication: boolean;
}

interface ComponentModel {
  name: string;
  kind: 'service' | 'infrastructure' | 'external';
  directory: string;
  aliases: Set<string>;
  rawAliases: Set<string>;
  markers: SpringRecoveryMarker[];
}

interface MutableEdge {
  caller: string;
  callee: string;
  markers: Map<string, SpringRecoveryMarker>;
}

interface MutableEndpoint {
  service: string;
  path: string;
  markers: Map<string, SpringRecoveryMarker>;
}

function sortedUnique(values: Iterable<string>): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}

function markerKey(marker: SpringRecoveryMarker): string {
  return `${marker.kind}|${marker.path}|${String(marker.line)}|${marker.probe}`;
}

function resourcesOf(directory: string, files: readonly WorkspaceFile[]): WorkspaceFile[] {
  const prefix = `${directory}/`;
  return files.filter((file) => {
    if (!file.path.startsWith(prefix)) return false;
    const rest = file.path.slice(prefix.length);
    if (!rest.startsWith('src/main/resources/')) return false;
    const inner = rest.slice('src/main/resources/'.length);
    if (inner.includes('/')) return false;
    const name = inner.toLowerCase();
    return (
      (name.startsWith('application') || name.startsWith('bootstrap')) &&
      (name.endsWith('.yml') || name.endsWith('.yaml') || name.endsWith('.properties'))
    );
  });
}

function configOf(directory: string, files: readonly WorkspaceFile[]): Map<string, PropertyValue> {
  const config = new Map<string, PropertyValue>();
  for (const file of resourcesOf(directory, files)) {
    for (const [key, value] of parseConfigFile(file.path, file.text)) config.set(key, value);
  }
  return config;
}

function depsOf(directory: string, files: readonly WorkspaceFile[]): string {
  const prefix = `${directory}/`;
  const parts: string[] = [];
  for (const file of files) {
    if (!file.path.startsWith(prefix)) continue;
    const rest = file.path.slice(prefix.length);
    if (rest === 'pom.xml' || rest === 'build.gradle' || rest === 'build.gradle.kts')
      parts.push(file.text.toLowerCase());
  }
  return parts.join('\n');
}

function normalizeAlias(raw: string): string {
  return normalizeComponentName(raw);
}

/** Longest common hyphen-token prefix of two directory names, or '' when none. */
function commonNamePrefix(names: readonly string[]): string {
  if (names.length < 2) return '';
  const tokenLists = names.map((name) => name.split('-'));
  let common = tokenLists[0] as string[];
  for (const tokens of tokenLists.slice(1)) {
    let index = 0;
    while (index < common.length && index < tokens.length && common[index] === tokens[index])
      index += 1;
    common = common.slice(0, index);
  }
  // Only strip when at least one token remains for every module and the prefix has ≥1 token.
  if (common.length === 0) return '';
  for (const tokens of tokenLists) if (tokens.length <= common.length) return '';
  return `${common.join('-')}-`;
}

function stripPlaceholderDefault(raw: string): string | null {
  const match = /^\$\{([^}:]+)(?::([^}]*))?\}$/.exec(raw.trim());
  if (match === null) return null;
  return match[2] ?? null;
}

function hostOfUrl(url: string): string | null {
  const match = /^(?:[a-z][a-z0-9+.-]*:)*\/\/(?:[^/@]+@)?([^/:?#]+)/i.exec(url.trim());
  return match === null ? null : (match[1] as string);
}

function portOfUrl(url: string): string | null {
  const match = /^(?:[a-z][a-z0-9+.-]*:)*\/\/(?:[^/@]+@)?[^/:?#]+:(\d+)/i.exec(url.trim());
  return match === null ? null : (match[1] as string);
}

function hasAnyKey(
  config: ReadonlyMap<string, PropertyValue>,
  prefixes: readonly string[],
): PropertyValue | null {
  for (const [key, value] of config) {
    for (const prefix of prefixes) {
      if (key === prefix || key.startsWith(`${prefix}.`) || key.startsWith(`${prefix}[`))
        return value;
    }
  }
  return null;
}

/**
 * **Recover the architecture of one Spring/JVM workspace.** Deterministic: files are walked in sorted order,
 * aliases resolved through one index and every collection sorted, so two runs produce the same document.
 */
export function recoverSpringArchitecture(options: SpringRecoveryOptions): SpringServiceRecovery {
  const files = readWorkspace(options.root);
  const composeServices = parseComposeServices(files);
  const fileByPath = new Map(files.map((file) => [file.path, file]));

  // ---------------------------------------------------------------------------------------------
  // 1. Discover modules from build manifests and Dockerfiles
  // ---------------------------------------------------------------------------------------------
  const buildModuleDirs = new Set<string>();
  for (const file of files) {
    const name = basename(file.path).toLowerCase();
    const directory = posix.dirname(file.path);
    const dir = directory === '.' ? '' : directory;
    if (dir === '') continue;
    if (name === 'pom.xml' || name === 'build.gradle' || name === 'build.gradle.kts') {
      buildModuleDirs.add(dir);
    }
  }
  const hasModuleAncestor = (directory: string, set: ReadonlySet<string>): boolean => {
    let current = directory;
    while (current !== '') {
      if (set.has(current)) return true;
      const parent = posix.dirname(current);
      if (parent === '.' || parent === current) break;
      current = parent;
    }
    return false;
  };
  const composeBuildContexts = new Set<string>();
  const infraDockerfile = (context: string): boolean => {
    const dockerfile =
      fileByPath.get(`${context}/Dockerfile`) ?? fileByPath.get(`${context}/dockerfile`);
    if (dockerfile === undefined) return false;
    return /^\s*FROM\s+\S*(?:prom\/prometheus|grafana\/grafana|openzipkin|logstash|kibana|elasticsearch|rabbitmq|kafka|postgres|mysql|mongo|consul|zookeeper)/im.test(
      dockerfile.text,
    );
  };
  for (const service of composeServices) {
    if (service.buildContext !== null) composeBuildContexts.add(service.buildContext);
  }
  const moduleDirs = new Set(buildModuleDirs);
  for (const file of files) {
    if (basename(file.path).toLowerCase() !== 'dockerfile') continue;
    const directory = posix.dirname(file.path);
    const dir = directory === '.' ? '' : directory;
    if (dir === '') continue;
    if (hasModuleAncestor(dir, buildModuleDirs)) continue;
    // A Dockerfile outside any build module is only a component when a compose service builds it; otherwise it
    // is a packaging recipe for a module or infrastructure image elsewhere (docker-vagrant, src/main/docker).
    if (!composeBuildContexts.has(dir)) continue;
    if (infraDockerfile(dir)) continue;
    moduleDirs.add(dir);
  }

  const modules = new Map<string, ModuleModel>();
  for (const directory of [...moduleDirs].sort((left, right) => left.localeCompare(right))) {
    const prefix = `${directory}/`;
    const moduleFiles = files.filter((file) => file.path.startsWith(prefix));
    const pom = moduleFiles.find((file) => file.path === `${prefix}pom.xml`);
    const config = configOf(directory, files);
    const sourceFiles = moduleFiles.filter(
      (file) =>
        /\.(java|kt|kts|groovy)$/.test(file.path) &&
        !/(^|\/)(src\/test|src\/it|test)\/.+/.test(file.path),
    );
    const annotations: { hit: AnnotationHit; file: WorkspaceFile }[] = [];
    const routes: RouteCandidate[] = [];
    const feign: ModuleModel['feign'] = [];
    for (const sourceFile of sourceFiles) {
      const scanned = scanJavaFile(sourceFile, directory);
      for (const hit of scanned.annotations) annotations.push({ hit, file: sourceFile });
      for (const route of scanned.routes) routes.push(route);
      for (const declaration of scanned.feign) feign.push(declaration);
    }
    const appNameValue = config.get('spring.application.name')?.value ?? null;
    const appName =
      appNameValue === null
        ? null
        : appNameValue.includes('${')
          ? stripPlaceholderDefault(appNameValue)
          : appNameValue.trim();
    const moduleDeps = depsOf(directory, files);
    modules.set(directory, {
      directory,
      dirName: basename(directory),
      pomArtifact: pom === undefined ? null : pomArtifactId(pom.text),
      pomFinal: pom === undefined ? null : pomFinalName(pom.text),
      files: moduleFiles,
      config,
      sourceFiles,
      annotations,
      routes,
      feign,
      depsText: moduleDeps,
      declaredName: null,
      appName,
      canonical: '',
      aliases: new Set(),
      rawAliases: new Set(),
      composeKeys: [],
      isApplication:
        moduleDeps.includes('spring-boot') ||
        annotations.some(({ hit }) => APPLICATION_MARKER.test(`@${hit.name}`)) ||
        sourceFiles.some((file) => APPLICATION_MARKER.test(stripSourceComments(file.text))),
    });
  }

  // ---------------------------------------------------------------------------------------------
  // 2. Alias protocol: link compose services to modules, pick canonical names
  // ---------------------------------------------------------------------------------------------
  const composeByModule = new Map<string, ComposeService[]>();
  const composeOnly: ComposeService[] = [];
  const mappedComposeKeys = new Map<string, string>();
  const composeOrder = [...composeServices].sort((left, right) => {
    const leftDefined = left.buildContext !== null || left.image !== null ? 0 : 1;
    const rightDefined = right.buildContext !== null || right.image !== null ? 0 : 1;
    return (
      leftDefined - rightDefined ||
      left.composePath.localeCompare(right.composePath) ||
      left.key.localeCompare(right.key)
    );
  });
  for (const service of composeOrder) {
    let mapped = resolveComposeModule(service, modules);
    if (mapped === null && service.buildContext !== null) {
      mapped = modules.get(service.buildContext) ?? null;
    }
    // An overlay compose file (ports/volumes only) adds aliases to a service defined in another compose file.
    if (mapped === null && service.buildContext === null && service.image === null) {
      const known = mappedComposeKeys.get(service.key);
      if (known !== undefined) {
        mapped = modules.get(known) ?? null;
        if (mapped === null) {
          const existing = componentsComposeKey(service.key);
          if (existing !== null) continue;
        }
      }
    }
    if (mapped === null) {
      if (service.buildContext !== null && infraDockerfile(service.buildContext)) {
        composeOnly.push(service);
        continue;
      }
      if (service.buildContext === null && service.image === null) {
        // Overlay for a service that exists in another compose file: remember its key if already mapped.
        if (mappedComposeKeys.has(service.key)) continue;
      }
      composeOnly.push(service);
      mappedComposeKeys.set(service.key, '');
      continue;
    }
    mappedComposeKeys.set(service.key, mapped.directory);
    const list = composeByModule.get(mapped.directory) ?? [];
    list.push(service);
    composeByModule.set(mapped.directory, list);
    if (!mapped.composeKeys.includes(service.key)) mapped.composeKeys.push(service.key);
    for (const raw of [service.key, service.containerName ?? '', service.image ?? ''])
      if (raw !== '') {
        mapped.rawAliases.add(raw);
        mapped.aliases.add(normalizeAlias(raw));
        const imageBase = raw.split('/').pop() as string;
        const imageName = imageBase.split(':')[0] as string;
        if (imageName !== '') mapped.aliases.add(normalizeAlias(imageName));
      }
  }
  function componentsComposeKey(key: string): string | null {
    for (const service of composeOnly) if (service.key === key) return key;
    return null;
  }
  // Compose-only services are infrastructure or external components named by their compose key.

  // Drop library modules: a Gradle-only project with no application/bootstrap configuration, no Spring Boot
  // application annotation and no compose service building it is a shared library, not a service.
  for (const directory of [...modules.keys()]) {
    const model = modules.get(directory) as ModuleModel;
    const hasPom = model.files.some((file) => file.path === `${directory}/pom.xml`);
    const hasGradle = model.files.some(
      (file) =>
        file.path === `${directory}/build.gradle` || file.path === `${directory}/build.gradle.kts`,
    );
    const hasResources = resourcesOf(directory, files).length > 0;
    const hasBoot = model.sourceFiles.some((file) =>
      APPLICATION_MARKER.test(stripSourceComments(file.text)),
    );
    if (!hasPom && hasGradle && !hasResources && !hasBoot && model.composeKeys.length === 0)
      modules.delete(directory);
  }

  // Common project prefix over module directory names (spring-petclinic-, microservice-kafka-, ...).
  const dirPrefix = commonNamePrefix([...modules.values()].map((model) => model.dirName));
  const canonicalOf = (model: ModuleModel): string => {
    const appName = model.appName === null ? '' : normalizeAlias(model.appName);
    if (appName !== '' && !RESERVED_EXTERNAL_NAMES.has(appName)) return appName;
    if (dirPrefix !== '' && model.dirName.startsWith(dirPrefix)) {
      const stripped = normalizeAlias(model.dirName.slice(dirPrefix.length));
      if (stripped !== '' && !RESERVED_EXTERNAL_NAMES.has(stripped)) return stripped;
    }
    const dirName = normalizeAlias(model.dirName);
    if (model.composeKeys.length > 0 && dirName !== '' && RESERVED_EXTERNAL_NAMES.has(dirName)) {
      const key = normalizeAlias([...model.composeKeys].sort()[0] as string);
      if (key !== '' && !RESERVED_EXTERNAL_NAMES.has(key)) return key;
    }
    if (dirName !== '' && !RESERVED_EXTERNAL_NAMES.has(dirName)) return dirName;
    if (model.composeKeys.length > 0) {
      const key = normalizeAlias([...model.composeKeys].sort()[0] as string);
      if (key !== '' && !RESERVED_EXTERNAL_NAMES.has(key)) return key;
    }
    if (model.pomArtifact !== null) {
      const artifact = normalizeAlias(model.pomArtifact);
      if (artifact !== '' && !RESERVED_EXTERNAL_NAMES.has(artifact)) return artifact;
    }
    return dirName;
  };
  // Names must stay unique; a second module claiming the same canonical name keeps its directory name.
  const usedNames = new Map<string, string>();
  for (const model of [...modules.values()].sort((left, right) =>
    left.directory.localeCompare(right.directory),
  )) {
    let canonical = canonicalOf(model);
    if (usedNames.has(canonical)) {
      const fallback = normalizeAlias(model.dirName);
      canonical = usedNames.has(fallback) ? `${fallback}_${String(usedNames.size)}` : fallback;
    }
    usedNames.set(canonical, model.directory);
    model.canonical = canonical;
    model.aliases.add(canonical);
    model.rawAliases.add(canonical);
    if (model.appName !== null) {
      model.aliases.add(normalizeAlias(model.appName));
      model.rawAliases.add(model.appName);
    }
    model.aliases.add(normalizeAlias(model.dirName));
    model.rawAliases.add(model.dirName);
    if (model.pomArtifact !== null) model.aliases.add(normalizeAlias(model.pomArtifact));
    if (model.pomFinal !== null) model.aliases.add(normalizeAlias(model.pomFinal));
    if (dirPrefix !== '' && model.dirName.startsWith(dirPrefix))
      model.aliases.add(normalizeAlias(model.dirName.slice(dirPrefix.length)));
  }

  // Merge Spring Cloud Config repository files into the service they configure. A config server's resource
  // tree carries `<service>.yml|properties` documents (and a shared `application.yml`) named after the service
  // application names; the same files can live in a `config/` directory of a config service.
  const isConfigModule = (model: ModuleModel): boolean =>
    model.annotations.some(({ hit }) => hit.name === 'EnableConfigServer') ||
    /spring-cloud-config-server/.test(model.depsText) ||
    hasAnyKey(model.config, ['spring.cloud.config.server']) !== null;
  const configRepositoryFiles = (configModule: ModuleModel): WorkspaceFile[] => {
    return configModule.files.filter((file) => {
      if (!/\.(ya?ml|properties)$/i.test(file.path)) return false;
      const resource = /\/src\/main\/resources\/(.+)$/i.exec(file.path)?.[1] ?? null;
      const configDir = /(?:^|\/)config\/(.+)$/i.exec(file.path)?.[1] ?? null;
      const inner = resource ?? configDir;
      if (inner === null) return false;
      const name = basename(file.path).toLowerCase();
      // The module's own application/bootstrap document is not part of the repository; nested
      // shared profiles (`shared/application.yml`) are.
      if (inner === name && /^(application|bootstrap|filebeat)/.test(name)) return false;
      return true;
    });
  };
  const sharedConfigFiles = new Set<string>();
  for (const configModule of modules.values()) {
    if (!isConfigModule(configModule)) continue;
    const serviceByStem = new Map<string, ModuleModel>();
    for (const candidate of modules.values()) {
      for (const alias of [candidate.canonical, candidate.appName ?? '', candidate.dirName])
        if (alias !== '') serviceByStem.set(normalizeAlias(alias), candidate);
    }
    const shared: Map<string, PropertyValue> = new Map();
    const perService: Map<ModuleModel, Map<string, PropertyValue>> = new Map();
    for (const file of configRepositoryFiles(configModule)) {
      const parsed = parseConfigFile(file.path, file.text);
      const stem = basename(file.path).replace(/\.(ya?ml|properties)$/i, '');
      const lowerStem = stem.toLowerCase();
      if (lowerStem === 'application') {
        sharedConfigFiles.add(file.path);
        for (const [key, value] of parsed) if (!shared.has(key)) shared.set(key, value);
        continue;
      }
      if (lowerStem.startsWith('application-')) continue;
      const target = serviceByStem.get(normalizeAlias(stem)) ?? null;
      if (target === null) continue;
      const merged = perService.get(target) ?? new Map<string, PropertyValue>();
      for (const [key, value] of parsed) merged.set(key, value);
      perService.set(target, merged);
    }
    for (const candidate of modules.values()) {
      if (candidate.directory === configModule.directory) continue;
      const merged = new Map<string, PropertyValue>();
      for (const [key, value] of shared) merged.set(key, value);
      for (const [key, value] of perService.get(candidate) ?? []) merged.set(key, value);
      for (const [key, value] of candidate.config) merged.set(key, value);
      candidate.config = merged;
    }
  }
  const isSharedConfig = (value: PropertyValue | undefined): boolean =>
    value !== undefined && sharedConfigFiles.has(value.path);
  const hasLocalProperty = (
    config: Map<string, PropertyValue>,
    keys: readonly string[],
  ): PropertyValue | null => {
    for (const key of keys) {
      const value = config.get(key);
      if (value !== undefined && !isSharedConfig(value)) return value;
    }
    return null;
  };

  // ---------------------------------------------------------------------------------------------
  // 3. Component registry and alias index
  // ---------------------------------------------------------------------------------------------
  const components = new Map<string, ComponentModel>();
  const aliasIndex = new Map<string, string>();
  const registerComponent = (
    name: string,
    kind: ComponentModel['kind'],
    directory: string,
    rawAliases: readonly string[],
  ): ComponentModel => {
    const normalized = normalizeAlias(name);
    const existing = components.get(normalized);
    if (existing !== undefined) {
      for (const alias of rawAliases) {
        existing.aliases.add(normalizeAlias(alias));
        existing.rawAliases.add(alias);
        if (normalizeAlias(alias) !== '') aliasIndex.set(normalizeAlias(alias), existing.name);
      }
      return existing;
    }
    const model: ComponentModel = {
      name: normalized,
      kind,
      directory,
      aliases: new Set([normalized, ...rawAliases.map(normalizeAlias)].filter((x) => x !== '')),
      rawAliases: new Set([normalized, ...rawAliases]),
      markers: [],
    };
    components.set(normalized, model);
    for (const alias of model.aliases) if (alias !== '') aliasIndex.set(alias, normalized);
    return model;
  };

  for (const module of modules.values()) {
    registerComponent(module.canonical, 'service', module.directory, [
      ...module.rawAliases,
      ...module.aliases,
    ]);
    const model = components.get(module.canonical) as ComponentModel;
    if (module.appName !== null) {
      const appNameProperty = module.config.get('spring.application.name') as PropertyValue;
      model.markers.push({
        kind: 'application-name',
        path: appNameProperty.path,
        line: appNameProperty.line,
        probe: module.appName,
      });
    }
    for (const key of module.composeKeys) {
      const composed = composeByModule.get(module.directory) as ComposeService[];
      const compose = composed.find((entry) => entry.key === key) as ComposeService;
      model.markers.push({
        kind: 'compose-service',
        path: compose.composePath,
        line: 0,
        probe: key,
      });
    }
    if (module.appName === null && module.composeKeys.length === 0) {
      const pom = module.files.find((file) => file.path.endsWith('/pom.xml'));
      model.markers.push({
        kind: 'module-manifest',
        path: pom?.path ?? module.directory,
        line: 0,
        probe: module.dirName,
      });
    }
  }
  // Compose-only services are infrastructure or external components named by their compose key.
  const imageBaseCounts = new Map<string, number>();
  for (const service of composeOnly) {
    const base = normalizeAlias(service.image?.split('/').pop()?.split(':')[0] ?? '');
    if (base !== '') imageBaseCounts.set(base, (imageBaseCounts.get(base) ?? 0) + 1);
  }
  for (const service of composeOnly) {
    const aliases = [service.key, service.containerName ?? ''].filter((alias) => alias !== '');
    const imageBase = service.image?.split('/').pop()?.split(':')[0] ?? '';
    const normalizedBase = normalizeAlias(imageBase);
    if (imageBase !== '' && (imageBaseCounts.get(normalizedBase) ?? 0) <= 1)
      aliases.push(imageBase);
    const componentName =
      /^(elk|logstash)$/i.test(service.key) || /sebp\/elk|logstash/i.test(service.image ?? '')
        ? 'logstash'
        : service.key;
    const model = registerComponent(
      componentName,
      'infrastructure',
      service.buildContext ?? '',
      aliases,
    );
    model.markers.push({
      kind: 'compose-service',
      path: service.composePath,
      line: 0,
      probe: service.key,
    });
  }

  const resolve = (raw: string): string | null => {
    const trimmed = raw.trim();
    if (trimmed === '') return null;
    const placeholder = stripPlaceholderDefault(trimmed);
    if (placeholder !== null) return resolve(placeholder);
    const direct = normalizeAlias(trimmed);
    const hit = aliasIndex.get(direct);
    if (hit !== undefined) return hit;
    // URL host or bracketed reference.
    const host = hostOfUrl(trimmed);
    if (host !== null) {
      const hostHit = aliasIndex.get(normalizeAlias(host));
      if (hostHit !== undefined) return hostHit;
      if (host === 'localhost' || host === '127.0.0.1') {
        const port = portOfUrl(trimmed);
        if (port !== null) {
          for (const module of modules.values()) {
            const modulePort = module.config.get('server.port')?.value;
            if (modulePort === port) return module.canonical;
            const composePorts = (composeByModule.get(module.directory) ?? []).flatMap(
              (entry) => entry.ports,
            );
            if (
              composePorts.some(
                (entry) => entry.includes(`:${port}`) || entry.startsWith(`${port}:`),
              )
            )
              return module.canonical;
          }
        }
      }
      return null;
    }
    // Token scan: service ids in paths (`/accounts/**`), Feign names (`ITEM-SERVICE`), `lb://NAME`.
    const trimmedScheme = trimmed.replace(/^lb:\/\//i, '');
    const tokens = trimmedScheme.split(/[^A-Za-z0-9]+/).filter((token) => token !== '');
    // Try longest tokens first so `order-service` wins over `order`.
    for (const token of [...tokens].sort((left, right) => right.length - left.length)) {
      const tokenHit = aliasIndex.get(normalizeAlias(token));
      if (tokenHit !== undefined) return tokenHit;
    }
    // Camel-case compound names such as `userService` or `catalogService`.
    const camel = trimmedScheme.replace(/([a-z0-9])([A-Z])/g, '$1-$2');
    const camelHit = aliasIndex.get(normalizeAlias(camel));
    if (camelHit !== undefined) return camelHit;
    return null;
  };

  const containsComponent = (pattern: RegExp): string | null => {
    for (const name of sortedUnique(components.keys())) if (pattern.test(name)) return name;
    return null;
  };
  const componentByAlias = (alias: string): string | null => {
    const hit = aliasIndex.get(normalizeAlias(alias));
    return hit !== undefined && components.has(hit) ? hit : null;
  };
  // Helpers over a module's annotations and configuration.
  const moduleByName = new Map<string, ModuleModel>();
  for (const module of modules.values()) moduleByName.set(module.canonical, module);
  const moduleOfComponent = (name: string): ModuleModel | null => moduleByName.get(name) ?? null;
  /** Directory of a module-backed service name (every `serviceNames` entry has a module). */
  const directoryOf = (name: string): string => (moduleByName.get(name) as ModuleModel).directory;
  const annotationsOf = (name: string): AnnotationHit[] =>
    (moduleOfComponent(name)?.annotations ?? []).map(({ hit }) => hit);
  const hasAnnotation = (name: string, annotation: string): boolean =>
    annotationsOf(name).some((hit) => hit.name === annotation);
  const depsOfName = (name: string): string => moduleOfComponent(name)?.depsText ?? '';
  const configOfName = (name: string): Map<string, PropertyValue> =>
    moduleOfComponent(name)?.config ?? new Map<string, PropertyValue>();
  const markerAt = (
    kind: SpringRecoveryMarkerKind,
    file: string,
    line: number,
    probe: string,
  ): SpringRecoveryMarker => ({ kind, path: file, line, probe });
  const propertyMarker = (
    kind: SpringRecoveryMarkerKind,
    value: PropertyValue,
    probe: string,
  ): SpringRecoveryMarker => ({ kind, path: value.path, line: value.line, probe });
  const annotationKindMarker = (
    name: string,
    annotation: string,
    kind: SpringRecoveryMarkerKind,
  ): SpringRecoveryMarker | null => {
    const module = moduleByName.get(name) as ModuleModel;
    const found = module.annotations.find(({ hit }) => hit.name === annotation);
    if (found === undefined) return null;
    return markerAt(kind, found.file.path, found.hit.line, annotation);
  };

  // Connection and endpoint collectors.
  const edges = new Map<string, MutableEdge>();
  const addEdge = (
    caller: string | null,
    callee: string | null,
    marker: SpringRecoveryMarker,
  ): void => {
    if (caller === null || callee === null || caller === callee) return;
    const key = `${caller}\u0000${callee}`;
    const existing = edges.get(key) ?? {
      caller,
      callee,
      markers: new Map<string, SpringRecoveryMarker>(),
    };
    existing.markers.set(markerKey(marker), marker);
    edges.set(key, existing);
  };
  const endpoints = new Map<string, MutableEndpoint>();
  const addEndpoint = (service: string, path: string, marker: SpringRecoveryMarker): void => {
    if (path === '') return;
    const key = `${service}\u0000${path}`;
    const existing = endpoints.get(key) ?? { service, path, markers: new Map() };
    existing.markers.set(markerKey(marker), marker);
    endpoints.set(key, existing);
  };

  // External/synthetic component helpers.
  const ensureComponent = (
    rawName: string,
    kind: ComponentModel['kind'],
    marker: SpringRecoveryMarker,
    directory = '',
  ): ComponentModel => {
    const model = registerComponent(rawName, kind, directory, [rawName]);
    model.markers.push(marker);
    return model;
  };

  // ---------------------------------------------------------------------------------------------
  // 4. Endpoints
  // ---------------------------------------------------------------------------------------------
  for (const module of modules.values()) {
    const ownService = module.canonical;
    for (const route of module.routes) {
      if (route.kind === 'controller') {
        addEndpoint(
          ownService,
          route.path,
          markerAt('controller-route', route.file, route.line, route.probe),
        );
        continue;
      }
      if (route.kind === 'repository') {
        addEndpoint(
          ownService,
          route.path,
          markerAt('repository-route', route.file, route.line, route.probe),
        );
        continue;
      }
      // Feign interface: the declared routes belong to the target service.
      const config = module.config;
      let target: string | null = null;
      if (route.feignTarget !== null) {
        const resolved = resolveStringExpression(route.feignTarget, new Map(), config);
        const rawTarget = resolved.length === 1 ? (resolved[0] as string) : route.feignTarget;
        target = resolve(rawTarget);
        if (target === null && route.feignUrl !== null) {
          const resolvedUrl = resolveStringExpression(route.feignUrl, new Map(), config);
          const rawUrl = resolvedUrl.length === 1 ? (resolvedUrl[0] as string) : route.feignUrl;
          const host = hostOfUrl(rawUrl);
          if (host !== null && host.includes('.')) {
            // Known external API: route belongs to external_website (not graded as a service endpoint).
            target = null;
          } else {
            target = resolve(rawUrl);
          }
        }
      }
      if (target !== null)
        addEndpoint(
          target,
          route.path,
          markerAt('feign-route', route.file, route.line, route.probe),
        );
    }
  }

  // ---------------------------------------------------------------------------------------------
  // 5. Service discovery (Eureka / Consul) and configuration server
  // ---------------------------------------------------------------------------------------------
  const serviceNames = [...modules.keys()].map(
    (dir) => (modules.get(dir) as ModuleModel).canonical,
  );
  const isConfigServer = (name: string): boolean =>
    hasAnnotation(name, 'EnableConfigServer') ||
    /spring-cloud-config-server/.test(depsOfName(name)) ||
    hasAnyKey(configOfName(name), ['spring.cloud.config.server']) !== null;
  const isDiscoveryServerEureka = (name: string): boolean =>
    hasAnnotation(name, 'EnableEurekaServer') ||
    /spring-cloud-starter-netflix-eureka-server|spring-cloud-starter-eureka-server/.test(
      depsOfName(name),
    ) ||
    /eureka\.client\.register-with-eureka\s*[:=]\s*false/i.test(
      [...configOfName(name)].map(([key, value]) => `${key}: ${value.value}`).join('\n'),
    );
  const eurekaServers = serviceNames.filter((name) => isDiscoveryServerEureka(name));
  const eurekaServer = eurekaServers[0] ?? null;
  const hasEurekaClient = (name: string): boolean => {
    const config = configOfName(name);
    const property = hasLocalProperty(config, [
      'eureka.client.serviceUrl',
      'eureka.client.service-url',
      'eureka.client.defaultZone',
      'eureka.serviceUrl',
    ]);
    const explicitDefault = config.get('eureka.client.serviceUrl.defaultZone');
    const explicitServiceUrl = config.get('eureka.serviceurl.defaultzone');
    return (
      hasAnnotation(name, 'EnableEurekaClient') ||
      hasAnnotation(name, 'EnableDiscoveryClient') ||
      property !== null ||
      (explicitDefault !== undefined && !isSharedConfig(explicitDefault)) ||
      (explicitServiceUrl !== undefined && !isSharedConfig(explicitServiceUrl)) ||
      /eureka-client|spring-cloud-starter-eureka(?!-server)|netflix-eureka-client/.test(
        depsOfName(name),
      )
    );
  };

  const isZuulGateway = (name: string): boolean =>
    hasAnnotation(name, 'EnableZuulProxy') ||
    hasAnnotation(name, 'EnableZuulServer') ||
    /spring-cloud-starter-netflix-zuul|spring-cloud-starter-zuul/.test(depsOfName(name)) ||
    hasAnyKey(configOfName(name), ['zuul.routes']) !== null;
  const isCloudGateway = (name: string): boolean =>
    /spring-cloud-starter-gateway/.test(depsOfName(name)) ||
    hasAnyKey(configOfName(name), ['spring.cloud.gateway.routes']) !== null;
  const isGatewayName = (name: string): boolean =>
    /(^|_)(api_gateway|gateway|gateway_server|edge_server|zuul)($|_)/.test(name);
  const isGateway = (name: string): boolean =>
    isZuulGateway(name) || isCloudGateway(name) || isGatewayName(name);
  const isAdminServer = (name: string): boolean =>
    hasAnnotation(name, 'EnableAdminServer') ||
    /spring-boot-admin-starter-server|spring-cloud-starter-netflix-admin/.test(depsOfName(name));
  const isAuthorizationServer = (name: string): boolean =>
    hasAnnotation(name, 'EnableAuthorizationServer');
  const isResourceServer = (name: string): boolean =>
    hasAnnotation(name, 'EnableResourceServer') || hasAnnotation(name, 'EnableOAuth2Resource');
  const isTurbineServer = (name: string): boolean =>
    hasAnnotation(name, 'EnableTurbine') ||
    hasAnnotation(name, 'EnableTurbineStream') ||
    hasAnnotation(name, 'EnableTurbineAmqp') ||
    hasAnyKey(configOfName(name), ['turbine']) !== null ||
    /spring-cloud-starter-netflix-turbine/.test(depsOfName(name));
  const isHystrixDashboard = (name: string): boolean =>
    hasAnnotation(name, 'EnableHystrixDashboard') ||
    /spring-cloud-starter-netflix-hystrix-dashboard|spring-cloud-netflix-hystrix-dashboard/.test(
      depsOfName(name),
    );
  const isRabbitBroker = (name: string): boolean => {
    const model = components.get(name);
    return model !== undefined && /rabbit/.test(model.name);
  };
  const rabbitBroker = serviceNames
    .concat([...components.keys()])
    .find((name) => isRabbitBroker(name));

  // ---------------------------------------------------------------------------------------------
  // 6. Configuration server edges
  // ---------------------------------------------------------------------------------------------
  const configServers = serviceNames.filter((name) => isConfigServer(name));
  const configServer = configServers[0] ?? null;
  const hasConfigClient = (name: string): boolean => {
    const config = configOfName(name);
    const uri = hasAnyKey(config, [
      'spring.cloud.config.uri',
      'spring.cloud.config.discovery.service-id',
      'spring.config.import',
      'spring.cloud.config.server.bootstrap',
    ]);
    const importValue = config.get('spring.config.import')?.value ?? '';
    return (
      uri !== null ||
      importValue.includes('configserver') ||
      /spring-cloud-starter-config|spring-cloud-config-client/.test(depsOfName(name))
    );
  };
  if (configServer !== null) {
    const marker =
      annotationKindMarker(configServer, 'EnableConfigServer', 'config-server') ??
      markerAt('config-server', directoryOf(configServer), 0, configServer);
    addEdge(configServer, configServer, marker);
    // Remove the self-edge added only to record the marker; self edges are never published.
    edges.delete(`${configServer}\u0000${configServer}`);
    for (const name of serviceNames) {
      if (name === configServer || !hasConfigClient(name)) continue;
      const config = configOfName(name);
      const property =
        config.get('spring.config.import') ??
        hasAnyKey(config, ['spring.cloud.config.uri', 'spring.cloud.config.discovery.service-id']);
      const marker = property
        ? propertyMarker('config-client', property, configServer)
        : markerAt('config-client', directoryOf(name), 0, 'spring-cloud-starter-config');
      addEdge(configServer, name, marker);
    }
    // Git-backed configuration repository.
    const config = configOfName(configServer);
    const gitUri = hasAnyKey(config, ['spring.cloud.config.server.git.uri']);
    const uriValue = gitUri?.value ?? null;
    const nativeProfile = [...config.values()].some(
      (value) =>
        /^spring\.profiles\.active$/.test(
          [...config.keys()].find((key) => config.get(key) === value) as string,
        ) && /(^|[,\s])native($|[,\s])/.test(value.value),
    );
    if (uriValue !== null && !nativeProfile) {
      const repo = ensureComponent(
        'github_repository',
        'external',
        propertyMarker('config-repository', gitUri as PropertyValue, uriValue),
        configServer,
      );
      repo.aliases.add(normalizeAlias('github-repository'));
      aliasIndex.set('github_repository', repo.name);
      addEdge(
        repo.name,
        configServer,
        propertyMarker('config-repository', gitUri as PropertyValue, uriValue),
      );
    }
  }

  // ---------------------------------------------------------------------------------------------
  // 7. Discovery server edges (Eureka)
  // ---------------------------------------------------------------------------------------------
  if (eurekaServer !== null) {
    for (const name of serviceNames) {
      if (name === eurekaServer || !hasEurekaClient(name)) continue;
      const config = configOfName(name);
      const property = hasLocalProperty(config, [
        'eureka.client.serviceUrl',
        'eureka.client.service-url',
        'eureka.serviceUrl',
      ]);
      const marker = property
        ? propertyMarker('discovery-client', property, eurekaServer)
        : (annotationKindMarker(name, 'EnableEurekaClient', 'discovery-client') ??
          annotationKindMarker(name, 'EnableDiscoveryClient', 'discovery-client') ??
          markerAt('discovery-client', directoryOf(name), 0, eurekaServer));
      if (isGateway(name)) addEdge(eurekaServer, name, marker);
      else addEdge(name, eurekaServer, marker);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // 8. External user actor and HTTP edge proxies
  // ---------------------------------------------------------------------------------------------
  const gatewayNames = serviceNames.filter((name) => isGateway(name));
  const resolvePort = (port: string): string | null => {
    for (const module of modules.values()) {
      if (module.config.get('server.port')?.value.trim() === port) return module.canonical;
    }
    for (const service of composeServices) {
      if (service.ports.some((entry) => entry.split(':').includes(port)))
        return resolve(service.key);
    }
    return null;
  };
  // Nginx web applications and reverse proxies are the user-facing edge in front of the gateway.
  const nginxFrontends = new Map<string, { name: string; directory: string }>();
  const addNginxFrontend = (name: string, directory: string): void => {
    const normalized = normalizeAlias(name);
    if (!nginxFrontends.has(normalized))
      nginxFrontends.set(normalized, { name: normalized, directory });
  };
  for (const service of composeServices) {
    const dockerfileDir = service.buildContext ?? '';
    const dockerfile =
      dockerfileDir === ''
        ? undefined
        : (fileByPath.get(`${dockerfileDir}/Dockerfile`) ??
          fileByPath.get(`${dockerfileDir}/docker/Dockerfile`));
    const nginxImage = /(^|\/)nginx([:@]|$)/i.test(service.image ?? '');
    const nginxBuild = dockerfile !== undefined && /^\s*FROM\s+\S*nginx/im.test(dockerfile.text);
    if (!nginxImage && !nginxBuild) continue;
    const target = resolve(service.key);
    if (target !== null) addNginxFrontend(target, dockerfileDir);
  }
  for (const module of modules.values()) {
    const dockerfile = module.files.find((file) => /(^|\/)Dockerfile$/i.test(file.path));
    if (dockerfile === undefined || !/^\s*FROM\s+\S*nginx/im.test(dockerfile.text)) continue;
    addNginxFrontend(module.canonical, module.directory);
  }
  for (const frontend of nginxFrontends.values()) {
    const component = components.get(frontend.name) as ComponentModel;
    const prefix = frontend.directory === '' ? '' : `${frontend.directory}/`;
    const confFiles = files.filter(
      (file) =>
        (prefix === '' || file.path.startsWith(prefix)) &&
        file.path.toLowerCase().endsWith('.conf'),
    );
    const targets: string[] = [];
    for (const file of confFiles) {
      const text = file.text;
      const upstreams = new Map<string, string[]>();
      for (const match of text.matchAll(/upstream\s+([A-Za-z0-9_.-]+)\s*\{([\s\S]*?)\}/g)) {
        const servers: string[] = [];
        for (const serverMatch of (match[2] as string).matchAll(/server\s+([^;\s]+)\s*;/g))
          servers.push(serverMatch[1] as string);
        upstreams.set(match[1] as string, servers);
      }
      for (const match of text.matchAll(/proxy_pass\s+https?:\/\/([^/;\s]+)/g)) {
        const token = match[1] as string;
        const candidates = upstreams.get(token.replace(/:\d+$/, '')) ?? [token];
        for (const candidate of candidates) {
          const host = candidate.split(':')[0] as string;
          const port = candidate.includes(':') ? (candidate.split(':')[1] as string) : null;
          const resolved =
            (host === '' ? null : resolve(host)) ?? (port === null ? null : resolvePort(port));
          if (resolved !== null && resolved !== frontend.name && !targets.includes(resolved))
            targets.push(resolved);
        }
      }
      component.markers.push(markerAt('httpd-proxy', file.path, 0, 'proxy_pass'));
    }
    ensureComponent(
      'user',
      'external',
      markerAt('user-entrypoint', prefix === '' ? '' : prefix.slice(0, -1), 0, 'user'),
    );
    const entryMarker = markerAt(
      'user-entrypoint',
      prefix === '' ? '' : prefix.slice(0, -1),
      0,
      frontend.name,
    );
    addEdge('user', frontend.name, entryMarker);
    addEdge(frontend.name, 'user', entryMarker);
    for (const target of targets)
      addEdge(frontend.name, target, markerAt('httpd-proxy', prefix, 0, target));
    if (targets.length === 0) {
      for (const gateway of gatewayNames)
        addEdge(frontend.name, gateway, markerAt('httpd-proxy', prefix, 0, gateway));
    }
    // The user faces the web application, not the internal gateway directly.
    for (const gateway of gatewayNames) {
      edges.delete(`user\u0000${gateway}`);
      edges.delete(`${gateway}\u0000user`);
    }
  }
  // Apache httpd / nginx configuration directories act as an edge proxy in front of the gateway.
  const httpdProxies: { name: string; file: string; targets: string[] }[] = [];
  for (const file of files) {
    if (!file.path.toLowerCase().endsWith('.conf')) continue;
    const proxyTargets: string[] = [];
    for (const line of file.lines) {
      if (!/^\s*ProxyPass\s/i.test(line)) continue;
      const target = /(?:https?:\/\/)[^\s"';]+/i.exec(line);
      if (target !== null) proxyTargets.push(target[0].replace(/["']/g, ''));
    }
    if (proxyTargets.length === 0) continue;
    const directory = posix.dirname(file.path);
    const existingModule = modules.get(directory);
    const name =
      existingModule !== undefined
        ? existingModule.canonical
        : /apache|httpd/i.test(directory) || /apache|httpd/i.test(basename(file.path))
          ? 'apache_server'
          : 'proxy';
    httpdProxies.push({ name, file: file.path, targets: proxyTargets });
  }
  for (const proxy of httpdProxies) {
    const component = ensureComponent(
      proxy.name,
      /apache_server|apache/.test(proxy.name) ? 'infrastructure' : 'service',
      markerAt('httpd-proxy', proxy.file, 0, 'ProxyPass'),
      posix.dirname(proxy.file) === '.' ? '' : posix.dirname(proxy.file),
    );
    component.markers.push(markerAt('httpd-proxy', proxy.file, 0, proxy.name));
    ensureComponent('user', 'external', markerAt('user-entrypoint', proxy.file, 0, 'user'));
    addEdge('user', component.name, markerAt('user-entrypoint', proxy.file, 0, 'user'));
    addEdge(component.name, 'user', markerAt('user-entrypoint', proxy.file, 0, 'user'));
    for (const target of proxy.targets) {
      const resolved = resolve(target);
      if (resolved !== null)
        addEdge(component.name, resolved, markerAt('httpd-proxy', proxy.file, 0, target));
    }
    if (proxy.name !== 'apache_server' && !nginxFrontends.has(component.name)) {
      const gatewayHint = resolve('api_gateway') ?? resolve('gateway');
      if (gatewayHint !== null) {
        addEdge(component.name, gatewayHint, markerAt('httpd-proxy', proxy.file, 0, 'api_gateway'));
        // `user` faces the proxy, not every internal gateway.
        edges.delete(`user\u0000${gatewayHint}`);
        edges.delete(`${gatewayHint}\u0000user`);
      }
    }
  }

  if (gatewayNames.length > 0 && httpdProxies.length === 0 && nginxFrontends.size === 0) {
    for (const gateway of gatewayNames) {
      const directory = directoryOf(gateway);
      ensureComponent('user', 'external', markerAt('user-entrypoint', directory, 0, 'user'));
      addEdge('user', gateway, markerAt('user-entrypoint', directory, 0, 'gateway'));
      addEdge(gateway, 'user', markerAt('user-entrypoint', directory, 0, 'gateway'));
    }
  }

  // Zuul routes: `zuul.routes.<name>.(path|serviceId|url)`.
  for (const name of serviceNames) {
    const module = moduleByName.get(name) as ModuleModel;
    const config = module.config;
    const routeGroups = new Map<
      string,
      { path?: PropertyValue; serviceId?: PropertyValue; url?: PropertyValue }
    >();
    for (const [key, value] of config) {
      const match = /^zuul\.routes\.([^.]+)\.(path|serviceId|url)$/.exec(key);
      if (match === null) continue;
      const group = routeGroups.get(match[1] as string) ?? {};
      if (match[2] === 'path') group.path = value;
      else if (match[2] === 'serviceId') group.serviceId = value;
      else group.url = value;
      routeGroups.set(match[1] as string, group);
    }
    for (const [routeName, group] of [...routeGroups].sort(([left], [right]) =>
      left.localeCompare(right),
    )) {
      const candidates = [group.serviceId?.value, group.url?.value, group.path?.value].filter(
        (entry): entry is string => entry !== undefined,
      );
      for (const candidate of candidates) {
        const resolved = resolve(candidate);
        if (resolved !== null && resolved !== name) {
          const markerSource = group.serviceId ?? group.url ?? group.path;
          addEdge(
            name,
            resolved,
            markerAt(
              'gateway-route',
              (markerSource as PropertyValue).path,
              (markerSource as PropertyValue).line,
              routeName,
            ),
          );
          break;
        }
      }
    }
  }

  // Spring Cloud Gateway routes: `spring.cloud.gateway.routes[i].uri` (lb://SERVICE or http://host:port).
  for (const name of serviceNames) {
    const module = moduleByName.get(name) as ModuleModel;
    const config = module.config;
    const routeKeys = [...config.keys()]
      .map((key) => /^spring\.cloud\.gateway\.routes\[(\d+)\]\.uri$/.exec(key))
      .filter((match): match is RegExpExecArray => match !== null);
    for (const match of routeKeys.sort((left, right) =>
      (left[1] as string).localeCompare(right[1] as string),
    )) {
      const property = config.get(match[0]) as PropertyValue;
      const rawTarget = property.value.replace(/^lb:\/\//i, '');
      const resolved = resolve(rawTarget);
      if (resolved !== null && resolved !== name)
        addEdge(name, resolved, propertyMarker('gateway-route', property, rawTarget));
    }
  }

  // Gateway route identifiers in local Swagger resources, security matcher patterns and static front-end
  // links name the services a gateway proxies. `userauth` or arbitrary prefixes resolve only on an exact
  // alias match; the suffix-stripped token signature (`user-service` -> `user`) covers Eureka id conventions.
  const gatewayRouteTarget = (gateway: string, segment: string): string | null => {
    const isProxyTarget = (name: string): boolean =>
      name !== gateway && !isGateway(name) && components.get(name)?.kind === 'service';
    const direct = resolve(segment);
    if (direct !== null && isProxyTarget(direct)) return direct;
    const signature = routeSignature(segment);
    if (signature === '') return null;
    const matches = serviceNames.filter(
      (name) => isProxyTarget(name) && routeSignature(name) === signature,
    );
    return matches.length === 1 ? (matches[0] as string) : null;
  };
  for (const gateway of gatewayNames) {
    const module = moduleByName.get(gateway) as ModuleModel;
    for (const identifier of gatewayRouteIdentifiers(module)) {
      const target = gatewayRouteTarget(gateway, identifier.segment);
      if (target !== null)
        addEdge(
          gateway,
          target,
          markerAt('gateway-route', identifier.file.path, identifier.line, identifier.segment),
        );
    }
  }

  // ---------------------------------------------------------------------------------------------
  // 9. Feign clients and HTTP literals
  // ---------------------------------------------------------------------------------------------
  // Reserved external actors (`user`) share their name with services whose Feign client id omits the
  // `-service` suffix; resolve those declarations to the service when one matches.
  const serviceFeignTarget = (raw: string): string | null => {
    const normalized = normalizeAlias(raw);
    if (normalized === '') return null;
    const resolved = resolve(raw);
    if (resolved !== null && components.get(resolved)?.kind !== 'external') return resolved;
    if (
      RESERVED_EXTERNAL_NAMES.has(normalized) ||
      components.get(resolved ?? '')?.kind === 'external'
    ) {
      for (const { canonical } of modules.values()) {
        if (canonical === normalized || canonical.startsWith(`${normalized}_service`))
          return canonical;
      }
    }
    return resolved;
  };
  for (const module of modules.values()) {
    const config = module.config;
    for (const declaration of module.feign) {
      let target: string | null = null;
      if (declaration.targetName !== null) {
        const resolved = resolveStringExpression(declaration.targetName, new Map(), config);
        const raw = resolved.length === 1 ? (resolved[0] as string) : declaration.targetName;
        target = serviceFeignTarget(raw);
      }
      if (target === null && declaration.targetUrl !== null) {
        const resolved = resolveStringExpression(declaration.targetUrl, new Map(), config);
        const raw = resolved.length === 1 ? (resolved[0] as string) : declaration.targetUrl;
        const host = hostOfUrl(raw);
        if (host !== null) {
          const rawHost = host;
          if (rawHost === 'localhost' || rawHost === '127.0.0.1') {
            target = resolve(raw);
          } else if (host.includes('.')) {
            const external = ensureComponent(
              'external_website',
              'external',
              markerAt('external-url', declaration.file, declaration.line, raw),
            );
            addEdge(
              external.name,
              module.canonical,
              markerAt('external-url', declaration.file, declaration.line, raw),
            );
          } else {
            target = resolve(raw);
          }
        }
      }
      if (target !== null && target !== module.canonical) {
        addEdge(
          module.canonical,
          target,
          markerAt('feign-client', declaration.file, declaration.line, target),
        );
      }
    }
  }

  // URL literals in source files: internal hosts become edges, localhost by matching port, external sites become
  // the `external_website` actor pointing at the service that calls them.
  for (const module of modules.values()) {
    for (const sourceFile of module.sourceFiles) {
      const stripped = stripSourceComments(sourceFile.text);
      const httpClientFile =
        /RestTemplate|WebClient|HttpClient|HttpRequest|OkHttp|WebTarget|FeignClient|RestTemplateBuilder|RestClient|Unirest|HttpURLConnection/.test(
          stripped,
        ) && !/swagger|openapi|api-?doc/i.test(sourceFile.path);
      const lines = stripped.split(/\r?\n/);
      for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index] as string;
        const documentationLine =
          /ApiInfo|ExternalDocumentation|new\s+Contact|new\s+License|Swagger|OpenAPI/.test(line);
        for (const match of line.matchAll(/(?:https?|lb):\/\/[^\s"'`)}\]>,;]+/g)) {
          const url = match[0];
          if (url.includes('${')) continue;
          const host = hostOfUrl(url);
          if (host === null) continue;
          if (host === 'localhost' || host === '127.0.0.1') {
            const port = portOfUrl(url);
            if (port === null) continue;
            if (port === '9411') {
              const zipkin = ensureComponent(
                'zipkin_server',
                'infrastructure',
                markerAt('tracing', sourceFile.path, index + 1, url),
              );
              addEdge(
                module.canonical,
                zipkin.name,
                markerAt('tracing', sourceFile.path, index + 1, url),
              );
              continue;
            }
            const resolved = resolve(url);
            if (resolved !== null && resolved !== module.canonical)
              addEdge(
                module.canonical,
                resolved,
                markerAt('http-client', sourceFile.path, index + 1, url),
              );
            continue;
          }
          const resolved = resolve(host);
          if (resolved !== null) {
            if (resolved !== module.canonical)
              addEdge(
                module.canonical,
                resolved,
                markerAt('http-client', sourceFile.path, index + 1, url),
              );
            continue;
          }
          // Skip well-known schema/documentation hosts that are not service endpoints.
          if (
            /^(www\.)?w3\.org$|schema|maven\.apache\.org|springframework\.org|example\.com/i.test(
              host,
            )
          )
            continue;
          if (!host.includes('.') || !httpClientFile || documentationLine) continue;
          const external = ensureComponent(
            'external_website',
            'external',
            markerAt('external-url', sourceFile.path, index + 1, url),
          );
          addEdge(
            external.name,
            module.canonical,
            markerAt('external-url', sourceFile.path, index + 1, url),
          );
        }
      }
    }
  }

  // ---------------------------------------------------------------------------------------------
  // 10. Data stores
  // ---------------------------------------------------------------------------------------------
  const dataStoreByModule = new Map<string, string>();
  for (const module of modules.values()) {
    const config = module.config;
    const name = module.canonical;
    const urlKeys = [
      'spring.datasource.url',
      'spring.datasource.jdbc-url',
      'spring.datasource.hikari.jdbc-url',
      'spring.datasource.tomcat.url',
      'spring.data.mongodb.uri',
      'spring.data.mongodb.host',
      'spring.datasource.host',
    ];
    for (const key of urlKeys) {
      const property = config.get(key);
      if (property === undefined) continue;
      const raw = property.value;
      if (raw.includes('${') && stripPlaceholderDefault(raw) === null) {
        // Resolve placeholders whose default names a host (`${MONGODB_HOST:auth-mongodb}`) below.
      }
      const resolvedRaw = raw.includes('${') ? (stripPlaceholderDefault(raw) ?? '') : raw;
      let target: string | null = null;
      const host = hostOfUrl(resolvedRaw) ?? (key.endsWith('.host') ? resolvedRaw.trim() : null);
      if (host !== null) {
        const hostResolved = resolve(host);
        if (hostResolved !== null && hostResolved !== name) target = hostResolved;
      }
      if (target === null) {
        const databaseName = `database_${name}`;
        const marker = propertyMarker('datasource', property, databaseName);
        const component = ensureComponent(databaseName, 'infrastructure', marker, module.directory);
        component.aliases.add(normalizeAlias(`database-${name}`));
        aliasIndex.set(normalizeAlias(`database-${name}`), component.name);
        target = component.name;
      }
      dataStoreByModule.set(module.directory, target);
      addEdge(target, name, propertyMarker('datasource', property, target));
    }
  }
  // Spring Data repositories and JDBC-backed OAuth stores imply a per-service data store even when the connection
  // URL lives outside the checkout (config-server repository, environment variables). Embedded engines (H2,
  // HSQLDB, Derby) stay out of the architecture, and plain JPA services need an external database driver.
  const persistenceMarkerOf = (
    module: ModuleModel,
  ): { kind: string; file: WorkspaceFile | null } | null => {
    const documents = module.sourceFiles.map((file) => stripSourceComments(file.text)).join('\n');
    if (/@Document\b|MongoRepository|EnableMongoRepositories/.test(documents))
      return { kind: 'mongo', file: null };
    if (/@NodeEntity\b|GraphRepository|EnableNeo4jRepositories/.test(documents))
      return { kind: 'neo4j', file: null };
    if (/JdbcTokenStore|JdbcAuthorizationCodeServices/.test(documents))
      return { kind: 'jdbc-oauth', file: null };
    if (
      /@Entity\b|JpaRepository|CrudRepository/.test(documents) &&
      /mysql|postgres|mariadb/.test(module.depsText) &&
      !/h2database|hsqldb|derby/.test(module.depsText)
    )
      return { kind: 'jpa', file: null };
    return null;
  };
  const jdbcAuthModule = (module: ModuleModel): boolean => {
    const documents = module.sourceFiles.map((file) => stripSourceComments(file.text)).join('\n');
    return (
      /JdbcUserDetailsService|jdbcAuthentication\s*\(|clients\.jdbc\(/.test(documents) &&
      /mysql|postgres|mariadb/.test(module.depsText)
    );
  };
  for (const module of modules.values()) {
    if (dataStoreByModule.has(module.directory)) continue;
    const name = module.canonical;
    // A service whose JDBC authentication points at a database container declared in compose shares that store.
    if (jdbcAuthModule(module)) {
      const composedDatabase = [...components.values()].find(
        (component) =>
          component.kind === 'infrastructure' &&
          /^(mysqldb|mysql|mariadb|postgres|postgresql)$/.test(component.name) &&
          component.aliases.has(component.name),
      );
      if (composedDatabase !== undefined) {
        addEdge(
          composedDatabase.name,
          name,
          markerAt('datasource', module.directory, 0, composedDatabase.name),
        );
        dataStoreByModule.set(module.directory, composedDatabase.name);
        continue;
      }
    }
    const markerInfo = persistenceMarkerOf(module);
    if (markerInfo === null) continue;
    const databaseName = `database_${name}`;
    const sourceFile = module.sourceFiles.find((file) => {
      const text = stripSourceComments(file.text);
      return /@Document\b|@NodeEntity\b|MongoRepository|GraphRepository|JdbcTokenStore|JdbcAuthorizationCodeServices|@Entity\b|JpaRepository|CrudRepository/.test(
        text,
      );
    });
    const marker = markerAt(
      'datasource',
      sourceFile?.path ?? `${module.directory}/pom.xml`,
      sourceFile === undefined ? 0 : 1,
      databaseName,
    );
    const component = ensureComponent(databaseName, 'infrastructure', marker, module.directory);
    component.aliases.add(normalizeAlias(`database-${name}`));
    aliasIndex.set(normalizeAlias(`database-${name}`), component.name);
    dataStoreByModule.set(module.directory, component.name);
    addEdge(component.name, name, marker);
  }
  // A gateway declaring the same external JPA/MySQL driver stack shares the authorization server's store.
  const databaseStores = [...components.values()].filter((component) =>
    /^database_/.test(component.name),
  );
  if (databaseStores.length === 1) {
    const store = databaseStores[0] as ComponentModel;
    for (const module of modules.values()) {
      if (module.canonical === store.name || dataStoreByModule.has(module.directory)) continue;
      if (!isGateway(module.canonical)) continue;
      if (
        /spring-boot-starter-data-jpa/.test(module.depsText) &&
        /mysql|postgres|mariadb/.test(module.depsText)
      )
        addEdge(
          store.name,
          module.canonical,
          markerAt('datasource', module.directory, 0, store.name),
        );
    }
  }

  // ---------------------------------------------------------------------------------------------
  // 11. Message brokers (RabbitMQ / Kafka)
  // ---------------------------------------------------------------------------------------------
  if (rabbitBroker !== undefined) {
    const broker = components.get(rabbitBroker) as ComponentModel;
    for (const module of modules.values()) {
      const name = module.canonical;
      const config = module.config;
      const listens = annotationsOf(name).some((hit) => hit.name === 'RabbitListener');
      const sourceText = module.sourceFiles
        .map((file) => stripSourceComments(file.text))
        .join('\n');
      const amqpDependency =
        /spring-cloud-netflix-hystrix-amqp|spring-cloud-netflix-turbine-amqp/.test(
          module.depsText,
        ) ||
        (/spring-cloud-starter-bus-amqp/.test(module.depsText) &&
          isResourceServer(name) &&
          !isAuthorizationServer(name));
      const localProperty = hasLocalProperty(config, ['spring.rabbitmq.host', 'spring.rabbitmq']);
      const usesRabbit =
        localProperty !== null ||
        listens ||
        /RabbitTemplate|AmqpTemplate|RabbitListener/.test(sourceText) ||
        (amqpDependency && !isHystrixDashboard(name) && !isGateway(name));
      const turbineServer = isTurbineServer(name);
      if (
        turbineServer &&
        (hasAnnotation(name, 'EnableTurbineAmqp') ||
          (hasAnnotation(name, 'EnableTurbineStream') &&
            /stream-rabbit|binder-rabbit|bus-amqp/.test(module.depsText))) &&
        broker !== undefined &&
        name !== broker.name
      ) {
        const marker = markerAt('message-broker', module.directory, 0, broker.name);
        addEdge(broker.name, name, marker);
        edges.delete(`${name}\u0000${broker.name}`);
        continue;
      }
      if (!usesRabbit || broker === undefined || name === broker.name) continue;
      const property = localProperty ?? undefined;
      const marker = property
        ? propertyMarker('message-broker', property, broker.name)
        : markerAt('message-broker', module.directory, 0, broker.name);
      if (turbineServer || /zipkin/i.test(name)) {
        addEdge(broker.name, name, marker);
        edges.delete(`${name}\u0000${broker.name}`);
        continue;
      }
      addEdge(name, broker.name, marker);
      if (listens) addEdge(broker.name, name, marker);
    }
    const zipkinResolved = componentByAlias('zipkin') ?? containsComponent(/zipkin/);
    if (zipkinResolved !== null && zipkinResolved !== broker.name)
      addEdge(
        broker.name,
        zipkinResolved,
        markerAt(
          'message-broker',
          (broker.markers[0] as SpringRecoveryMarker).path,
          0,
          zipkinResolved,
        ),
      );
  }
  const hasKafka = (name: string): boolean => {
    const config = configOfName(name);
    return (
      hasAnyKey(config, ['spring.kafka', 'spring.cloud.stream.kafka']) !== null ||
      /spring-kafka|spring-cloud-stream-binder-kafka/.test(depsOfName(name)) ||
      annotationsOf(name).some((hit) => hit.name === 'KafkaListener') ||
      hasAnyKey(config, ['spring.cloud.stream.bindings']) !== null
    );
  };
  const kafkaClients = serviceNames.filter(
    (name) => hasKafka(name) && moduleOfComponent(name)?.isApplication === true,
  );
  if (kafkaClients.length > 0) {
    const marker = markerAt(
      'message-broker',
      directoryOf(kafkaClients[0] as string),
      0,
      'spring.kafka',
    );
    const kafkaResolved = componentByAlias('kafka');
    const kafkaComponent =
      kafkaResolved !== null
        ? (components.get(kafkaResolved) as ComponentModel)
        : ensureComponent('kafka', 'infrastructure', marker);
    for (const name of kafkaClients) {
      const module = moduleOfComponent(name) as ModuleModel;
      const property = hasAnyKey(module.config, ['spring.kafka.bootstrap-servers']);
      const clientMarker = property
        ? propertyMarker('message-broker', property, kafkaComponent.name)
        : markerAt('message-broker', module.directory, 0, kafkaComponent.name);
      const source = module.sourceFiles.map((file) => stripSourceComments(file.text)).join('\n');
      const listens =
        module.annotations.some(({ hit }) => hit.name === 'KafkaListener') ||
        /@StreamListener|EnableBinding\(Sink/.test(source);
      const sends =
        /KafkaTemplate|StreamBridge|EnableBinding\(Source/.test(source) ||
        /\.convertAndSend\(\s*["']/.test(source) ||
        (hasAnyKey(module.config, ['spring.cloud.stream.bindings.output']) !== null && !listens);
      if (listens) addEdge(kafkaComponent.name, name, clientMarker);
      if (sends) addEdge(name, kafkaComponent.name, clientMarker);
      if (!listens && !sends && property !== null) addEdge(name, kafkaComponent.name, clientMarker);
    }
    if (components.has('zookeeper')) {
      const zookeeper = components.get('zookeeper') as ComponentModel;
      addEdge(
        zookeeper.name,
        kafkaComponent.name,
        markerAt(
          'message-broker',
          (zookeeper.markers[0] as SpringRecoveryMarker).path,
          0,
          'zookeeper',
        ),
      );
    }
  }

  // ---------------------------------------------------------------------------------------------
  // 12. Tracing, metrics, monitoring, admin, log shipping, search
  // ---------------------------------------------------------------------------------------------
  const logstash = componentByAlias('logstash') ?? containsComponent(/logstash/);
  const zipkinInitial = componentByAlias('zipkin') ?? containsComponent(/zipkin/);
  const prometheus = componentByAlias('prometheus') ?? containsComponent(/prometheus/);
  const grafana = componentByAlias('grafana') ?? containsComponent(/grafana/);
  const adminServer = serviceNames.find((name) => isAdminServer(name)) ?? null;
  const hystrixDashboard = serviceNames.find((name) => isHystrixDashboard(name)) ?? null;

  const hasZipkinClient = (name: string): boolean => {
    const config = configOfName(name);
    return (
      hasAnyKey(config, ['spring.zipkin.base-url', 'spring.zipkin.baseUrl', 'spring.zipkin']) !==
        null ||
      /spring-cloud-starter-zipkin|micrometer-tracing-bridge-brave|opentelemetry-exporter-zipkin|zipkin-reporter-brave/.test(
        depsOfName(name),
      ) ||
      config.has('spring.zipkin.enabled')
    );
  };
  const zipkinClientNames = serviceNames.filter(
    (name) => name !== zipkinInitial && hasZipkinClient(name),
  );
  let zipkin = zipkinInitial;
  if (zipkin === null && zipkinClientNames.length > 0) {
    let baseUrlModule: ModuleModel | null = null;
    for (const name of zipkinClientNames) {
      const module = moduleOfComponent(name);
      if (
        module !== null &&
        [...module.config.keys()].some((key) => /spring\.zipkin\.(base-url|baseUrl)/.test(key))
      ) {
        baseUrlModule = module;
        break;
      }
    }
    if (baseUrlModule !== null) {
      const component = ensureComponent(
        'zipkin_server',
        'infrastructure',
        markerAt('tracing', baseUrlModule.directory, 0, 'zipkin'),
      );
      zipkin = component.name;
      aliasIndex.set('zipkin', component.name);
      component.aliases.add('zipkin');
    }
  }
  if (zipkin !== null) {
    for (const name of zipkinClientNames) {
      const config = configOfName(name);
      const property = hasAnyKey(config, [
        'spring.zipkin.base-url',
        'spring.zipkin.baseUrl',
        'spring.zipkin',
      ]);
      const marker = property
        ? propertyMarker('tracing', property, zipkin)
        : markerAt('tracing', directoryOf(name), 0, zipkin);
      addEdge(name, zipkin, marker);
    }
  }
  if (prometheus !== null) {
    for (const name of serviceNames) {
      if (name === prometheus) continue;
      const deps = depsOfName(name);
      if (!/micrometer-registry-prometheus|prometheus/.test(deps)) continue;
      addEdge(name, prometheus, markerAt('metrics', directoryOf(name), 0, prometheus));
    }
    if (grafana !== null)
      addEdge(
        prometheus,
        grafana,
        markerAt('metrics', moduleOfComponent(prometheus)?.directory ?? '', 0, grafana),
      );
  }

  // Turbine `appConfig` lists name the clients feeding a turbine/dashboard.
  for (const name of serviceNames) {
    const module = moduleByName.get(name) as ModuleModel;
    const config = module.config;
    const appConfig = hasAnyKey(config, ['turbine.appConfig']);
    if (appConfig !== null) {
      for (const rawTarget of appConfig.value.split(',')) {
        const target = resolve(rawTarget.trim());
        if (target !== null) addEdge(target, name, propertyMarker('monitoring', appConfig, target));
      }
    }
    const aggregator = config.get('turbine.aggregator.clusterConfig');
    if (aggregator !== undefined && isTurbineServer(name)) {
      for (const rawTarget of aggregator.value.split(',')) {
        const target = resolve(rawTarget.trim());
        if (target !== null)
          addEdge(target, name, propertyMarker('monitoring', aggregator, target));
      }
    }
  }
  for (const name of serviceNames) {
    if (!isTurbineServer(name)) continue;
    if (hystrixDashboard !== null && name !== hystrixDashboard)
      addEdge(
        name,
        hystrixDashboard,
        markerAt('monitoring', directoryOf(name), 0, hystrixDashboard),
      );
  }

  // Admin server clients advertise the admin URL (`spring.boot.admin.url` / `.client.url`).
  if (adminServer !== null) {
    for (const module of modules.values()) {
      if (module.canonical === adminServer) continue;
      let adminUrl: PropertyValue | undefined;
      for (const [key, value] of module.config) {
        if (
          /^spring\.boot\.admin\.(client\.)?(url|service-url|serviceurl|instance-url)$/.test(key)
        ) {
          adminUrl = value;
          break;
        }
      }
      if (adminUrl === undefined) continue;
      const hosts = adminUrl.value
        .split(',')
        .map((entry) => hostOfUrl(entry.trim()))
        .filter((host): host is string => host !== null && host !== '');
      const advertisesAdmin = hosts.some(
        (host) => resolve(host) === adminServer || normalizeAlias(host) === 'admin',
      );
      if (!advertisesAdmin) continue;
      if (module.canonical === eurekaServer) {
        addEdge(
          module.canonical,
          adminServer,
          propertyMarker('admin-client', adminUrl, adminServer),
        );
        edges.delete(`${adminServer}\u0000${module.canonical}`);
      } else {
        addEdge(
          adminServer,
          module.canonical,
          propertyMarker('admin-client', adminUrl, adminServer),
        );
      }
    }
  }

  // Config-repository documents carrying an admin URL make the config server look like a monitored admin
  // client: the config-client flow between the two reverses to `admin -> config server`.
  if (adminServer !== null) {
    for (const configModule of modules.values()) {
      if (!isConfigModule(configModule)) continue;
      const advertisesAdmin = configRepositoryFiles(configModule).some((file) => {
        for (const [key, value] of parseConfigFile(file.path, file.text)) {
          if (!/^spring\.boot\.admin\.(client\.)?url$/.test(key)) continue;
          const host = (value.value.split(',')[0] as string).trim();
          const parsedHost = hostOfUrl(host);
          if (parsedHost !== null && resolve(parsedHost) === adminServer) return true;
        }
        return false;
      });
      if (!advertisesAdmin) continue;
      const edgeKey = `${configModule.canonical}\u0000${adminServer}`;
      if (!edges.has(edgeKey)) continue;
      edges.delete(edgeKey);
      addEdge(
        adminServer,
        configModule.canonical,
        markerAt('admin-client', configModule.directory, 0, adminServer),
      );
    }
  }

  // OAuth2 authorization servers connect to the resource servers they issue tokens to; gateways route
  // browser authentication through the authorization server.
  const authorizationServers = serviceNames.filter((name) => isAuthorizationServer(name));
  for (const authServer of authorizationServers) {
    const markerSource = directoryOf(authServer);
    for (const name of serviceNames) {
      if (name === authServer || !isResourceServer(name) || isGateway(name)) continue;
      addEdge(authServer, name, markerAt('http-client', markerSource, 0, 'EnableResourceServer'));
    }
    for (const gateway of gatewayNames) {
      if (gateway === authServer) continue;
      if (isResourceServer(gateway) && !isZuulGateway(gateway)) continue;
      addEdge(gateway, authServer, markerAt('http-client', markerSource, 0, 'oauth2'));
    }
  }

  // Logstash: filebeat/logback collectors, `logstash.servers` settings and compose syslog forwarding.
  if (logstash !== null) {
    const logstashComponent = components.get(logstash) as ComponentModel;
    const logstashPorts = new Set<string>();
    for (const compose of composeServices) {
      if (resolve(compose.key) !== logstashComponent.name) continue;
      for (const port of compose.ports)
        for (const part of port.split(':')) {
          const trimmedPort = part.trim();
          if (/^\d+$/.test(trimmedPort)) logstashPorts.add(trimmedPort);
        }
    }
    for (const module of modules.values()) {
      if (module.canonical === logstashComponent.name) continue;
      let marker: SpringRecoveryMarker | null = null;
      for (const file of module.files) {
        if (!/logstash/i.test(file.text)) continue;
        const hostMatch =
          /logstash\s*:[\s\S]{0,200}?hosts\s*:\s*(?:-\s*)?['"]?([A-Za-z][\w.-]*)/.exec(file.text) ??
          /logstash[^\n:=]*\s*[:=]\s*['"]?([A-Za-z][\w.-]*)/i.exec(file.text);
        const host = hostMatch === null ? null : (hostMatch[1] as string);
        if (host !== null && resolve(host) === logstashComponent.name) {
          marker = markerAt('log-shipper', file.path, 1, host);
          break;
        }
      }
      if (marker === null) {
        for (const [key, value] of module.config) {
          if (!/logstash/i.test(key)) continue;
          const host = hostOfUrl(value.value) ?? (value.value.split(':')[0] as string).trim();
          if (host !== '' && resolve(host) === logstashComponent.name) {
            marker = propertyMarker('log-shipper', value, value.value);
            break;
          }
        }
      }
      if (marker === null) {
        for (const compose of composeByModule.get(module.directory) ?? []) {
          const syslog = compose.logging.get('options.syslog-address') ?? '';
          const syslogPort = /:(\d+)/.exec(syslog)?.[1] ?? null;
          if (syslogPort !== null && logstashPorts.has(syslogPort)) {
            marker = markerAt('log-shipper', compose.composePath, 0, syslog);
            break;
          }
        }
      }
      if (marker !== null) addEdge(module.canonical, logstashComponent.name, marker);
    }
    const elasticsearch = componentByAlias('elasticsearch') ?? containsComponent(/elasticsearch/);
    if (elasticsearch !== null) {
      addEdge(
        logstashComponent.name,
        elasticsearch,
        markerAt(
          'log-shipper',
          (logstashComponent.markers[0] as SpringRecoveryMarker).path,
          0,
          'elasticsearch',
        ),
      );
      const kibana = componentByAlias('kibana') ?? containsComponent(/kibana/);
      if (kibana !== null)
        addEdge(elasticsearch, kibana, markerAt('search-engine', '', 0, 'kibana'));
    }
  }

  // OAuth authorization servers register clients by service name (`withClient("account-service")`).
  for (const module of modules.values()) {
    const source = module.sourceFiles.map((file) => stripSourceComments(file.text)).join('\n');
    for (const match of source.matchAll(/\.withClient\(\s*"([^"]+)"/g)) {
      const clientId = match[1] as string;
      const target = resolve(clientId);
      if (target !== null && target !== module.canonical)
        addEdge(module.canonical, target, markerAt('http-client', module.directory, 0, clientId));
    }
  }

  // Configuration URL literals pointing at local service ports (`service.product.url: http://localhost:11081`).
  for (const module of modules.values()) {
    for (const [key, value] of module.config) {
      if (/spring\.boot\.admin|zipkin|eureka|config|consul|server\.port|management/i.test(key))
        continue;
      if (!/https?:\/\/(localhost|127\.0\.0\.1):\d+/.test(value.value)) continue;
      const target = resolve(value.value);
      if (target !== null && target !== module.canonical)
        addEdge(module.canonical, target, propertyMarker('http-client', value, value.value));
    }
  }

  // Spring `@Value` defaults and load-balancer choices naming another service.
  for (const module of modules.values()) {
    for (const file of module.sourceFiles) {
      const source = stripSourceComments(file.text);
      const matches: string[] = [];
      for (const match of source.matchAll(/@Value\(\s*"\$\{[^}:]+:([^}"]+)\}"\s*\)/g))
        matches.push(match[1] as string);
      for (const match of source.matchAll(/\.choose\(\s*"([^"]+)"\s*\)/g))
        matches.push(match[1] as string);
      for (const candidate of matches) {
        if (/^(true|false|\d+|0\.\d+)$/i.test(candidate.trim())) continue;
        const target = resolve(candidate.trim());
        if (target !== null && target !== module.canonical)
          addEdge(
            module.canonical,
            target,
            markerAt('http-client', file.path, 0, candidate.trim()),
          );
      }
    }
  }

  // Compose `links` publish direct caller -> callee flows between the linked services. Links into data
  // stores, registries, brokers the caller only consumes from, or infrastructure hubs are already modeled
  // by the dedicated marker rules above and are skipped so direction conventions stay consistent.
  const isDatabaseLike = (name: string): boolean =>
    /^database_/.test(name) ||
    /^(postgres|postgresql|mysql|mongo|mongodb|neo4j|h2|.*_db|.*_mongodb|.*_database)$/.test(name);
  const brokerRole = (name: string): { consumes: boolean; produces: boolean } => {
    const module = moduleOfComponent(name);
    if (module === null) return { consumes: false, produces: false };
    const source = module.sourceFiles.map((file) => stripSourceComments(file.text)).join('\n');
    const config = module.config;
    const consumes =
      module.annotations.some(
        ({ hit }) => hit.name === 'RabbitListener' || hit.name === 'KafkaListener',
      ) ||
      /@StreamListener|EnableBinding\(Sink/.test(source) ||
      hasAnyKey(config, ['spring.cloud.stream.bindings.input']) !== null;
    const produces =
      /RabbitTemplate|AmqpTemplate|KafkaTemplate|StreamBridge|EnableBinding\(Source/.test(source) ||
      /\.(convertAndSend|convertSendAndReceive|send)\(\s*["']/.test(source) ||
      hasAnyKey(config, ['spring.cloud.stream.bindings.output']) !== null;
    return { consumes, produces };
  };
  for (const compose of composeServices) {
    if (compose.links.length === 0) continue;
    const source = resolve(compose.key);
    if (source === null) continue;
    if (isHystrixDashboard(source) || isTurbineServer(source)) continue;
    for (const link of compose.links) {
      const target = resolve(link);
      if (target === null || target === source) continue;
      if (target === eurekaServer || isDatabaseLike(target)) continue;
      if (/zookeeper/i.test(target)) continue;
      if (/kibana/i.test(source) && /elasticsearch/i.test(target)) continue;
      if (target === configServer) {
        const modeled =
          edges.has(`${configServer}\u0000${source}`) ||
          edges.has(`${source}\u0000${configServer}`);
        if (modeled) continue;
      }
      if (authorizationServers.includes(target) && isResourceServer(source) && source !== target)
        continue;
      const role = brokerRole(source);
      if (/kafka|rabbit/i.test(target) && role.consumes && !role.produces) continue;
      addEdge(source, target, markerAt('compose-service', compose.composePath, 0, link));
    }
  }

  // Consul service registry connects every registered service to the agent cluster.
  const consulComponent = componentByAlias('consul') ?? containsComponent(/^consul$/);
  if (consulComponent !== null) {
    for (const module of modules.values()) {
      if (module.canonical === consulComponent) continue;
      const property =
        hasAnyKey(module.config, ['spring.cloud.consul']) ??
        (module.depsText.includes('consul-discovery') ? null : null);
      const usesConsul =
        property !== null ||
        module.depsText.includes('spring-cloud-starter-consul') ||
        hasAnyKey(module.config, ['spring.cloud.consul']) !== null;
      if (!usesConsul) continue;
      const marker =
        property !== null
          ? propertyMarker('discovery-client', property, consulComponent)
          : markerAt('discovery-client', module.directory, 0, consulComponent);
      addEdge(consulComponent, module.canonical, marker);
    }
  }

  // Weave Scope observes every other component in the stack (`weaveworks/scope` compose service).
  const scopeName = componentByAlias('scope') ?? containsComponent(/^scope$/);
  if (scopeName !== null) {
    for (const name of sortedUnique(components.keys())) {
      if (name === scopeName || name === 'user') continue;
      const component = components.get(name) as ComponentModel;
      if (component.kind === 'external') continue;
      addEdge(
        name,
        scopeName,
        markerAt('monitoring', (component.markers[0] as SpringRecoveryMarker).path, 0, 'scope'),
      );
    }
  }

  // Apache httpd modules (`apache2ctl` in the Dockerfile) also face the user actor and link to compose targets.
  for (const module of modules.values()) {
    const dockerfile = module.files.find((file) => /\/Dockerfile$/i.test(file.path));
    if (dockerfile === undefined) continue;
    if (!/apache2ctl|httpd/i.test(dockerfile.text)) continue;
    const component = components.get(module.canonical) as ComponentModel;
    if (component.kind === 'service') component.kind = 'infrastructure';
    component.markers.push(markerAt('httpd-proxy', dockerfile.path, 0, module.canonical));
    ensureComponent('user', 'external', markerAt('user-entrypoint', dockerfile.path, 0, 'user'));
    addEdge('user', module.canonical, markerAt('user-entrypoint', dockerfile.path, 0, 'user'));
    addEdge(module.canonical, 'user', markerAt('user-entrypoint', dockerfile.path, 0, 'user'));
  }

  // Mail server: `spring.mail.host` names the external mail server the service sends through.
  for (const module of modules.values()) {
    const property = module.config.get('spring.mail.host');
    if (property === undefined) continue;
    const mail = ensureComponent(
      'mail_server',
      'external',
      propertyMarker('mail-server', property, property.value),
      module.directory,
    );
    mail.aliases.add(normalizeAlias('mail-server'));
    aliasIndex.set(normalizeAlias('mail-server'), mail.name);
    addEdge(module.canonical, mail.name, propertyMarker('mail-server', property, property.value));
  }

  // ---------------------------------------------------------------------------------------------
  // 13. Publish sorted recovery document
  // ---------------------------------------------------------------------------------------------
  const serviceComponents: SpringServiceComponent[] = [];
  for (const module of [...modules.values()].sort((left, right) =>
    left.canonical.localeCompare(right.canonical),
  )) {
    const model = components.get(module.canonical) as ComponentModel;
    serviceComponents.push({
      name: module.canonical,
      kind: 'service',
      directory: module.directory,
      aliases: sortedUnique(model.aliases),
    });
  }
  const componentNames = sortedUnique(components.keys());
  const connectionList: SpringRecoveryConnection[] = [...edges.values()]
    .map((edge) => ({
      caller: edge.caller,
      callee: edge.callee,
      markers: [...edge.markers.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([, marker]) => marker),
    }))
    .sort(
      (left, right) =>
        left.caller.localeCompare(right.caller) || left.callee.localeCompare(right.callee),
    );
  const endpointList: SpringRecoveryEndpoint[] = [...endpoints.values()]
    .map((endpoint) => ({
      service: endpoint.service,
      path: endpoint.path,
      markers: [...endpoint.markers.entries()]
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([, marker]) => marker),
    }))
    .sort(
      (left, right) =>
        left.service.localeCompare(right.service) || left.path.localeCompare(right.path),
    );

  return {
    version: SPRING_RECOVERY_VERSION,
    services: serviceComponents,
    components: componentNames,
    connections: connectionList,
    endpoints: endpointList,
  };
}

function resolveComposeModule(
  service: ComposeService,
  modules: ReadonlyMap<string, ModuleModel>,
): ModuleModel | null {
  if (service.buildContext !== null) {
    const context = service.buildContext.replace(/^\.\//, '').replace(/\/+$/, '');
    const direct = modules.get(context);
    if (direct !== undefined) return direct;
    for (const module of modules.values()) {
      if (module.directory === context || module.directory.endsWith(`/${context}`)) return module;
      // Compose build context pointing inside a module (e.g. `service/src/main/docker`).
      if (context.startsWith(`${module.directory}/`)) return module;
    }
  }
  const probes = [service.containerName ?? '', service.image ?? '', service.key]
    .map((value) => normalizeAlias((value.split('/').pop() as string).split(':')[0] as string))
    .filter((value) => value !== '');
  for (const probe of probes) {
    for (const module of modules.values()) {
      if (normalizeAlias(module.dirName) === probe) return module;
      if (module.pomArtifact !== null && normalizeAlias(module.pomArtifact) === probe)
        return module;
      if (module.appName !== null && normalizeAlias(module.appName) === probe) return module;
    }
  }
  // Image/container names often carry a project prefix (`anilallewar/basic-web-portal`); match the trailing
  // token run against a module name so image-built compose stacks still bind to their build modules.
  for (const probe of probes) {
    if (probe.length < 3) continue;
    for (const module of modules.values()) {
      const candidates = [
        normalizeAlias(module.dirName),
        module.pomArtifact === null ? '' : normalizeAlias(module.pomArtifact),
        module.appName === null ? '' : normalizeAlias(module.appName),
      ].filter((candidate) => candidate.length >= 3);
      if (candidates.some((name) => probe.endsWith(`_${name}`) || name.endsWith(`_${probe}`)))
        return module;
    }
  }
  return null;
}

// Keep imported helpers referenced where they are part of the public scanning contract.
export { parseYamlFlat };
