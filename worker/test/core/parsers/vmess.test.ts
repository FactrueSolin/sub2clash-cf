// 对应 Go test/parser/vmess_test.go。

import { describe, it } from 'vitest';
import { vmessParser } from '../../../src/core/parser/vmess';
import { assertProxyEqual, expectThrows } from '../helpers';

const NO_UDP = { useUDP: false };

const VMESS_BASE = {
  uuid: '12345678-9012-3456-7890-123456789012',
  alterId: 0,
  cipher: 'auto',
  server: '127.0.0.1',
  port: 443,
  tls: true,
  network: 'ws',
  wsOpts: { path: '/', headers: { Host: '127.0.0.1' } },
};

describe('VmessParser', () => {
  it('Basic_SimpleLink', () => {
    const result = vmessParser.parse(
      NO_UDP,
      'vmess://eyJhZGQiOiIxMjcuMC4wLjEiLCJhaWQiOiIwIiwiaWQiOiIxMjM0NTY3OC05MDEyLTM0NTYtNzg5MC0xMjM0NTY3ODkwMTIiLCJuZXQiOiJ3cyIsInBvcnQiOiI0NDMiLCJwcyI6IkhBSEEiLCJ0bHMiOiJ0bHMiLCJ0eXBlIjoibm9uZSIsInYiOiIyIn0=',
    );
    assertProxyEqual({ type: 'vmess', name: 'HAHA', vmess: VMESS_BASE }, result);
  });

  it('Basic_WithPath', () => {
    const result = vmessParser.parse(
      NO_UDP,
      'vmess://eyJhZGQiOiIxMjcuMC4wLjEiLCJhaWQiOiIwIiwiaWQiOiIxMjM0NTY3OC05MDEyLTM0NTYtNzg5MC0xMjM0NTY3ODkwMTIiLCJuZXQiOiJ3cyIsInBhdGgiOiIvd3MiLCJwb3J0IjoiNDQzIiwicHMiOiJIQUNLIiwidGxzIjoidGxzIiwidHlwZSI6Im5vbmUiLCJ2IjoiMiJ9',
    );
    assertProxyEqual(
      {
        type: 'vmess',
        name: 'HACK',
        vmess: { ...VMESS_BASE, wsOpts: { path: '/ws', headers: { Host: '127.0.0.1' } } },
      },
      result,
    );
  });

  it('Basic_WithHost', () => {
    const result = vmessParser.parse(
      NO_UDP,
      'vmess://eyJhZGQiOiIxMjcuMC4wLjEiLCJhaWQiOiIwIiwiaG9zdCI6ImV4YW1wbGUuY29tIiwiaWQiOiIxMjM0NTY3OC05MDEyLTM0NTYtNzg5MC0xMjM0NTY3ODkwMTIiLCJuZXQiOiJ3cyIsInBvcnQiOiI0NDMiLCJwcyI6IkhBSEEiLCJ0bHMiOiJ0bHMiLCJ0eXBlIjoibm9uZSIsInYiOiIyIn0=',
    );
    assertProxyEqual(
      {
        type: 'vmess',
        name: 'HAHA',
        vmess: { ...VMESS_BASE, wsOpts: { path: '/', headers: { Host: 'example.com' } } },
      },
      result,
    );
  });

  it('Basic_WithSNI', () => {
    const result = vmessParser.parse(
      NO_UDP,
      'vmess://eyJhZGQiOiIxMjcuMC4wLjEiLCJhaWQiOiIwIiwiaWQiOiIxMjM0NTY3OC05MDEyLTM0NTYtNzg5MC0xMjM0NTY3ODkwMTIiLCJuZXQiOiJ3cyIsInBvcnQiOiI0NDMiLCJwcyI6IkhBSEEiLCJzbmkiOiJleGFtcGxlLmNvbSIsInRscyI6InRscyIsInR5cGUiOiJub25lIiwidiI6IjIifQ==',
    );
    assertProxyEqual(
      { type: 'vmess', name: 'HAHA', vmess: { ...VMESS_BASE, serverName: 'example.com' } },
      result,
    );
  });

  it('Basic_WithAlterID', () => {
    const result = vmessParser.parse(
      NO_UDP,
      'vmess://eyJhZGQiOiIxMjcuMC4wLjEiLCJhaWQiOiIxIiwiaWQiOiIxMjM0NTY3OC05MDEyLTM0NTYtNzg5MC0xMjM0NTY3ODkwMTIiLCJuZXQiOiJ3cyIsInBvcnQiOiI0NDMiLCJwcyI6IkhBSEEiLCJ0bHMiOiJ0bHMiLCJ0eXBlIjoibm9uZSIsInYiOiIyIn0=',
    );
    assertProxyEqual({ type: 'vmess', name: 'HAHA', vmess: { ...VMESS_BASE, alterId: 1 } }, result);
  });

  it('Basic_GRPC', () => {
    const result = vmessParser.parse(
      NO_UDP,
      'vmess://eyJhZGQiOiIxMjcuMC4wLjEiLCJhaWQiOiIwIiwiaWQiOiIxMjM0NTY3OC05MDEyLTM0NTYtNzg5MC0xMjM0NTY3ODkwMTIiLCJuZXQiOiJncnBjIiwicG9ydCI6IjQ0MyIsInBzIjoiSEFIQSIsInRscyI6InRscyIsInR5cGUiOiJub25lIiwidiI6IjIifQ==',
    );
    assertProxyEqual(
      {
        type: 'vmess',
        name: 'HAHA',
        vmess: {
          uuid: '12345678-9012-3456-7890-123456789012',
          alterId: 0,
          cipher: 'auto',
          server: '127.0.0.1',
          port: 443,
          tls: true,
          network: 'grpc',
          grpcOpts: {},
        },
      },
      result,
    );
  });

  it('Error_InvalidBase64', () => {
    expectThrows(() => vmessParser.parse(NO_UDP, 'vmess://invalid_base64'));
  });

  it('Error_InvalidJSON', () => {
    // 解码结果为 {"invalid":"json}（缺尾引号，非法 JSON）→ 报错
    expectThrows(() => vmessParser.parse(NO_UDP, 'vmess://eyJpbnZhbGlkIjoianNvbn0='));
  });

  it('Error_InvalidProtocol', () => {
    expectThrows(() => vmessParser.parse(NO_UDP, 'ss://example.com:8080'));
  });
});