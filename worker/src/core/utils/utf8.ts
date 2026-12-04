// UTF-8 合法性校验（对应 Go unicode/utf8.ValidString）。
// 拒绝：截断序列、超长编码（overlong）、代理区码点（U+D800-DFFF）、> U+10FFFF。

export function isValidUtf8(bytes: Uint8Array): boolean {
  let i = 0;
  const n = bytes.length;
  while (i < n) {
    const b0 = bytes[i];
    let extra: number;
    let cp: number;
    if (b0 < 0x80) {
      i++;
      continue;
    } else if (b0 >= 0xc2 && b0 <= 0xdf) {
      extra = 1;
      cp = b0 & 0x1f;
    } else if (b0 >= 0xe0 && b0 <= 0xef) {
      extra = 2;
      cp = b0 & 0x0f;
    } else if (b0 >= 0xf0 && b0 <= 0xf4) {
      extra = 3;
      cp = b0 & 0x07;
    } else {
      // 0x80-0xC1（孤立 continuation/overlong 前缀）、0xF5-0xFF
      return false;
    }
    if (i + extra >= n) {
      // 剩余字节不足
      return false;
    }
    for (let k = 1; k <= extra; k++) {
      const bk = bytes[i + k];
      if ((bk & 0xc0) !== 0x80) {
        return false;
      }
      cp = (cp << 6) | (bk & 0x3f);
    }
    // overlong / 代理区 / 超范围
    if (extra === 1 && cp < 0x80) return false;
    if (extra === 2 && cp < 0x800) return false;
    if (extra === 3 && cp < 0x10000) return false;
    if (cp > 0x10ffff) return false;
    if (cp >= 0xd800 && cp <= 0xdfff) return false;
    i += extra + 1;
  }
  return true;
}
