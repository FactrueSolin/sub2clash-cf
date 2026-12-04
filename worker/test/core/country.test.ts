// 国家匹配测试（GetContryName）。
// 注意：Go 版 map 迭代随机序，多键命中时结果不确定；TS 版确定化（源文件键序）。
// 这里只断言单命中/回退/ISO 切分等确定行为。

import { describe, it, expect } from 'vitest';
import { getContryName } from '../../src/core/country';

describe('getContryName', () => {
  it('中文名命中', () => {
    expect(getContryName('美国01')).toBe('美国(US)');
    expect(getContryName('中国-01')).toBe('中国(CN)');
  });

  it('国旗 emoji 命中', () => {
    expect(getContryName('🇺🇸 美国')).toBe('美国(US)');
  });

  it('ISO 码切分命中（2 字节片段大写查表）', () => {
    expect(getContryName('HK')).toBe('香港(HK)');
    expect(getContryName('TW-1')).toBe('台湾(TW)');
  });

  it('英文名命中', () => {
    // 英文名 map 在最后一位；前面都不命中时才轮到它
    expect(getContryName('Belize-1')).toBe('伯利兹(BZ)');
  });

  it('无命中回退“其他地区”', () => {
    expect(getContryName('UnknownCountryNode')).toBe('其他地区');
    expect(getContryName('')).toBe('其他地区');
  });

  it('占位符 <XX> 的 2 字节码路径（MergeSubAndTemplate 依赖）', () => {
    // "US" → ISO 表 → 美国(US)；“中国”（6 字节）不是 2 字节码
    expect(getContryName('US')).toBe('美国(US)');
    expect(getContryName('CN')).toBe('中国(CN)');
  });
});