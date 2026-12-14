// SSRF 守卫测试：移植上游 v1.1.5 common/request_test.go 的拦截/放行矩阵，
// 并补充 isPublicAddr 边界。纯函数单测，不打真实网络。

import { describe, it, expect } from 'vitest';
import { assertPublicUrl, isPublicAddr, OutboundBlockedError } from '../../src/infra/ssrf';

// 对应 Go TestValidateOutboundURLBlocksUnsafeTargets
describe('assertPublicUrl 拦截非公网/非法目标', () => {
  const blocked = [
    'file:///etc/passwd',
    'ftp://example.com/sub',
    'http://user:pass@example.com/sub', // userinfo
    'http://127.0.0.1/sub',
    'http://localhost/sub',
    'http://169.254.169.254/latest/meta-data', // 云 metadata（link-local）
    'http://10.0.0.1/sub',
    'http://172.16.0.1/sub',
    'http://192.168.1.1/sub',
    'http://100.64.0.1/sub', // CGNAT
    'http://198.18.0.1/sub', // 基准段
    'http://[::1]/sub',
    'http://[fc00::1]/sub',
    'http://[fe80::1]/sub',
    'http://[::ffff:127.0.0.1]/sub', // IPv4-mapped 环回
  ];
  for (const raw of blocked) {
    it(`blocks ${raw}`, () => {
      expect(() => assertPublicUrl(raw)).toThrow(OutboundBlockedError);
    });
  }
});

// 对应 Go TestValidateOutboundURLAllowsPublicTargets / AllowsPublicHostname
describe('assertPublicUrl 放行公网目标', () => {
  const allowed = ['http://8.8.8.8/sub', 'https://1.1.1.1/sub', 'https://example.com/sub'];
  for (const raw of allowed) {
    it(`allows ${raw}`, () => {
      expect(() => assertPublicUrl(raw)).not.toThrow();
    });
  }
});

describe('isPublicAddr — IPv4 分类', () => {
  it('公网放行', () => {
    expect(isPublicAddr('8.8.8.8')).toBe(true);
    expect(isPublicAddr('1.1.1.1')).toBe(true);
    expect(isPublicAddr('192.0.2.1')).toBe(true); // TEST-NET，对齐 Go 放行
  });
  it('非公网拦截', () => {
    expect(isPublicAddr('127.0.0.1')).toBe(false);
    expect(isPublicAddr('10.0.0.1')).toBe(false);
    expect(isPublicAddr('172.16.0.1')).toBe(false);
    expect(isPublicAddr('172.31.255.255')).toBe(false);
    expect(isPublicAddr('192.168.1.1')).toBe(false);
    expect(isPublicAddr('169.254.169.254')).toBe(false);
    expect(isPublicAddr('100.64.0.1')).toBe(false);
    expect(isPublicAddr('198.18.0.1')).toBe(false);
    expect(isPublicAddr('224.0.0.1')).toBe(false);
    expect(isPublicAddr('0.0.0.0')).toBe(false);
  });
  it('172.16/12 边界：172.15 与 172.32 属公网', () => {
    expect(isPublicAddr('172.15.0.1')).toBe(true);
    expect(isPublicAddr('172.32.0.1')).toBe(true);
  });
});

describe('isPublicAddr — IPv6 分类', () => {
  it('公网放行', () => {
    expect(isPublicAddr('2001:db8::1')).toBe(true);
    expect(isPublicAddr('2606:4700::1111')).toBe(true);
  });
  it('非公网拦截', () => {
    expect(isPublicAddr('::1')).toBe(false);
    expect(isPublicAddr('::')).toBe(false);
    expect(isPublicAddr('fc00::1')).toBe(false);
    expect(isPublicAddr('fd12:3456::1')).toBe(false);
    expect(isPublicAddr('fe80::1')).toBe(false);
    expect(isPublicAddr('ff00::1')).toBe(false);
    expect(isPublicAddr('::ffff:127.0.0.1')).toBe(false); // IPv4-mapped 环回
    expect(isPublicAddr('::ffff:169.254.169.254')).toBe(false);
  });
  it('IPv4-mapped 公网放行', () => {
    expect(isPublicAddr('::ffff:8.8.8.8')).toBe(true);
  });
});

describe('isPublicAddr — 非 IP 主机名（语法层放行，交平台解析兜底）', () => {
  it('主机名放行', () => {
    expect(isPublicAddr('example.com')).toBe(true);
    expect(isPublicAddr('sub.example.com')).toBe(true);
  });
});

describe('assertPublicUrl — 错误信息脱敏与可诊断', () => {
  it('拦截错误带 host 与 reason，不含 userinfo', () => {
    try {
      assertPublicUrl('http://user:secret@example.com/sub');
      expect.unreachable('should have thrown');
    } catch (e) {
      expect(e).toBeInstanceOf(OutboundBlockedError);
      const err = e as OutboundBlockedError;
      expect(err.reason).toContain('userinfo');
      expect(err.message).not.toContain('secret'); // 不泄漏密码
      expect(err.message).not.toContain('user:');
    }
  });
});
