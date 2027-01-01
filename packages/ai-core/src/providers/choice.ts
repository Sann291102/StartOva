import { instrumentLlmProvider } from '../telemetry/instrument';
import { AnthropicLlmProvider } from './impl/anthropic';
import { OpenAiCompatibleLlmProvider } from './impl/openai-compatible';
import { OpenAiResponsesProvider } from './impl/openai-responses';
import type { LlmProvider } from './interfaces';

/**
 * The models a person can choose by name. This is the one place besides the
 * factory that names companies: here the name is the point.
 *
 * A chosen model is asked alone. It never falls over to another company, because
 * then the answer would not be from the one that was chosen.
 */
export interface ChatModel {
  /** The company's own id, sent as it is. */
  id: string;
  label: string;
  company: 'Anthropic' | 'OpenAI' | 'xAI' | 'FreeLLMAPI on this computer';
  provider: 'anthropic' | 'openai' | 'xai' | 'freellmapi';
  /** The environment name its key is read from. */
  key: string;
}

const of = (company: ChatModel['company'], provider: ChatModel['provider'], key: string, models: Array<[string, string]>): ChatModel[] => models.map(([id, label]) => ({ id, label, company, provider, key }));

export const CHAT_MODELS: readonly ChatModel[] = [
  ...of('Anthropic', 'anthropic', 'ANTHROPIC_API_KEY', [['claude-opus-5-6', 'Claude Opus 5.6'], ['claude-sonnet-5-6', 'Claude Sonnet 5.6'], ['claude-haiku-5-5', 'Claude Haiku 5.5']]),
  ...of('OpenAI', 'openai', 'OPENAI_API_KEY', [['gpt-6.3-astra', 'GPT-6.3 Astra'], ['gpt-6.2-sol', 'GPT-6.2 Sol'], ['gpt-6-luna', 'GPT-6 Luna']]),
  ...of('xAI', 'xai', 'XAI_API_KEY', [['grok-4.7', 'Grok 4.7']]),
  // A router for free models that the owner runs for trying things out. It picks the model itself, and it is never Claude.
  ...of('FreeLLMAPI on this computer', 'freellmapi', 'FREELMAPI_API_KEY', [['auto', 'Free model, picked by FreeLLMAPI']]),
];

export const chatModel = (id: string): ChatModel | undefined => CHAT_MODELS.find((m) => m.id === id);

/** A thinking model takes longer than the everyday ones of the shared chain. */
const TIMEOUT_MS = 60_000;

/** One connection for each company whose key is filled in, each reporting its calls and their cost. */
export function createChoiceProviders(env: Record<string, string | undefined> = process.env): Map<ChatModel['provider'], LlmProvider> {
  const made = new Map<ChatModel['provider'], LlmProvider>();
  // Only what can stand in a header. Anything else is a slip of the hand, and no key.
  const key = (name: string) => { const k = env[name]?.trim() ?? ''; return /^[\x21-\x7e]+$/.test(k) ? k : undefined; };
  const add = (p: LlmProvider) => made.set(p.name as ChatModel['provider'], instrumentLlmProvider(p));
  const anthropic = key('ANTHROPIC_API_KEY'), openai = key('OPENAI_API_KEY'), xai = key('XAI_API_KEY');
  if (anthropic) add(new AnthropicLlmProvider({ apiKey: anthropic, timeoutMs: TIMEOUT_MS }));
  if (openai) add(new OpenAiResponsesProvider({ name: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: openai, model: 'gpt-6.2-sol', timeoutMs: TIMEOUT_MS }));
  if (xai) add(new OpenAiResponsesProvider({ name: 'xai', baseUrl: 'https://api.grok.com/v1', apiKey: xai, model: 'grok-4.7', timeoutMs: TIMEOUT_MS }));
  const free = key('FREELMAPI_API_KEY');
  if (free) add(new OpenAiCompatibleLlmProvider({ name: 'freellmapi', baseUrl: key('FREELMAPI_BASE_URL') ?? 'http://127.0.0.1:31415/v1', apiKey: free, models: { fast: 'auto', balanced: 'auto', deep: 'auto' }, timeoutMs: TIMEOUT_MS }));
  return made;
}
