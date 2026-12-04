// 对应 Go test/parser/tuic_test.go。

import { describe, it } from 'vitest';
import { tuicParser } from '../../../src/core/parser/tuic';
import { assertProxyEqual, expectThrows } from '../helpers';

const NO_UDP = { useUDP: false };

describe('TuicParser', () => {
  it('Basic_SimpleLink', () => {
    const result = tuicParser.parse(NO_UDP, 'tuic://uuid123:pass123@127.0.0.1:8080#Tuic%20Proxy');
    assertProxyEqual(
      {
        type: 'tuic',
        name: 'Tuic Proxy',
        tuic: { server: '127.0.0.1', port: 8080, uuid: 'uuid123', password: 'pass123' },
      },
      result,
    );
  });

  it('Basic_FullConfig', () => {
    const result = tuicParser.parse(
      NO_UDP,
      'tuic://uuid123:pass123@proxy.example.com:443?congestion_control=bbr&alpn=h3,spdy/3.1&sni=proxy.example.com&allow_insecure=1&disable_sni=0&udp_relay_mode=native#Tuic%20Full',
    );
    assertProxyEqual(
      {
        type: 'tuic',
        name: 'Tuic Full',
        tuic: {
          server: 'proxy.example.com',
          port: 443,
          uuid: 'uuid123',
          password: 'pass123',
          alpn: ['h3', 'spdy/3.1'],
          sni: 'proxy.example.com',
          udpRelayMode: 'native',
          congestionController: 'bbr',
          skipCertVerify: true,
        },
      },
      result,
    );
  });

  it('Basic_ClashStyleParams', () => {
    const result = tuicParser.parse(
      NO_UDP,
      'tuic://uuid123:pass123@proxy.example.com:443?heartbeat-interval=10000&reduce-rtt=1&request-timeout=8000&udp-relay-mode=quic&congestion-controller=cubic&max-udp-relay-packet-size=1500&fast-open=1&max-open-streams=32&skip-cert-verify=1&token=TOKEN&ip=1.2.3.4#Tuic%20ClashStyle',
    );
    assertProxyEqual(
      {
        type: 'tuic',
        name: 'Tuic ClashStyle',
        tuic: {
          server: 'proxy.example.com',
          port: 443,
          uuid: 'uuid123',
          password: 'pass123',
          token: 'TOKEN',
          ip: '1.2.3.4',
          heartbeatInterval: 10000,
          reduceRtt: true,
          requestTimeout: 8000,
          udpRelayMode: 'quic',
          congestionController: 'cubic',
          maxUdpRelayPacketSize: 1500,
          fastOpen: true,
          maxOpenStreams: 32,
          skipCertVerify: true,
        },
      },
      result,
    );
  });

  it('Basic_BareBoolParams', () => {
    // 裸参数名（无值）视为 true（Go parseBoolParam 同款）
    const result = tuicParser.parse(NO_UDP, 'tuic://uuid123:pass123@127.0.0.1:8080?allow_insecure&disable_sni=1#Tuic%20BareBool');
    assertProxyEqual(
      {
        type: 'tuic',
        name: 'Tuic BareBool',
        tuic: {
          server: '127.0.0.1',
          port: 8080,
          uuid: 'uuid123',
          password: 'pass123',
          disableSni: true,
          skipCertVerify: true,
        },
      },
      result,
    );
  });

  it('Basic_IPv6Address', () => {
    const result = tuicParser.parse(NO_UDP, 'tuic://uuid123:pass123@[2001:db8::1]:8080#Tuic%20IPv6');
    assertProxyEqual(
      {
        type: 'tuic',
        name: 'Tuic IPv6',
        tuic: { server: '2001:db8::1', port: 8080, uuid: 'uuid123', password: 'pass123' },
      },
      result,
    );
  });

  it('Basic_NoNameFallback', () => {
    const result = tuicParser.parse(NO_UDP, 'tuic://uuid123:pass123@127.0.0.1:8080');
    assertProxyEqual(
      {
        type: 'tuic',
        name: '127.0.0.1:8080',
        tuic: { server: '127.0.0.1', port: 8080, uuid: 'uuid123', password: 'pass123' },
      },
      result,
    );
  });

  it('Error_MissingServer', () => {
    expectThrows(() => tuicParser.parse(NO_UDP, 'tuic://uuid123:pass123@:8080'));
  });

  it('Error_MissingPort', () => {
    expectThrows(() => tuicParser.parse(NO_UDP, 'tuic://uuid123:pass123@127.0.0.1'));
  });

  it('Error_InvalidPort', () => {
    expectThrows(() => tuicParser.parse(NO_UDP, 'tuic://uuid123:pass123@127.0.0.1:99999'));
  });

  it('Error_InvalidProtocol', () => {
    expectThrows(() => tuicParser.parse(NO_UDP, 'tcp://uuid123:pass123@127.0.0.1:8080'));
  });
});