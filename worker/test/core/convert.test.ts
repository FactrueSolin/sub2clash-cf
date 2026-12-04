// 对应 Go common/sub_test.go：BuildSub 的模板保留/patch 行为测试。
// Go 版写临时模板文件到 templates/；TS 版用 setTestTemplate 内存钩子（同等生命周期）。

import { describe, it, expect, afterEach } from 'vitest';
import { parse as parseYaml } from 'yaml';
import { buildSub } from '../../src/core/convert';
import { setTestTemplate } from '../../src/core/template';
import type { ConvertConfig } from '../../src/core/model/convert-config';
import type { CoreDeps } from '../../src/core/convert';

const NO_NETWORK_DEPS: CoreDeps = {
  loadSubscription: async () => {
    throw new Error('no network in tests');
  },
  fetchSubscriptionUserInfo: async () => {
    throw new Error('no network in tests');
  },
};

const SS_LINK = 'ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ=@127.0.0.1:8080#Test Node';

function baseQuery(overrides: Partial<ConvertConfig> = {}): ConvertConfig {
  return {
    clashType: 1,
    subscriptions: null,
    proxies: [SS_LINK],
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
    ...overrides,
  };
}

async function buildWith(templateName: string, query: Partial<ConvertConfig> = {}) {
  const sub = await buildSub(1, baseQuery(query), templateName, 0, 0, NO_NETWORK_DEPS);
  return parseYaml(sub.marshalYAML()) as Record<string, unknown>;
}

afterEach(() => {
  setTestTemplate(null); // 清空所有测试模板
});

