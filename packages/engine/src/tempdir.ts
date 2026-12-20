import { rm } from 'node:fs/promises';

/**
 * 임시 폴더를 지운다. 정리 실패가 AI 응답을 망치면 안 되므로 실패해도 예외를 던지지 않는다.
 * Windows에서는 막 끝난 프로세스(또는 그 자식)가 폴더를 잠시 잡고 있어 EBUSY가 날 수 있어 몇 번 다시 시도한다.
 */
export async function removeTempDir(dir: string): Promise<void> {
  try {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    // 남은 임시 폴더는 OS 임시 폴더 정리에 맡긴다
  }
}
