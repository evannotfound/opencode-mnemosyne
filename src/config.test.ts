import { describe, expect, it } from "vitest";
import { normalizeConfig } from "./config.js";

describe("normalizeConfig", () => {
  it("uses safe automatic recall defaults", () => {
    expect(normalizeConfig({})).toEqual(
      expect.objectContaining({
        autoRecall: true,
        maxMemories: 6,
        memoryCommand: "mnemosyne",
        sharedDbPath: undefined,
      }),
    );
  });

  it("clamps limits and rejects an empty command", () => {
    expect(normalizeConfig({ maxMemories: 500, memoryCommand: "" })).toEqual(
      expect.objectContaining({ maxMemories: 20, memoryCommand: "mnemosyne" }),
    );
  });
});
