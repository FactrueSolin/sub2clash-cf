// 确保生成文件存在（缺失时自动运行两个生成器）；供 pretest / predev 使用。
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = dirname(fileURLToPath(import.meta.url));
const needed = [
  join(here, '..', 'src', 'core', 'model', 'country-data.ts'),
  join(here, '..', 'src', 'core', 'generated-templates.ts'),
];
if (needed.some((f) => !existsSync(f))) {
  console.error('[ensure-generated] 生成文件缺失，正在生成…');
  execFileSync(process.execPath, [join(here, 'gen-country-data.mjs')], { stdio: 'inherit' });
  execFileSync(process.execPath, [join(here, 'gen-templates.mjs')], { stdio: 'inherit' });
}
