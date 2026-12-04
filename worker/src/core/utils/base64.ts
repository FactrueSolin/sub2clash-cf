// 对应 Go 版 utils/base64.go + Go encoding/base64 的严格解码语义。
//
// 为什么不用 atob：atob 会静默移除空白字符，而 Go 的 DecodeString 对空白报
// CorruptInputError（"illegal base64 data at input byte N"）。该错误文案会进入
// API 错误响应（"参数错误: …"），因此这里手写严格解码器以逐字复现 Go 行为。

const STD_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const URL_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function buildDecodeTable(alphabet: string): Int8Array {
  const table = new Int8Array(128).fill(-1);
  for (let i = 0; i < alphabet.length; i++) {
    table[alphabet.charCodeAt(i)] = i;
  }
  return table;
}

const STD_TABLE = buildDecodeTable(STD_ALPHABET);
const URL_TABLE = buildDecodeTable(URL_ALPHABET);

/** 对应 Go base64.CorruptInputError 的文案。 */
export class CorruptInputError extends Error {
  constructor(index: number) {
    super(`illegal base64 data at input byte ${index}`);
    this.name = 'CorruptInputError';
  }
}

/**
 * 严格 base64 解码（字节序列）。
 * 规则对齐 Go encoding/base64：
 * - 非字母表字符（含空白、':' 等）→ CorruptInputError(字节下标)
 * - '=' 只允许出现在输入末尾两个位置，其余位置 → CorruptInputError
 * - 输入长度必须为 4 的倍数（调用方负责补齐 padding，与 Go 版一致）
 */
function decodeBytesStrict(bytes: Uint8Array, urlSafe: boolean): Uint8Array {
  const table = urlSafe ? URL_TABLE : STD_TABLE;
  const len = bytes.length;
  if (len % 4 !== 0) {
    // Go 版在 DecodeString 前已补齐；走到这里说明调用方违反约定。
    throw new CorruptInputError(len);
  }
  const out = new Uint8Array((len / 4) * 3);
  let outLen = 0;
  for (let i = 0; i < len; i += 4) {
    let pad = 0;
    for (let j = 0; j < 4; j++) {
      const c = bytes[i + j];
      if (c !== 0x3d /* = */) continue;
      // '=' 只允许出现在整个输入的末尾两个位置（即最后一个量子的第 3/4 位）
      const posFromEnd = len - (i + j);
      if (j < 2 || posFromEnd > 2) {
        throw new CorruptInputError(i + j);
      }
      // 该位置之后必须全是 '='
      for (let k = j; k < 4; k++) {
        if (bytes[i + k] !== 0x3d) {
          throw new CorruptInputError(i + k);
        }
      }
      pad = 4 - j;
      break;
    }
    const vals: number[] = [];
    for (let j = 0; j < 4; j++) {
      const c = bytes[i + j];
      if (c === 0x3d) {
        vals.push(0);
        continue;
      }
      const v = c < 128 ? table[c] : -1;
      if (v < 0) {
        throw new CorruptInputError(i + j);
      }
      vals.push(v);
    }
    const n = 3 - pad;
    out[outLen] = (vals[0] << 2) | (vals[1] >> 4);
    if (n >= 2) out[outLen + 1] = ((vals[1] & 0x0f) << 4) | (vals[2] >> 2);
    if (n >= 3) out[outLen + 2] = ((vals[2] & 0x03) << 6) | vals[3];
    outLen += n;
  }
  return out.subarray(0, outLen);
}

/**
 * 严格 base64 解码，返回原始字节（供 isLikelyBase64 做 UTF-8 合法性检查用）。
 * 规则同 decodeBase64（不含 TrimSpace/padding 预处理）。
 */
export function decodeBase64Bytes(s: string, urlSafe: boolean): Uint8Array {
  const trimmed = s.trim();
  const bytes = new TextEncoder().encode(trimmed);
  let padded = bytes;
  if (bytes.length % 4 !== 0) {
    const padLen = 4 - (bytes.length % 4);
    padded = new Uint8Array(bytes.length + padLen);
    padded.set(bytes);
    padded.fill(0x3d, bytes.length);
  }
  return decodeBytesStrict(padded, urlSafe);
}

/**
 * 对应 Go utils.DecodeBase64：TrimSpace → 补齐 padding → 严格解码。
 * 注意：Go 返回原始字节组成的字符串；TS 版按 UTF-8 解码（非法字节替换为 U+FFFD），
 * 对合法 UTF-8 订阅内容无差异（见迁移文档容差清单）。
 */
export function decodeBase64(s: string, urlSafe: boolean): string {
  return new TextDecoder().decode(decodeBase64Bytes(s, urlSafe));
}

/** 对应 Go utils.EncodeBase64（含 padding）。 */
export function encodeBase64(s: string, urlSafe: boolean): string {
  const bytes = new TextEncoder().encode(s);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  let result = btoa(binary);
  if (urlSafe) {
    result = result.replaceAll('+', '-').replaceAll('/', '_');
  }
  return result;
}
