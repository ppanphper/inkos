import { isRecord } from './types.ts';

const notes = {
  request: '模型服务调用失败',
  setup: '无法初始化模型服务，请检查项目配置',
  core: '无法加载 InkOS core；先执行 pnpm --filter @actalk/inkos-core build',
  ref: '模型引用应为 <服务>/<模型>',
  config: '无法解析 inkos.json',
  service: '请在 InkOS 模型配置里把该服务添加为自定义服务',
  url: '自定义服务未配置 baseUrl',
  secrets: '无法读取服务密钥配置',
  key: '自定义服务缺少密钥',
} as const;
const knownNames = new Set([
  'Error','TypeError','RangeError','SyntaxError','AbortError','TimeoutError','APIError',
  'LLMProviderRequestError','LLMRequestTimeoutError','LLMStreamInactivityError',
  'PartialResponseError','ContextWindowExceededError',
]);

// The upstream message, cause and even an arbitrary error.name can echo the
// prompt or credentials. Only local vocabulary and a numeric status cross here.
export class ReportableCallError extends Error {
  readonly status?: number;
  readonly #summary: string;

  constructor(error: unknown, reason: keyof typeof notes = 'request') {
    super(notes[reason]);
    const fields = isRecord(error) ? error : {};
    this.name = typeof fields.name === 'string' && knownNames.has(fields.name) ? fields.name : 'Error';
    const status = fields.status ?? fields.statusCode ?? (isRecord(fields.response) ? fields.response.status : undefined);
    if (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599) this.status = status;
    this.#summary = `${this.name}${this.status === undefined ? '' : ` (HTTP ${this.status})`}: ${notes[reason]}`;
  }

  summary(): string { return this.#summary; }
}
