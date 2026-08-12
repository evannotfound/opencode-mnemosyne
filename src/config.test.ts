import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig, normalizeConfig } from "./config.js";

const originalConfigDir = process.env.OPENCODE_CONFIG_DIR;
const temporaryDirectories: string[] = [];

afterEach(() => {
  if (originalConfigDir === undefined) delete process.env.OPENCODE_CONFIG_DIR;
  else process.env.OPENCODE_CONFIG_DIR = originalConfigDir;
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { recursive: true, force: true });
});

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

  it("loads mnemosyne.jsonc from OPENCODE_CONFIG_DIR", () => {
    const directory = mkdtempSync(join(tmpdir(), "opencode-mnemosyne-config-"));
    temporaryDirectories.push(directory);
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "mnemosyne.jsonc"), '{ "maxMemories": 9 }');
    process.env.OPENCODE_CONFIG_DIR = directory;

    expect(loadConfig().maxMemories).toBe(9);
  });
});
