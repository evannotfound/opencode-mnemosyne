import { describe, expect, it } from "vitest";
import { createMcpGateway } from "./memory.js";

const command = process.env.MNEMOSYNE_TEST_COMMAND;

(command ? describe : describe.skip)("Mnemosyne MCP integration", () => {
  it("stores, recalls, and forgets a shared memory", async () => {
    const gateway = createMcpGateway({ command: command!, timeoutMs: 30_000 });
    const marker = `opencode-mnemosyne-smoke-${Date.now()}`;
    try {
      const stored = await gateway.remember({
        content: marker,
        kind: "meta",
        importance: 0.5,
        veracity: "tool",
        metadata: { scope: "project", project_id: "integration-test" },
      });
      const memoryId = String(stored.memory_id);
      expect(memoryId).toMatch(/^sf_/);

      const recalled = await gateway.recall(marker, 5);
      expect(recalled.some((memory) => memory.id === memoryId)).toBe(true);

      const forgotten = await gateway.forget(memoryId);
      expect(forgotten.status).toBe("deleted");
    } finally {
      await gateway.close();
    }
  }, 60_000);
});
