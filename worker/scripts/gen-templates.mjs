// 把仓库根 templates/*.yaml 内联为 TS 字符串常量 → src/core/generated-templates.ts。
// Workers 无文件系统，Go 版的 LoadTemplate(目录读取) 在 TS 版由构建期内联表替代。
// 用法：node scripts/gen-templates.mjs（在 worker/ 目录内）
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, '..', '..');
const templatesDir = join(repoRoot, 'templates');

const files = readdirSync(templatesDir)
  .filter((f) => f.endsWith('.yaml') || f.endsWith('.yml'))
  .sort();

const out = [];
out.push('// 由 scripts/gen-templates.mjs 从仓库根 templates/ 目录自动生成，请勿手改。');
out.push('// 重新生成：pnpm gen:templates');
out.push('');
out.push('export const BUILTIN_TEMPLATES: Readonly<Record<string, string>> = {');
for (const f of files) {
  const content = readFileSync(join(templatesDir, f), 'utf8');
  out.push(`  ${JSON.stringify(f)}: ${JSON.stringify(content)},`);
  console.error(`${f}: ${content.length} bytes`);
}
out.push('};');
out.push('');

const target = join(here, '..', 'src', 'core', 'generated-templates.ts');
writeFileSync(target, out.join('\n'), 'utf8');
console.error(`written: ${target}`);
