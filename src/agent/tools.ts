import { z } from 'zod';
import fs from 'node:fs/promises';
import path from 'node:path';
import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import type OpenAI from 'openai';

const execAsync = promisify(exec);

export interface ToolDefinition<T extends z.ZodType = z.ZodType> {
    name: string;
    description: string;
    schema: T;
    execute: (args: z.infer<T>) => Promise<string>;
}

// Helper for end-to-end type inference
function defineTool<T extends z.ZodType>(tool: ToolDefinition<T>): ToolDefinition<T> {
    return tool;
}

// Helper to prevent directory traversal outside the current workspace
function resolveSafePath(targetPath: string): string {
    const resolved = path.resolve(process.cwd(), targetPath);
    if (!resolved.startsWith(process.cwd())) {
        throw new Error('Access denied: Path is outside the current working directory.');
    }
    return resolved;
}

const toolsList: ToolDefinition[] = [
    defineTool({
        name: 'read_file',
        description: 'Read the UTF-8 text contents of a local file.',
        schema: z.object({
            path: z.string().describe('Relative path to the file'),
        }),
        execute: async ({ path: filePath }) => {
            const safePath = resolveSafePath(filePath);
            return await fs.readFile(safePath, 'utf-8');
        },
    }),

    defineTool({
        name: 'write_file',
        description: 'Create or overwrite a file with new content.',
        schema: z.object({
            path: z.string().describe('Relative path to the file'),
            content: z.string().describe('Full text content to write'),
        }),
        execute: async ({ path: filePath, content }) => {
            const safePath = resolveSafePath(filePath);
            await fs.mkdir(path.dirname(safePath), { recursive: true });
            await fs.writeFile(safePath, content, 'utf-8');
            return `Successfully wrote ${content.length} characters to ${filePath}`;
        },
    }),

    defineTool({
        name: 'list_files',
        description: 'List files and directories inside a folder.',
        schema: z.object({
            dir: z.string().default('.').describe('Directory path (defaults to current folder)'),
        }),
        execute: async ({ dir }) => {
            const safePath = resolveSafePath(dir);
            const entries = await fs.readdir(safePath, { withFileTypes: true });
            return entries
                .map((e) => `${e.isDirectory() ? '[DIR] ' : '[FILE]'} ${e.name}`)
                .join('\n');
        },
    }),

    defineTool({
        name: 'run_command',
        description: 'Execute a shell command in the current project directory.',
        schema: z.object({
            command: z.string().describe('Shell command to run (e.g., "bun test")'),
        }),
        execute: async ({ command }) => {
            const { stdout, stderr } = await execAsync(command, { cwd: process.cwd() });
            return [stdout, stderr].filter(Boolean).join('\n') || 'Command completed with no output.';
        },
    }),
];

// Fast O(1) lookup map by tool name
export const toolRegistry = new Map<string, ToolDefinition>(
    toolsList.map((tool) => [tool.name, tool])
);

// Export formatted schemas for the OpenAI-compatible API
export const openAITools: OpenAI.ChatCompletionTool[] = toolsList.map((tool) => ({
    type: 'function',
    function: {
        name: tool.name,
        description: tool.description,
        parameters: z.toJSONSchema(tool.schema) as Record<string, unknown>,
    },
}));

// Unified dispatcher with automatic validation and error recovery
export async function executeToolCall(name: string, rawArgs: string): Promise<string> {
    const tool = toolRegistry.get(name);
    if (!tool) {
        return `Error: Unknown tool "${name}".`;
    }

    try {
        const parsedJson = JSON.parse(rawArgs);
        const validatedArgs = tool.schema.parse(parsedJson);
        return await tool.execute(validatedArgs);
    } catch (err) {
        // Returning errors as strings lets the LLM self-correct on its next turn
        return `Error executing ${name}: ${(err as Error).message}`;
    }
}
