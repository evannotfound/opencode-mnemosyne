import { describe, expect, it, vi } from "vitest";
import { createMcpGateway, type McpConnectionFactory } from "./memory.js";

function result(payload: Record<string, unknown>) {
  return { content: [{ type: "text", text: JSON.stringify(payload) }] };
}

describe("Mnemosyne MCP lifecycle", () => {
  it("closes and recreates the connection after a timed-out request", async () => {
    const closeFirst = vi.fn().mockResolvedValue(undefined);
    const closeSecond = vi.fn().mockResolvedValue(undefined);
    const firstCall = vi.fn().mockImplementation(() => new Promise(() => undefined));
    const secondCall = vi.fn().mockResolvedValue(result({ provider: "mnemosyne_shared" }));
    let generation = 0;

    const factory: McpConnectionFactory = () => {
      generation += 1;
      const first = generation === 1;
      return {
        client: {
          connect: vi.fn().mockResolvedValue(undefined),
          callTool: first ? firstCall : secondCall,
          close: first ? closeFirst : closeSecond,
        },
        transport: { close: first ? closeFirst : closeSecond },
      };
    };

    const gateway = createMcpGateway({ command: "mnemosyne", timeoutMs: 20 }, factory);

    await expect(gateway.stats()).rejects.toThrow("timed out");
    expect(closeFirst).toHaveBeenCalled();
    await expect(gateway.stats()).resolves.toEqual({ provider: "mnemosyne_shared" });
    expect(generation).toBe(2);
    await gateway.close();
  });
});
