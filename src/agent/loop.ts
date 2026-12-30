import OpenAI from 'openai';
import { openAITools, executeToolCall } from './tools.js';

const client = new OpenAI({
    baseURL: 'http://localhost:1234/v1',
    apiKey: 'local-key',
});

// Tools that require explicit [Y/n] approval before running
const DANGEROUS_TOOLS = new Set(['write_file', 'run_command']);

export interface PermissionRequest {
    toolName: string;
    args: string;
}

let resolvePermission: ((allowed: boolean) => void) | null = null;

// 1. Agent loop calls this and pauses until the Promise resolves
export function askUserPermission(): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
        resolvePermission = resolve;
    });
}

// 2. Ink's useInput hook calls this when the user presses 'y' or 'n'
export function handleUserKey(key: string) {
    if (resolvePermission) {
        resolvePermission(key.toLowerCase() === 'y');
        resolvePermission = null;
    }
}

export async function runAgentLoop(
    prompt: string,
    onStreamText: (chunk: string) => void,
    onRequestPermission: (req: PermissionRequest | null) => void
) {
    const messages: OpenAI.ChatCompletionMessageParam[] = [
        { role: 'user', content: prompt },
    ];

    while (true) {
        const stream = await client.chat.completions.create({
            model: 'local-model',
            messages,
            stream: true,
            tools: openAITools,
        });

        let assistantText = '';
        const toolCallsMap = new Map<number, { id: string; name: string; args: string }>();

        for await (const chunk of stream) {
            const delta = chunk.choices[0]?.delta;
            if (!delta) continue;

            if (delta.content) {
                assistantText += delta.content;
                onStreamText(delta.content);
            }

            if (delta.tool_calls) {
                for (const tc of delta.tool_calls) {
                    const existing = toolCallsMap.get(tc.index) ?? {
                        id: tc.id ?? '',
                        name: tc.function?.name ?? '',
                        args: '',
                    };
                    if (tc.id) existing.id = tc.id;
                    if (tc.function?.name) existing.name += tc.function.name;
                    if (tc.function?.arguments) existing.args += tc.function.arguments;
                    toolCallsMap.set(tc.index, existing);
                }
            }
        }

        const toolCalls = Array.from(toolCallsMap.values());
        messages.push({
            role: 'assistant',
            content: assistantText || null,
            ...(toolCalls.length > 0 && {
                tool_calls: toolCalls.map((tc) => ({
                    id: tc.id,
                    type: 'function',
                    function: { name: tc.name, arguments: tc.args },
                })),
            }),
        });

        if (toolCalls.length === 0) break;

        for (const tc of toolCalls) {
            let result: string;

            console.log(`Tool call detected: ${tc.name}(${tc.args})`);

            if (DANGEROUS_TOOLS.has(tc.name)) {
                // Notify Ink UI to render the [Y/n] prompt, then pause the loop
                onRequestPermission({ toolName: tc.name, args: tc.args });
                const allowed = await askUserPermission();
                onRequestPermission(null); // Hide the prompt once answered

                if (!allowed) {
                    result = `User denied permission to run ${tc.name}.`;
                } else {
                    result = await executeToolCall(tc.name, tc.args);
                }
            } else {
                result = await executeToolCall(tc.name, tc.args);
            }

            messages.push({
                role: 'tool',
                tool_call_id: tc.id,
                content: result,
            });
        }
    }
}
