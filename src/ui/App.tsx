import React, { useState } from "react";
import { Box, Text, useInput, useApp } from "ink";
import TextInput from "ink-text-input";
import {
    handleUserKey,
    runAgentLoop,
    type PermissionRequest,
} from "../agent/loop.js";

export function App({ initialPrompt }: { initialPrompt?: string }) {
    const { exit } = useApp();
    const [input, setInput] = useState("");
    const [messages, setMessages] = useState<
        Array<{ role: string; text: string }>
    >([]);
    const [isThinking, setIsThinking] = useState(false);

    const [pendingPermission, setPendingPermission] =
        useState<PermissionRequest | null>(null);

    useInput((input, key) => {
        if (key.ctrl && input.toLowerCase() === "c") exit();

        if (
            pendingPermission &&
            (input.toLowerCase() === "y" || input.toLowerCase() === "n")
        ) {
            handleUserKey(input);
        }
    });

    const handleSubmit = async (value: string) => {
        if (!value.trim() || isThinking) return;
        setInput("");
        setMessages((prev) => [...prev, { role: "user", text: value }]);
        setIsThinking(true);

        // This is the `onChunk` (onStreamText) callback:
        const onChunk = (chunk: string) => {
            setMessages((prev) => {
                const last = prev[prev.length - 1];
                // If the assistant already started replying, append the new token
                if (last?.role === "assistant") {
                    return [
                        ...prev.slice(0, -1),
                        { role: "assistant", text: last.text + chunk },
                    ];
                }
                // Otherwise, start a new assistant message bubble
                return [...prev, { role: "assistant", text: chunk }];
            });
        };

        await runAgentLoop(value, onChunk, setPendingPermission);

        setIsThinking(false);
    };

    return (
        <Box flexDirection="column" padding={1}>
            {messages.map((m, i) => (
                <Box key={i} marginBottom={1}>
                    <Text color={m.role === "user" ? "cyan" : "green"} bold>
                        {m.role === "user" ? "> " : "✦ "}
                    </Text>
                    <Text>{m.text}</Text>
                </Box>
            ))}
            <Box borderStyle="round" borderColor="gray" paddingX={1}>
                <Text color="yellow">{isThinking ? "Thinking... " : "> "}</Text>
                {!isThinking && (
                    <TextInput
                        value={input}
                        onChange={setInput}
                        onSubmit={handleSubmit}
                    />
                )}
            </Box>
            {pendingPermission && (
                <Box
                    borderStyle="round"
                    borderColor="yellow"
                    paddingX={1}
                    marginBottom={1}
                >
                    <Text color="yellow">
                        Allow <Text bold>{pendingPermission.toolName}</Text>{" "}
                        with {pendingPermission.args}? [Y/n]
                    </Text>
                </Box>
            )}
        </Box>
    );
}
