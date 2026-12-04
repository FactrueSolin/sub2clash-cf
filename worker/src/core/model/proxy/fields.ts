// 字段规格表：每个协议的 YAML 字段顺序、键名、omitempty 标记，
// 与 Go model/proxy/*.go 的结构体 tag 一一对应（顺序即序列化顺序）。

export type FieldKind =
  | 'string'
  | 'int'
  | 'intOrString'
  | 'bool'
  | 'stringList'
  | 'stringMap'
  | 'stringListMap'
  | 'anyMap'
  | 'struct';

export interface FieldSpec {
  /** TS 属性名 */
  key: string;
  /** YAML 键名 */
  yaml: string;
  kind: FieldKind;
  /** yaml tag 是否带 omitempty */
  omitEmpty: boolean;
  /** struct 类型的子规格 */
  spec?: readonly FieldSpec[];
}

const ECH_SPEC: readonly FieldSpec[] = [
  { key: 'enable', yaml: 'enable', kind: 'bool', omitEmpty: true },
  { key: 'config', yaml: 'config', kind: 'string', omitEmpty: true },
];

const REALITY_SPEC: readonly FieldSpec[] = [
  { key: 'publicKey', yaml: 'public-key', kind: 'string', omitEmpty: false },
  { key: 'shortId', yaml: 'short-id', kind: 'string', omitEmpty: true },
];

const WS_SPEC: readonly FieldSpec[] = [
  { key: 'path', yaml: 'path', kind: 'string', omitEmpty: true },
  { key: 'headers', yaml: 'headers', kind: 'stringMap', omitEmpty: true },
  { key: 'maxEarlyData', yaml: 'max-early-data', kind: 'int', omitEmpty: true },
  { key: 'earlyDataHeaderName', yaml: 'early-data-header-name', kind: 'string', omitEmpty: true },
];

const GRPC_SPEC: readonly FieldSpec[] = [
  { key: 'grpcServiceName', yaml: 'grpc-service-name', kind: 'string', omitEmpty: true },
];

const HTTP_SPEC: readonly FieldSpec[] = [
  { key: 'method', yaml: 'method', kind: 'string', omitEmpty: true },
  { key: 'path', yaml: 'path', kind: 'stringList', omitEmpty: true },
  { key: 'headers', yaml: 'headers', kind: 'stringListMap', omitEmpty: true },
];

const HTTP2_SPEC: readonly FieldSpec[] = [
  { key: 'host', yaml: 'host', kind: 'stringList', omitEmpty: true },
  { key: 'path', yaml: 'path', kind: 'string', omitEmpty: true },
];

const TROJAN_SS_SPEC: readonly FieldSpec[] = [
  { key: 'enabled', yaml: 'enabled', kind: 'bool', omitEmpty: true },
  { key: 'method', yaml: 'method', kind: 'string', omitEmpty: true },
  { key: 'password', yaml: 'password', kind: 'string', omitEmpty: true },
];

