// 对应 Go test/parser/vless_test.go。

import { describe, it } from 'vitest';
import { vlessParser } from '../../../src/core/parser/vless';
import { assertProxyEqual, expectThrows } from '../helpers';

const NO_UDP = { useUDP: false };
const UUID = 'b831b0c4-33b7-4873-9834-28d66d87d4ce';

describe('VlessParser', () => {
  it('Basic_SimpleLink', () => {
    const result = vlessParser.parse(NO_UDP, `vless://${UUID}@127.0.0.1:8080#VLESS%20Proxy`);
    assertProxyEqual(
      { type: 'vless', name: 'VLESS Proxy', vless: { server: '127.0.0.1', port: 8080, uuid: UUID } },
      result,
    );
  });

  it('Basic_WithTLS', () => {
    const result = vlessParser.parse(
      NO_UDP,
      `vless://${UUID}@127.0.0.1:443?security=tls&sni=example.com&alpn=h2,http/1.1#VLESS%20TLS`,
    );
    assertProxyEqual(
      {
        type: 'vless',
        name: 'VLESS TLS',
        vless: {
          server: '127.0.0.1',
          port: 443,
          uuid: UUID,
          tls: true,
          alpn: ['h2', 'http/1.1'],
          serverName: 'example.com',
        },
      },
      result,
    );
  });

  it('Basic_WithReality', () => {
    const result = vlessParser.parse(
      NO_UDP,
      `vless://${UUID}@127.0.0.1:443?security=reality&sni=example.com&pbk=publickey123&sid=shortid123&fp=chrome#VLESS%20Reality`,
    );
    assertProxyEqual(
      {
        type: 'vless',
        name: 'VLESS Reality',
        vless: {
          server: '127.0.0.1',
          port: 443,
          uuid: UUID,
          tls: true,
          serverName: 'example.com',
          realityOpts: { publicKey: 'publickey123', shortId: 'shortid123' },
          clientFingerprint: 'chrome',
        },
      },
      result,
    );
  });

  it('Basic_WithWebSocket', () => {
    const result = vlessParser.parse(
      NO_UDP,
      `vless://${UUID}@127.0.0.1:443?type=ws&path=/ws&host=example.com#VLESS%20WS`,
    );
    assertProxyEqual(
      {
        type: 'vless',
        name: 'VLESS WS',
        vless: {
          server: '127.0.0.1',
          port: 443,
          uuid: UUID,
          network: 'ws',
          wsOpts: { path: '/ws', headers: { Host: 'example.com' } },
        },
      },
      result,
    );
  });

  it('Basic_WithGrpc', () => {
    const result = vlessParser.parse(
      NO_UDP,
      `vless://${UUID}@127.0.0.1:443?type=grpc&serviceName=grpc_service#VLESS%20gRPC`,
    );
    assertProxyEqual(
      {
        type: 'vless',
        name: 'VLESS gRPC',
        vless: {
          server: '127.0.0.1',
          port: 443,
          uuid: UUID,
          network: 'grpc',
          grpcOpts: { grpcServiceName: 'grpc_service' },
        },
      },
      result,
    );
  });

  it('Basic_WithHTTP', () => {
    const result = vlessParser.parse(
      NO_UDP,
      `vless://${UUID}@127.0.0.1:443?type=http&path=/path1,/path2&host=host1.com,host2.com#VLESS%20HTTP`,
    );
    assertProxyEqual(
      {
        type: 'vless',
        name: 'VLESS HTTP',
        vless: {
          server: '127.0.0.1',
          port: 443,
          uuid: UUID,
          network: 'http',
          httpOpts: {
            path: ['/path1', '/path2'],
            headers: { host: ['host1.com', 'host2.com'] },
          },
        },
      },
      result,
    );
  });

  it('Error_MissingServer', () => {
    expectThrows(() => vlessParser.parse(NO_UDP, `vless://${UUID}@:8080`));
  });

  it('Error_MissingPort', () => {
    expectThrows(() => vlessParser.parse(NO_UDP, `vless://${UUID}@127.0.0.1`));
  });

  it('Error_InvalidPort', () => {
    expectThrows(() => vlessParser.parse(NO_UDP, `vless://${UUID}@127.0.0.1:99999`));
  });

  it('Error_InvalidProtocol', () => {
    expectThrows(() => vlessParser.parse(NO_UDP, 'ss://example.com:8080'));
  });
});