// YAML 层测试：IntOrString 解码（对应 Go test/yaml_test.go）、
// 输出选项对齐（indent 4 / 不折行）、字符串引号策略（Go stringv 强制引号集）、
// yaml-patch 操作与 BuiltSub 输出。

import { describe, it, expect } from 'vitest';
import { parseYAMLDocument, getYAMLPath, setYAMLPath, hasYAMLPath, isNullYAMLNode, BuiltSub, generatedGroupToYamlMap } from '../../src/core/yaml-patch';
import { proxyFromYamlValue, marshalProxyKey } from '../../src/core/model/proxy/marshal';
import type { Proxy } from '../../src/core/model/proxy/types';
import { stringify, parseDocument } from 'yaml';

describe('IntOrString（对应 test/yaml_test.go）', () => {
  const baseProxy = (port: unknown): Proxy =>
    proxyFromYamlValue({
      type: 'ss',
      name: 'test',
      server: '127.0.0.1',
      port,
      cipher: 'aes-256-gcm',
      password: 'p',
    });

  it('a: 123 → 123', () => {
    const p = baseProxy(123);
    expect((p.shadowSocks as { port: unknown }).port).toBe(123);
  });

  it('a: "123" → 123（引号字符串也解析为整数，Go 同款）', () => {
    const p = baseProxy('123');
    expect((p.shadowSocks as { port: unknown }).port).toBe(123);
  });

  it('非数字字符串 → 报错（触发订阅解析回退链）', () => {
    expect(() => baseProxy('abc')).toThrow();
  });

  it('null → 报错（yaml.v3 对 null→标量报错）', () => {
    expect(() => baseProxy(null)).toThrow();
  });

  it('浮点截断（Go float64→int64 截断）', () => {
    const p = baseProxy(12.7);
    expect((p.shadowSocks as { port: unknown }).port).toBe(12);
  });
});

describe('YAML 输出对齐', () => {
  it('indent 4 + 不折行', () => {
    const doc = parseYAMLDocument('proxies:\n- name: a\n  type: ss\n');
    const out = stringify(doc.contents as never, { indent: 4, lineWidth: 0 });
    expect(out).toBe('proxies:\n    - name: a\n      type: ss\n');
  });

  it('Go stringv 强制引号集：old-bool / base60 / timestamp', () => {
    // yaml.v3 对 "yes"/"on"/"1:30"/"2025-01-01" 强制加引号；eemeli 默认不加，
    // makeStringScalar 已补齐（经 generatedGroup 序列化验证）
    const group = { name: 'yes', type: 'select', proxies: ['1:30', '2025-01-01', 'on', '正常名称'] };
    const out = stringify(generatedGroupToYamlMap(group as never), { indent: 4, lineWidth: 0 });
    expect(out).toContain('name: "yes"');
    expect(out).toContain('- "1:30"');
    expect(out).toContain('- "2025-01-01"');
    expect(out).toContain('- "on"');
    expect(out).toContain('- 正常名称'); // 普通字符串不加引号
  });

  it('数值形态字符串自动加引号（两库一致）', () => {
    const group = { name: '123', type: 'select' };
    const out = stringify(generatedGroupToYamlMap(group as never), { indent: 4, lineWidth: 0 });
    expect(out).toContain('name: "123"');
  });

  it('空文档 → 空 mapping 根', () => {
    const doc = parseYAMLDocument('');
    expect(hasYAMLPath(doc, 'anything')).toBe(false);
    setYAMLPath(doc, 'a.b', 'x');
    const out = stringify(doc.contents as never, { indent: 4, lineWidth: 0 });
    expect(out).toBe('a:\n    b: x\n');
  });

  it('标量根报错（对应 Go "yaml root must be a mapping node"）', () => {
    expect(() => parseYAMLDocument('just a scalar')).toThrow('yaml root must be a mapping node');
  });

  it('解析错误收集（eemeli 不抛错，需显式检查）', () => {
    expect(() => parseYAMLDocument('a: b\n  c: d\n')).toThrow();
  });

  it('注释保留', () => {
    const doc = parseYAMLDocument('# 头部注释\nmixed-port: 7890 # 行内注释\n');
    const out = stringify(doc.contents as never, { indent: 4, lineWidth: 0 });
    expect(out).toContain('# 头部注释');
    expect(out).toContain('# 行内注释');
  });

  it('null 节点判定', () => {
    const doc = parseYAMLDocument('a:\nb: ~\nc: ""\n');
    const a = getYAMLPath(doc, 'a');
    const b = getYAMLPath(doc, 'b');
    const c = getYAMLPath(doc, 'c');
    expect(isNullYAMLNode(a)).toBe(true);
    expect(isNullYAMLNode(b)).toBe(true);
    expect(isNullYAMLNode(c)).toBe(false); // 空字符串是 !!str 不是 null
  });
});

