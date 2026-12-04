// 从 model/country_code_map.go 机械转换国家数据 → src/core/model/country-data.ts。
// 保持源文件顺序（GetContryName 的匹配顺序依赖键序，见 docs/refactor-cloudflare-workers.md §4.3.3）。
// 用法：node scripts/gen-country-data.mjs（在 worker/ 目录内）
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..');
const src = readFileSync(join(repoRoot, 'model', 'country_code_map.go'), 'utf8');

const MAP_NAMES = [
  ['CountryEnglishName', 'COUNTRY_ENGLISH_NAME'],
  ['CountryChineseName', 'COUNTRY_CHINESE_NAME'],
  ['CountryFlag', 'COUNTRY_FLAG'],
  ['CountryISO', 'COUNTRY_ISO'],
];

function extractMap(goName) {
  const start = src.indexOf(`var ${goName} = map[string]string{`);
  if (start < 0) throw new Error(`map ${goName} not found in country_code_map.go`);
  const bodyStart = start + `var ${goName} = map[string]string{`.length;
  const end = src.indexOf('\n}', bodyStart);
  if (end < 0) throw new Error(`unterminated map ${goName}`);
  return src.slice(bodyStart, end);
}

// 行格式固定为 "key": "value",（源文件无反斜杠转义，已核实）。
function parseEntries(body) {
  const entries = [];
  const re = /"((?:[^"\\]|\\.)*)"\s*:\s*"((?:[^"\\]|\\.)*)"\s*,/g;
  let m;
  let count = 0;
  while ((m = re.exec(body)) !== null) {
    entries.push([m[1], m[2]]);
    count++;
  }
  if (!count) throw new Error('no entries parsed');
  return entries;
}

function unescapeGo(s) {
  // 当前数据无转义；保留对 \" \\ \n 的最小支持以防上游变化。
  return s.replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c));
}

const out = [];
out.push('// 由 scripts/gen-country-data.mjs 从 model/country_code_map.go 自动生成，请勿手改。');
out.push('// 重新生成：pnpm gen:country-data');
out.push('// 键序 = Go 源文件顺序；GetContryName 依赖该顺序做确定性匹配。');
out.push('');
for (const [goName, tsName] of MAP_NAMES) {
  const entries = parseEntries(extractMap(goName)).map(([k, v]) => [unescapeGo(k), unescapeGo(v)]);
  out.push(`export const ${tsName}: Readonly<Record<string, string>> = {`);
  for (const [k, v] of entries) {
    out.push(`  ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
  }
  out.push('};');
  out.push('');
  console.error(`${goName} -> ${tsName}: ${entries.length} entries`);
}

const target = join(here, '..', 'src', 'core', 'model', 'country-data.ts');
writeFileSync(target, out.join('\n'), 'utf8');
console.error(`written: ${target}`);
