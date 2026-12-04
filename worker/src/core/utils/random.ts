// 对应 Go 版 common/random_string.go：字母大小写 + 数字，长度由调用方指定。
// Go 版用 math/rand（非加密安全）；TS 版用 crypto.getRandomValues + 拒绝采样
// 保证均匀分布（Go 版 rand.Intn 本身均匀，此处行为等价且更安全）。

const CHARSET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

export function randomString(length: number): string {
  if (length <= 0) return '';
  const max = 256;
  const limit = Math.floor(max / CHARSET.length) * CHARSET.length; // 248，避免取模偏差
  const buf = new Uint8Array(length * 2); // 拒绝采样期望消耗略少于一半，2x 足够
  let filled = 0;
  const randomBytes = new Uint8Array(length);
  while (filled < length) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < buf.length && filled < length; i++) {
      if (buf[i] < limit) {
        randomBytes[filled++] = buf[i] % CHARSET.length;
      }
    }
  }
  let out = '';
  for (let i = 0; i < length; i++) {
    out += CHARSET[randomBytes[i]];
  }
  return out;
}
