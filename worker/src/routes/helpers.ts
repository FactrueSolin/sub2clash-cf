// 响应辅助：对齐 gin 的 Content-Type 行为。
// - c.String → text/plain（Go gin 字符串渲染带 charset=utf-8，中文错误文案依赖它）
// - c.JSON → application/json;charset=utf-8

export function textResponse(status: number, body: string, extraHeaders?: Record<string, string>): Response {
  const headers = new Headers({ 'Content-Type': 'text/plain;charset=utf-8' });
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  return new Response(body, { status, headers });
}

export function jsonResponse(status: number, data: unknown, extraHeaders?: Record<string, string>): Response {
  const headers = new Headers({ 'Content-Type': 'application/json;charset=utf-8' });
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  return new Response(JSON.stringify(data), { status, headers });
}

export function msg(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
