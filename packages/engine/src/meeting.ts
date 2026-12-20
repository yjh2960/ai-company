import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { assignLabels, scrubNames } from './anonymize.ts';
import { renderDecision } from './decision.ts';
import { EventLog, type MeetingEvent } from './eventlog.ts';
import { parseJsonObject } from './json.ts';
import type { Board, Statement, StatementRecord, Verdict } from './model.ts';
import { AbortError } from './process.ts';
import {
  boardPrompt,
  JSON_RETRY,
  ownerQaBlock,
  ownerQuestionPrompt,
  proposalPrompt,
  rebuttalPrompt,
  renderStatement,
  verdictPrompt,
  type Agenda,
} from './prompts.ts';
import { loadRoleSystem } from './roles.ts';
import type { Participant } from './types.ts';

/** 대표가 회의 도중에 할 수 있는 개입 */
export type OwnerAction =
  | { type: 'instruct'; text: string }
  | { type: 'ask'; to: string; text: string }
  | { type: 'add_round' }
  | { type: 'conclude' }
  | { type: 'pause' }
  | { type: 'resume' };

/** 회의 밖(앱)에서 진행 중인 회의에 개입하는 손잡이. runMeeting이 회의 동안 연결한다. */
export class MeetingControl {
  handler?: (a: OwnerAction) => Promise<void>;
  async act(a: OwnerAction): Promise<void> {
    if (!this.handler) throw new Error('진행 중인 회의가 없습니다');
    await this.handler(a);
  }
}

export interface MeetingConfig {
  agenda: Agenda;
  chair: Participant;
  debaters: Participant[];
  maxRounds: number;
  /** 의장이 합의로 판단해도 이 라운드까지는 반박을 이어간다 (기본 1) */
  minRounds?: number;
  /** 회의 전체 AI 호출 수 상한 (재시도 포함) */
  maxCalls?: number;
  rolesDir: string;
  outDir: string;
  random?: () => number;
  now?: () => Date;
  signal?: AbortSignal;
  onEvent?: (e: MeetingEvent) => void;
  /** 대표 개입 (지시·질문·라운드 추가·지금 결론·일시정지) */
  control?: MeetingControl;
}

export interface MeetingResult {
  outDir: string;
  decisionFile: string;
  verdict: Verdict;
  board: Board;
  rounds: number;
  calls: number;
  earlyStop: boolean;
  labels: Map<string, string>;
}

export class BudgetError extends Error {
  constructor(limit: number) {
    super(`회의 예산(호출 ${limit}회)을 다 썼습니다`);
    this.name = 'BudgetError';
  }
}

const describe = (p: Participant) => ({ id: p.id, name: p.name, kind: p.adapter.kind, model: p.adapter.model });

/**
 * 회의 한 번을 진행한다.
 * 1라운드 독립 답변 → (의장 상태판 → 반박) 반복 → 의장 판정 → 결정 문서.
 * 의장은 발언자를 모른다: 안은 무작위 A/B/C/D로 바뀌고 회사·모델 이름은 지워진다.
 */