/** 协议 type → 载荷字段规格（顺序 = Go 结构体字段声明顺序）。 */
export const PROTOCOL_SPECS: Record<string, readonly FieldSpec[]> = {
  anytls: [
    { key: 'server', yaml: 'server', kind: 'string', omitEmpty: false },
    { key: 'port', yaml: 'port', kind: 'intOrString', omitEmpty: false },
    { key: 'password', yaml: 'password', kind: 'string', omitEmpty: false },
    { key: 'alpn', yaml: 'alpn', kind: 'stringList', omitEmpty: true },
    { key: 'sni', yaml: 'sni', kind: 'string', omitEmpty: true },
    { key: 'echOpts', yaml: 'ech-opts', kind: 'struct', omitEmpty: true, spec: ECH_SPEC },
    { key: 'clientFingerprint', yaml: 'client-fingerprint', kind: 'string', omitEmpty: true },
    { key: 'skipCertVerify', yaml: 'skip-cert-verify', kind: 'bool', omitEmpty: true },
    { key: 'fingerprint', yaml: 'fingerprint', kind: 'string', omitEmpty: true },
    { key: 'udp', yaml: 'udp', kind: 'bool', omitEmpty: true },
    { key: 'idleSessionCheckInterval', yaml: 'idle-session-check-interval', kind: 'int', omitEmpty: true },
    { key: 'idleSessionTimeout', yaml: 'idle-session-timeout', kind: 'int', omitEmpty: true },
    { key: 'minIdleSession', yaml: 'min-idle-session', kind: 'int', omitEmpty: true },
  ],
  hysteria: [
    { key: 'server', yaml: 'server', kind: 'string', omitEmpty: false },
    { key: 'port', yaml: 'port', kind: 'intOrString', omitEmpty: true },
    { key: 'ports', yaml: 'ports', kind: 'string', omitEmpty: true },
    { key: 'protocol', yaml: 'protocol', kind: 'string', omitEmpty: true },
    { key: 'obfsProtocol', yaml: 'obfs-protocol', kind: 'string', omitEmpty: true },
    { key: 'up', yaml: 'up', kind: 'string', omitEmpty: false },
    { key: 'upSpeed', yaml: 'up-speed', kind: 'int', omitEmpty: true },
    { key: 'down', yaml: 'down', kind: 'string', omitEmpty: false },
    { key: 'downSpeed', yaml: 'down-speed', kind: 'int', omitEmpty: true },
    { key: 'auth', yaml: 'auth', kind: 'string', omitEmpty: true },
    { key: 'authString', yaml: 'auth-str', kind: 'string', omitEmpty: true },
    { key: 'obfs', yaml: 'obfs', kind: 'string', omitEmpty: true },
    { key: 'sni', yaml: 'sni', kind: 'string', omitEmpty: true },
    { key: 'echOpts', yaml: 'ech-opts', kind: 'struct', omitEmpty: true, spec: ECH_SPEC },
    { key: 'skipCertVerify', yaml: 'skip-cert-verify', kind: 'bool', omitEmpty: true },
    { key: 'fingerprint', yaml: 'fingerprint', kind: 'string', omitEmpty: true },
    { key: 'alpn', yaml: 'alpn', kind: 'stringList', omitEmpty: true },
    { key: 'customCA', yaml: 'ca', kind: 'string', omitEmpty: true },
    { key: 'customCAString', yaml: 'ca-str', kind: 'string', omitEmpty: true },
    { key: 'receiveWindowConn', yaml: 'recv-window-conn', kind: 'int', omitEmpty: true },
    { key: 'receiveWindow', yaml: 'recv-window', kind: 'int', omitEmpty: true },
    { key: 'disableMTUDiscovery', yaml: 'disable-mtu-discovery', kind: 'bool', omitEmpty: true },
    { key: 'fastOpen', yaml: 'fast-open', kind: 'bool', omitEmpty: true },
    { key: 'hopInterval', yaml: 'hop-interval', kind: 'int', omitEmpty: true },
  ],
  hysteria2: [
    { key: 'server', yaml: 'server', kind: 'string', omitEmpty: false },
    { key: 'port', yaml: 'port', kind: 'intOrString', omitEmpty: true },
    { key: 'ports', yaml: 'ports', kind: 'string', omitEmpty: true },
    { key: 'hopInterval', yaml: 'hop-interval', kind: 'int', omitEmpty: true },
    { key: 'up', yaml: 'up', kind: 'string', omitEmpty: true },
    { key: 'down', yaml: 'down', kind: 'string', omitEmpty: true },
    { key: 'password', yaml: 'password', kind: 'string', omitEmpty: true },
    { key: 'obfs', yaml: 'obfs', kind: 'string', omitEmpty: true },
    { key: 'obfsPassword', yaml: 'obfs-password', kind: 'string', omitEmpty: true },
    { key: 'sni', yaml: 'sni', kind: 'string', omitEmpty: true },
    { key: 'echOpts', yaml: 'ech-opts', kind: 'struct', omitEmpty: true, spec: ECH_SPEC },
    { key: 'skipCertVerify', yaml: 'skip-cert-verify', kind: 'bool', omitEmpty: true },
    { key: 'fingerprint', yaml: 'fingerprint', kind: 'string', omitEmpty: true },
    { key: 'alpn', yaml: 'alpn', kind: 'stringList', omitEmpty: true },
    { key: 'customCA', yaml: 'ca', kind: 'string', omitEmpty: true },
    { key: 'customCAString', yaml: 'ca-str', kind: 'string', omitEmpty: true },
    { key: 'cwnd', yaml: 'cwnd', kind: 'int', omitEmpty: true },
    { key: 'udpMTU', yaml: 'udp-mtu', kind: 'int', omitEmpty: true },
    { key: 'initialStreamReceiveWindow', yaml: 'initial-stream-receive-window', kind: 'int', omitEmpty: true },
    { key: 'maxStreamReceiveWindow', yaml: 'max-stream-receive-window', kind: 'int', omitEmpty: true },
    { key: 'initialConnectionReceiveWindow', yaml: 'initial-connection-receive-window', kind: 'int', omitEmpty: true },
    { key: 'maxConnectionReceiveWindow', yaml: 'max-connection-receive-window', kind: 'int', omitEmpty: true },
  ],
  ss: [
    { key: 'server', yaml: 'server', kind: 'string', omitEmpty: false },
    { key: 'port', yaml: 'port', kind: 'intOrString', omitEmpty: false },
    { key: 'password', yaml: 'password', kind: 'string', omitEmpty: false },
    { key: 'cipher', yaml: 'cipher', kind: 'string', omitEmpty: false },
    { key: 'udp', yaml: 'udp', kind: 'bool', omitEmpty: true },
    { key: 'plugin', yaml: 'plugin', kind: 'string', omitEmpty: true },
    { key: 'pluginOpts', yaml: 'plugin-opts', kind: 'anyMap', omitEmpty: true },
    { key: 'udpOverTCP', yaml: 'udp-over-tcp', kind: 'bool', omitEmpty: true },
    { key: 'udpOverTCPVersion', yaml: 'udp-over-tcp-version', kind: 'int', omitEmpty: true },
    { key: 'clientFingerprint', yaml: 'client-fingerprint', kind: 'string', omitEmpty: true },
  ],
  ssr: [
    { key: 'server', yaml: 'server', kind: 'string', omitEmpty: false },
    { key: 'port', yaml: 'port', kind: 'intOrString', omitEmpty: false },
    { key: 'password', yaml: 'password', kind: 'string', omitEmpty: false },
    { key: 'cipher', yaml: 'cipher', kind: 'string', omitEmpty: false },
    { key: 'obfs', yaml: 'obfs', kind: 'string', omitEmpty: false },
    { key: 'obfsParam', yaml: 'obfs-param', kind: 'string', omitEmpty: true },
    { key: 'protocol', yaml: 'protocol', kind: 'string', omitEmpty: false },
    { key: 'protocolParam', yaml: 'protocol-param', kind: 'string', omitEmpty: true },
    { key: 'udp', yaml: 'udp', kind: 'bool', omitEmpty: true },
  ],
  trojan: [
    { key: 'server', yaml: 'server', kind: 'string', omitEmpty: false },
    { key: 'port', yaml: 'port', kind: 'intOrString', omitEmpty: false },
    { key: 'password', yaml: 'password', kind: 'string', omitEmpty: false },
    { key: 'alpn', yaml: 'alpn', kind: 'stringList', omitEmpty: true },
    { key: 'sni', yaml: 'sni', kind: 'string', omitEmpty: true },
    { key: 'skipCertVerify', yaml: 'skip-cert-verify', kind: 'bool', omitEmpty: true },
    { key: 'fingerprint', yaml: 'fingerprint', kind: 'string', omitEmpty: true },
    { key: 'udp', yaml: 'udp', kind: 'bool', omitEmpty: true },
    { key: 'network', yaml: 'network', kind: 'string', omitEmpty: true },
    { key: 'echOpts', yaml: 'ech-opts', kind: 'struct', omitEmpty: true, spec: ECH_SPEC },
    { key: 'realityOpts', yaml: 'reality-opts', kind: 'struct', omitEmpty: true, spec: REALITY_SPEC },
    { key: 'grpcOpts', yaml: 'grpc-opts', kind: 'struct', omitEmpty: true, spec: GRPC_SPEC },
    { key: 'wsOpts', yaml: 'ws-opts', kind: 'struct', omitEmpty: true, spec: WS_SPEC },
    { key: 'ssOpts', yaml: 'ss-opts', kind: 'struct', omitEmpty: true, spec: TROJAN_SS_SPEC },
    { key: 'clientFingerprint', yaml: 'client-fingerprint', kind: 'string', omitEmpty: true },
  ],
  vless: [
    { key: 'server', yaml: 'server', kind: 'string', omitEmpty: false },
    { key: 'port', yaml: 'port', kind: 'intOrString', omitEmpty: false },
    { key: 'uuid', yaml: 'uuid', kind: 'string', omitEmpty: false },
    { key: 'flow', yaml: 'flow', kind: 'string', omitEmpty: true },
    { key: 'tls', yaml: 'tls', kind: 'bool', omitEmpty: true },
    { key: 'alpn', yaml: 'alpn', kind: 'stringList', omitEmpty: true },
    { key: 'udp', yaml: 'udp', kind: 'bool', omitEmpty: true },
    { key: 'packetAddr', yaml: 'packet-addr', kind: 'bool', omitEmpty: true },
    { key: 'xudp', yaml: 'xudp', kind: 'bool', omitEmpty: true },
    { key: 'packetEncoding', yaml: 'packet-encoding', kind: 'string', omitEmpty: true },
    { key: 'network', yaml: 'network', kind: 'string', omitEmpty: true },
    { key: 'echOpts', yaml: 'ech-opts', kind: 'struct', omitEmpty: true, spec: ECH_SPEC },
    { key: 'realityOpts', yaml: 'reality-opts', kind: 'struct', omitEmpty: true, spec: REALITY_SPEC },
    { key: 'httpOpts', yaml: 'http-opts', kind: 'struct', omitEmpty: true, spec: HTTP_SPEC },
    { key: 'http2Opts', yaml: 'h2-opts', kind: 'struct', omitEmpty: true, spec: HTTP2_SPEC },
    { key: 'grpcOpts', yaml: 'grpc-opts', kind: 'struct', omitEmpty: true, spec: GRPC_SPEC },
    { key: 'wsOpts', yaml: 'ws-opts', kind: 'struct', omitEmpty: true, spec: WS_SPEC },
    { key: 'wsPath', yaml: 'ws-path', kind: 'string', omitEmpty: true },
    { key: 'wsHeaders', yaml: 'ws-headers', kind: 'stringMap', omitEmpty: true },
    { key: 'skipCertVerify', yaml: 'skip-cert-verify', kind: 'bool', omitEmpty: true },
    { key: 'fingerprint', yaml: 'fingerprint', kind: 'string', omitEmpty: true },
    { key: 'serverName', yaml: 'servername', kind: 'string', omitEmpty: true },
    { key: 'clientFingerprint', yaml: 'client-fingerprint', kind: 'string', omitEmpty: true },
  ],
  vmess: [
    { key: 'server', yaml: 'server', kind: 'string', omitEmpty: false },
    { key: 'port', yaml: 'port', kind: 'intOrString', omitEmpty: false },
    { key: 'uuid', yaml: 'uuid', kind: 'string', omitEmpty: false },
    { key: 'alterId', yaml: 'alterId', kind: 'intOrString', omitEmpty: false },
    { key: 'cipher', yaml: 'cipher', kind: 'string', omitEmpty: false },
    { key: 'udp', yaml: 'udp', kind: 'bool', omitEmpty: true },
    { key: 'network', yaml: 'network', kind: 'string', omitEmpty: true },
    { key: 'tls', yaml: 'tls', kind: 'bool', omitEmpty: true },
    { key: 'alpn', yaml: 'alpn', kind: 'stringList', omitEmpty: true },
    { key: 'skipCertVerify', yaml: 'skip-cert-verify', kind: 'bool', omitEmpty: true },
    { key: 'fingerprint', yaml: 'fingerprint', kind: 'string', omitEmpty: true },
    { key: 'serverName', yaml: 'servername', kind: 'string', omitEmpty: true },
    { key: 'echOpts', yaml: 'ech-opts', kind: 'struct', omitEmpty: true, spec: ECH_SPEC },
    { key: 'realityOpts', yaml: 'reality-opts', kind: 'struct', omitEmpty: true, spec: REALITY_SPEC },
    { key: 'httpOpts', yaml: 'http-opts', kind: 'struct', omitEmpty: true, spec: HTTP_SPEC },
    { key: 'http2Opts', yaml: 'h2-opts', kind: 'struct', omitEmpty: true, spec: HTTP2_SPEC },
    { key: 'grpcOpts', yaml: 'grpc-opts', kind: 'struct', omitEmpty: true, spec: GRPC_SPEC },
    { key: 'wsOpts', yaml: 'ws-opts', kind: 'struct', omitEmpty: true, spec: WS_SPEC },
    { key: 'packetAddr', yaml: 'packet-addr', kind: 'bool', omitEmpty: true },
    { key: 'xudp', yaml: 'xudp', kind: 'bool', omitEmpty: true },
    { key: 'packetEncoding', yaml: 'packet-encoding', kind: 'string', omitEmpty: true },
    { key: 'globalPadding', yaml: 'global-padding', kind: 'bool', omitEmpty: true },
    { key: 'authenticatedLength', yaml: 'authenticated-length', kind: 'bool', omitEmpty: true },
    { key: 'clientFingerprint', yaml: 'client-fingerprint', kind: 'string', omitEmpty: true },
  ],
  socks5: [
    { key: 'server', yaml: 'server', kind: 'string', omitEmpty: false },
    { key: 'port', yaml: 'port', kind: 'intOrString', omitEmpty: false },
    { key: 'userName', yaml: 'username', kind: 'string', omitEmpty: true },
    { key: 'password', yaml: 'password', kind: 'string', omitEmpty: true },
    { key: 'tls', yaml: 'tls', kind: 'bool', omitEmpty: true },
    { key: 'udp', yaml: 'udp', kind: 'bool', omitEmpty: true },
    { key: 'skipCertVerify', yaml: 'skip-cert-verify', kind: 'bool', omitEmpty: true },
    { key: 'fingerprint', yaml: 'fingerprint', kind: 'string', omitEmpty: true },
  ],
  tuic: [
    { key: 'server', yaml: 'server', kind: 'string', omitEmpty: false },
    { key: 'port', yaml: 'port', kind: 'int', omitEmpty: false },
    { key: 'token', yaml: 'token', kind: 'string', omitEmpty: true },
    { key: 'uuid', yaml: 'uuid', kind: 'string', omitEmpty: true },
    { key: 'password', yaml: 'password', kind: 'string', omitEmpty: true },
    { key: 'ip', yaml: 'ip', kind: 'string', omitEmpty: true },
    { key: 'heartbeatInterval', yaml: 'heartbeat-interval', kind: 'int', omitEmpty: true },
    { key: 'alpn', yaml: 'alpn', kind: 'stringList', omitEmpty: true },
    { key: 'reduceRtt', yaml: 'reduce-rtt', kind: 'bool', omitEmpty: true },
    { key: 'requestTimeout', yaml: 'request-timeout', kind: 'int', omitEmpty: true },
    { key: 'udpRelayMode', yaml: 'udp-relay-mode', kind: 'string', omitEmpty: true },
    { key: 'congestionController', yaml: 'congestion-controller', kind: 'string', omitEmpty: true },
    { key: 'disableSni', yaml: 'disable-sni', kind: 'bool', omitEmpty: true },
    { key: 'maxUdpRelayPacketSize', yaml: 'max-udp-relay-packet-size', kind: 'int', omitEmpty: true },
    { key: 'fastOpen', yaml: 'fast-open', kind: 'bool', omitEmpty: true },
    { key: 'maxOpenStreams', yaml: 'max-open-streams', kind: 'int', omitEmpty: true },
    { key: 'cwnd', yaml: 'cwnd', kind: 'int', omitEmpty: true },
    { key: 'skipCertVerify', yaml: 'skip-cert-verify', kind: 'bool', omitEmpty: true },
    { key: 'fingerprint', yaml: 'fingerprint', kind: 'string', omitEmpty: true },
    { key: 'certificate', yaml: 'certificate', kind: 'string', omitEmpty: true },
    { key: 'privateKey', yaml: 'private-key', kind: 'string', omitEmpty: true },
    { key: 'receiveWindowConn', yaml: 'recv-window-conn', kind: 'int', omitEmpty: true },
    { key: 'receiveWindow', yaml: 'recv-window', kind: 'int', omitEmpty: true },
    { key: 'disableMTUDiscovery', yaml: 'disable-mtu-discovery', kind: 'bool', omitEmpty: true },
    { key: 'maxDatagramFrameSize', yaml: 'max-datagram-frame-size', kind: 'int', omitEmpty: true },
    { key: 'sni', yaml: 'sni', kind: 'string', omitEmpty: true },
    { key: 'echOpts', yaml: 'ech-opts', kind: 'struct', omitEmpty: true, spec: ECH_SPEC },
    { key: 'udpOverStream', yaml: 'udp-over-stream', kind: 'bool', omitEmpty: true },
    { key: 'udpOverStreamVersion', yaml: 'udp-over-stream-version', kind: 'int', omitEmpty: true },
  ],
};
