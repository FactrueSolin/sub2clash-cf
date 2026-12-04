// 对应 Go test/parser/trojan_test.go。

import { describe, it } from 'vitest';
import { trojanParser } from '../../../src/core/parser/trojan';
import { assertProxyEqual, expectThrows } from '../helpers';

const NO_UDP = { useUDP: false };

describe('TrojanParser', () => {
  it('Basic_SimpleLink', () => {
    const result = trojanParser.parse(NO_UDP, 'trojan://password@127.0.0.1:443#Trojan%20Proxy');
    assertProxyEqual(
      { type: 'trojan', name: 'Trojan Proxy', trojan: { server: '127.0.0.1', port: 443, password: 'password' } },
      result,
    );
  });

  it('Basic_WithTLS', () => {
    const result = trojanParser.parse(
      NO_UDP,
      'trojan://password@127.0.0.1:443?security=tls&sni=example.com&alpn=h2,http/1.1#Trojan%20TLS',
    );
    assertProxyEqual(
      {
        type: 'trojan',
        name: 'Trojan TLS',
        trojan: {
          server: '127.0.0.1',
          port: 443,
          password: 'password',
          alpn: ['h2', 'http/1.1'],
          sni: 'example.com',
        },
      },
      result,
    );
  });

  it('Basic_WithReality', () => {
    const result = trojanParser.parse(
      NO_UDP,
      'trojan://password@127.0.0.1:443?security=reality&sni=example.com&pbk=publickey123&sid=shortid123&fp=chrome#Trojan%20Reality',
    );
    assertProxyEqual(
      {
        type: 'trojan',
        name: 'Trojan Reality',
        trojan: {
          server: '127.0.0.1',
          port: 443,
          password: 'password',
          sni: 'example.com',
          realityOpts: { publicKey: 'publickey123', shortId: 'shortid123' },
          clientFingerprint: 'chrome',
        },
      },
      result,
    );
  });

  it('Basic_WithWebSocket', () => {
    const result = trojanParser.parse(
      NO_UDP,
      'trojan://password@127.0.0.1:443?type=ws&path=/ws&host=example.com#Trojan%20WS',
    );
    assertProxyEqual(
      {
        type: 'trojan',
        name: 'Trojan WS',
        trojan: {
          server: '127.0.0.1',
          port: 443,
          password: 'password',
          network: 'ws',
          wsOpts: { path: '/ws', headers: { Host: 'example.com' } },
        },
      },
      result,
    );
  });

  it('Basic_WithGrpc', () => {
    const result = trojanParser.parse(
      NO_UDP,
      'trojan://password@127.0.0.1:443?type=grpc&serviceName=grpc_service#Trojan%20gRPC',
    );
    assertProxyEqual(
      {
        type: 'trojan',
        name: 'Trojan gRPC',
        trojan: {
          server: '127.0.0.1',
          port: 443,
          password: 'password',
          network: 'grpc',
          grpcOpts: { grpcServiceName: 'grpc_service' },
        },
      },
      result,
    );
  });

  it('Error_MissingServer', () => {
    expectThrows(() => trojanParser.parse(NO_UDP, 'trojan://password@:443'));
  });

  it('Error_MissingPort', () => {
    expectThrows(() => trojanParser.parse(NO_UDP, 'trojan://password@127.0.0.1'));
  });

  it('Error_InvalidPort', () => {
    expectThrows(() => trojanParser.parse(NO_UDP, 'trojan://password@127.0.0.1:99999'));
  });

  it('Error_InvalidProtocol', () => {
    expectThrows(() => trojanParser.parse(NO_UDP, 'ss://example.com:8080'));
  });
});