export async function runMeeting(cfg: MeetingConfig): Promise<MeetingResult> {
  const { agenda, chair, debaters } = cfg;
  if (debaters.length < 2) throw new Error('토론자는 2명 이상이어야 합니다');
  if (new Set(debaters.map((d) => d.id)).size !== debaters.length) throw new Error('토론자 id가 겹칩니다');
  if (debaters.some((d) => d.id === chair.id)) throw new Error('의장은 토론자를 겸할 수 없습니다');
  if (cfg.maxRounds < 1) throw new Error('라운드는 1 이상이어야 합니다');
  // 대표가 회의 중에 라운드를 늘릴 수 있어 고정값이 아니다
  let maxRounds = cfg.maxRounds;
  let minRounds = Math.min(cfg.minRounds ?? 1, cfg.maxRounds);
  const minCalls = debaters.length + 2;
  if (cfg.maxCalls !== undefined && cfg.maxCalls < minCalls) throw new Error(`호출 예산이 너무 작습니다 (최소 ${minCalls})`);

  const now = cfg.now ?? (() => new Date());
  const log = new EventLog(join(cfg.outDir, 'events.jsonl'), cfg.onEvent, now);
  const labels = assignLabels(debaters.map((d) => d.id), cfg.random);
  const labelOf = (p: Participant) => labels.get(p.id)!;

  let calls = 0;
  const remainingCalls = () => (cfg.maxCalls === undefined ? Infinity : cfg.maxCalls - calls);

  // ── 대표 개입 상태
  let phase: 'rounds' | 'verdict' | 'done' = 'rounds';
  let currentRound = 0;
  let concludeRequested = false;
  let paused = false;
  let wake: (() => void)[] = [];
  const notes: string[] = [];
  const qa = new Map<string, { question: string; answer: string }[]>();
  const pendingAnswers = new Set<Promise<void>>();
  /** 지시가 붙은 안건: 지시를 보낸 뒤에 만드는 모든 요청에 들어간다 */
  const liveAgenda = (): Agenda => (notes.length ? { ...agenda, ownerNotes: [...notes] } : agenda);
  /** 일시정지 중이면 새 호출을 시작하지 않고 기다린다 (이미 진행 중인 호출은 끝까지 받는다) */
  const gate = async () => {
    while (paused && !cfg.signal?.aborted) {
      await new Promise<void>((r) => {
        wake.push(r);
        cfg.signal?.addEventListener('abort', () => r(), { once: true });
      });
    }
    if (cfg.signal?.aborted) throw new AbortError();
  };

  // 회의를 시작하자마자 손잡이를 건다: 준비(직무 설명서 읽기·시작 기록)가 끝날 때까지 개입은 기다린다
  let handle: ((a: OwnerAction) => Promise<void>) | undefined;
  let markReady!: () => void;
  const ready = new Promise<void>((r) => (markReady = r));
  if (cfg.control) {
    cfg.control.handler = async (a) => {
      await ready;
      if (!handle || phase === 'done') throw new Error('회의가 이미 끝났습니다');
      return handle(a);
    };
  }

  await mkdir(cfg.outDir, { recursive: true });

  const ask = async (p: Participant, system: string, prompt: string, purpose: string): Promise<string> => {
    await gate();
    if (remainingCalls() <= 0) throw new BudgetError(cfg.maxCalls!);
    calls++;
    const started = Date.now();
    let res;
    try {
      res = await p.adapter.ask({ system, prompt, signal: cfg.signal });
    } catch (e) {
      // 실패한 호출도 예산에서 빠지므로 기록에 남긴다 (화면의 호출 수가 실제와 맞도록)
      await log.emit('agent.call', { participantId: p.id, purpose, ms: Date.now() - started, usage: null, ok: false, error: String(e) });
      throw e;
    }
    await log.emit('agent.call', { participantId: p.id, purpose, ms: Date.now() - started, usage: res.usage ?? null, ok: true });
    if (res.deniedReads?.length) await log.emit('agent.denied_read', { participantId: p.id, purpose, files: res.deniedReads });
    return res.text;
  };

  const askJson = async <T>(
    p: Participant,
    system: string,
    prompt: string,
    purpose: string,
  ): Promise<{ data: T | null; raw: string }> => {
    let raw = await ask(p, system, prompt, purpose);
    try {
      return { data: parseJsonObject(raw) as T, raw };
    } catch (e) {
      await log.emit('agent.bad_json', { participantId: p.id, purpose, error: String(e), raw });
    }
    if (remainingCalls() <= 0) return { data: null, raw };
    raw = await ask(p, system, prompt + JSON_RETRY, `${purpose}:retry`);
    try {
      return { data: parseJsonObject(raw) as T, raw };
    } catch (e) {
      await log.emit('agent.bad_json', { participantId: p.id, purpose: `${purpose}:retry`, error: String(e), raw });
      return { data: null, raw };
    }
  };

  try {
    const debaterSystem = await loadRoleSystem(cfg.rolesDir, 'debater');
    const chairSystem = await loadRoleSystem(cfg.rolesDir, 'chair');

    await log.emit('meeting.started', {
      agenda,
      maxRounds: cfg.maxRounds,
      minRounds,
      maxCalls: cfg.maxCalls ?? null,
      chair: describe(chair),
      debaters: debaters.map(describe),
      labels: Object.fromEntries(labels),
    });

    let board: Board | null = null;
    const last = new Map<string, StatementRecord>();
    let rounds = 0;
    let earlyStop = false;

    {
      handle = async (a) => {
        const roundsOnly = () => {
          if (phase !== 'rounds') throw new Error('의장이 이미 판정 중입니다');
        };
        switch (a.type) {
          case 'instruct': {
            roundsOnly();
            const text = a.text.trim();
            if (!text) throw new Error('지시 내용이 비어 있습니다');
            notes.push(text);
            await log.emit('owner.instruction', { text, round: currentRound });
            return;
          }
          case 'ask': {
            roundsOnly();
            const d = debaters.find((x) => x.id === a.to);
            const question = a.text.trim();
            if (!d) throw new Error('질문할 토론자를 찾지 못했습니다');
            if (!question) throw new Error('질문 내용이 비어 있습니다');
            // 질문 뒤에도 한 라운드(토론자 전원 + 상태판)와 판정을 할 호출은 남겨 둔다
            if (remainingCalls() < debaters.length + 3) throw new Error('회의 예산이 부족해 질문할 수 없습니다');
            await log.emit('owner.question', { to: d.id, text: question, round: currentRound });
            const job = (async () => {
              try {
                const raw = await ask(d, debaterSystem, ownerQuestionPrompt(liveAgenda(), labelOf(d), question, last.get(d.id)), 'owner_question');
                let answer = raw.trim();
                try {
                  const j = parseJsonObject(raw) as { answer?: unknown };
                  if (typeof j.answer === 'string' && j.answer.trim()) answer = j.answer.trim();
                } catch {
                  // 형식이 어긋나도 원문을 답으로 쓴다 (재시도로 예산을 쓰지 않는다)
                }
                qa.set(d.id, [...(qa.get(d.id) ?? []), { question, answer }]);
                await log.emit('owner.answer', { from: d.id, question, text: answer });
              } catch (e) {
                await log.emit('owner.answer_failed', { from: d.id, question, error: String(e) });
              }
            })();
            pendingAnswers.add(job);
            void job.finally(() => pendingAnswers.delete(job));
            return;
          }
          case 'add_round':
            roundsOnly();
            maxRounds++;
            // 누르면 적어도 한 라운드는 더 한다 (의장이 합의라고 해도)
            minRounds = Math.max(minRounds, Math.min(currentRound + 1, maxRounds));
            concludeRequested = false;
            await log.emit('owner.round_added', { maxRounds, minRounds });
            return;
          case 'conclude':
            roundsOnly();
            concludeRequested = true;
            await log.emit('owner.conclude', { round: currentRound });
            return;
          case 'pause':
            if (paused) return;
            paused = true;
            await log.emit('owner.paused', { round: currentRound });
            return;
          case 'resume':
            if (!paused) return;
            paused = false;
            for (const w of wake.splice(0)) w();
            await log.emit('owner.resumed', { round: currentRound });
            return;
        }
      };
      markReady();
    }

    for (let round = 1; round <= maxRounds; round++) {
      if (round > 1 && concludeRequested) break;
      // 이번 라운드(토론자 전원 + 상태판)와 판정 1회를 할 호출이 남아 있어야 시작한다
      if (round > 1 && remainingCalls() < debaters.length + 2) {
        await log.emit('meeting.budget_stop', { round, remainingCalls: remainingCalls() });
        break;
      }
      await gate();
      currentRound = round;
      await log.emit('round.started', { round });

      const records = await Promise.all(
        debaters.map(async (d): Promise<StatementRecord> => {
          const label = labelOf(d);
          const prompt =
            round === 1
              ? proposalPrompt(liveAgenda(), label)
              : rebuttalPrompt(liveAgenda(), round, label, last.get(d.id)!, board!) + ownerQaBlock(qa.get(d.id));
          try {
            const { data, raw } = await askJson<Statement>(d, debaterSystem, prompt, `round${round}`);
            const rec = { round, participantId: d.id, label, data, raw };
            await log.emit('statement', { ...rec });
            return rec;
          } catch (e) {
            if (e instanceof AbortError || e instanceof BudgetError) throw e;
            await log.emit('agent.failed', { participantId: d.id, round, error: String(e) });
            const prev = last.get(d.id);
            return { round, participantId: d.id, label, data: prev?.data ?? null, raw: `(이번 라운드 발언 실패: ${String(e)})` };
          }
        }),
      );
      if (records.every((r) => r.raw.startsWith('(이번 라운드 발언 실패'))) throw new Error('모든 토론자가 발언에 실패했습니다');
      for (const r of records) last.set(r.participantId, r);
      rounds = round;

      const anonymous = records.map((r) => ({ label: r.label, text: scrubNames(renderStatement(r)) }));
      const prompt = boardPrompt(liveAgenda(), round, maxRounds, anonymous, board);
      const res = await askJson<Board>(chair, chairSystem, prompt, `board${round}`);
      const updated: Board = res.data ?? { ...(board ?? {}), round, consensus: false };
      board = updated;
      await log.emit('board', { round, board, raw: res.raw });

      if (concludeRequested) {
        // 대표가 "지금 결론"을 눌렀다: 이번 라운드까지 듣고 판정으로 간다
        if (round < maxRounds) earlyStop = true;
        break;
      }
      if (updated.consensus === true && round < minRounds) {
        await log.emit('meeting.consensus_deferred', { round, minRounds });
      } else if (updated.consensus === true) {
        if (round < maxRounds) {
          earlyStop = true;
          await log.emit('meeting.consensus', { round });
        }
        break;
      }
    }

    phase = 'verdict';
    const finalBoard = board ?? {};
    const finals = [...last.values()].map((r) => ({ label: r.label, text: scrubNames(renderStatement(r)) }));
    const v = await askJson<Verdict>(chair, chairSystem, verdictPrompt(liveAgenda(), finalBoard, finals), 'verdict');
    const verdict: Verdict = v.data ?? { adopted: '없음', conclusion: `(의장 판정이 형식에 맞지 않음 — 원문)\n\n${v.raw}` };
    await log.emit('verdict', { verdict, raw: v.raw });

    const decisionFile = join(cfg.outDir, 'decision.md');
    await writeFile(
      decisionFile,
      renderDecision({
        agenda: liveAgenda(),
        verdict,
        board: finalBoard,
        date: now(),
        chair: chair.name,
        authors: debaters.map((d) => ({ label: labelOf(d), name: d.name })).sort((a, b) => a.label.localeCompare(b.label)),
        rounds,
        maxRounds,
        calls,
        earlyStop,
        ownerConcluded: concludeRequested,
      }),
      'utf8',
    );
    // 대표 질문의 답이 아직 오는 중이면 기록이 끝나기 전에 받는다
    await Promise.allSettled([...pendingAnswers]);
    phase = 'done';
    await log.emit('meeting.ended', { rounds, calls, earlyStop, decisionFile });

    return { outDir: cfg.outDir, decisionFile, verdict, board: finalBoard, rounds, calls, earlyStop, labels };
  } catch (e) {
    phase = 'done';
    await log.emit(e instanceof AbortError ? 'meeting.aborted' : 'meeting.failed', { error: String(e), calls });
    throw e;
  } finally {
    phase = 'done';
    markReady();
    if (cfg.control) cfg.control.handler = undefined;
    for (const w of wake.splice(0)) w();
  }
}
