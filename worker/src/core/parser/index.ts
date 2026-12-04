// 解析器注册入口（对应 Go 各 parser 文件的 init()）。
// 注册顺序 = Go 包内文件名字母序（anytls → vmess）；前缀互不重叠，顺序不影响匹配结果。
// 需要注册表的模块（convert / clash 支持集 / parseProxies）必须从本入口导入。

import { registerParser } from './registry';
import { anytlsParser } from './anytls';
import { hysteriaParser } from './hysteria';
import { hysteria2Parser } from './hysteria2';
import { shadowsocksParser } from './shadowsocks';
import { shadowsocksRParser } from './shadowsocksr';
import { socksParser } from './socks';
import { trojanParser } from './trojan';
import { tuicParser } from './tuic';
import { vlessParser } from './vless';
import { vmessParser } from './vmess';

registerParser(anytlsParser);
registerParser(hysteriaParser);
registerParser(hysteria2Parser);
registerParser(shadowsocksParser);
registerParser(shadowsocksRParser);
registerParser(socksParser);
registerParser(trojanParser);
registerParser(tuicParser);
registerParser(vlessParser);
registerParser(vmessParser);

export * from './registry';
export * from './common';
export * from './errors';
export * from './go-url';
export { anytlsParser } from './anytls';
export { hysteriaParser } from './hysteria';
export { hysteria2Parser } from './hysteria2';
export { shadowsocksParser } from './shadowsocks';
export { shadowsocksRParser, splitNRight } from './shadowsocksr';
export { socksParser } from './socks';
export { trojanParser } from './trojan';
export { tuicParser } from './tuic';
export { vlessParser } from './vless';
export { vmessParser } from './vmess';
