// 对应 Go test/parser/hysteria_test.go。

import { describe, it } from 'vitest';
import { hysteriaParser } from '../../../src/core/parser/hysteria';
import { assertProxyEqual, expectThrows } from '../helpers';

const NO_UDP = { useUDP: false };

describe('HysteriaParser', () => {
  it('Basic_SimpleLink', () => {
    const result = hysteriaParser.parse(
      NO_UDP,
      'hysteria://127.0.0.1:8080?protocol=udp&auth=password123&upmbps=100&downmbps=100#Hysteria%20Proxy',
    );
    assertProxyEqual(
      {
        type: 'hysteria',
        name: 'Hysteria Proxy',
        hysteria: {
          server: '127.0.0.1',
          port: 8080,
          protocol: 'udp',
          auth: 'password123',
          up: '100',
          down: '100',
          skipCertVerify: false,
        },
      },
      result,
    );
  });

  it('Basic_WithAuthString', () => {
    const result = hysteriaParser.parse(
      NO_UDP,
      'hysteria://proxy.example.com:443?protocol=wechat-video&auth-str=myauth&upmbps=50&downmbps=200&insecure=true#Hysteria%20Auth',
    );
    assertProxyEqual(
      {
        type: 'hysteria',
        name: 'Hysteria Auth',
        hysteria: {
          server: 'proxy.example.com',
          port: 443,
          protocol: 'wechat-video',
          authString: 'myauth',
          up: '50',
          down: '200',
          skipCertVerify: true,
        },
      },
      result,
    );
  });

  it('Basic_WithObfs', () => {
    const result = hysteriaParser.parse(
      NO_UDP,
      'hysteria://127.0.0.1:8080?auth=password123&upmbps=100&downmbps=100&obfs=xplus&alpn=h3#Hysteria%20Obfs',
    );
    assertProxyEqual(
      {
        type: 'hysteria',
        name: 'Hysteria Obfs',
        hysteria: {
          server: '127.0.0.1',
          port: 8080,
          auth: 'password123',
          up: '100',
          down: '100',
          obfs: 'xplus',
          alpn: ['h3'],
          skipCertVerify: false,
        },
      },
      result,
    );
  });

  it('Basic_IPv6Address', () => {
    const result = hysteriaParser.parse(
      NO_UDP,
      'hysteria://[2001:db8::1]:8080?auth=password123&upmbps=100&downmbps=100#Hysteria%20IPv6',
    );
    assertProxyEqual(
      {
        type: 'hysteria',
        name: 'Hysteria IPv6',
        hysteria: {
          server: '2001:db8::1',
          port: 8080,
          auth: 'password123',
          up: '100',
          down: '100',
          skipCertVerify: false,
        },
      },
      result,
    );
  });

  it('Basic_MultiALPN', () => {
    const result = hysteriaParser.parse(
      NO_UDP,
      'hysteria://proxy.example.com:443?auth=password123&upmbps=100&downmbps=100&alpn=h3,h2,http/1.1#Hysteria%20Multi%20ALPN',
    );
    assertProxyEqual(
      {
        type: 'hysteria',
        name: 'Hysteria Multi ALPN',
        hysteria: {
          server: 'proxy.example.com',
          port: 443,
          auth: 'password123',
          up: '100',
          down: '100',
          alpn: ['h3', 'h2', 'http/1.1'],
          skipCertVerify: false,
        },
      },
      result,
    );
  });

  it('Error_MissingServer', () => {
    expectThrows(() => hysteriaParser.parse(NO_UDP, 'hysteria://:8080?auth=password123'));
  });

  it('Error_MissingPort', () => {
    expectThrows(() => hysteriaParser.parse(NO_UDP, 'hysteria://127.0.0.1?auth=password123'));
  });

  it('Error_InvalidPort', () => {
    expectThrows(() => hysteriaParser.parse(NO_UDP, 'hysteria://127.0.0.1:99999?auth=password123'));
  });

  it('Error_InvalidProtocol', () => {
    expectThrows(() => hysteriaParser.parse(NO_UDP, 'hysteria2://example.com:8080'));
  });
});