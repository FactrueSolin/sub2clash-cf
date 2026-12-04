// 工具层测试：base64（Go 错误文案对齐）、SHA-224（NIST 向量）、UTF-8 校验。

import { describe, it, expect } from 'vitest';
import { decodeBase64, encodeBase64 } from '../../src/core/utils/base64';
import { sha224Hex, sha224 } from '../../src/core/utils/sha224';
import { isValidUtf8 } from '../../src/core/utils/utf8';
import { randomString } from '../../src/core/utils/random';

describe('base64', () => {
  it('decodes with padding fix', () => {
    expect(decodeBase64('YWJj', false)).toBe('abc'); // 无 padding → 补齐
    expect(decodeBase64('YWJjZA==', false)).toBe('abcd');
    expect(decodeBase64('YWJj', true)).toBe('abc');
  });

  it('trims whitespace like Go TrimSpace', () => {
    expect(decodeBase64('  YWJj\n', false)).toBe('abc');
  });

  it('url-safe alphabet', () => {
    // "?-" → 0x3F 0x... 用 encode 验证往返
    const s = '+/??任意';
    const encoded = encodeBase64(s, true);
    expect(encoded).not.toContain('+');
    expect(encoded).not.toContain('/');
    expect(decodeBase64(encoded, true)).toBe(s);
    const std = encodeBase64(s, false);
    expect(decodeBase64(std, false)).toBe(s);
  });

  it('rejects invalid characters with Go-style error message', () => {
    // Go：CorruptInputError → "illegal base64 data at input byte N"
    expect(() => decodeBase64('YWJj ZWY=', false)).toThrow('illegal base64 data at input byte 4');
    expect(() => decodeBase64('a:b:c', false)).toThrow('illegal base64 data at input byte 1');
  });

  it('rejects misplaced padding', () => {
    // '=' 不在末尾两格 → 报错（Go 同款）
    expect(() => decodeBase64('a=b=', false)).toThrow('illegal base64 data at input byte 1');
  });

  it('empty string decodes to empty', () => {
    expect(decodeBase64('', false)).toBe('');
  });

  it('round-trip matches known vectors', () => {
    expect(decodeBase64('YWVzLTI1Ni1nY206cGFzc3dvcmQ=', true)).toBe('aes-256-gcm:password');
    expect(decodeBase64('YWVzLTI1Ni1nY206cGFzc3dvcmQ=@127.0.0.1:8080'.split('@')[0], true)).toBe('aes-256-gcm:password');
  });
});

describe('sha224', () => {
  it('NIST test vectors', () => {
    // FIPS 180-4 标准向量（已经 openssl dgst -sha224 交叉验证）
    expect(sha224Hex('abc')).toBe('23097d223405d8228642a477bda255b32aadbce4bda0b3f7e36c9da7');
    expect(sha224Hex('')).toBe('d14a028c2a3a2bc9476102bb288234c415a2b01f828ea62ac5b3e42f');
    expect(sha224Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '75388b16512776cc5dba5da1fd890150b0c6455cb4f58b1952522525',
    );
  });

  it('returns 28 bytes', () => {
    expect(sha224(new TextEncoder().encode('x')).length).toBe(28);
  });

  it('hex length is 56 (matches Go sha256.Sum224 + hex.EncodeToString)', () => {
    expect(sha224Hex('https://example.com/sub?token=abc')).toHaveLength(56);
  });
});

describe('utf8 validity', () => {
  it('accepts valid sequences', () => {
    expect(isValidUtf8(new TextEncoder().encode('你好，世界 🌍'))).toBe(true);
    expect(isValidUtf8(new Uint8Array([0x41, 0xc2, 0x80, 0xe4, 0xb8, 0x80]))).toBe(true); // A + U+0080 + 一
  });

  it('rejects overlong / surrogate / truncated / invalid bytes', () => {
    expect(isValidUtf8(new Uint8Array([0xc0, 0x80]))).toBe(false); // overlong NUL
    expect(isValidUtf8(new Uint8Array([0xed, 0xa0, 0x80]))).toBe(false); // surrogate
    expect(isValidUtf8(new Uint8Array([0xe4, 0xb8]))).toBe(false); // truncated
    expect(isValidUtf8(new Uint8Array([0xff]))).toBe(false);
    expect(isValidUtf8(new Uint8Array([0xf5, 0x80, 0x80, 0x80]))).toBe(false); // > U+10FFFF
  });
});

describe('randomString', () => {
  it('length and charset', () => {
    for (let i = 0; i < 20; i++) {
      const s = randomString(6);
      expect(s).toHaveLength(6);
      expect(s).toMatch(/^[a-zA-Z0-9]{6}$/);
    }
  });

  it('zero length', () => {
    expect(randomString(0)).toBe('');
  });

  it('distribution sanity (all chars appear over many samples)', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 200; i++) {
      const s = randomString(8);
      for (const c of s) seen.add(c);
    }
    // 62 个字符，200×8=1600 次抽样，几乎必然覆盖全部（容忍极小概率漏掉）
    expect(seen.size).toBeGreaterThan(50);
  });
});