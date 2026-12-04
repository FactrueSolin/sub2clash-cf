// 对应 Go test/parser/anytls_test.go。

import { describe, it } from 'vitest';
import { anytlsParser } from '../../../src/core/parser/anytls';
import { assertProxyEqual, expectThrows } from '../helpers';

const NO_UDP = { useUDP: false };

describe('AnytlsParser', () => {
  it('Basic_SimpleLink', () => {
    const result = anytlsParser.parse(NO_UDP, 'anytls://password123@127.0.0.1:8080#Anytls%20Proxy');
    assertProxyEqual(
      {
        type: 'anytls',
        name: 'Anytls Proxy',
        anytls: { server: '127.0.0.1', port: 8080, password: 'password123', skipCertVerify: false },
      },
      result,
    );
  });

  it('Basic_WithSNI', () => {
    const result = anytlsParser.parse(
      NO_UDP,
      'anytls://password123@proxy.example.com:443?sni=proxy.example.com#Anytls%20SNI',
    );
    assertProxyEqual(
      {
        type: 'anytls',
        name: 'Anytls SNI',
        anytls: {
          server: 'proxy.example.com',
          port: 443,
          password: 'password123',
          sni: 'proxy.example.com',
          skipCertVerify: false,
        },
      },
      result,
    );
  });

  it('Basic_WithInsecure', () => {
    const result = anytlsParser.parse(
      NO_UDP,
      'anytls://password123@proxy.example.com:443?insecure=1&sni=proxy.example.com#Anytls%20Insecure',
    );
    assertProxyEqual(
      {
        type: 'anytls',
        name: 'Anytls Insecure',
        anytls: {
          server: 'proxy.example.com',
          port: 443,
          password: 'password123',
          sni: 'proxy.example.com',
          skipCertVerify: true,
        },
      },
      result,
    );
  });

  it('Basic_IPv6Address', () => {
    const result = anytlsParser.parse(NO_UDP, 'anytls://password123@[2001:db8::1]:8080#Anytls%20IPv6');
    assertProxyEqual(
      {
        type: 'anytls',
        name: 'Anytls IPv6',
        anytls: { server: '2001:db8::1', port: 8080, password: 'password123', skipCertVerify: false },
      },
      result,
    );
  });

  it('Basic_ComplexPassword', () => {
    // userinfo 百分号解码：%40 → @、%23 → #、%24 → $
    const result = anytlsParser.parse(
      NO_UDP,
      'anytls://ComplexPassword!%40%23%24@proxy.example.com:8443?sni=example.com&insecure=1#Anytls%20Full',
    );
    assertProxyEqual(
      {
        type: 'anytls',
        name: 'Anytls Full',
        anytls: {
          server: 'proxy.example.com',
          port: 8443,
          password: 'ComplexPassword!@#$',
          sni: 'example.com',
          skipCertVerify: true,
        },
      },
      result,
    );
  });

  it('Basic_NoPassword', () => {
    const result = anytlsParser.parse(NO_UDP, 'anytls://@127.0.0.1:8080#No%20Password');
    assertProxyEqual(
      {
        type: 'anytls',
        name: 'No Password',
        anytls: { server: '127.0.0.1', port: 8080, password: '', skipCertVerify: false },
      },
      result,
    );
  });

  it('Basic_UsernameOnly', () => {
    // 无 ':' 时 password 回退为 username（Go 同款）
    const result = anytlsParser.parse(NO_UDP, 'anytls://username@127.0.0.1:8080#Username%20Only');
    assertProxyEqual(
      {
        type: 'anytls',
        name: 'Username Only',
        anytls: { server: '127.0.0.1', port: 8080, password: 'username', skipCertVerify: false },
      },
      result,
    );
  });

  it('Error_MissingServer', () => {
    expectThrows(() => anytlsParser.parse(NO_UDP, 'anytls://password123@:8080'));
  });

  it('Error_MissingPort', () => {
    expectThrows(() => anytlsParser.parse(NO_UDP, 'anytls://password123@127.0.0.1'));
  });

  it('Error_InvalidPort', () => {
    expectThrows(() => anytlsParser.parse(NO_UDP, 'anytls://password123@127.0.0.1:99999'));
  });

  it('Error_InvalidProtocol', () => {
    expectThrows(() => anytlsParser.parse(NO_UDP, 'anyssl://example.com:8080'));
  });
});