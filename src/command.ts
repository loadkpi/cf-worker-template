// Command handler: pure, transport-agnostic.
// A real messenger adapter (Telegram etc.) would build a CommandEvent from its own
// payload and call handleCommand(); authorization lives in the transport layer.

export interface CommandEvent {
	/** Unique id of the incoming event (1..128 chars, validated by the transport). */
	readonly eventId: string;
	/** Raw command text, e.g. "/word". */
	readonly command: string;
}

export interface WordReply {
	readonly event_id: string;
	readonly word: string;
	readonly translation: string;
}

export type CommandResult =
	| { readonly kind: "ok"; readonly reply: WordReply }
	| { readonly kind: "unknown_command" };

// Fixed vocabulary. The choice below is deterministic (no randomness, no clock),
// so the same event always yields the same reply.
const WORDS = [{ word: "θάλασσα", translation: "море" }] as const;

export function handleCommand(event: CommandEvent): CommandResult {
	if (event.command !== "/word") {
		return { kind: "unknown_command" };
	}
	const entry = WORDS[0];
	return {
		kind: "ok",
		reply: { event_id: event.eventId, word: entry.word, translation: entry.translation },
	};
}
