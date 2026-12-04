// 对应 Go test/parser/hysteria2_test.go。

import { describe, it } from 'vitest';
import { hysteria2Parser } from '../../../src/core/parser/hysteria2';
import { assertProxyEqual, expectThrows } from '../helpers';

const NO_UDP = { useUDP: false };

describe('Hysteria2Parser', () => {
  it('Basic_SimpleLink', () => {
    const result = hysteria2Parser.parse(NO_UDP, 'hysteria2://password123@127.0.0.1:8080#Hysteria2%20Proxy');
    assertProxyEqual(
      {
        type: 'hysteria2',
        name: 'Hysteria2 Proxy',
        hysteria2: { server: '127.0.0.1', port: 8080, password: 'password123', skipCertVerify: false },
      },
      result,
    );
  });

  it('Basic_AltPrefix', () => {
    const result = hysteria2Parser.parse(
      NO_UDP,
      'hy2://password123@proxy.example.com:443?insecure=1&sni=proxy.example.com#Hysteria2%20Alt',
    );
    assertProxyEqual(
      {
        type: 'hysteria2',
        name: 'Hysteria2 Alt',
        hysteria2: {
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

  it('Basic_WithObfs', () => {
    const result = hysteria2Parser.parse(
      NO_UDP,
      'hysteria2://password123@127.0.0.1:8080?obfs=salamander&obfs-password=obfs123#Hysteria2%20Obfs',
    );
    assertProxyEqual(
      {
        type: 'hysteria2',
        name: 'Hysteria2 Obfs',
        hysteria2: {
          server: '127.0.0.1',
          port: 8080,
          password: 'password123',
          obfs: 'salamander',
          obfsPassword: 'obfs123',
          skipCertVerify: false,
        },
      },
      result,
    );
  });

  it('Basic_IPv6Address', () => {
    const result = hysteria2Parser.parse(NO_UDP, 'hysteria2://password123@[2001:db8::1]:8080#Hysteria2%20IPv6');
    assertProxyEqual(
      {
        type: 'hysteria2',
        name: 'Hysteria2 IPv6',
        hysteria2: { server: '2001:db8::1', port: 8080, password: 'password123', skipCertVerify: false },
      },
      result,
    );
  });

  it('Basic_FullConfig', () => {
    const result = hysteria2Parser.parse(
      NO_UDP,
      'hysteria2://password123@proxy.example.com:443?insecure=1&sni=proxy.example.com&obfs=salamander&obfs-password=obfs123#Hysteria2%20Full',
    );
    assertProxyEqual(
      {
        type: 'hysteria2',
        name: 'Hysteria2 Full',
        hysteria2: {
          server: 'proxy.example.com',
          port: 443,
          password: 'password123',
          sni: 'proxy.example.com',
          obfs: 'salamander',
          obfsPassword: 'obfs123',
          skipCertVerify: true,
        },
      },
      result,
    );
  });

  it('Basic_NoPassword', () => {
    const result = hysteria2Parser.parse(NO_UDP, 'hysteria2://@127.0.0.1:8080#No%20Password');
    assertProxyEqual(
      {
        type: 'hysteria2',
        name: 'No Password',
        hysteria2: { server: '127.0.0.1', port: 8080, password: '', skipCertVerify: false },
      },
      result,
    );
  });

  it('Error_MissingServer', () => {
    expectThrows(() => hysteria2Parser.parse(NO_UDP, 'hysteria2://password123@:8080'));
  });

  it('Error_MissingPort', () => {
    expectThrows(() => hysteria2Parser.parse(NO_UDP, 'hysteria2://password123@127.0.0.1'));
  });

  it('Error_InvalidPort', () => {
    expectThrows(() => hysteria2Parser.parse(NO_UDP, 'hysteria2://password123@127.0.0.1:99999'));
  });

  it('Error_InvalidProtocol', () => {
    expectThrows(() => hysteria2Parser.parse(NO_UDP, 'hysteria://example.com:8080'));
  });

  it('Basic_PortHopping', () => {
    const result = hysteria2Parser.parse(
      NO_UDP,
      'hysteria2://password123@proxy.example.com:443?mport=443,30000-30100&hop-interval=30#Hysteria2%20PortHop',
    );
    assertProxyEqual(
      {
        type: 'hysteria2',
        name: 'Hysteria2 PortHop',
        hysteria2: {
          server: 'proxy.example.com',
          port: 443,
          password: 'password123',
          ports: '443,30000-30100',
          hopInterval: 30,
          skipCertVerify: false,
        },
      },
      result,
    );
  });

  it('Basic_PortHoppingAliases', () => {
    const result = hysteria2Parser.parse(
      NO_UDP,
      'hy2://password123@proxy.example.com:443?ports=20000-30000&hop_interval=abc#Alias',
    );
    assertProxyEqual(
      {
        type: 'hysteria2',
        name: 'Alias',
        hysteria2: {
          server: 'proxy.example.com',
          port: 443,
          password: 'password123',
          ports: '20000-30000',
          hopInterval: 0, // 非法值宽松回退
          skipCertVerify: false,
        },
      },
      result,
    );
  });
});