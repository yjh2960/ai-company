const ENGLISH_NAMES =
  /\b(claude|anthropic|codex|openai|chatgpt|gpt[-\w.]*|gemini|google|deepmind|bard|sonnet|opus|haiku|fable|antigravity|agy|llama|mistral)\b/gi;
const KOREAN_NAMES = /(클로드|앤트로픽|코덱스|오픈에이아이|챗지피티|지피티|제미나이|제미니|구글|소넷|오퍼스)/g;

export const SCRUBBED = '[이름 삭제]';

/** 의장에게 넘기기 전에 발언에서 회사·모델 이름을 지운다. */
export function scrubNames(text: string): string {
  return text.replace(ENGLISH_NAMES, SCRUBBED).replace(KOREAN_NAMES, SCRUBBED);
}

const LETTERS = 'ABCD';

/** 참석자마다 무작위로 A/B/C/D안 이름을 붙인다. */
export function assignLabels(ids: string[], random: () => number = Math.random): Map<string, string> {
  if (ids.length > LETTERS.length) throw new Error(`토론자는 최대 ${LETTERS.length}명까지`);
  const shuffled = [...ids];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
  }
  return new Map(shuffled.map((id, i) => [id, LETTERS[i]!]));
}
