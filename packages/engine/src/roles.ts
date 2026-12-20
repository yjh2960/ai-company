import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

/** 공통 규칙 + 지정한 직무 설명서를 이어 붙여 시스템 프롬프트를 만든다. */
export async function loadRoleSystem(rolesDir: string, ...roles: string[]): Promise<string> {
  const parts = await Promise.all(['_common', ...roles].map((r) => readFile(join(rolesDir, `${r}.md`), 'utf8')));
  return parts.join('\n\n---\n\n');
}
