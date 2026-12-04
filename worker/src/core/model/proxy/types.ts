// 各协议 YAML 结构定义（手抄自 model/proxy/*.go，字段顺序与 yaml tag 与 Go 一一对应）。
// TS 字段用 camelCase；YAML 键名与 omitempty 语义由 fields.ts 的规格表承载。

export type IntOrString = number | string;

export interface ECHOptions {
  enable?: boolean;
  config?: string;
}

export interface RealityOptions {
  publicKey?: string;
  shortId?: string;
}

export interface WSOptions {
  path?: string;
  headers?: Record<string, string>;
  maxEarlyData?: number;
  earlyDataHeaderName?: string;
}

export interface GrpcOptions {
  grpcServiceName?: string;
}

export interface HTTPOptions {
  method?: string;
  path?: string[];
  headers?: Record<string, string[]>;
}

export interface HTTP2Options {
  host?: string[];
  path?: string;
}

export interface TrojanSSOption {
  enabled?: boolean;
  method?: string;
  password?: string;
}

export interface Anytls {
  server?: string;
  port?: IntOrString;
  password?: string;
  alpn?: string[];
  sni?: string;
  echOpts?: ECHOptions;
  clientFingerprint?: string;
  skipCertVerify?: boolean;
  fingerprint?: string;
  udp?: boolean;
  idleSessionCheckInterval?: number;
  idleSessionTimeout?: number;
  minIdleSession?: number;
}

export interface Hysteria {
  server?: string;
  port?: IntOrString;
  ports?: string;
  protocol?: string;
  obfsProtocol?: string;
  up?: string;
  upSpeed?: number;
  down?: string;
  downSpeed?: number;
  auth?: string;
  authString?: string;
  obfs?: string;
  sni?: string;
  echOpts?: ECHOptions;
  skipCertVerify?: boolean;
  fingerprint?: string;
  alpn?: string[];
  customCA?: string;
  customCAString?: string;
  receiveWindowConn?: number;
  receiveWindow?: number;
  disableMTUDiscovery?: boolean;
  fastOpen?: boolean;
  hopInterval?: number;
}

export interface Hysteria2 {
  server?: string;
  port?: IntOrString;
  ports?: string;
  hopInterval?: number;
  up?: string;
  down?: string;
  password?: string;
  obfs?: string;
  obfsPassword?: string;
  sni?: string;
  echOpts?: ECHOptions;
  skipCertVerify?: boolean;
  fingerprint?: string;
  alpn?: string[];
  customCA?: string;
  customCAString?: string;
  cwnd?: number;
  udpMTU?: number;
  initialStreamReceiveWindow?: number;
  maxStreamReceiveWindow?: number;
  initialConnectionReceiveWindow?: number;
  maxConnectionReceiveWindow?: number;
}

export interface ShadowSocks {
  server?: string;
  port?: IntOrString;
  password?: string;
  cipher?: string;
  udp?: boolean;
  plugin?: string;
  pluginOpts?: Record<string, unknown>;
  udpOverTCP?: boolean;
  udpOverTCPVersion?: number;
  clientFingerprint?: string;
}

export interface ShadowSocksR {
  server?: string;
  port?: IntOrString;
  password?: string;
  cipher?: string;
  obfs?: string;
  obfsParam?: string;
  protocol?: string;
  protocolParam?: string;
  udp?: boolean;
}

export interface Trojan {
  server?: string;
  port?: IntOrString;
  password?: string;
  alpn?: string[];
  sni?: string;
  skipCertVerify?: boolean;
  fingerprint?: string;
  udp?: boolean;
  network?: string;
  echOpts?: ECHOptions;
  realityOpts?: RealityOptions;
  grpcOpts?: GrpcOptions;
  wsOpts?: WSOptions;
  ssOpts?: TrojanSSOption;
  clientFingerprint?: string;
}

export interface Vless {
  server?: string;
  port?: IntOrString;
  uuid?: string;
  flow?: string;
  tls?: boolean;
  alpn?: string[];
  udp?: boolean;
  packetAddr?: boolean;
  xudp?: boolean;
  packetEncoding?: string;
  network?: string;
  echOpts?: ECHOptions;
  realityOpts?: RealityOptions;
  httpOpts?: HTTPOptions;
  http2Opts?: HTTP2Options;
  grpcOpts?: GrpcOptions;
  wsOpts?: WSOptions;
  wsPath?: string;
  wsHeaders?: Record<string, string>;
  skipCertVerify?: boolean;
  fingerprint?: string;
  serverName?: string;
  clientFingerprint?: string;
}

export interface Vmess {
  server?: string;
  port?: IntOrString;
  uuid?: string;
  alterId?: IntOrString;
  cipher?: string;
  udp?: boolean;
  network?: string;
  tls?: boolean;
  alpn?: string[];
  skipCertVerify?: boolean;
  fingerprint?: string;
  serverName?: string;
  echOpts?: ECHOptions;
  realityOpts?: RealityOptions;
  httpOpts?: HTTPOptions;
  http2Opts?: HTTP2Options;
  grpcOpts?: GrpcOptions;
  wsOpts?: WSOptions;
  packetAddr?: boolean;
  xudp?: boolean;
  packetEncoding?: string;
  globalPadding?: boolean;
  authenticatedLength?: boolean;
  clientFingerprint?: string;
}

export interface Socks {
  server?: string;
  port?: IntOrString;
  userName?: string;
  password?: string;
  tls?: boolean;
  udp?: boolean;
  skipCertVerify?: boolean;
  fingerprint?: string;
}

export interface Tuic {
  server?: string;
  port?: number;
  token?: string;
  uuid?: string;
  password?: string;
  ip?: string;
  heartbeatInterval?: number;
  alpn?: string[];
  reduceRtt?: boolean;
  requestTimeout?: number;
  udpRelayMode?: string;
  congestionController?: string;
  disableSni?: boolean;
  maxUdpRelayPacketSize?: number;
  fastOpen?: boolean;
  maxOpenStreams?: number;
  cwnd?: number;
  skipCertVerify?: boolean;
  fingerprint?: string;
  certificate?: string;
  privateKey?: string;
  receiveWindowConn?: number;
  receiveWindow?: number;
  disableMTUDiscovery?: boolean;
  maxDatagramFrameSize?: number;
  sni?: string;
  echOpts?: ECHOptions;
  udpOverStream?: boolean;
  udpOverStreamVersion?: number;
}

/**
 * 对应 Go proxy.Proxy：统一容器 + 按 type 分发的协议载荷。
 * subName 对应 yaml:"-"（仅运行期，不参与序列化）。
 */
export interface Proxy {
  type: string;
  name: string;
  subName?: string;
  anytls?: Anytls;
  hysteria?: Hysteria;
  hysteria2?: Hysteria2;
  shadowSocks?: ShadowSocks;
  shadowSocksR?: ShadowSocksR;
  trojan?: Trojan;
  vless?: Vless;
  vmess?: Vmess;
  socks?: Socks;
  tuic?: Tuic;
}

/** type 值 → Proxy 上的载荷字段名（对应 Go MarshalYAML 的 switch）。 */
export const PROXY_TYPE_TO_PAYLOAD: Record<string, keyof Proxy> = {
  anytls: 'anytls',
  hysteria: 'hysteria',
  hysteria2: 'hysteria2',
  ss: 'shadowSocks',
  ssr: 'shadowSocksR',
  trojan: 'trojan',
  vless: 'vless',
  vmess: 'vmess',
  socks5: 'socks',
  tuic: 'tuic',
};
