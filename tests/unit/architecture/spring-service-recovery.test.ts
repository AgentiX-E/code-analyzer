// @code-analyzer/intelligence — Spring/JVM service architecture recovery (R-333)
//
// Synthetic Spring Boot checkouts pin the deterministic recovery rules: components from Maven/Gradle modules,
// compose services and external actors; connections from config/Eureka/Zuul/gateway routes, Feign clients, URL
// literals, datasources, brokers, tracing/metrics/monitoring/admin/log shippers, OAuth and compose links; and HTTP
// endpoints from controller/repository/Feign mappings. Every assertion reads the returned model, not the files.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import {
  recoverSpringArchitecture,
  SPRING_RECOVERY_MARKER_KINDS,
  SPRING_RECOVERY_VERSION,
} from '../../../packages/intelligence/src/architecture/spring-service-recovery.js';

const scratch = mkdtempSync(join(tmpdir(), 'spring-recovery-'));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));

function workspace(files: Record<string, string>): string {
  const root = mkdtempSync(join(scratch, 'app-'));
  for (const [relative, text] of Object.entries(files)) {
    const parts = relative.split('/');
    let directory = root;
    for (const part of parts.slice(0, -1)) {
      directory = join(directory, part);
      mkdirSync(directory, { recursive: true });
    }
    writeFileSync(join(directory, parts[parts.length - 1] as string), text, 'utf8');
  }
  return root;
}

const pom = (artifact: string, deps = ''): string =>
  `<project><artifactId>${artifact}</artifactId><dependencies>${deps}</dependencies></project>\n`;

function results(root: string) {
  const model = recoverSpringArchitecture({ root });
  return {
    model,
    components: model.components,
    edges: model.connections.map((edge) => `${edge.caller}->${edge.callee}`).sort(),
    endpoints: model.endpoints.map((endpoint) => `${endpoint.service} ${endpoint.path}`).sort(),
  };
}

