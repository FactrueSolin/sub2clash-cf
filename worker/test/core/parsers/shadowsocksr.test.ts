// 对应 Go test/parser/shadowsocksr_test.go。

import { describe, it } from 'vitest';
import { shadowsocksRParser } from '../../../src/core/parser/shadowsocksr';
import { assertProxyEqual, expectThrows } from '../helpers';

const NO_UDP = { useUDP: false };

describe('ShadowsocksRParser', () => {
  it('Basic_SimpleLink', () => {
    const result = shadowsocksRParser.parse(
      NO_UDP,
      'ssr://MTI3LjAuMC4xOjQ0MzpvcmlnaW46YWVzLTE5Mi1jZmI6cGxhaW46TVRJek1USXovP2dyb3VwPVpHVm1ZWFZzZEEmcmVtYXJrcz1TRUZJUVE',
    );
    assertProxyEqual(
      {
        type: 'ssr',
        name: 'HAHA',
        shadowSocksR: {
          server: '127.0.0.1',
          port: 443,
          cipher: 'aes-192-cfb',
          password: '123123',
          obfsParam: '',
          obfs: 'plain',
          protocol: 'origin',
          protocolParam: '',
        },
      },
      result,
    );
  });

  it('Basic_WithParams', () => {
    const result = shadowsocksRParser.parse(
      NO_UDP,
      'ssr://MTI3LjAuMC4xOjQ0MzpvcmlnaW46YWVzLTE5Mi1jZmI6dGxzMS4wX3Nlc3Npb25fYXV0aDpNVEl6TVRJei8_b2Jmc3BhcmFtPWIySm1jeTF3WVhKaGJXVjBaWEkmcHJvdG9wYXJhbT1jSEp2ZEc5allXd3RjR0Z5WVcxbGRHVnkmZ3JvdXA9WkdWbVlYVnNkQSZyZW1hcmtzPVNFRklRUQ',
    );
    assertProxyEqual(
      {
        type: 'ssr',
        name: 'HAHA',
        shadowSocksR: {
          server: '127.0.0.1',
          port: 443,
          cipher: 'aes-192-cfb',
          password: '123123',
          obfsParam: 'obfs-parameter',
          obfs: 'tls1.0_session_auth',
          protocol: 'origin',
          protocolParam: 'protocal-parameter',
        },
      },
      result,
    );
  });

  it('Basic_IPv6Address', () => {
    const result = shadowsocksRParser.parse(
      NO_UDP,
      'ssr://WzIwMDE6MGRiODo4NWEzOjAwMDA6MDAwMDo4YTJlOjAzNzA6NzMzNF06NDQzOm9yaWdpbjphZXMtMTkyLWNmYjpwbGFpbjpNVEl6TVRJei8_Z3JvdXA9WkdWbVlYVnNkQSZyZW1hcmtzPVNFRklRUQ',
    );
    assertProxyEqual(
      {
        type: 'ssr',
        name: 'HAHA',
        shadowSocksR: {
          server: '[2001:0db8:85a3:0000:0000:8a2e:0370:7334]',
          port: 443,
          cipher: 'aes-192-cfb',
          password: '123123',
          obfsParam: '',
          obfs: 'plain',
          protocol: 'origin',
          protocolParam: '',
        },
      },
      result,
    );
  });

  it('Error_InvalidBase64', () => {
    expectThrows(() => shadowsocksRParser.parse(NO_UDP, 'ssr://invalid_base64'));
  });

  it('Error_InvalidProtocol', () => {
    expectThrows(() => shadowsocksRParser.parse(NO_UDP, 'ss://example.com:8080'));
  });
});