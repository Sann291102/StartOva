/**
 * Read a Server-Sent Events body as `{ event, data }` frames.
 *
 * Shared by the Anthropic, OpenAI-compatible and Responses stream adapters so
 * a split TCP chunk is handled in one place. Incomplete trailing bytes stay
 * in the decoder until the next read.
 */
export async function* readSseFrames(
  body: ReadableStream<Uint8Array> | null,
): AsyncGenerator<{ event: string; data: string }> {
  if (!body) return;
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      const parts = buffer.split('\n\n');
      buffer = parts.pop() ?? '';
      for (const block of parts) {
        const frame = parseSseBlock(block);
        if (frame) yield frame;
      }
    }
    buffer += decoder.decode();
    const last = parseSseBlock(buffer);
    if (last) yield last;
  } finally {
    reader.releaseLock();
  }
}

function parseSseBlock(block: string): { event: string; data: string } | null {
  if (!block.trim()) return null;
  let event = 'message';
  const data: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
  }
  if (data.length === 0) return null;
  return { event, data: data.join('\n') };
}

/** Collect a provider stream into the same shape `complete` returns. */
export async function collectStream(
  stream: AsyncIterable<import('./types').LlmStreamEvent>,
): Promise<import('./types').CompletionResponse> {
  let done: import('./types').CompletionResponse | null = null;
  let text = '';
  for await (const event of stream) {
    if (event.type === 'delta') text += event.text;
    else done = event.response;
  }
  if (done) return done;
  return {
    text,
    toolCalls: [],
    stopReason: 'end',
    usage: { inputTokens: 0, outputTokens: 0 },
    servedBy: { provider: 'unknown', model: 'unknown' },
  };
}
