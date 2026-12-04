// 对应 Go common/template.go：内置模板加载。
//
// Go 版运行时读 templates/ 目录；Workers 无文件系统，模板在构建期内联为
// BUILTIN_TEMPLATES（scripts/gen-templates.mjs 生成，随部署固定）。
// “按名字引用内置模板”的能力保留；路径遍历防护与 Go 版同款。

import { BUILTIN_TEMPLATES } from './generated-templates';
import { newFileNotFoundError } from './errors';

/** 对应 Go filepath.Clean 的词法规范化（近似：处理 . 与 .. 段、重复分隔符）。 */
function filepathClean(path: string): string {
  if (path === '') return '.';
  const isAbsolute = path.startsWith('/');
  const parts = path.split('/');
  const result: string[] = [];
  for (const part of parts) {
    if (part === '' || part === '.') continue;
    if (part === '..') {
      if (result.length > 0 && result[result.length - 1] !== '..') {
        result.pop();
      } else if (!isAbsolute) {
        result.push('..');
      }
      // 绝对路径下的 .. 在根处被忽略（与 Go filepath.Clean 一致）
      continue;
    }
    result.push(part);
  }
  const cleaned = result.join('/');
  if (isAbsolute) return '/' + cleaned;
  return cleaned === '' ? '.' : cleaned;
}

/**
 * 对应 Go LoadTemplate：只读内置模板表，拒绝包含父目录的路径。
 * 未找到 → FILE_NOT_FOUND（与 Go 版一致）。
 */
export function loadTemplate(templateName: string): string {
  const cleanTemplateName = filepathClean(templateName);

  // 检查是否尝试访问父目录（对应 Go 的 ".." 前缀与 "/../" 检查）
  if (cleanTemplateName.startsWith('..') || cleanTemplateName.includes('/../')) {
    throw newFileNotFoundError(templateName);
  }

  const testOverride = testTemplates.get(cleanTemplateName);
  if (testOverride !== undefined) {
    return testOverride;
  }

  const content = BUILTIN_TEMPLATES[cleanTemplateName];
  if (content === undefined) {
    throw newFileNotFoundError(templateName);
  }
  return content;
}

// --- 测试钩子 ---
// 对应 Go 版在 templates/ 目录写/删临时模板文件（sub_test.go 的做法）；
// Workers 无文件系统，用内存覆盖表实现同等的测试生命周期。

const testTemplates = new Map<string, string>();

/** 注册临时模板（content 为 string）或删除（content 为 null）；name 为 null 时清空全部。 */
export function setTestTemplate(name: string | null, content?: string | null): void {
  if (name === null) {
    testTemplates.clear();
    return;
  }
  if (content === null || content === undefined) {
    testTemplates.delete(name);
    return;
  }
  testTemplates.set(name, content);
}
