// @code-analyzer/intelligence — Spring/JVM workspace scanner and component-alias parsing (R-333)
//
// The recovery arm reads a Spring checkout through this layer: a YAML-subset flattener, a properties parser, a
// compose extractor, a comment-preserving Java/Kotlin scanner, annotation/route parsing and module metadata helpers.
// Every shape the parsers accept and every malformed shape they skip is pinned here with a synthetic workspace, so
// the recovery arm can trust the model it builds without a model call or network.

import { mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import {
  collectStringConstants,
  directoryKind,
  joinRoute,
  listWorkspaceFiles,
  normalizeComponentName,
  parseAnnotationArguments,
  parseComposeServices,
  parseConfigFile,
  parsePropertiesFlat,
  parseYamlFlat,
  pomArtifactId,
  pomFinalName,
  readWorkspace,
  relativeDirectory,
  resolveStringExpression,
  scanAnnotations,
  scanJavaFile,
  stripSourceComments,
  workspaceFileExists,
} from '../../../packages/intelligence/src/architecture/spring-workspace.js';

const scratch = mkdtempSync(join(tmpdir(), 'spring-workspace-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function write(root: string, relative: string, contents: string): string {
  const parts = relative.split('/');
  let directory = root;
  for (const part of parts.slice(0, -1)) {
    directory = join(directory, part);
    mkdirSync(directory, { recursive: true });
  }
  const path = join(directory, parts[parts.length - 1] as string);
  writeFileSync(path, contents, 'utf8');
  return path;
}

describe('workspace scanning', () => {
  it('normalizes component names and walks only text candidates', () => {
    expect(normalizeComponentName('  My--Service!! ')).toBe('my_service');
    expect(normalizeComponentName('___')).toBe('');

    const root = mkdtempSync(join(scratch, 'walk-'));
    write(root, 'services/api/src/App.java', 'class App {}\n');
    write(root, 'services/api/pom.xml', '<project/>\n');
    write(root, 'services/api/Dockerfile', 'FROM alpine\n');
    write(root, 'services/api/Makefile', 'all:\n');
    write(root, 'services/api/notes.bin', 'binary');
    write(root, 'services/api/noext', 'text');
    write(root, 'services/api/docs/schema.json', '{}\n');
    write(root, 'services/api/settings.ini', 'a=b\n');
    write(root, 'services/api/app.properties', 'a=b\n');
    write(root, 'services/api/chart.yaml', 'a: b\n');
    write(root, 'services/api/db.sql', 'select 1;\n');
    write(root, 'services/api/readme.txt', 'hello\n');
    write(root, 'services/api/run.sh', 'echo hi\n');
    write(root, 'services/api/build.gradle.kts', 'plugins {}\n');
    write(root, 'services/api/config.toml', 'a=1\n');
    write(root, 'services/api/app.conf', 'a 1\n');
    write(root, 'services/api/app.cfg', 'a=1\n');
    write(root, 'services/api/Main.kt', 'class Main\n');
    write(root, 'services/api/Main.groovy', 'class Main {}\n');
    write(root, 'node_modules/pkg/index.js', 'ignored\n');
    write(root, '.git/config', '[core]\n');
    write(root, '.github/workflows/ci.yml', 'on: push\n');
    write(root, 'target/classes/Main.java', 'ignored\n');
    write(root, 'dist/app.js', 'ignored\n');
    write(root, 'coverage/lcov.info', 'ignored\n');
    write(root, '.mvn/wrapper.properties', 'ignored\n');
    write(root, '.gradle/cache.txt', 'ignored\n');
    write(root, '.idea/workspace.xml', 'ignored\n');
    write(root, '.settings/org.eclipse', 'ignored\n');
    write(root, '.cache/item.txt', 'ignored\n');
    write(root, '__pycache__/x.txt', 'ignored\n');
    mkdirSync(join(root, 'empty-dir'));
    symlinkSync(join(root, 'services/api/src/App.java'), join(root, 'services/api/link.java'));
    const ignored = write(root, 'services/api/huge.java', 'x');
    truncateSync(ignored, 1_000_100);
    write(root, 'services/api/binary.properties', 'a\0b');
    write(root, 'services/api/.hidden', 'ignored');

    const listed = listWorkspaceFiles(root);
    expect(listed).toContain('services/api/src/App.java');
    expect(listed).toContain('services/api/pom.xml');
    expect(listed).toContain('services/api/Dockerfile');
    expect(listed).toContain('services/api/Makefile');
    expect(listed).toContain('services/api/docs/schema.json');
    expect(listed).toContain('services/api/app.properties');
    expect(listed).toContain('services/api/Main.kt');
    expect(listed).toContain('services/api/Main.groovy');
    expect(listed).not.toContain('services/api/notes.bin');
    expect(listed).not.toContain('services/api/noext');
    expect(listed).not.toContain('services/api/.hidden');
    expect(listed.some((entry) => entry.startsWith('node_modules/'))).toBe(false);
    expect(listed.some((entry) => entry.startsWith('.git/'))).toBe(false);

    const files = readWorkspace(root);
    expect(files.some((file) => file.path === 'services/api/huge.java')).toBe(false);
    expect(files.some((file) => file.path === 'services/api/binary.properties')).toBe(false);
    const app = files.find((file) => file.path === 'services/api/src/App.java');
    expect(app?.lines).toEqual(['class App {}', '']);
    expect(listWorkspaceFiles(join(root, 'does-not-exist'))).toEqual([]);
  });

  it('flattens the YAML subset with comments, lists, anchors and block scalars', () => {
    const flat = parseYamlFlat(
      [
        '%YAML 1.2',
        '---',
        '# a comment',
        'server:',
        '  port: 8080 # trailing comment',
        '  servlet:',
        '    context-path: "/uaa"',
        'spring:',
        '  application:',
        "    name: 'orders'",
        '  profiles:',
        '    active: native, cloud',
        '  rabbitmq:',
        '    host: rabbit # comment',
        'routes:',
        '  - id: a',
        '    uri: lb://orders',
        '  - id: b',
        '  - name: "quoted # hash"',
        '  - scalar',
        '    - nested',
        '  - body: |',
        '      ignored: six',
        'anchors: &base',
        '  key: value',
        '&anchor skipped: value',
        '*alias skipped: value',
        'merged:',
        '  <<: *base',
        'block: |',
        '  ignored: line',
        '  another: ignored',
        'folded: >-',
        '  ignored: too',
        'also: |-2',
        '  ignored: three',
        'plain: >',
        '  ignored: four',
        'stripped: |-',
        '  ignored: five',
        'escaped: "a \\" # still" # tail',
        '{a: b}: braced',
        '[a]: bracketed',
        'list:',
        'empty:',
        'colon: a:b',
        'quoted: "hash # not comment"',
        "single: 'it # stays'",
        'url: http://example.com:8080/path',
        'inline: {a: b, c: d}',
        'barekey',
        'with space: value',
        'a"b: quoted-key',
        '"key\\"x": quoted-key',
        '---',
        'after: reset',
      ].join('\n'),
    );
    expect(flat.get('server.port')).toMatchObject({ value: '8080', line: 5 });
    expect(flat.get('server.servlet.context-path')?.value).toBe('/uaa');
    expect(flat.get('spring.application.name')?.value).toBe('orders');
    expect(flat.get('spring.profiles.active')?.value).toBe('native, cloud');
    expect(flat.get('spring.rabbitmq.host')?.value).toBe('rabbit');
    expect(flat.get('routes[0].id')?.value).toBe('a');
    expect(flat.get('routes[0].uri')?.value).toBe('lb://orders');
    expect(flat.get('routes[1].id')?.value).toBe('b');
    expect(flat.get('routes[2].name')?.value).toBe('quoted # hash');
    expect(flat.get('routes[3]')?.value).toBe('scalar');
    expect(flat.get('routes[3]')?.line).toBe(20);
    expect(flat.get('routes[3][0]')).toBeUndefined();
    expect(flat.get('block')).toBeUndefined();
    expect(flat.get('folded')).toBeUndefined();
    expect(flat.get('also')).toBeUndefined();
    expect(flat.get('colon')?.value).toBe('a:b');
    expect(flat.get('quoted')?.value).toBe('hash # not comment');
    expect(flat.get('single')?.value).toBe('it # stays');
    expect(flat.get('url')?.value).toBe('http://example.com:8080/path');
    expect(flat.get('escaped')?.value).toBe('a \\" # still');
    expect(flat.get('{a: b}')?.value).toBe('braced');
    expect(flat.get('[a]')?.value).toBe('bracketed');
    expect(flat.get('routes[4].body')).toBeUndefined();
    expect(flat.get('inline')?.value).toBe('{a: b, c: d}');
    expect(flat.get('after')?.value).toBe('reset');
    expect(flat.get('key\\"x')?.value).toBe('quoted-key');
    expect(flat.get('anchors.key')).toBeUndefined();
    expect([...flat.keys()].some((key) => key.includes('skipped'))).toBe(false);
    expect(flat.get('merged')).toBeUndefined();
    expect(flat.get('empty')).toBeUndefined();
    expect(flat.get('routes[0].id')?.path).toBe('');

    const topList = parseYamlFlat(['- lone', '- key: value', '-', '  nested: value'].join('\n'));
    expect(topList.size).toBe(1);
    expect(topList.get('nested')?.value).toBe('value');

    const quotedKeys = parseYamlFlat(
      ['"quoted:key": "value"', "'single': v", 'nested:', '  - name: x', '    value: y'].join('\n'),
    );
    expect(quotedKeys.get('quoted:key')?.value).toBe('value');
    expect(quotedKeys.get('single')?.value).toBe('v');
    expect(quotedKeys.get('nested[0].name')?.value).toBe('x');
    expect(quotedKeys.get('nested[0].value')?.value).toBe('y');
  });

  it('parses properties with continuations, comments and provenance', () => {
    const flat = parsePropertiesFlat(
      [
        '# comment',
        '! bang comment',
        '',
        'spring.application.name = orders',
        'server.port:8081',
        'long.value = first\\',
        '  second\\',
        '   third',
        'no.separator',
        '=no-key',
        'empty.value=',
        '  spaced.key = spaced ',
      ].join('\n'),
    );
    expect(flat.get('spring.application.name')?.value).toBe('orders');
    expect(flat.get('server.port')?.value).toBe('8081');
    expect(flat.get('long.value')?.value).toBe('firstsecondthird');
    expect(flat.get('long.value')?.line).toBe(6);
    expect(flat.has('no.separator')).toBe(false);
    expect(flat.has('empty.value')).toBe(true);
    expect(flat.get('spaced.key')?.value).toBe('spaced');

    const config = parseConfigFile('services/a/src/main/resources/application.properties', 'a=1\n');
    expect(config.get('a')).toEqual({
      value: '1',
      path: 'services/a/src/main/resources/application.properties',
      line: 1,
    });
    const yaml = parseConfigFile('application.yml', 'a: 1\n');
    expect(yaml.get('a')?.path).toBe('application.yml');
  });

  it('extracts compose services with build contexts, environments, ports, links and logging', () => {
    const files = [
      {
        path: 'deploy/docker-compose.yml',
        text: [
          'version: "3"',
          'services:',
          '  web:',
          '    build: ./web',
          '    container_name: web-container',
          '    environment:',
          '      SPRING_PROFILES_ACTIVE: docker',
          '      NESTED:',
          '        DEEPER: value',
          '    ports:',
          '      - "8080:8080"',
          '      - "9090"',
          '    links:',
          '      - api',
          '      - db:database',
          '    logging:',
          '      driver: syslog',
          '  api:',
          '    image: example/api:1.0',
          '    environment:',
          '      - API_VAR=two',
          '      - LIST=one',
          '      - FLAG',
          '      - ',
          '    depends_on:',
          '      - db',
          '  db:',
          '    image: postgres',
          '  bare:',
          '    command: run',
          '    portsExtra: 1',
          '    linksExtra: 2',
          '    environment: ENV=one',
          '  empty:',
          '    restart: always',
          '  named:',
          '    container_name: named-container',
          '  envonly:',
          '    environment:',
          '      - ONLY=yes',
          '      - ""',
          '',
        ].join('\n'),
        lines: [],
      },
      {
        path: 'docker-compose.yaml',
        text: [
          'services:',
          '  root:',
          '    build: .',
          '    ports: "7070, "',
          '    links: "api, "',
          '',
        ].join('\n'),
        lines: [],
      },
      {
        path: 'notes.yml',
        text: 'services:\n  ignored:\n    image: x\n',
        lines: [],
      },
    ];
    const services = parseComposeServices(
      files.map((file) => ({ ...file, lines: file.text.split('\n') })),
    );
    expect(services.map((service) => service.key)).toEqual([
      'api',
      'bare',
      'db',
      'envonly',
      'named',
      'web',
      'root',
    ]);
    const web = services.find((service) => service.key === 'web');
    expect(web?.buildContext).toBe('deploy/web');
    expect(web?.containerName).toBe('web-container');
    expect(web?.environment.get('SPRING_PROFILES_ACTIVE')).toBe('docker');
    expect(web?.environment.get('NESTED.DEEPER')).toBe('value');
    expect(web?.ports).toEqual(['8080:8080', '9090']);
    expect(web?.links).toEqual(['api', 'db']);
    expect(web?.logging.get('driver')).toBe('syslog');
    const root = services.find((service) => service.key === 'root');
    expect(root?.buildContext).toBe('.');
    expect(root?.ports).toEqual(['7070']);
    expect(root?.links).toEqual(['api']);
    const api = services.find((service) => service.key === 'api');
    expect(api?.image).toBe('example/api:1.0');
    expect(api?.environment.get('API_VAR')).toBe('two');
    expect(api?.environment.get('LIST')).toBe('one');
    expect(api?.environment.get('FLAG')).toBe('');
  });
});

describe('source scanning', () => {
  it('strips line, block, string and text-block comments preserving offsets', () => {
    const source = [
      '// line comment',
      'const url = "http://example.com/*not-comment*/";',
      "const ch = '\\\\'; // tail",
      '/* block',
      '   comment */ const a = 1;',
      'const text = """',
      '  // inside text block',
      '"""; const b = 2;',
      'const esc = "a\\\\\\"b"; // after',
      'const blockInString = "/* keep */"; /* real */',
      'end',
    ].join('\n');
    const stripped = stripSourceComments(source);
    expect(stripped.split('\n')).toHaveLength(source.split('\n').length);
    expect(stripped).not.toContain('line comment');
    expect(stripped).not.toContain('   comment');
    expect(stripped).not.toContain('// line');
    expect(stripped).toContain('"http://example.com/*not-comment*/"');
    expect(stripped).toContain('"/* keep */"');
    expect(stripped).toContain('const a = 1;');
    expect(stripped).toContain('const b = 2;');
    expect(stripped).toContain('end');
    expect(stripSourceComments('const s = "unterminated')).toBe('const s = "unterminated');
    expect(stripSourceComments("const c = 'a")).toBe("const c = 'a");
    expect(stripSourceComments('const s = "a\\"b";').length).toBe(17);
    expect(stripSourceComments('x = "a" + "b"; // c').trim()).toBe('x = "a" + "b";'.trim());
  });

  it('scans annotations with nested arguments, lines and depths', () => {
    const source = [
      '@RestController',
      '@RequestMapping(value = "/api", produces = {"application/json", "text/plain"})',
      'class Api {',
      '  @GetMapping(path = "/items")',
      '  String items(@RequestParam("q") String q) {',
      '    return "@NotAnAnnotation";',
      '  }',
      '  @SuppressWarnings("unchecked")',
      '  @PostMapping(value = "/items", consumes = "application/json")',
      "  void add() { char c = '{'; }",
      '}',
      '@UnknownNoParens',
      '@Weird ( value = "(a)" )',
    ].join('\n');
    const hits = scanAnnotations(source);
    expect(hits.map((hit) => hit.name)).toEqual([
      'RestController',
      'RequestMapping',
      'GetMapping',
      'PostMapping',
    ]);
    expect(hits[0]).toMatchObject({ name: 'RestController', rawArgs: '', line: 1, depth: 0 });
    expect(hits[1]?.rawArgs).toContain('produces');
    expect(hits[2]).toMatchObject({ line: 4, depth: 1 });
    expect(hits[3]).toMatchObject({ line: 9, depth: 1 });

    const tricky = scanAnnotations('@A(s = ")", c = \')\', nested = { f(1), "x\\"y" }) @B');
    expect(tricky).toEqual([]);
    expect(scanAnnotations('@').length).toBe(0);
    expect(scanAnnotations('@A("unterminated').length).toBe(0);
    expect(scanAnnotations("@A('x\\'y')").length).toBe(0);
    expect(scanAnnotations('@A(1)').length).toBe(0);
    expect(scanAnnotations("char c = '\\''; @A(x)").length).toBe(0);
    expect(scanAnnotations('@A   ( x )').length).toBe(0);
    expect(scanAnnotations('@A("a\\"b")').length).toBe(0);
  });

  it('parses annotation arguments, constants and Java string expressions', () => {
    expect(parseAnnotationArguments('').size).toBe(0);
    expect([...parseAnnotationArguments('"/a"')]).toEqual([['value', '"/a"']]);
    expect(parseAnnotationArguments('value = "/a", path = "/b"').get('value')).toBe('"/a"');
    const complex = parseAnnotationArguments(
      'path = "/a", headers = "{x: \'y,z\'}", condition = "a=b", open = "(x, y)"',
    );
    expect(complex.get('path')).toBe('"/a"');
    expect(complex.get('headers')).toBe('"{x: \'y,z\'}"');
    expect(complex.get('condition')).toBe('"a=b"');
    expect(complex.get('open')).toBe('"(x, y)"');
    expect(parseAnnotationArguments('a = 1, b = 2').get('b')).toBe('2');
    expect(parseAnnotationArguments('a = 1, , b = 2').get('b')).toBe('2');
    expect(parseAnnotationArguments('a = foo(1, 2), b = 3').get('b')).toBe('3');
    expect(parseAnnotationArguments('foo(1) = 2').get('foo(1)')).toBe('2');
    expect(parseAnnotationArguments('"a\\\"b" = 1').get('"a\\\"b"')).toBe('1');

    const constants = collectStringConstants(
      [
        'class Config {',
        '  public static final String BASE = "/api";',
        '  private static final String JOINED = BASE + "/v1";',
        '  static String UNRESOLVED = other;',
        '  final String TWO = "a" + "b";',
        '}',
      ].join('\n'),
    );
    expect(constants.get('BASE')).toBe('/api');
    expect(constants.get('TWO')).toBe('ab');
    expect(constants.has('JOINED')).toBe(false);
    expect(constants.has('UNRESOLVED')).toBe(false);

    expect(resolveStringExpression('', new Map())).toEqual([]);
    expect(resolveStringExpression('{}', new Map())).toEqual([]);
    expect(resolveStringExpression('{"a", "b"}', new Map())).toEqual(['a', 'b']);
    expect(resolveStringExpression('new String[] {"a", "b"}', new Map())).toEqual(['a', 'b']);
    expect(resolveStringExpression('new String[] {}', new Map())).toEqual([]);
    expect(resolveStringExpression('""', new Map())).toEqual(['']);
    expect(resolveStringExpression('"a" + CONST', new Map([['CONST', 'b']]))).toEqual(['ab']);
    expect(resolveStringExpression('"line\\n\\t\\r\\"\\\\"', new Map())).toEqual(['line\n\t\r"\\']);
    expect(
      resolveStringExpression(
        '${app.path:/default}',
        new Map(),
        new Map([['app.path', { value: '/set', path: 'x', line: 1 }]]),
      ),
    ).toEqual(['/set']);
    expect(resolveStringExpression('${app.path:/default}', new Map(), new Map())).toEqual([
      '/default',
    ]);
    expect(resolveStringExpression('${app.path}', new Map(), new Map())).toEqual([]);
    expect(resolveStringExpression('"a" + unknown', new Map())).toEqual([]);
    expect(resolveStringExpression('"a" + + "b"', new Map())).toEqual(['ab']);
    expect(resolveStringExpression('{{"a"}}', new Map())).toEqual(['a']);
    expect(resolveStringExpression('{', new Map())).toEqual([]);
    expect(resolveStringExpression('unknown', new Map(), new Map())).toEqual([]);
    expect(resolveStringExpression('"a" + "b" +', new Map())).toEqual(['ab']);

    expect(joinRoute('', '/x')).toBe('/x');
    expect(joinRoute('/api/', 'items/')).toBe('/api/items');
    expect(joinRoute('/api', '')).toBe('/api');
    expect(joinRoute('', '')).toBe('/');
    expect(joinRoute('/a//b', '///c//')).toBe('/a/b/c');
    expect(joinRoute('/api', '/items?id=1')).toBe('/api/items?id=1');
    expect(joinRoute('', '/?q=1')).toBe('/?q=1');
    expect(joinRoute('/a', 'b/')).toBe('/a/b');
    expect(joinRoute('/a//', '//b/')).toBe('/a/b');
  });

  it('scans controllers, repositories and Feign interfaces into routes', () => {
    const file = (path: string, text: string) => ({ path, text, lines: text.split(/\r?\n/) });
    const controller = scanJavaFile(
      file(
        'svc/src/main/java/Api.java',
        [
          'package p;',
          'public class Base {}',
          '@RestController',
          '@RequestMapping(value = {"/api", "/v2"}, produces = "application/json")',
          'class Api {',
          '  @GetMapping("/items")',
          '  String items() { return ""; }',
          '  @RequestMapping(name = "x")',
          '  void root() {}',
          '  @GetMapping(BASE + "/const")',
          '  void unresolved() {}',
          '  @PostMapping(path = "/q", consumes = "x")',
          '  void q() {}',
          '  @RabbitListener',
          '  void listen() {}',
          '  @GetMapping(path = UNKNOWN)',
          '  void skip() {}',
          '}',
          '@Controller',
          'class Other {',
          '  @PutMapping("")',
          '  void put() {}',
          '}',
          '@RestController',
          '@RequestMapping("/only")',
          'class OnlyPrefix {}',
          '@RequestMapping("/method")',
          'class MethodOnly { @DeleteMapping("/d") void d() {} }',
          'class Plain { @GetMapping("/hidden") void hidden() {} }',
          '@InterfaceWithNoController',
          '@RestController',
          'class Constants {',
          '  static final String BASE = "/base";',
          '  @PatchMapping(BASE)',
          '  void patch() {}',
          '}',
          '@RepositoryRestResource(path = "/items")',
          'interface ItemRepository {}',
          '@RepositoryRestResource',
          'interface NoPathRepository {}',
          '@RepositoryRestResource(path = UNKNOWN)',
          'interface UnresolvedRepository {}',
          '@FeignClient(name = "orders", url = "${order.url:http://orders:8080}")',
          'interface OrderClient {',
          '  @GetMapping("/orders")',
          '  String orders();',
          '  @RequestMapping(name = "noPath")',
          '  void noPath();',
          '  @GetMapping(UNRESOLVED)',
          '  void skip();',
          '}',
          '@FeignClient(value = "billing")',
          'interface BillingClient {',
          '  @PostMapping(path = "/pay")',
          '  String pay();',
          '}',
          '@FeignClient(url = "http://billing:8080")',
          'interface UrlClient {',
          '  @GetMapping("/u")',
          '  String u();',
          '}',
          '@FeignClient(name = "${feign.name}", url = "${feign.url}")',
          'interface PlaceholderClient {',
          '  @GetMapping("/p")',
          '  String p();',
          '}',
          '@FeignClient',
          'interface BareClient {}',
          '@FeignClient(name = "${x}" + UNKNOWN, url = "${y}" + UNKNOWN)',
          'interface DynamicClient { @GetMapping("/dyn") String dyn(); }',
          '@FeignClient(name = UNKNOWN, url = UNKNOWN)',
          'interface BrokenClient {',
          '  @RabbitListener',
          '  void listen();',
          '  @GetMapping("/broken")',
          '  String broken();',
          '}',
          '@RestController',
          '@RequestMapping(UNKNOWN)',
          'class UnresolvedRoot { @GetMapping("/u") void u() {} }',
          '@RestController',
          '@RequestMapping',
          'class EmptyMapping { @GetMapping("/e") void e() {} }',
          '@RestController',
          '@RequestMapping("/")',
          'class SlashMapping { @GetMapping("/s") void s() {} }',
          'class Broken {',
          '@RestController',
        ].join('\n'),
      ),
      'svc',
    );
    expect(controller.annotations.some((hit) => hit.name === 'RestController')).toBe(true);
    expect(controller.routes.some((route) => route.path === '/broken')).toBe(true);
    const controllers = controller.routes.filter((route) => route.kind === 'controller');
    expect(controllers).toContainEqual(
      expect.objectContaining({ path: '/api', line: 4, probe: 'RequestMapping' }),
    );
    expect(controllers).toContainEqual(
      expect.objectContaining({ path: '/v2', line: 4, probe: 'RequestMapping' }),
    );
    expect(controllers).toContainEqual(
      expect.objectContaining({ path: '/api/items', line: 6, probe: 'GetMapping' }),
    );
    expect(controllers).toContainEqual(
      expect.objectContaining({ path: '/api', line: 8, probe: 'RequestMapping' }),
    );
    expect(controllers).toContainEqual(
      expect.objectContaining({ path: '/v2', line: 8, probe: 'RequestMapping' }),
    );
    expect(controllers).toContainEqual(
      expect.objectContaining({ path: '/api/q', line: 12, probe: 'PostMapping' }),
    );
    expect(controllers).toContainEqual(
      expect.objectContaining({ path: '/v2/q', line: 12, probe: 'PostMapping' }),
    );
    expect(controllers).toContainEqual(
      expect.objectContaining({ path: '/', line: 21, probe: 'PutMapping' }),
    );
    expect(controllers).toContainEqual(
      expect.objectContaining({ path: '/api/base/const', line: 10, probe: 'GetMapping' }),
    );
    expect(controllers).toContainEqual(
      expect.objectContaining({ path: '/only', line: 25, probe: 'RequestMapping' }),
    );
    expect(controllers).toContainEqual(
      expect.objectContaining({ path: '/method', line: 27, probe: 'RequestMapping' }),
    );
    expect(controllers).toContainEqual(
      expect.objectContaining({ path: '/method/d', line: 28, probe: 'DeleteMapping' }),
    );
    expect(controllers).toContainEqual(
      expect.objectContaining({ path: '/hidden', line: 29, probe: 'GetMapping' }),
    );
    expect(controllers).toContainEqual(
      expect.objectContaining({ path: '/base', line: 34, probe: 'PatchMapping' }),
    );
    expect(controllers.some((route) => route.path === '/api/UNKNOWN')).toBe(false);
    const repositories = controller.routes.filter((route) => route.kind === 'repository');
    expect(repositories.map((route) => route.path)).toEqual(['/items']);
    const feignRoutes = controller.routes.filter((route) => route.kind === 'feign-target');
    expect(feignRoutes).toContainEqual(
      expect.objectContaining({
        path: '/orders',
        feignTarget: 'orders',
        feignUrl: '${order.url:http://orders:8080}',
      }),
    );
    expect(feignRoutes).toContainEqual(
      expect.objectContaining({ path: '/', feignTarget: 'orders' }),
    );
    expect(feignRoutes).toContainEqual(
      expect.objectContaining({ path: '/pay', feignTarget: 'billing' }),
    );
    expect(feignRoutes).toContainEqual(
      expect.objectContaining({
        path: '/u',
        feignTarget: 'http://billing:8080',
        feignUrl: 'http://billing:8080',
      }),
    );
    expect(feignRoutes).toContainEqual(
      expect.objectContaining({ path: '/p', feignTarget: '${feign.name}' }),
    );
    expect(controller.feign.map((entry) => entry.targetName)).toEqual([
      'orders',
      'billing',
      null,
      '${feign.name}',
      null,
      '"${x}" + UNKNOWN',
      null,
    ]);
    expect(controller.feign.map((entry) => entry.targetUrl)).toEqual([
      '${order.url:http://orders:8080}',
      null,
      'http://billing:8080',
      '${feign.url}',
      null,
      '"${y}" + UNKNOWN',
      null,
    ]);
    expect(controller.routes).toContainEqual(
      expect.objectContaining({ path: '/e', probe: 'GetMapping' }),
    );
    expect(controller.routes).toContainEqual(
      expect.objectContaining({ path: '/s', probe: 'GetMapping' }),
    );
  });

  it('reads module metadata helpers', () => {
    const files = (root: string) => readWorkspace(root);
    const root = mkdtempSync(join(scratch, 'modules-'));
    write(root, 'pom.xml', '<project/>');
    write(root, 'gradle/build.gradle', 'plugins {}');
    write(root, 'gradle/sub/ignore.java', 'class X {}');
    write(root, 'kts/build.gradle.kts', '');
    write(root, 'docker/Dockerfile', 'FROM alpine');
    write(root, 'plain/file.txt', 'x');
    write(
      root,
      'pom/pom.xml',
      '<project><parent><artifactId>parent</artifactId></parent><artifactId>child</artifactId><finalName>kid</finalName></project>',
    );
    write(root, 'nopom/pom.xml', '<project></project>');
    const model = files(root);
    expect(directoryKind('', model)).toBe('pom');
    expect(directoryKind('gradle', model)).toBe('gradle');
    expect(directoryKind('kts', model)).toBe('gradle');
    expect(directoryKind('docker', model)).toBe('docker');
    expect(directoryKind('plain', model)).toBeNull();
    expect(directoryKind('missing', model)).toBeNull();
    expect(
      pomArtifactId(
        '<project><parent><artifactId>parent</artifactId></parent><artifactId>child</artifactId></project>',
      ),
    ).toBe('child');
    expect(pomArtifactId('<project></project>')).toBeNull();
    expect(pomFinalName('<project><finalName>kid</finalName></project>')).toBe('kid');
    expect(pomFinalName('<project></project>')).toBeNull();
    expect(relativeDirectory(root, root)).toBe('');
    expect(relativeDirectory(root, join(root, 'a', 'b'))).toBe('a/b');
    expect(workspaceFileExists(root, 'pom.xml')).toBe(true);
    expect(workspaceFileExists(root, 'missing')).toBe(false);
  });
});
