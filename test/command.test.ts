import { describe, expect, it } from "vitest";
import { handleCommand } from "../src/command";

// Unit tests of the command handler, independent of any transport.
describe("handleCommand", () => {
	it("/word returns the fixed word for the event", () => {
		expect(handleCommand({ eventId: "demo-001", command: "/word" })).toEqual({
			kind: "ok",
			reply: { event_id: "demo-001", word: "θάλασσα", translation: "море" },
		});
	});

	it("is deterministic: same event, same result", () => {
		const event = { eventId: "e-1", command: "/word" };
		expect(handleCommand(event)).toEqual(handleCommand(event));
	});

	it.each(["", "/WORD", "/word ", "word", "/start"])("rejects unknown command %j", (command) => {
		expect(handleCommand({ eventId: "e-1", command })).toEqual({ kind: "unknown_command" });
	});
});
