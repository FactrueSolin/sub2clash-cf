// 对应 Go test/parser/shadowsocks_test.go。

import { describe, it } from 'vitest';
import { shadowsocksParser } from '../../../src/core/parser/shadowsocks';
import { ERR_INVALID_STRUCT, ERR_INVALID_PREFIX } from '../../../src/core/parser/errors';
import { assertProxyEqual, expectParseErrorType } from '../helpers';

const NO_UDP = { useUDP: false };

describe('ShadowsocksParser', () => {
  it('Basic_SimpleLink', () => {
    const result = shadowsocksParser.parse(NO_UDP, 'ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ=@127.0.0.1:8080');
    assertProxyEqual(
      {
        type: 'ss',
        name: '127.0.0.1:8080',
        shadowSocks: {
          server: '127.0.0.1',
          port: 8080,
          cipher: 'aes-256-gcm',
          password: 'password',
        },
      },
      result,
    );
  });

  it('Basic_IPv6Address', () => {
    const result = shadowsocksParser.parse(NO_UDP, 'ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ=@[2001:db8::1]:8080');
    assertProxyEqual(
      {
        type: 'ss',
        name: '2001:db8::1:8080',
        shadowSocks: {
          server: '2001:db8::1',
          port: 8080,
          cipher: 'aes-256-gcm',
          password: 'password',
        },
      },
      result,
    );
  });

  it('Basic_WithRemark', () => {
    const result = shadowsocksParser.parse(NO_UDP, 'ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ=@proxy.example.com:8080#My%20SS%20Proxy');
    assertProxyEqual(
      {
        type: 'ss',
        name: 'My SS Proxy',
        shadowSocks: {
          server: 'proxy.example.com',
          port: 8080,
          cipher: 'aes-256-gcm',
          password: 'password',
        },
      },
      result,
    );
  });

  it('Advanced_Base64FullEncoded', () => {
    const result = shadowsocksParser.parse(NO_UDP, 'ss://YWVzLTI1Ni1nY206cGFzc3dvcmRAbG9jYWxob3N0OjgwODA=#Local%20SS');
    assertProxyEqual(
      {
        type: 'ss',
        name: 'Local SS',
        shadowSocks: {
          server: 'localhost',
          port: 8080,
          cipher: 'aes-256-gcm',
          password: 'password',
        },
      },
      result,
    );
  });

  it('Advanced_PlainUserPassword', () => {
    const result = shadowsocksParser.parse(NO_UDP, 'ss://aes-256-gcm:password@192.168.1.1:8080');
    assertProxyEqual(
      {
        type: 'ss',
        name: '192.168.1.1:8080',
        shadowSocks: {
          server: '192.168.1.1',
          port: 8080,
          cipher: 'aes-256-gcm',
          password: 'password',
        },
      },
      result,
    );
  });

  it('Advanced_ChaCha20Cipher', () => {
    const result = shadowsocksParser.parse(NO_UDP, 'ss://chacha20-poly1305:mypassword@server.com:443#ChaCha20');
    assertProxyEqual(
      {
        type: 'ss',
        name: 'ChaCha20',
        shadowSocks: {
          server: 'server.com',
          port: 443,
          cipher: 'chacha20-poly1305',
          password: 'mypassword',
        },
      },
      result,
    );
  });

  // 错误处理测试
  it('Error_MissingServer', () => {
    expectParseErrorType(ERR_INVALID_STRUCT)(() =>
      shadowsocksParser.parse(NO_UDP, 'ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ=@:8080'),
    );
  });

  it('Error_MissingPort', () => {
    expectParseErrorType(ERR_INVALID_STRUCT)(() =>
      shadowsocksParser.parse(NO_UDP, 'ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ=@127.0.0.1'),
    );
  });

  it('Error_InvalidProtocol', () => {
    expectParseErrorType(ERR_INVALID_PREFIX)(() =>
      shadowsocksParser.parse(NO_UDP, 'http://example.com:8080'),
    );
  });
});
