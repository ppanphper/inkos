export type Message = { role: 'system' | 'user'; content: string };
export type ModelCaller = {
  ref: string;
  call(messages: Message[], opts: { maxTokens: number; temperature: number; signal?: AbortSignal }): Promise<{ text: string; usage?: unknown; truncated?: boolean }>;
};
export type Language = 'zh' | 'en';
export type Chapter = { id: string; title: string; heading: string; content: string; chars: number; han: number };
export type Block = { id: string; range: string; chapters: Chapter[] };
export type Failure = 'call_error' | 'truncated' | 'json_unrecoverable' | 'partial_schema' | 'emotion_curve' | 'word_share' | 'language' | 'coverage' | 'out_of_range';
export type Expectations = Record<'planted' | 'paid' | 'instant' | 'midterm' | 'book', string[]>;
export type Entry = {
  chapter_id: string; title: string; zhanggang: string; understanding_only: true;
  scenes: { seq: number | string; story_event: string; word_share: number; value_shift: {from: string; to: string}; polarity: string; turning_point: string; function_tag: string; on_stage: string[]; pov: string }[];
  emotion_curve: { heroine: number[]; reader: number[] };
  five_commandments: { ii: string; pc: string; crisis: string; climax: string; resolution: string; watery: boolean };
  expectation_ledger: Expectations; function_sequence: string[];
};
export type Rows = { chapter_ledger: Entry[]; qa_selfcheck: {chapter_id: string; questions: string[]}[] };
export type Meta = { block_id: string; mode: 'fallback' | 'ensemble'; base: string; contributors: {ref: string; chapters: string[]}[]; selected_at: string };
export type Selected = Rows & { block_id: string; chapter_range: string; meta: Meta };
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}