describe('BuildSub', () => {
  it('PreservesUnmodeledTemplateSections', async () => {
    setTestTemplate(
      'test_scheme_a_template.yaml',
      `mixed-port: 7890
dns:
  enable: true
  future-field: true
new-section:
  enabled: true
proxies:
proxy-groups:
  - name: 节点选择
    type: select
    proxies:
      - <countries>
      - DIRECT
rules:
  - MATCH,节点选择
`,
    );

    const doc = await buildWith('test_scheme_a_template.yaml');

    // dns.future-field 保留
    const dns = doc['dns'] as Record<string, unknown>;
    expect(dns['future-field']).toBe(true);
    // new-section 保留
    const newSection = doc['new-section'] as Record<string, unknown>;
    expect(newSection['enabled']).toBe(true);
    // 生成节点进入 proxies
    const proxies = doc['proxies'] as unknown[];
    expect(proxies).toHaveLength(1);
    // 无规则 patch 时 rules 不动
    const rules = doc['rules'] as string[];
    expect(rules).toEqual(['MATCH,节点选择']);
  });

  it('PreservesTemplateProxyAndGroupFields', async () => {
    setTestTemplate(
      'test_scheme_a_group_template.yaml',
      `proxies:
  - name: Template Proxy
    type: ss
    server: 1.1.1.1
    port: 443
    cipher: aes-256-gcm
    password: password
    future-proxy-field: keep
proxy-groups:
  - name: 节点选择
    type: select
    future-group-field: keep
    proxies:
      - <countries>
      - DIRECT
rules:
  - MATCH,节点选择
`,
    );

    const doc = await buildWith('test_scheme_a_group_template.yaml');

    const proxies = doc['proxies'] as Record<string, unknown>[];
    expect(proxies).toHaveLength(2);
    expect(proxies[0]['future-proxy-field']).toBe('keep');

    const groups = doc['proxy-groups'] as Record<string, unknown>[];
    expect(groups.length).toBeGreaterThan(0);
    const firstGroup = groups[0];
    expect(firstGroup['future-group-field']).toBe('keep');

    const groupProxies = firstGroup['proxies'] as string[];
    expect(groupProxies).toBeTruthy();
    expect(groupProxies.length).toBeGreaterThan(0);
    // 占位符已展开
    for (const value of groupProxies) {
      expect(value).not.toBe('<countries>');
    }
  });

  it('AddsRulesForRuleProviderWhenTemplateHasNoRules', async () => {
    setTestTemplate(
      'test_scheme_a_rule_provider_template.yaml',
      `proxy-groups:
  - name: 节点选择
    type: select
    proxies:
      - DIRECT
`,
    );

    const doc = await buildWith('test_scheme_a_rule_provider_template.yaml', {
      ruleProviders: [
        {
          name: 'test-provider',
          group: '节点选择',
          behavior: 'domain',
          url: 'https://example.com/rules.yaml',
          prepend: false,
        },
      ],
    });

    const ruleProviders = doc['rule-providers'] as Record<string, Record<string, unknown>>;
    expect(ruleProviders).toBeTruthy();
    expect(ruleProviders['test-provider']).toBeTruthy();

    const rules = doc['rules'] as string[];
    expect(rules).toEqual(['RULE-SET,test-provider,节点选择']);
  });

  it('DoesNotInjectProxiesFieldIntoUseBasedGroup', async () => {
    setTestTemplate(
      'test_scheme_a_use_group_template.yaml',
      `proxy-groups:
  - name: 节点选择
    type: select
    use:
      - provider-a
rules:
  - MATCH,节点选择
`,
    );

    const doc = await buildWith('test_scheme_a_use_group_template.yaml');

    const groups = doc['proxy-groups'] as Record<string, unknown>[];
    const firstGroup = groups[0];
    expect(firstGroup['proxies']).toBeUndefined(); // use 型组不应获得 proxies 字段
    expect(firstGroup['use']).toBeTruthy(); // use 字段保留
  });

  it('PreservesUnknownFieldsOnExistingRuleProvider', async () => {
    setTestTemplate(
      'test_scheme_a_existing_provider_template.yaml',
      `proxy-groups:
  - name: 节点选择
    type: select
    proxies:
      - DIRECT
rule-providers:
  test-provider:
    type: http
    behavior: classical
    url: https://old.example.com/rules.yaml
    path: ./old.yaml
    interval: 10
    future-provider-field: keep
`,
    );

    const doc = await buildWith('test_scheme_a_existing_provider_template.yaml', {
      ruleProviders: [
        {
          name: 'test-provider',
          group: '节点选择',
          behavior: 'domain',
          url: 'https://example.com/rules.yaml',
          prepend: false,
        },
      ],
    });

    const ruleProviders = doc['rule-providers'] as Record<string, Record<string, unknown>>;
    const provider = ruleProviders['test-provider'];
    expect(provider['future-provider-field']).toBe('keep'); // 未知字段保留
    expect(provider['behavior']).toBe('domain'); // 字段级更新
    expect(provider['url']).toBe('https://example.com/rules.yaml');
  });

  it('SkipsDuplicateCountryGroupNames', async () => {
    setTestTemplate(
      'test_scheme_a_country_group_template.yaml',
      `proxy-groups:
  - name: 其他地区
    type: select
    proxies:
      - DIRECT
rules:
  - MATCH,其他地区
`,
    );

    const doc = await buildWith('test_scheme_a_country_group_template.yaml', {
      proxies: ['ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ=@127.0.0.1:8080#UnknownCountryNode'],
    });

    const groups = doc['proxy-groups'] as Record<string, unknown>[];
    let count = 0;
    for (const group of groups) {
      if (group['name'] === '其他地区') count++;
    }
    expect(count).toBe(1); // 同名国家组不重复追加
  });

  it('MarshalNodeListYAMLUsesFinalYAMLTree', async () => {
    setTestTemplate(
      'test_scheme_a_nodelist_template.yaml',
      `proxies:
  - name: Template Proxy
    type: ss
    server: 1.1.1.1
    port: 443
    cipher: aes-256-gcm
    password: password
    future-proxy-field: keep
proxy-groups:
  - name: 节点选择
    type: select
    proxies:
      - DIRECT
`,
    );

    const sub = await buildSub(
      1,
      baseQuery({ proxies: ['ss://YWVzLTI1Ni1nY206cGFzc3dvcmQ=@127.0.0.1:8080#Generated Node'] }),
      'test_scheme_a_nodelist_template.yaml',
      0,
      0,
      NO_NETWORK_DEPS,
    );
    const doc = parseYaml(sub.marshalNodeListYAML()) as Record<string, unknown>;

    const proxies = doc['proxies'] as Record<string, unknown>[];
    expect(proxies).toHaveLength(2); // 模板 + 生成
    expect(proxies[0]['future-proxy-field']).toBe('keep'); // 来自最终树
  });
});