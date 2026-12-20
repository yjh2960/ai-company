/** 모델 출력에서 JSON 객체 하나를 꺼낸다. 코드 블록이나 앞뒤 설명이 붙어 있어도 된다. */
export function parseJsonObject(text: string): Record<string, unknown> {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const body = fenced ? fenced[1]! : text;
  const start = body.indexOf('{');
  const end = body.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('JSON 객체를 찾지 못함');
  const value: unknown = JSON.parse(body.slice(start, end + 1));
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error('JSON 객체가 아님');
  return value as Record<string, unknown>;
}
