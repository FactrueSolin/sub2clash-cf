// 对应 Go test/parser/socks_test.go。

import { describe, it } from 'vitest';
import { socksParser } from '../../../src/core/parser/socks';
import { assertProxyEqual, expectThrows } from '../helpers';

const NO_UDP = { useUDP: false };

describe('SocksParser', () => {
  it('Basic_SimpleLink', () => {
    const result = socksParser.parse(NO_UDP, 'socks://user:pass@127.0.0.1:1080#SOCKS%20Proxy');
    assertProxyEqual(
      {
        type: 'socks5',
        name: 'SOCKS Proxy',
        socks: { server: '127.0.0.1', port: 1080, userName: 'user', password: 'pass' },
      },
      result,
    );
  });

  it('Basic_NoAuth', () => {
    const result = socksParser.parse(NO_UDP, 'socks://127.0.0.1:1080#SOCKS%20No%20Auth');
    assertProxyEqual(
      { type: 'socks5', name: 'SOCKS No Auth', socks: { server: '127.0.0.1', port: 1080 } },
      result,
    );
  });

  it('Basic_IPv6Address', () => {
    const result = socksParser.parse(NO_UDP, 'socks://user:pass@[2001:db8::1]:1080#SOCKS%20IPv6');
    assertProxyEqual(
      {
        type: 'socks5',
        name: 'SOCKS IPv6',
        socks: { server: '2001:db8::1', port: 1080, userName: 'user', password: 'pass' },
      },
      result,
    );
  });

  it('Basic_WithTLS', () => {
    const result = socksParser.parse(
      NO_UDP,
      'socks://user:pass@127.0.0.1:1080?tls=true&sni=example.com#SOCKS%20TLS',
    );
    assertProxyEqual(
      {
        type: 'socks5',
        name: 'SOCKS TLS',
        socks: { server: '127.0.0.1', port: 1080, userName: 'user', password: 'pass', tls: true },
      },
      result,
    );
  });

  it('Basic_WithUDP', () => {
    const result = socksParser.parse(NO_UDP, 'socks://user:pass@127.0.0.1:1080?udp=true#SOCKS%20UDP');
    assertProxyEqual(
      {
        type: 'socks5',
        name: 'SOCKS UDP',
        socks: { server: '127.0.0.1', port: 1080, userName: 'user', password: 'pass', udp: true },
      },
      result,
    );
  });

  it('Error_MissingServer', () => {
    expectThrows(() => socksParser.parse(NO_UDP, 'socks://user:pass@:1080'));
  });

  it('Error_MissingPort', () => {
    expectThrows(() => socksParser.parse(NO_UDP, 'socks://user:pass@127.0.0.1'));
  });

  it('Error_InvalidPort', () => {
    expectThrows(() => socksParser.parse(NO_UDP, 'socks://user:pass@127.0.0.1:99999'));
  });

  it('Error_InvalidProtocol', () => {
    expectThrows(() => socksParser.parse(NO_UDP, 'ss://example.com:8080'));
  });
});