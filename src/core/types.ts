export interface ToolCall {
  id: string;
  type: 'function';
  function: { name: string; arguments: string };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant' | 'tool';
  content: string | null;
  images?: string[];
  tool_calls?: ToolCall[];
  tool_call_id?: string;
}

export class AbortError extends Error {
  constructor() {
    super('Stopped');
    this.name = 'AbortError';
  }
}

export class ContextLengthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ContextLengthError';
  }
}