describe('BuiltSub', () => {
  it('marshalYAML 输出整棵树；marshalNodeListYAML 仅 proxies', async () => {
    const { buildSub } = await import('../../src/core/convert');
    const { setTestTemplate } = await import('../../src/core/template');
    setTestTemplate('built-sub-test.yaml', 'proxies:\n  - name: Template Proxy\n    type: ss\n    server: 1.1.1.1\n    port: 443\n    cipher: aes-256-gcm\n    password: password\n    future-proxy-field: keep\n');
    const sub = await buildSub(
      1,
      {
        clashType: 1,
        subscriptions: null,
        proxies: ['ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ=@127.0.0.1:8080#Generated Node'],
        refresh: false,
        template: '',
        ruleProviders: null,
        rules: null,
        autoTest: false,
        lazy: false,
        sort: '',
        remove: '',
        replace: null,
        nodeList: false,
        ignoreCountryGroup: false,
        userAgent: '',
        useUDP: false,
      },
      'built-sub-test.yaml',
      0,
      0,
      {
        loadSubscription: async () => {
          throw new Error('not needed');
        },
        fetchSubscriptionUserInfo: async () => {
          throw new Error('not needed');
        },
      },
    );
    const full = sub.marshalYAML();
    expect(full).toContain('future-proxy-field: keep');
    expect(full).toContain('name: Generated Node');

    const nodeList = sub.marshalNodeListYAML();
    expect(nodeList).toContain('future-proxy-field: keep');
    expect(nodeList).toContain('name: Generated Node');
    expect(nodeList).not.toContain('proxy-groups'); // nodeList 模式仅 proxies
    setTestTemplate('built-sub-test.yaml', null);
  });
});

describe('marshalProxyKey（去重键）', () => {
  it('相同结构的节点产生相同的键', () => {
    const p1 = proxyFromYamlValue({ type: 'ss', name: 'a', server: '1.2.3.4', port: 80, cipher: 'aes-256-gcm', password: 'p' });
    const p2 = proxyFromYamlValue({ type: 'ss', name: 'a', server: '1.2.3.4', port: '80', cipher: 'aes-256-gcm', password: 'p' });
    const p3 = proxyFromYamlValue({ type: 'ss', name: 'b', server: '1.2.3.4', port: 80, cipher: 'aes-256-gcm', password: 'p' });
    expect(marshalProxyKey(p1)).toBe(marshalProxyKey(p2)); // port 80 vs "80" 解码后同为 80
    expect(marshalProxyKey(p1)).not.toBe(marshalProxyKey(p3));
  });

  it('键以换行结尾（yaml.Marshal 行为）', () => {
    const p = proxyFromYamlValue({ type: 'ss', name: 'a', server: '1.2.3.4', port: 80, cipher: 'aes-256-gcm', password: 'p' });
    expect(marshalProxyKey(p).endsWith('\n')).toBe(true);
  });
});