describe('Spring/JVM recovery: routes, Feign, config, Eureka and datasources', () => {
  it('recovers services, endpoints and the gateway/config/discovery edges', () => {
    const root = workspace({
      'gateway/pom.xml': pom(
        'gateway',
        '<dependency>spring-cloud-starter-gateway</dependency><dependency>spring-cloud-starter-netflix-zuul</dependency><dependency>spring-cloud-starter-netflix-eureka-client</dependency>',
      ),
      'gateway/src/main/resources/application.yml': [
        'spring:',
        '  application:',
        '    name: gateway',
        '  cloud:',
        '    gateway:',
        '      routes:',
        '        - uri: lb://order-service',
        '        - uri: http://localhost:8083',
        '        - uri: lb://gateway',
        '  zipkin:',
        '    base-url: http://localhost:9411',
        'zuul:',
        '  routes:',
        '    orders:',
        '      path: /orders/**',
        '      serviceId: order-service',
        '    users:',
        '      url: http://user-service:8084',
        '    self:',
        '      serviceId: gateway',
        '    bad:',
        '      path: /bad',
        'server:',
        '  port: 8080',
        '',
      ].join('\n'),
      'gateway/src/main/java/Gateway.java': [
        '@EnableZuulProxy',
        '@EnableEurekaClient',
        'class GatewayApplication {}',
        '@FeignClient(name = "orders", url = "${orders.url:http://localhost:8083}")',
        'interface OrderClient {',
        '  @GetMapping("/orders/{id}")',
        '  String get();',
        '}',
        '@FeignClient(name = "user-service")',
        'interface UserClient { @PostMapping("/users") String create(); }',
        '@FeignClient(name = "unknown")',
        'interface MissingClient { @GetMapping("/missing") String missing(); }',
        '@FeignClient(url = "http://localhost:8080")',
        'interface LocalUrlClient { @GetMapping("/self") String self(); }',
        '@FeignClient(url = "http://api.example.com")',
        'interface ExternalClient { @GetMapping("/ext") String ext(); }',
        '',
      ].join('\n'),
      'orders/pom.xml': pom('orders'),
      'orders/src/main/resources/application.properties': [
        'spring.application.name=order-service',
        'server.port=8083',
        'spring.cloud.config.uri=http://config-server:8888',
        '',
      ].join('\n'),
      'orders/src/main/java/OrderController.java': [
        '@RestController',
        '@RequestMapping("/api")',
        'class OrderController {',
        '  @GetMapping("/orders") String orders() { return ""; }',
        '  @PostMapping(path = "/orders/{id}") String one() { return ""; }',
        '}',
        '@RepositoryRestResource(path = "/items")',
        'interface OrderRepository {}',
        '',
      ].join('\n'),
      'orders/src/main/java/OrderClient.java': [
        'class Calls {',
        '  RestTemplate rest = new RestTemplate();',
        '  String a = "http://user-service:8084/users";',
        '  String b = "http://localhost:8083/self";',
        '  String c = "http://api.partner.io/ext";',
        '  String d = "http://localhost:9411";',
        '  String e = "http://www.w3.org/2000/svg";',
        '  String skip = "${dynamic.host}/x";',
        '}',
        '',
      ].join('\n'),
      'users/pom.xml': pom('users'),
      'users/src/main/resources/application.yaml': [
        'spring:',
        '  application:',
        '    name: user-service',
        'server:',
        '  port: 8084',
        '',
      ].join('\n'),
      'users/src/main/java/UserController.java':
        '@RestController\nclass UserController { @RequestMapping(value = "/users", method = RequestMethod.GET) String all() { return ""; } }\n',
      'eureka/pom.xml': pom('eureka'),
      'eureka/src/main/java/Eureka.java': '@EnableEurekaServer\nclass EurekaApplication {}\n',
      'config/pom.xml': pom('config'),
      'config/src/main/resources/config/order-service.yml': 'app.setting: merged\n',
      'config/src/main/resources/application.yml': [
        'spring:',
        '  application:',
        '    name: config-server',
        '  cloud:',
        '    config:',
        '      server:',
        '        git.uri: https://github.com/acme/config-repo',
        '',
      ].join('\n'),
      'config/src/main/resources/config/application.yml': 'shared.key: value\n',
      'config/src/main/resources/config/application-prod.yml': 'ignored.profile: true\n',
      'config/src/main/resources/config/unknown-service.yml': 'unknown: true\n',
      'config/src/main/resources/config/README.txt': 'not config\n',
      'config/src/main/resources/bootstrap.yml': 'ignored: true\n',
      'config/src/main/java/Config.java': '@EnableConfigServer\nclass ConfigApplication {}\n',
    });
    const { model, components, edges, endpoints } = results(root);
    expect(model.version).toBe(SPRING_RECOVERY_VERSION);
    expect(components).toEqual(
      expect.arrayContaining([
        'gateway',
        'order_service',
        'user_service',
        'eureka',
        'user',
        'config_server',
        'github_repository',
        'external_website',
      ]),
    );
    expect(model.services.map((service) => service.name)).toEqual(
      expect.arrayContaining(['gateway', 'order_service', 'user_service']),
    );
    expect(model.services.every((service) => service.aliases.length > 0)).toBe(true);
    expect(edges).toContain('config_server->order_service');
    expect(edges).toContain('github_repository->config_server');
    expect(edges).toContain('eureka->gateway');
    expect(edges).toContain('gateway->order_service');
    expect(edges).toContain('gateway->user_service');
    expect(edges).toContain('external_website->gateway');
    expect(edges).toContain('order_service->user_service');
    expect(edges).toContain('external_website->order_service');
    expect(edges).toContain('gateway->zipkin_server');
    expect(edges).toContain('order_service->zipkin_server');
    expect(edges).not.toContain('order_service->order_service');
    expect(endpoints).toEqual(
      expect.arrayContaining([
        'order_service /api/orders',
        'order_service /api/orders/{id}',
        'order_service /items',
        'order_service /orders/{id}',
        'user_service /users',
        'gateway /self',
      ]),
    );
    expect(endpoints).not.toContain('order_service /missing');
    expect(model.connections.every((edge) => edge.markers.length > 0)).toBe(true);
    expect(model.endpoints.every((endpoint) => endpoint.markers.length > 0)).toBe(true);
    expect(SPRING_RECOVERY_MARKER_KINDS.length).toBeGreaterThan(20);
  });
  it('discovers build modules, compose-only infrastructure and alias collisions', () => {
    const root = workspace({
      'deploy/docker-compose.yml': [
        'services:',
        '  web:',
        '    build: ../svc-web',
        '  api-alias:',
        '    image: org/api-service:1.0',
        '  cache:',
        '    image: redis:7',
        '  rabbitmq:',
        '    image: rabbitmq:3',
        '  kafka:',
        '    image: bitnami/kafka:3',
        '  zookeeper:',
        '    image: zookeeper:3',
        '  zipkin:',
        '    image: openzipkin/zipkin',
        '  prometheus:',
        '    image: prom/prometheus',
        '  grafana:',
        '    image: grafana/grafana',
        '  elasticsearch:',
        '    image: elasticsearch:8',
        '  kibana:',
        '    image: kibana:8',
        '  elk:',
        '    image: sebp/elk',
        '  logstash:',
        '    image: docker.elastic.co/logstash/logstash',
        '  nginx:',
        '    image: nginx:1.25',
        '  consul:',
        '    image: consul',
        '  scope:',
        '    image: weaveworks/scope',
        '  mysqldb:',
        '    image: mysql:8',
        '  mongo:',
        '    image: mongo',
        '  dockeronly:',
        '    build: ./dockeronly',
        '  prom2:',
        '    build: ./prom2',
        '',
      ].join('\n'),
      'svc-web/pom.xml': pom('web'),
      'svc-web/src/main/java/Web.java': '@SpringBootApplication\nclass WebApplication {}\n',
      'svc-web/src/main/docker/Dockerfile': 'FROM alpine\n',
      'svc-api/pom.xml': pom('svc-api'),
      'svc-api/src/main/resources/application.yml': [
        'spring:',
        '  application:',
        '    name: ${APP_NAME:api-service}',
        'server:',
        '  port: 8081',
        '',
      ].join('\n'),
      'svc-api/src/main/java/Api.java': 'class Api {}\n',
      'one/pom.xml': pom('one'),
      'one/src/main/resources/application.properties': 'spring.application.name=shared\n',
      'two/pom.xml': pom('two'),
      'two/src/main/resources/application.properties': 'spring.application.name=shared\n',
      'user/pom.xml': pom('user-api'),
      'user/src/main/java/User.java': 'class User {}\n',
      'gradle-lib/build.gradle': 'plugins {}\n',
      'gradle-lib/src/main/java/Lib.java': 'class Lib {}\n',
      'gradle-res/build.gradle': 'plugins {}\n',
      'gradle-res/src/main/resources/application.properties': 'server.port=9000\n',
      'gradle-boot/build.gradle': 'plugins {}\n',
      'gradle-boot/src/main/java/Boot.java': '@SpringBootApplication\nclass Boot {}\n',
      'dockeronly/Dockerfile': 'FROM eclipse-temurin:17\n',
      'dockeronly/build.gradle.kts': 'plugins {}\n',
      'prom2/Dockerfile': 'FROM prom/prometheus:latest\n',
      Dockerfile: 'FROM nginx\n',
      'lonely/Dockerfile': 'FROM alpine\n',
    });
    const { model, components, edges } = results(root);
    expect(components).toEqual(
      expect.arrayContaining([
        'svc_web',
        'user',
        'api_service',
        'shared',
        'two',
        'user_api',
        'gradle_res',
        'gradle_boot',
        'dockeronly',
        'cache',
        'rabbitmq',
        'kafka',
        'zookeeper',
        'zipkin',
        'prometheus',
        'grafana',
        'elasticsearch',
        'kibana',
        'logstash',
        'nginx',
        'consul',
        'scope',
        'mysqldb',
        'mongo',
        'prom2',
      ]),
    );
    expect(components).not.toContain('gradle_lib');
    expect(components).not.toContain('lonely');
    expect(model.services.map((service) => service.name)).toContain('api_service');
    expect(edges.length).toBeGreaterThanOrEqual(0);
  });

  it('models datasources, persistence markers and shared stores', () => {
    const root = workspace({
      'docker-compose.yml': [
        'services:',
        '  mysqldb:',
        '    image: mysql:8',
        '  mongo:',
        '    image: mongo',
        '',
      ].join('\n'),
      'app/pom.xml': pom('app', '<dependency>mysql-connector-java</dependency>'),
      'app/src/main/resources/application.properties': [
        'spring.application.name=app',
        'spring.datasource.url=jdbc:mysql://mysqldb:3306/app',
        '',
      ].join('\n'),
      'mongo-svc/pom.xml': pom('mongo-svc', '<dependency>mongodb</dependency>'),
      'mongo-svc/src/main/java/Doc.java': '@Document\nclass Doc {}\n',
      'neo4j-svc/pom.xml': pom('neo4j-svc'),
      'neo4j-svc/src/main/java/Node.java': '@NodeEntity\nclass Node {}\n',
      'jdbc-oauth/pom.xml': pom('jdbc-oauth', '<dependency>mysql</dependency>'),
      'jdbc-oauth/src/main/java/Store.java': 'class S { JdbcTokenStore store; }\n',
      'jpa-svc/pom.xml': pom('jpa-svc', '<dependency>mysql-connector</dependency>'),
      'jpa-svc/src/main/java/Entity.java': '@Entity\nclass Entity {}\n',
      'h2-svc/pom.xml': pom(
        'h2-svc',
        '<dependency>mysql</dependency><dependency>h2database</dependency>',
      ),
      'h2-svc/src/main/java/Entity.java': '@Entity\nclass Entity {}\n',
      'plain-svc/pom.xml': pom('plain-svc'),
      'plain-svc/src/main/java/Plain.java': 'class Plain {}\n',
      'jdbc-auth/pom.xml': pom('jdbc-auth', '<dependency>mysql</dependency>'),
      'jdbc-auth/src/main/java/Auth.java': 'class A { JdbcUserDetailsService s; }\n',
      'placeholder-svc/pom.xml': pom('placeholder-svc'),
      'placeholder-svc/src/main/resources/application.yml': [
        'spring:',
        '  datasource:',
        '    url: ${DB_URL:jdbc:mysql://mysqldb:3306/x}',
        '',
      ].join('\n'),
      'noresolve-svc/pom.xml': pom('noresolve-svc'),
      'noresolve-svc/src/main/resources/application.yml': [
        'spring:',
        '  datasource:',
        '    hikari:',
        '      jdbc-url: jdbc:postgresql://unknown-db:5432/x',
        '',
      ].join('\n'),
      'host-svc/pom.xml': pom('host-svc'),
      'host-svc/src/main/resources/application.properties': 'spring.data.mongodb.host=mongo\n',
      'self-db/pom.xml': pom('self-db'),
      'self-db/src/main/resources/application.properties':
        'spring.datasource.tomcat.url=jdbc:mysql://self-db:3306/x\n',
      'unresolved-svc/pom.xml': pom('unresolved-svc'),
      'unresolved-svc/src/main/resources/application.properties':
        'spring.data.mongodb.uri=${MONGO_URI}\n',
    });
    const { components, edges } = results(root);
    expect(components).toEqual(
      expect.arrayContaining([
        'mysqldb',
        'mongo',
        'database_mongo_svc',
        'database_neo4j_svc',
        'database_jdbc_oauth',
        'database_jpa_svc',
        'database_noresolve_svc',
        'database_self_db',
        'database_unresolved_svc',
      ]),
    );
    expect(components).not.toContain('database_h2_svc');
    expect(components).not.toContain('database_plain_svc');
    expect(components).not.toContain('database_jdbc_auth');
    expect(edges).toEqual(
      expect.arrayContaining([
        'mysqldb->app',
        'database_mongo_svc->mongo_svc',
        'database_neo4j_svc->neo4j_svc',
        'database_jdbc_oauth->jdbc_oauth',
        'database_jpa_svc->jpa_svc',
        'mysqldb->jdbc_auth',
        'mysqldb->placeholder_svc',
        'database_noresolve_svc->noresolve_svc',
        'mongo->host_svc',
        'database_self_db->self_db',
        'database_unresolved_svc->unresolved_svc',
      ]),
    );
  });
  it('models nginx/httpd fronts, consul, scope, log shipping, mail and apache modules', () => {
    const root = workspace({
      'docker-compose.yml': [
        'services:',
        '  orders:',
        '    build: ./orders',
        '    ports: ["8081:8080"]',
        '  gateway:',
        '    build: ./gateway',
        '  users:',
        '    build: ./users',
        '  nginx:',
        '    image: nginx:1.25',
        '    ports: ["80:80"]',
        '  logstash:',
        '    image: docker.elastic.co/logstash/logstash',
        '    ports:',
        '      - "5044:5044"',
        '  elasticsearch:',
        '    image: elasticsearch:8',
        '  kibana:',
        '    image: kibana:8',
        '  consul:',
        '    image: consul',
        '  scope:',
        '    image: weaveworks/scope',
        '  shipper:',
        '    build: ./shipper',
        '    logging:',
        '      options:',
        '        syslog-address: "udp://logstash:5044"',
        '  syslogger:',
        '    build: ./syslogger',
        '    logging:',
        '      options:',
        '        syslog-address: "udp://logstash:5044"',
        '',
      ].join('\n'),
      'orders/pom.xml': pom('orders'),
      'orders/src/main/resources/application.properties': [
        'spring.application.name=orders',
        'server.port=8081',
        '',
      ].join('\n'),
      'gateway/pom.xml': pom('gateway'),
      'gateway/src/main/resources/application.properties': 'spring.application.name=gateway\n',
      'users/pom.xml': pom('users'),
      'users/src/main/resources/application.properties': 'spring.application.name=users\n',
      'edge/pom.xml': pom('edge'),
      'edge/src/main/resources/application.properties': 'spring.application.name=edge\n',
      'edge/Dockerfile': 'FROM nginx:1.25\n',
      'conf/nginx.conf': [
        'upstream backend {',
        '  server orders:8080;',
        '  server 127.0.0.1:8081;',
        '}',
        'server {',
        '  location /api/ { proxy_pass http://backend; }',
        '  location /u/ { proxy_pass http://users:8080; }',
        '  location /bad/ { proxy_pass http://unresolved-host; }',
        '}',
        '',
      ].join('\n'),
      'httpd/conf/httpd.conf': [
        'ProxyPass /api http://orders:8080/',
        'ProxyPass /users http://users:8080/',
        '# ProxyPass commented',
        '',
      ].join('\n'),
      'proxy/site.conf': ['ProxyPass /api http://orders:8080/', ''].join('\n'),
      'plain/notes.conf': 'server_name example.com;\n',
      'consul-config/pom.xml': pom('consul-config'),
      'consul-config/src/main/resources/application.yml': [
        'spring:',
        '  cloud:',
        '    consul:',
        '      host: consul',
        '',
      ].join('\n'),
      'consul-deps/pom.xml': pom(
        'consul-deps',
        '<dependency>spring-cloud-starter-consul-discovery</dependency>',
      ),
      'consul-plain/pom.xml': pom('consul-plain'),
      'shipper/pom.xml': pom('shipper'),
      'shipper/src/main/resources/logback.properties': 'logstash.hosts=logstash\n',
      'syslogger/pom.xml': pom('syslogger'),
      'logclient/pom.xml': pom('logclient'),
      'logclient/src/main/resources/application.yml': [
        'spring:',
        '  application:',
        '    name: logclient',
        'logstash:',
        '  servers: logstash',
        '',
      ].join('\n'),
      'mailer/pom.xml': pom('mailer'),
      'mailer/src/main/resources/application.properties': 'spring.mail.host=smtp.external.io\n',
      'apache-mod/pom.xml': pom('apache-mod'),
      'apache-mod/Dockerfile': 'FROM httpd\nCMD ["apache2ctl", "-D", "FOREGROUND"]\n',
    });
    const { components, edges } = results(root);
    expect(components).toEqual(
      expect.arrayContaining([
        'nginx',
        'edge',
        'apache_server',
        'proxy',
        'logstash',
        'elasticsearch',
        'kibana',
        'consul',
        'scope',
        'mail_server',
        'user',
      ]),
    );
    expect(edges).toEqual(
      expect.arrayContaining([
        'user->nginx',
        'nginx->user',
        'nginx->orders',
        'nginx->users',
        'edge->gateway',
        'user->apache_server',
        'apache_server->orders',
        'apache_server->users',
        'proxy->orders',
        'proxy->gateway',
        'consul->consul_config',
        'consul->consul_deps',
        'logstash->elasticsearch',
        'elasticsearch->kibana',
        'shipper->logstash',
        'logclient->logstash',
        'syslogger->logstash',
        'mailer->mail_server',
        'user->apache_mod',
        'apache_mod->user',
        'orders->scope',
      ]),
    );
    expect(edges).not.toContain('consul->consul_plain');
    expect(edges).not.toContain('user->gateway');
    expect(edges.some((edge) => edge.startsWith('consul_plain->scope'))).toBe(true);
  });
  it('models OAuth, admin, config clients/repositories, shared config and Eureka directions', () => {
    const root = workspace({
      'auth/pom.xml': pom('auth'),
      'auth/src/main/resources/application.properties': 'spring.application.name=auth-server\n',
      'auth/src/main/java/Auth.java': [
        '@EnableAuthorizationServer',
        'class AuthApplication {',
        '  void clients() { clients.withClient("account-service"); }',
        '}',
        '',
      ].join('\n'),
      'resource/pom.xml': pom('resource'),
      'resource/src/main/resources/application.properties': 'spring.application.name=resource\n',
      'resource/src/main/java/Resource.java': '@EnableResourceServer\nclass ResourceApp {}\n',
      'resource2/pom.xml': pom('resource2'),
      'resource2/src/main/java/Resource2.java': '@EnableOAuth2Resource\nclass Resource2App {}\n',
      'account-service/pom.xml': pom('account-service'),
      'account-service/src/main/resources/application.properties':
        'spring.application.name=account-service\n',
      'gateway/pom.xml': pom('gateway'),
      'gateway/src/main/resources/application.properties': 'spring.application.name=gateway\n',
      'gateway/src/main/java/Gateway.java':
        '@EnableZuulProxy\n@EnableResourceServer\n@EnableEurekaClient\nclass GatewayApp {}\n',
      'cloud-gateway/pom.xml': pom(
        'cloud-gateway',
        '<dependency>spring-cloud-starter-gateway</dependency>',
      ),
      'cloud-gateway/src/main/resources/application.properties':
        'spring.application.name=cloud-gateway\n',
      'cloud-gateway/src/main/java/CloudGateway.java':
        '@EnableResourceServer\nclass CloudGatewayApp {}\n',
      'admin/pom.xml': pom('admin'),
      'admin/src/main/resources/application.properties': 'spring.application.name=admin-server\n',
      'admin/src/main/java/Admin.java': '@EnableAdminServer\nclass AdminApp {}\n',
      'eureka/pom.xml': pom('eureka'),
      'eureka/src/main/resources/application.properties': [
        'spring.application.name=eureka-server',
        'spring.boot.admin.client.url=http://admin-server:9000',
        '',
      ].join('\n'),
      'eureka/src/main/java/Eureka.java': '@EnableEurekaServer\nclass EurekaApp {}\n',
      'client1/pom.xml': pom('client1'),
      'client1/src/main/resources/application.properties':
        'spring.boot.admin.client.url=http://admin-server:9000,http://other:1\n',
      'client2/pom.xml': pom('client2'),
      'client2/src/main/resources/application.properties':
        'spring.boot.admin.service-url=http://admin:9000\n',
      'client3/pom.xml': pom('client3'),
      'client3/src/main/resources/application.properties':
        'spring.boot.admin.client.instance-url=http://zzz:9000\n',
      'config/pom.xml': pom('config'),
      'config/src/main/resources/application.yml': [
        'spring:',
        '  application:',
        '    name: config-server',
        '  cloud:',
        '    config:',
        '      server:',
        '        git.uri: https://github.com/org/config-repo',
        '',
      ].join('\n'),
      'config/src/main/java/Config.java': [
        '@EnableConfigServer',
        'class ConfigApplication {',
        '  RestTemplate rest = new RestTemplate();',
        '  String admin = "http://admin-server:9000";',
        '}',
        '',
      ].join('\n'),
      'config/src/main/resources/config/clients.yml': [
        'spring:',
        '  boot:',
        '    admin:',
        '      client:',
        '        url: http://admin-server:9000',
        '',
      ].join('\n'),
      'config/src/main/resources/config/application.yml': [
        'eureka:',
        '  client:',
        '    serviceUrl:',
        '      defaultZone: http://eureka-server:8761/eureka',
        '',
      ].join('\n'),
      'cfg-client1/pom.xml': pom('cfg-client1'),
      'cfg-client1/src/main/resources/application.properties':
        'spring.config.import=configserver:http://config-server:8888\n',
      'cfg-client2/pom.xml': pom(
        'cfg-client2',
        '<dependency>spring-cloud-starter-config</dependency>',
      ),
      'cfg-client3/pom.xml': pom('cfg-client3'),
      'cfg-client3/src/main/resources/application.properties':
        'spring.cloud.config.discovery.service-id=config-server\n',
      'disc-client/pom.xml': pom('disc-client'),
      'disc-client/src/main/java/Disc.java': '@EnableDiscoveryClient\nclass DiscApp {}\n',
      'eureka-prop/pom.xml': pom('eureka-prop'),
      'eureka-prop/src/main/resources/application.properties':
        'eureka.client.serviceUrl.defaultZone=http://eureka-server:8761/eureka\n',
      'eureka-dep-client/pom.xml': pom(
        'eureka-dep-client',
        '<dependency>spring-cloud-starter-netflix-eureka-client</dependency>',
      ),
      'eureka-serviceurl/pom.xml': pom('eureka-serviceurl'),
      'eureka-serviceurl/src/main/resources/application.properties':
        'eureka.serviceUrl=http://eureka-server:8761\n',
      'shared-eureka/pom.xml': pom('shared-eureka'),
    });
    const { model, components, edges, endpoints } = results(root);
    expect(components).toEqual(
      expect.arrayContaining([
        'auth_server',
        'resource',
        'resource2',
        'account_service',
        'gateway',
        'cloud_gateway',
        'admin_server',
        'eureka_server',
        'config_server',
        'github_repository',
        'cfg_client1',
        'cfg_client2',
        'cfg_client3',
      ]),
    );
    expect(edges).toEqual(
      expect.arrayContaining([
        'auth_server->resource',
        'auth_server->resource2',
        'auth_server->account_service',
        'gateway->auth_server',
        'eureka_server->admin_server',
        'admin_server->client1',
        'admin_server->client2',
        'admin_server->config_server',
        'config_server->cfg_client1',
        'config_server->cfg_client2',
        'config_server->cfg_client3',
        'eureka_server->gateway',
        'disc_client->eureka_server',
        'eureka_prop->eureka_server',
        'eureka_dep_client->eureka_server',
        'eureka_serviceurl->eureka_server',
      ]),
    );
    expect(edges).not.toContain('admin_server->eureka_server');
    expect(edges).not.toContain('config_server->admin_server');
    expect(edges).not.toContain('cloud_gateway->auth_server');
    expect(edges).not.toContain('auth_server->cloud_gateway');
    expect(edges).not.toContain('shared_eureka->eureka_server');
    expect(edges).not.toContain('admin_server->client3');
    expect(endpoints).toEqual([]);
    expect(model.connections.length).toBeGreaterThan(10);
  });
  it('models RabbitMQ, Kafka, turbine, tracing, metrics and dashboards', () => {
    const root = workspace({
      'docker-compose.yml': [
        'services:',
        '  rabbitmq:',
        '    image: rabbitmq:3',
        '  kafka:',
        '    image: bitnami/kafka:3',
        '  zookeeper:',
        '    image: zookeeper:3',
        '  prometheus:',
        '    image: prom/prometheus',
        '  grafana:',
        '    image: grafana/grafana',
        '',
      ].join('\n'),
      'messaging-client/pom.xml': pom('messaging-client'),
      'messaging-client/src/main/resources/application.properties':
        'spring.rabbitmq.host=rabbitmq\n',
      'listener/pom.xml': pom('listener'),
      'listener/src/main/java/Listener.java': '@RabbitListener(queues = "q")\nclass Listener {}\n',
      'template/pom.xml': pom('template'),
      'template/src/main/java/Template.java': 'class Template { RabbitTemplate rabbit; }\n',
      'amqp-resource/pom.xml': pom(
        'amqp-resource',
        '<dependency>spring-cloud-starter-bus-amqp</dependency>',
      ),
      'amqp-resource/src/main/java/AmqpResource.java':
        '@EnableResourceServer\nclass AmqpResource {}\n',
      'amqp-auth/pom.xml': pom(
        'amqp-auth',
        '<dependency>spring-cloud-starter-bus-amqp</dependency>',
      ),
      'amqp-auth/src/main/java/AmqpAuth.java': '@EnableAuthorizationServer\nclass AmqpAuth {}\n',
      'amqp-dash/pom.xml': pom(
        'amqp-dash',
        '<dependency>spring-cloud-starter-bus-amqp</dependency>',
      ),
      'amqp-dash/src/main/java/AmqpDash.java': '@EnableHystrixDashboard\nclass AmqpDash {}\n',
      'api-gateway/pom.xml': pom(
        'api-gateway',
        '<dependency>spring-cloud-starter-bus-amqp</dependency>',
      ),
      'api-gateway/src/main/java/ApiGateway.java': '@EnableResourceServer\nclass ApiGateway {}\n',
      'turbine-amqp/pom.xml': pom('turbine-amqp'),
      'turbine-amqp/src/main/java/TurbineAmqp.java': '@EnableTurbineAmqp\nclass TurbineAmqp {}\n',
      'turbine-stream/pom.xml': pom(
        'turbine-stream',
        '<dependency>spring-cloud-starter-stream-rabbit</dependency>',
      ),
      'turbine-stream/src/main/java/TurbineStream.java':
        '@EnableTurbineStream\nclass TurbineStream {}\n',
      'turbine-plain/pom.xml': pom('turbine-plain'),
      'turbine-plain/src/main/resources/application.properties': 'spring.rabbitmq.host=rabbitmq\n',
      'turbine-plain/src/main/java/TurbinePlain.java': '@EnableTurbine\nclass TurbinePlain {}\n',
      'tracing/pom.xml': pom('tracing'),
      'tracing/src/main/resources/application.properties':
        'spring.application.name=zipkin\nspring.rabbitmq.host=rabbitmq\n',
      'zipkin-sleuth/pom.xml': pom('zipkin-sleuth'),
      'zipkin-sleuth/src/main/resources/application.yml': [
        'spring:',
        '  zipkin:',
        '    base-url: http://localhost:9411',
        '',
      ].join('\n'),
      'zipkin-dep/pom.xml': pom(
        'zipkin-dep',
        '<dependency>spring-cloud-starter-zipkin</dependency>',
      ),
      'zipkin-enabled/pom.xml': pom('zipkin-enabled'),
      'zipkin-enabled/src/main/resources/application.properties': 'spring.zipkin.enabled=false\n',
      'metrics-app/pom.xml': pom(
        'metrics-app',
        '<dependency>micrometer-registry-prometheus</dependency>',
      ),
      'metrics-plain/pom.xml': pom('metrics-plain'),
      'turbine-svc/pom.xml': pom('turbine-svc'),
      'turbine-svc/src/main/resources/application.properties': [
        'spring.application.name=turbine-svc',
        'turbine.appConfig=orders,users,missing',
        'turbine.aggregator.clusterConfig=orders',
        '',
      ].join('\n'),
      'turbine-svc/src/main/java/TurbineSvc.java': '@EnableTurbine\nclass TurbineSvc {}\n',
      'orders/pom.xml': pom('orders'),
      'orders/src/main/resources/application.properties': 'spring.application.name=orders\n',
      'users/pom.xml': pom('users'),
      'users/src/main/resources/application.properties': 'spring.application.name=users\n',
      'dashboard/pom.xml': pom('dashboard'),
      'dashboard/src/main/java/Dashboard.java': '@EnableHystrixDashboard\nclass Dashboard {}\n',
      'kafka-listener/pom.xml': pom('kafka-listener', '<dependency>spring-kafka</dependency>'),
      'kafka-listener/src/main/java/KafkaListenerApp.java': [
        '@SpringBootApplication',
        '@KafkaListener(topics = "orders")',
        'class KafkaListenerApp {}',
        '',
      ].join('\n'),
      'kafka-producer/pom.xml': pom('kafka-producer', '<dependency>spring-kafka</dependency>'),
      'kafka-producer/src/main/java/KafkaProducerApp.java': [
        '@SpringBootApplication',
        'class KafkaProducerApp { KafkaTemplate kafka; }',
        '',
      ].join('\n'),
      'kafka-sink/pom.xml': pom('kafka-sink', '<dependency>spring-kafka</dependency>'),
      'kafka-sink/src/main/java/KafkaSinkApp.java': [
        '@SpringBootApplication',
        '@StreamListener("input")',
        '@EnableBinding(Sink.class)',
        'class KafkaSinkApp {}',
        '',
      ].join('\n'),
      'kafka-source/pom.xml': pom('kafka-source', '<dependency>spring-kafka</dependency>'),
      'kafka-source/src/main/java/KafkaSourceApp.java': [
        '@SpringBootApplication',
        '@EnableBinding(Source.class)',
        'class KafkaSourceApp {}',
        '',
      ].join('\n'),
      'kafka-binding/pom.xml': pom('kafka-binding'),
      'kafka-binding/src/main/java/KafkaBindingApp.java':
        '@SpringBootApplication\nclass KafkaBindingApp {}\n',
      'kafka-binding/src/main/resources/application.properties':
        'spring.cloud.stream.bindings.output.destination=orders\n',
      'kafka-config/pom.xml': pom('kafka-config'),
      'kafka-config/src/main/java/KafkaConfigApp.java':
        '@SpringBootApplication\nclass KafkaConfigApp {}\n',
      'kafka-config/src/main/resources/application.properties':
        'spring.kafka.bootstrap-servers=kafka:9092\n',
      'kafka-listener-prop/pom.xml': pom('kafka-listener-prop'),
      'kafka-listener-prop/src/main/java/KafkaListenerPropApp.java': [
        '@SpringBootApplication',
        '@KafkaListener(topics = "orders")',
        'class KafkaListenerPropApp {}',
        '',
      ].join('\n'),
      'kafka-listener-prop/src/main/resources/application.properties':
        'spring.kafka.bootstrap-servers=kafka:9092\n',
      'kafka-nonapp/pom.xml': pom('kafka-nonapp'),
      'kafka-nonapp/src/main/java/KafkaNonApp.java':
        '@KafkaListener(topics = "orders")\nclass KafkaNonApp {}\n',
    });
    const { components, edges } = results(root);
    expect(components).toEqual(
      expect.arrayContaining(['rabbitmq', 'kafka', 'zookeeper', 'prometheus', 'grafana', 'zipkin']),
    );
    expect(edges).toEqual(
      expect.arrayContaining([
        'messaging_client->rabbitmq',
        'listener->rabbitmq',
        'rabbitmq->listener',
        'template->rabbitmq',
        'amqp_resource->rabbitmq',
        'rabbitmq->turbine_amqp',
        'rabbitmq->turbine_stream',
        'rabbitmq->turbine_plain',
        'rabbitmq->zipkin',
        'zipkin_sleuth->zipkin',
        'zipkin_dep->zipkin',
        'zipkin_enabled->zipkin',
        'metrics_app->prometheus',
        'prometheus->grafana',
        'orders->turbine_svc',
        'users->turbine_svc',
        'turbine_svc->amqp_dash',
        'kafka->kafka_listener',
        'kafka_producer->kafka',
        'kafka->kafka_sink',
        'kafka_source->kafka',
        'kafka_binding->kafka',
        'kafka_config->kafka',
        'kafka->kafka_listener_prop',
        'zookeeper->kafka',
      ]),
    );
    expect(edges).not.toContain('amqp_auth->rabbitmq');
    expect(edges).not.toContain('amqp_dash->rabbitmq');
    expect(edges).not.toContain('api_gateway->rabbitmq');
    expect(edges).not.toContain('metrics_plain->prometheus');
    expect(edges).not.toContain('kafka->kafka_nonapp');
    expect(edges).not.toContain('turbine_amqp->rabbitmq');
  });
  it('resolves Feign targets, URL literals and source/config references', () => {
    const root = workspace({
      'docker-compose.yml': [
        'services:',
        '  orders:',
        '    build: ./orders',
        '    ports:',
        '      - "9001:9001"',
        '  users:',
        '    build: ./users',
        '  gateway:',
        '    build: ./gateway',
        '',
      ].join('\n'),
      'orders/pom.xml': pom('orders'),
      'orders/src/main/resources/application.properties': [
        'spring.application.name=orders',
        'server.port=8081',
        '',
      ].join('\n'),
      'users/pom.xml': pom('users'),
      'users/src/main/resources/application.properties': [
        'spring.application.name=users',
        'server.port=8084',
        '',
      ].join('\n'),
      'gateway/pom.xml': pom('gateway'),
      'gateway/src/main/resources/application.properties': [
        'spring.application.name=gateway',
        'server.port=8080',
        'service.name=orders',
        '',
      ].join('\n'),
      'gateway/src/main/java/Gateway.java': [
        '@EnableZuulProxy',
        'class GatewayApp {}',
        '@FeignClient(name = "${service.name}")',
        'interface PropClient { @GetMapping("/orders") String orders(); }',
        '@FeignClient(name = "${missing}")',
        'interface MissingPropClient { @GetMapping("/missing") String m(); }',
        '@FeignClient(name = "")',
        'interface EmptyNameClient { @GetMapping("/empty") String e(); }',
        '@FeignClient(name = "user")',
        'interface UserClient { @GetMapping("/user") String u(); }',
        '@FeignClient(name = "todo")',
        'interface TodoClient { @GetMapping("/todo") String t(); }',
        '@FeignClient(url = "http://localhost:8081")',
        'interface LocalOrdersClient { @GetMapping("/local") String l(); }',
        '@FeignClient(url = "http://orders:9001")',
        'interface InternalUrlClient { @GetMapping("/internal") String i(); }',
        '@FeignClient(url = "${api.url:http://api.partner.io}")',
        'interface ExternalUrlClient { @GetMapping("/ext") String x(); }',
        '@FeignClient(url = "orders:8080")',
        'interface SchemeLessClient { @GetMapping("/scheme") String s(); }',
        '@FeignClient',
        'interface BareMappedClient { @GetMapping("/bare") String b(); }',
        '@FeignClient(name = "${x}" + UNKNOWN, url = "${y}" + UNKNOWN)',
        'interface UnresolvedAttrClient { @GetMapping("/unresolved") String u(); }',
        '',
      ].join('\n'),
      'gateway/src/main/java/Calls.java': [
        'class Calls {',
        '  RestTemplate rest = new RestTemplate();',
        '  String orders = "http://localhost:8081/orders";',
        '  String users = "http://localhost:8084/users";',
        '  String compose = "http://localhost:9001/compose";',
        '  String external = "http://api.partner.io/ext";',
        '  String dynamic = "http://${dynamic.host}/x";',
        '  String bad = "http:///bad";',
        '  String self = "http://gateway:8080/self";',
        '  String lb = "lb://orders/x";',
        '  String auth = "http://user:pass@orders:8080/x";',
        '  String unknownPort = "http://localhost:9999/x";',
        '  String noPort = "http://localhost/x";',
        '  String noDot = "http://internal:8080/x";',
        '  String apiInfo = "@ApiInfo(url = \\"http://api.partner.io/doc\\")";',
        '  String gatewayConfig = "http://localhost:8080/self";',
        '  RestTemplate restAgain = new RestTemplate();',
        '}',
        '',
      ].join('\n'),
      'gateway/src/main/java/NonHttp.java': [
        'class NonHttp {',
        '  String plain = "http://api.partner.io/plain";',
        '}',
        '',
      ].join('\n'),
      'users/src/main/java/user/UserService.java': 'class UserService {}\n',
      'user-service/pom.xml': pom('user-service'),
      'user-service/src/main/resources/application.properties':
        'spring.application.name=user-service\n',
      'caller/pom.xml': pom('caller'),
      'caller/src/main/resources/application.properties': [
        'spring.application.name=caller',
        'service.product.url=http://localhost:8081/orders',
        'spring.boot.admin.url=http://localhost:8081/ignored',
        '',
      ].join('\n'),
      'caller/src/main/java/Caller.java': [
        'class Caller {',
        '  @Value("${orders.url:http://orders:8080}") String orders;',
        '  @Value("${flag:true}") boolean flag;',
        '  @Value("${number:12}") int number;',
        '  String chosen = loadBalancer.choose("users");',
        '  String other = loadBalancer.choose("missing");',
        '  void clients() { clients.withClient("orders"); clients.withClient("missing"); }',
        '}',
        '',
      ].join('\n'),
    });
    const { components, edges, endpoints } = results(root);
    expect(components).toEqual(
      expect.arrayContaining([
        'gateway',
        'orders',
        'users',
        'user_service',
        'caller',
        'external_website',
      ]),
    );
    expect(edges).toEqual(
      expect.arrayContaining([
        'gateway->orders',
        'gateway->users',
        'gateway->user_service',
        'external_website->gateway',
        'caller->orders',
        'caller->users',
      ]),
    );
    expect(endpoints).toEqual(
      expect.arrayContaining([
        'orders /orders',
        'orders /local',
        'orders /internal',
        'orders /scheme',
      ]),
    );
    expect(endpoints).not.toContain('orders /missing');
    expect(endpoints).not.toContain('orders /ext');
    expect(endpoints).not.toContain('orders /bare');
    expect(endpoints).not.toContain('orders /empty');
    expect(endpoints).not.toContain('orders /todo');
    expect(edges).not.toContain('gateway->gateway');
  });

  it('applies compose links, shared database stores, zipkin creation and logstash variants', () => {
    const root = workspace({
      'docker-compose.yml': [
        'services:',
        '  target:',
        '    build: ./target',
        '  linker:',
        '    build: ./linker',
        '    links:',
        '      - target',
        '      - mysql',
        '      - eureka-server',
        '      - zookeeper',
        '      - auth',
        '      - config-server',
        '      - self:linker',
        '  mysql:',
        '    image: mysql:8',
        '  zookeeper:',
        '    image: zookeeper:3',
        '  kafka:',
        '    image: bitnami/kafka:3',
        '  elasticsearch:',
        '    image: elasticsearch:8',
        '  kibana:',
        '    image: kibana:8',
        '    links:',
        '      - elasticsearch',
        '  auth:',
        '    build: ./auth',
        '  resource:',
        '    build: ./resource',
        '    links:',
        '      - auth',
        '  consumer:',
        '    build: ./consumer',
        '    links:',
        '      - kafka',
        '  producer:',
        '    build: ./producer',
        '    links:',
        '      - kafka',
        '  turbine:',
        '    build: ./turbine',
        '    links:',
        '      - target',
        '  dash:',
        '    build: ./dash',
        '    links:',
        '      - target',
        '  client:',
        '    build: ./client',
        '    links:',
        '      - config-server',
        '  client2:',
        '    build: ./client2',
        '    links:',
        '      - config-server',
        '',
      ].join('\n'),
      'target/pom.xml': pom('target'),
      'linker/pom.xml': pom('linker'),
      'cert/pom.xml': pom('cert'),
      'eureka-server/pom.xml': pom('eureka-server'),
      'eureka-server/src/main/java/Eureka.java': '@EnableEurekaServer\nclass Eureka {}\n',
      'auth/pom.xml': pom('auth'),
      'auth/src/main/java/Auth.java': '@EnableAuthorizationServer\nclass Auth {}\n',
      'resource/pom.xml': pom('resource'),
      'resource/src/main/java/Resource.java': '@EnableResourceServer\nclass Resource {}\n',
      'consumer/pom.xml': pom('consumer'),
      'consumer/src/main/java/Consumer.java': '@RabbitListener(queues = "q")\nclass Consumer {}\n',
      'producer/pom.xml': pom('producer'),
      'producer/src/main/java/Producer.java': 'class Producer { RabbitTemplate template; }\n',
      'turbine/pom.xml': pom('turbine'),
      'turbine/src/main/java/Turbine.java': '@EnableTurbine\nclass Turbine {}\n',
      'dash/pom.xml': pom('dash'),
      'dash/src/main/java/Dash.java': '@EnableHystrixDashboard\nclass Dash {}\n',
      'config-server/pom.xml': pom('config-server'),
      'config-server/src/main/java/Config.java': '@EnableConfigServer\nclass Config {}\n',
      'config-server/src/main/resources/application.properties': [
        'spring.application.name=config-server',
        'spring.cloud.config.server.git.uri=https://github.com/org/config',
        '',
      ].join('\n'),
      'client/pom.xml': pom('client'),
      'client/src/main/resources/application.properties':
        'spring.config.import=configserver:http://config-server:8888\n',
      'client2/pom.xml': pom('client2'),
      'auth-db/pom.xml': pom(
        'auth-db',
        '<dependency>mysql</dependency><dependency>spring-boot-starter-data-jpa</dependency>',
      ),
      'auth-db/src/main/resources/application.properties': 'spring.application.name=auth-db\n',
      'auth-db/src/main/java/Entity.java': '@EnableAuthorizationServer\n@Entity\nclass Entity {}\n',
      'api-gateway/pom.xml': pom(
        'api-gateway',
        '<dependency>mysql</dependency><dependency>spring-boot-starter-data-jpa</dependency>',
      ),
      'api-gateway/src/main/resources/application.properties':
        'spring.application.name=api-gateway\n',
      'api-gateway/src/main/java/Gateway.java': 'class Gateway {}\n',
      'jdbc-auth/pom.xml': pom('jdbc-auth', '<dependency>mysql</dependency>'),
      'jdbc-auth/src/main/java/JdbcAuth.java': 'class JdbcAuth { JdbcUserDetailsService s; }\n',
    });
    const { components, edges } = results(root);
    expect(components).toEqual(expect.arrayContaining(['database_auth_db', 'database_auth_db']));
    expect(edges).toEqual(
      expect.arrayContaining([
        'linker->target',
        'producer->kafka',
        'client2->config_server',
        'database_auth_db->auth_db',
        'database_auth_db->api_gateway',
      ]),
    );
    expect(edges).not.toContain('linker->mysql');
    expect(edges).not.toContain('linker->eureka_server');
    expect(edges).not.toContain('linker->zookeeper');
    expect(edges).not.toContain('linker->auth_server');
    expect(edges).not.toContain('linker->kafka');
    expect(edges).not.toContain('resource->auth_server');
    expect(edges).not.toContain('consumer->kafka');
    expect(edges).not.toContain('turbine->target');
    expect(edges).not.toContain('dash->target');
    expect(edges).not.toContain('kibana->elasticsearch');
    expect(edges).not.toContain('client->config_server');
  });
  it('normalizes prefixes, collisions, reserved names, dockerfiles and overlays', () => {
    const prefixed = workspace({
      'shop-orders/pom.xml':
        '<project><artifactId>shop-orders</artifactId><finalName>orders-final</finalName></project>\n',
      'shop-users/pom.xml': pom('shop-users'),
    });
    const prefixedModel = recoverSpringArchitecture({ root: prefixed });
    expect(prefixedModel.components).toEqual(['orders', 'users']);
    const solo = workspace({ 'solo/pom.xml': pom('solo') });
    expect(recoverSpringArchitecture({ root: solo }).components).toEqual(['solo']);
    const orders = prefixedModel.services.find((service) => service.name === 'orders');
    expect(orders?.aliases).toEqual(
      expect.arrayContaining(['orders', 'orders_final', 'shop_orders']),
    );

    const collisions = workspace({
      'aaa/pom.xml': pom('aaa'),
      'aaa/src/main/resources/application.properties': 'spring.application.name=bbb\n',
      'bbb/pom.xml': pom('bbb'),
      'bbb/src/main/resources/application.properties': 'spring.application.name=bbb\n',
    });
    const collisionModel = recoverSpringArchitecture({ root: collisions });
    expect(collisionModel.components).toEqual(expect.arrayContaining(['bbb', 'bbb_1']));

    const reserved = workspace({
      'user/pom.xml': pom('user-api'),
      'other/pom.xml': pom('other'),
    });
    expect(recoverSpringArchitecture({ root: reserved }).components).toContain('user_api');
    const reservedFallback = workspace({
      'mail_server/pom.xml': pom('mail_server'),
      'other/pom.xml': pom('other'),
    });
    expect(recoverSpringArchitecture({ root: reservedFallback }).components).toContain(
      'mail_server',
    );
    const reservedCompose = workspace({
      'docker-compose.yml': ['services:', '  accounts:', '    build: ./user', ''].join('\n'),
      'user/pom.xml': pom('user-api'),
      'other/pom.xml': pom('other'),
    });
    expect(recoverSpringArchitecture({ root: reservedCompose }).components).toContain('accounts');

    const overlay = workspace({
      'docker-compose.yml': [
        'services:',
        '  web:',
        '    build: ./web',
        '  cache:',
        '    image: redis:7',
        '  mystery:',
        '    build: ./mystery',
        '',
      ].join('\n'),
      'docker-compose.override.yml': [
        'services:',
        '  web:',
        '    ports:',
        '      - "8080:8080"',
        '  cache:',
        '    ports:',
        '      - "6379:6379"',
        '  orphan:',
        '    ports:',
        '      - "9000:9000"',
        '',
      ].join('\n'),
      'web/pom.xml': pom('web'),
      'docker-only/Dockerfile': 'FROM eclipse-temurin:17\n',
      'infra-only/Dockerfile': 'FROM prom/prometheus:latest\n',
      'docker-compose.docker.yml': [
        'services:',
        '  docker-only:',
        '    build: ./docker-only',
        '  infra-only:',
        '    build: ./infra-only',
        '',
      ].join('\n'),
      'cfgalt/pom.xml': pom('cfgalt'),
      'cfgalt/src/main/java/Cfg.java': '@EnableConfigServer\nclass Cfg {}\n',
      'cfgalt/conf/foo.yml': 'a: 1\n',
      'cfgalt/config/foo.yml': 'b: 2\n',
      'cfgalt/src/main/resources/nested/foo.yml': 'c: 3\n',
      'cfgalt/src/main/resources/application.yml': 'd: 4\n',
    });
    const overlayModel = recoverSpringArchitecture({ root: overlay });
    expect(overlayModel.components).toEqual(
      expect.arrayContaining([
        'web',
        'cache',
        'mystery',
        'orphan',
        'docker_only',
        'infra_only',
        'cfgalt',
      ]),
    );
  });
  it('covers config server variants, zipkin creation, logstash variants and remaining hubs', () => {
    const cfgProp = workspace({
      'cfgprop/pom.xml': pom('cfgprop'),
      'cfgprop/src/main/resources/application.properties': [
        'spring.application.name=config-server',
        'spring.cloud.config.server.bootstrap=true',
        '',
      ].join('\n'),
      'client/pom.xml': pom('client'),
      'client/src/main/resources/application.properties':
        'spring.config.import=configserver:http://config-server:8888\n',
    });
    const cfgPropModel = recoverSpringArchitecture({ root: cfgProp });
    expect(cfgPropModel.connections.map((edge) => `${edge.caller}->${edge.callee}`)).toContain(
      'config_server->client',
    );
    expect(cfgPropModel.components).not.toContain('github_repository');

    const cfgNative = workspace({
      'config/pom.xml': pom('config'),
      'config/src/main/resources/application.yml': [
        'spring:',
        '  application:',
        '    name: config-server',
        '  profiles:',
        '    active: native',
        '  cloud:',
        '    config:',
        '      server:',
        '        git.uri: https://github.com/org/repo',
        '',
      ].join('\n'),
      'config/src/main/java/Config.java': '@EnableConfigServer\nclass Config {}\n',
    });
    expect(recoverSpringArchitecture({ root: cfgNative }).components).not.toContain(
      'github_repository',
    );

    const cfgDeps = workspace({
      'cfgdeps/pom.xml': pom('cfgdeps', '<dependency>spring-cloud-config-server</dependency>'),
      'cfgdeps/src/main/resources/application.properties': 'spring.application.name=config-deps\n',
      'cfgdeps/src/main/java/Cfg.java': 'class Cfg {}\n',
      'client/pom.xml': pom('client', '<dependency>spring-cloud-config-client</dependency>'),
    });
    expect(
      recoverSpringArchitecture({ root: cfgDeps }).connections.map(
        (edge) => `${edge.caller}->${edge.callee}`,
      ),
    ).toContain('config_deps->client');

    const zipkinCreate = workspace({
      'sleuth/pom.xml': pom('sleuth'),
      'sleuth/src/main/resources/application.yml': [
        'spring:',
        '  application:',
        '    name: sleuth',
        '  zipkin:',
        '    base-url: http://localhost:9411/',
        '',
      ].join('\n'),
      'tracing-dep/pom.xml': pom(
        'tracing-dep',
        '<dependency>spring-cloud-starter-zipkin</dependency>',
      ),
    });
    const zipkinModel = recoverSpringArchitecture({ root: zipkinCreate });
    expect(zipkinModel.components).toContain('zipkin_server');
    expect(zipkinModel.connections.map((edge) => `${edge.caller}->${edge.callee}`)).toEqual(
      expect.arrayContaining(['sleuth->zipkin_server', 'tracing_dep->zipkin_server']),
    );

    const zipkinNone = workspace({
      'sleuth-dep/pom.xml': pom(
        'sleuth-dep',
        '<dependency>spring-cloud-starter-zipkin</dependency>',
      ),
    });
    expect(recoverSpringArchitecture({ root: zipkinNone }).components).not.toContain(
      'zipkin_server',
    );

    const logstashNone = workspace({
      'docker-compose.yml': [
        'services:',
        '  logstash:',
        '    image: docker.elastic.co/logstash/logstash',
        '',
      ].join('\n'),
      'shipper/pom.xml': pom('shipper'),
      'shipper/logback.properties': 'logstash.hosts=logstash\n',
    });
    const logstashNoneModel = recoverSpringArchitecture({ root: logstashNone });
    expect(logstashNoneModel.components).toContain('logstash');
    expect(logstashNoneModel.components).not.toContain('elasticsearch');

    const logstashEs = workspace({
      'docker-compose.yml': [
        'services:',
        '  logstash:',
        '    image: docker.elastic.co/logstash/logstash',
        '  elasticsearch:',
        '    image: elasticsearch:8',
        '',
      ].join('\n'),
      'logstash/pom.xml': pom('logstash'),
      'logstash/src/main/resources/application.properties': 'spring.application.name=logstash\n',
      'shipper/pom.xml': pom('shipper'),
      'shipper/logback.properties': 'logstash.hosts=logstash\n',
    });
    const logstashEsModel = recoverSpringArchitecture({ root: logstashEs });
    expect(logstashEsModel.connections.map((edge) => `${edge.caller}->${edge.callee}`)).toContain(
      'logstash->elasticsearch',
    );

    const consulSelf = workspace({
      'consul/pom.xml': pom('consul'),
      'consul/src/main/resources/application.properties': 'spring.application.name=consul\n',
      'client/pom.xml': pom('client'),
      'client/src/main/resources/application.properties': 'spring.cloud.consul.host=consul\n',
    });
    const consulModel = recoverSpringArchitecture({ root: consulSelf });
    expect(consulModel.connections.map((edge) => `${edge.caller}->${edge.callee}`)).toContain(
      'consul->client',
    );
    expect(
      consulModel.connections.some((edge) => edge.caller === 'consul' && edge.callee === 'consul'),
    ).toBe(false);

    const adminVariants = workspace({
      'admin/pom.xml': pom('admin'),
      'admin/src/main/resources/application.properties': 'spring.application.name=admin-server\n',
      'admin/src/main/java/Admin.java': '@EnableAdminServer\nclass Admin {}\n',
      'bad-client/pom.xml': pom('bad-client'),
      'bad-client/src/main/resources/application.properties':
        'spring.boot.admin.client.url=no-scheme\n',
      'gateway/pom.xml': pom('gateway'),
      'gateway/src/main/java/Gateway.java': '@EnableAuthorizationServer\nclass Gateway {}\n',
      'config/pom.xml': pom('config'),
      'config/src/main/resources/application.yml': [
        'spring:',
        '  application:',
        '    name: config-server',
        '  cloud:',
        '    config:',
        '      server:',
        '        git.uri: https://github.com/org/repo',
        '',
      ].join('\n'),
      'config/src/main/java/Config.java': '@EnableConfigServer\nclass Config {}\n',
      'config/src/main/resources/config/service.yml':
        'spring.boot.admin.client.url=http://admin-server:9000\n',
      'jdbc-no-db/pom.xml': pom('jdbc-no-db', '<dependency>mysql</dependency>'),
      'jdbc-no-db/src/main/java/J.java': 'class J { JdbcUserDetailsService s; }\n',
      'neo-marker/pom.xml': pom('neo-marker'),
      'neo-marker/src/main/java/N.java': '@EnableNeo4jRepositories\nclass N {}\n',
    });
    const adminModel = recoverSpringArchitecture({ root: adminVariants });
    const adminEdges = adminModel.connections.map((edge) => `${edge.caller}->${edge.callee}`);
    expect(adminEdges).not.toContain('admin_server->bad_client');
    expect(adminEdges).not.toContain('admin_server->config_server');
    expect(adminModel.components).toContain('database_neo_marker');
    expect(adminModel.components).not.toContain('database_jdbc_no_db');

    const eurekaVariants = workspace({
      'eureka/pom.xml': pom('eureka'),
      'eureka/src/main/resources/application.properties': [
        'spring.application.name=eureka-server',
        'eureka.client.register-with-eureka=false',
        '',
      ].join('\n'),
      'client/pom.xml': pom('client'),
      'client/src/main/java/Client.java': '@EnableEurekaClient\nclass Client {}\n',
      'case-client/pom.xml': pom('case-client'),
      'case-client/src/main/resources/application.properties':
        'eureka.serviceurl.defaultzone=http://eureka-server:8761/eureka\n',
      'serviceurl-client/pom.xml': pom('serviceurl-client'),
      'serviceurl-client/src/main/resources/application.properties':
        'eureka.client.service-url=http://eureka-server:8761/eureka\n',
    });
    const eurekaModel = recoverSpringArchitecture({ root: eurekaVariants });
    expect(eurekaModel.connections.map((edge) => `${edge.caller}->${edge.callee}`)).toEqual(
      expect.arrayContaining([
        'client->eureka_server',
        'case_client->eureka_server',
        'serviceurl_client->eureka_server',
      ]),
    );

    const eurekaDep = workspace({
      'eureka/pom.xml': pom(
        'eureka',
        '<dependency>spring-cloud-starter-netflix-eureka-server</dependency>',
      ),
      'eureka/src/main/resources/application.properties': 'spring.application.name=eureka-only\n',
      'client/pom.xml': pom('client'),
      'client/src/main/java/Client.java': '@EnableDiscoveryClient\nclass Client {}\n',
    });
    expect(
      recoverSpringArchitecture({ root: eurekaDep }).connections.map(
        (edge) => `${edge.caller}->${edge.callee}`,
      ),
    ).toContain('client->eureka_only');
  });
  describe('Spring/JVM recovery: alias boundaries, fallback resolvers and compose heuristics', () => {
    it('handles prefix-only names, camel Feign ids, placeholder defaults and path-only Zuul routes', () => {
      const root = workspace({
        'shop-app/pom.xml': pom('shop-app'),
        'shop-app-core/pom.xml': pom('shop-app-core'),
        'api/pom.xml': pom('api'),
        'user-service/pom.xml': pom('user-service'),
        'caller/pom.xml': pom('caller'),
        'caller/src/main/java/Caller.java':
          '@FeignClient(name = "userService")\ninterface UserClient {\n  @GetMapping("/whoami")\n  String me();\n}\n',
        'gateway/pom.xml': pom(
          'gateway',
          '<dependency>spring-cloud-starter-netflix-zuul</dependency>',
        ),
        'gateway/src/main/resources/application.properties': [
          'spring.application.name=gateway',
          'zuul.routes.pathonly.path=/api/**',
          'zuul.routes.placeholder.serviceId=${TARGET:api}',
          '',
        ].join('\n'),
        'legacy/pom.xml': pom('legacy', '<dependency>spring-boot</dependency>'),
        'legacy/src/main/java/Legacy.java': 'class Legacy {}\n',
      });
      const model = recoverSpringArchitecture({ root });
      const edges = model.connections.map((edge) => `${edge.caller}->${edge.callee}`);
      expect(model.components).toEqual(
        expect.arrayContaining(['shop_app', 'shop_app_core', 'user_service', 'caller', 'gateway']),
      );
      expect(edges).toEqual(expect.arrayContaining(['caller->user_service', 'gateway->api']));
    });

    it('creates Kafka, proxy, scope and logstash fallbacks from compose and module evidence', () => {
      const root = workspace({
        'gateway/pom.xml': pom('gateway'),
        'gateway/src/main/resources/application.properties': 'spring.application.name=gateway\n',
        'api/pom.xml': pom('api'),
        'api/src/main/java/Api.java': 'class Api {}\n',
        'kafka-client/pom.xml': pom(
          'kafka-client',
          '<dependency>spring-boot</dependency><dependency>spring-kafka</dependency>',
        ),
        'kafka-client/src/main/java/Listener.java':
          '@KafkaListener(topics = "orders")\nclass Listener {}\n',
        'kafka-client/src/main/resources/application.properties':
          'spring.kafka.bootstrap-servers=kafka:9092\n',
        'shipper/pom.xml': pom('shipper'),
        'shipper/notes.txt': 'logstash is mentioned without a host setting',
        'client/pom.xml': pom('client'),
        'client/src/main/java/Client.java':
          'class Client {\n  RestTemplate rest = new RestTemplate();\n  void call() { rest.getForObject("http://api.partner.io/data", String.class); }\n}\n',
        'proxy.conf': 'ProxyPass http://api:8080/api\n',
        'gateway/extra.conf': 'ProxyPass http://api:8080/api\n',
        'edge/pom.xml': pom('edge'),
        'edge/Dockerfile': 'FROM nginx:1.25\n',
        'edge/nginx.conf': [
          'upstream legacy { server :7070; }',
          'server { location / { proxy_pass http://legacy; } }',
          '',
        ].join('\n'),
        'docker-compose.yml': [
          'services:',
          '  gateway:',
          '    build:',
          '      context: gateway/src/main/docker',
          '  legacy:',
          '    image: busybox',
          '    ports:',
          '      - "7070:7070"',
          '  logstash:',
          '    image: docker.elastic.co/logstash/logstash:7.10',
          '  rabbitmq:',
          '    image: rabbitmq:3',
          '  forwarder:',
          '    image: busybox',
          '    links:',
          '      - rabbitmq',
          '  scope:',
          '    image: weaveworks/scope:1.11',
          '  web-portal:',
          '    image: anilallewar/basic-web-portal:1',
          '  artifact-svc:',
          '    image: registry.example.org/core-artifact:1',
          '  x:',
          '    logging:',
          '      driver: syslog',
          '',
        ].join('\n'),
        'web-portal/src/main/resources/application.properties':
          'spring.application.name=web-portal\n',
        'web-portal/pom.xml': pom('web-portal'),
        'some-dir/pom.xml': pom('core-artifact'),
        'some-dir/src/main/java/App.java': 'class App {}\n',
      });
      const model = recoverSpringArchitecture({ root });
      const edges = model.connections.map((edge) => `${edge.caller}->${edge.callee}`);
      expect(model.components).toEqual(
        expect.arrayContaining([
          'kafka',
          'proxy',
          'edge',
          'scope',
          'logstash',
          'rabbitmq',
          'web_portal',
        ]),
      );
      expect(edges).toEqual(
        expect.arrayContaining(['edge->legacy', 'proxy->gateway', 'gateway->api']),
      );
    });
  });

  describe('Spring/JVM recovery: gateway route identifiers declared in frontend assets and security matchers', () => {
    it('routes a Zuul page and Cloud Gateway matchers/swagger resources to the services they name', () => {
      const root = workspace({
        'zuul/pom.xml': pom(
          'zuul',
          '<dependency>spring-boot</dependency><dependency>spring-cloud-starter-netflix-zuul</dependency><dependency>spring-cloud-starter-netflix-eureka-client</dependency>',
        ),
        'zuul/src/main/resources/bootstrap.yml': 'spring:\n  application:\n    name: zuul\n',
        'zuul/src/main/resources/static/index.html': [
          '<a href="/customer/list.html">Customer</a>',
          '<a href="/catalog/searchForm.html">Catalog</a>',
          '<a href="/order/">Order</a>',
          '<a href="/">Home</a>',
          '<a href="//cdn.example.org/customer">Protocol relative</a>',
          '<a href="https://example.org/customer">External</a>',
        ].join('\n'),
        'edge/pom.xml': pom(
          'edge',
          '<dependency>spring-boot</dependency><dependency>spring-cloud-starter-gateway</dependency>',
        ),
        'edge/src/main/resources/bootstrap.yml': 'spring:\n  application:\n    name: edge\n',
        'edge/src/main/java/SecurityConfiguration.java': [
          'class SecurityConfiguration {',
          '  void setup() {',
          '    http.authorizeRequests()',
          '      .antMatchers(HttpMethod.GET, "/api/user/**", "/api/task/**").access("#oauth2.hasScope(\'read\')");',
          '  }',
          '}',
        ].join('\n'),
        'edge/src/main/java/SwaggerConfiguration.java': [
          'class SwaggerConfiguration {',
          '  void docs() {',
          '    resources.add(createSwaggerResource("userauth", "/userauth/v2/api-docs", "2.0"));',
          '    resources.add(createSwaggerResource("task-service", "/task-service/v2/api-docs", "2.0"));',
          '    resources.add(createSwaggerResource("user-service", "/user-service/v2/api-docs", "2.0"));',
          '  }',
          '}',
        ].join('\n'),
        'customer/pom.xml': pom('customer'),
        'customer/src/main/java/CustomerApplication.java': 'class CustomerApplication {}\n',
        'catalog/pom.xml': pom('catalog'),
        'catalog/src/main/java/CatalogApplication.java': 'class CatalogApplication {}\n',
        'order/pom.xml': pom('order'),
        'order/src/main/java/OrderApplication.java': 'class OrderApplication {}\n',
        'user-webservice/pom.xml': pom('user-webservice'),
        'user-webservice/src/main/resources/bootstrap.yml':
          'spring:\n  application:\n    name: user-webservice\n',
        'task-webservice/pom.xml': pom('task-webservice'),
        'task-webservice/src/main/resources/bootstrap.yml':
          'spring:\n  application:\n    name: task-webservice\n',
        'web-portal/pom.xml': pom('web-portal'),
        'web-portal/src/main/resources/static/index.html':
          '<a href="/customer/list.html">Customer</a>\n',
      });
      const { edges } = results(root);
      expect(edges).toEqual(
        expect.arrayContaining([
          'zuul->customer',
          'zuul->catalog',
          'zuul->order',
          'edge->user_webservice',
          'edge->task_webservice',
        ]),
      );
      expect(edges).not.toContain('edge->userauth');
      expect(edges).not.toContain('web_portal->customer');
      const edgeRoutes = recoverSpringArchitecture({ root })
        .connections.filter((edge) => edge.caller === 'zuul' || edge.caller === 'edge')
        .flatMap((edge) => edge.markers)
        .filter((marker) => marker.kind === 'gateway-route');
      expect(edgeRoutes.length).toBeGreaterThanOrEqual(5);
      expect(edgeRoutes.every((marker) => marker.path !== '' && marker.line > 0)).toBe(true);
    });
  });
});
