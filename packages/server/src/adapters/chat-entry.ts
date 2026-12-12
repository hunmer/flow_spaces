import type { LangChainChatOptions, LangChainChatResult } from './langchain-chat.js';

export type LangChainChatProvider = 'openai' | 'anthropic';

/** Chat agent provider ids accepted by mapLangChainChatProvider. */
const OPENAI_COMPATIBLE_PROVIDERS = new Set<string>([
  'openai-chat-completions',
  'openai-responses',
  'openai-chat-completions-to-anthropic-messages',
  'openai-responses-to-anthropic-messages',
]);

/**
 * Map a chat agent provider id onto the module provider ('openai' | 'anthropic').
 * Missing/empty falls back to the chat service default 'openai-chat-completions'.
 * Returns null for unsupported providers (gemini-generate-content, unknown ids).
 */
export function mapLangChainChatProvider(provider?: string): LangChainChatProvider | null {
  const normalized = provider?.trim() || 'openai-chat-completions';
  if (normalized === 'anthropic-messages') return 'anthropic';
  if (OPENAI_COMPATIBLE_PROVIDERS.has(normalized)) return 'openai';
  return null;
}

// HTTP 和 WebSocket 共用轻量入口，注册路由时无需解析 LangChain。
export async function langchainChat(options: LangChainChatOptions): Promise<LangChainChatResult> {
  const chat = await import('./langchain-chat.js');
  options.abortSignal?.throwIfAborted();
  return chat.langchainChat(options);
}
