import { describe, expect, it, vi } from "vitest";
import { createMnemosynePlugin } from "./plugin.js";
import type { MnemosyneGateway } from "./memory.js";

function context() {
  return {
    directory: "/work/acme-api",
    worktree: "/work/acme-api",
    project: { id: "acme-api", name: "acme-api" },
    client: { app: { log: vi.fn().mockResolvedValue(undefined) } },
  } as never;
}

function output(text: string): {
  message: { id: string };
  parts: Array<{
    id: string;
    sessionID: string;
    messageID: string;
    type: "text";
    text: string;
    synthetic?: boolean;
  }>;
} {
  return {
    message: { id: "msg-1" },
    parts: [{ id: "part-1", sessionID: "ses-1", messageID: "msg-1", type: "text", text }],
  };
}

describe("OpenCode plugin", () => {
  it("automatically injects relevant shared memory into each prompt", async () => {
    const gateway: MnemosyneGateway = {
      recall: vi.fn().mockResolvedValue([
        { id: "1", content: "Surface preference: Use pnpm", metadata: { scope: "user" } },
      ]),
      remember: vi.fn(),
      forget: vi.fn(),
      stats: vi.fn(),
      close: vi.fn(),
    };
    const plugin = createMnemosynePlugin({ gateway, config: { autoRecall: true, maxMemories: 5 } });
    const hooks = await plugin(context());
    const prompt = output("How do I install dependencies?");

    await hooks["chat.message"]?.({ sessionID: "ses-1" } as never, prompt as never);

    expect(gateway.recall).toHaveBeenCalledWith("How do I install dependencies?", 100);
    expect(prompt.parts[0]).toEqual(expect.objectContaining({ synthetic: true }));
    expect(prompt.parts[0].text).toContain("Use pnpm");
  });

  it("does not block chat when recall fails", async () => {
    const gateway: MnemosyneGateway = {
      recall: vi.fn().mockRejectedValue(new Error("offline")),
      remember: vi.fn(),
      forget: vi.fn(),
      stats: vi.fn(),
      close: vi.fn(),
    };
    const plugin = createMnemosynePlugin({ gateway, config: { autoRecall: true } });
    const hooks = await plugin(context());
    const prompt = output("hello");

    await expect(hooks["chat.message"]?.({ sessionID: "ses-1" } as never, prompt as never)).resolves.toBeUndefined();
    expect(prompt.parts).toHaveLength(1);
  });

  it("adds memory guidance to compaction context", async () => {
    const gateway = { close: vi.fn() } as unknown as MnemosyneGateway;
    const hooks = await createMnemosynePlugin({ gateway })(context());
    const output = { context: [] as string[] };

    await hooks["experimental.session.compacting"]?.({ sessionID: "ses-1" }, output);

    expect(output.context.join("\n")).toContain("mnemosyne");
  });

  it("teaches the model when to use persistent memory", async () => {
    const gateway = { close: vi.fn() } as unknown as MnemosyneGateway;
    const hooks = await createMnemosynePlugin({ gateway })(context());
    const output = { system: [] as string[] };

    await hooks["experimental.chat.system.transform"]?.({} as never, output);

    expect(output.system.join("\n")).toContain("explicitly asks you to remember");
    expect(output.system.join("\n")).toContain("Do not store");
  });

  it("namespaces project memories so identical facts do not collide across repositories", async () => {
    const gateway: MnemosyneGateway = {
      recall: vi.fn(),
      remember: vi.fn().mockResolvedValue({ memory_id: "sf-1" }),
      forget: vi.fn(),
      stats: vi.fn(),
      close: vi.fn(),
    };
    const hooks = await createMnemosynePlugin({ gateway })(context());
    const memoryTool = hooks.tool?.mnemosyne;

    await memoryTool?.execute(
      { mode: "add", content: "Use pnpm", scope: "project" },
      {} as never,
    );

    expect(gateway.remember).toHaveBeenCalledWith(expect.objectContaining({
      content: "[Project acme-api] Use pnpm",
      metadata: expect.objectContaining({ scope: "project", project_id: "acme-api" }),
    }));
  });

  it("refuses to forget a memory that was not visible in the current project", async () => {
    const gateway: MnemosyneGateway = {
      recall: vi.fn(),
      remember: vi.fn(),
      forget: vi.fn(),
      stats: vi.fn(),
      close: vi.fn(),
    };
    const hooks = await createMnemosynePlugin({ gateway })(context());

    const result = await hooks.tool?.mnemosyne?.execute(
      { mode: "forget", memoryId: "sf-other-project" },
      {} as never,
    );

    expect(JSON.parse(String(result))).toEqual(expect.objectContaining({ success: false }));
    expect(gateway.forget).not.toHaveBeenCalled();
  });
});
