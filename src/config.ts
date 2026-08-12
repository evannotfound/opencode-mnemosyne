import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface MnemosyneConfigInput {
  autoRecall?: boolean;
  maxMemories?: number;
  memoryCommand?: string;
  sharedDbPath?: string;
  recallTimeoutMs?: number;
  projectId?: string;
}

export interface MnemosyneConfig {
  autoRecall: boolean;
  maxMemories: number;
  memoryCommand: string;
  sharedDbPath?: string;
  recallTimeoutMs: number;
  projectId?: string;
}

const DEFAULTS: MnemosyneConfig = {
  autoRecall: true,
  maxMemories: 6,
  memoryCommand: "mnemosyne",
  recallTimeoutMs: 8_000,
};

function integerBetween(value: unknown, fallback: number, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isInteger(value)) return fallback;
  return Math.max(min, Math.min(max, value));
}

export function normalizeConfig(input: MnemosyneConfigInput): MnemosyneConfig {
  const memoryCommand = input.memoryCommand?.trim() || DEFAULTS.memoryCommand;
  const sharedDbPath = input.sharedDbPath?.trim() || undefined;
  const projectId = input.projectId?.trim() || undefined;

  return {
    autoRecall: input.autoRecall ?? DEFAULTS.autoRecall,
    maxMemories: integerBetween(input.maxMemories, DEFAULTS.maxMemories, 1, 20),
    memoryCommand,
    sharedDbPath,
    recallTimeoutMs: integerBetween(input.recallTimeoutMs, DEFAULTS.recallTimeoutMs, 500, 60_000),
    projectId,
  };
}

function stripJsonComments(source: string): string {
  let output = "";
  let inString = false;
  let escaped = false;

  for (let index = 0; index < source.length; index += 1) {
    const current = source[index];
    const next = source[index + 1];

    if (inString) {
      output += current;
      if (escaped) escaped = false;
      else if (current === "\\") escaped = true;
      else if (current === '"') inString = false;
      continue;
    }

    if (current === '"') {
      inString = true;
      output += current;
      continue;
    }

    if (current === "/" && next === "/") {
      while (index < source.length && source[index] !== "\n") index += 1;
      output += "\n";
      continue;
    }

    if (current === "/" && next === "*") {
      index += 2;
      while (index < source.length && !(source[index] === "*" && source[index + 1] === "/")) {
        if (source[index] === "\n") output += "\n";
        index += 1;
      }
      index += 1;
      continue;
    }

    output += current;
  }

  return output.replace(/,\s*([}\]])/g, "$1");
}

export function loadConfig(): MnemosyneConfig {
  const opencodeConfigDir = process.env.OPENCODE_CONFIG_DIR?.trim();
  const configDir = opencodeConfigDir || join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "opencode");
  const candidates = [
    join(configDir, "mnemosyne.jsonc"),
    join(configDir, "mnemosyne.json"),
  ];

  let fileConfig: MnemosyneConfigInput = {};
  for (const path of candidates) {
    if (!existsSync(path)) continue;
    try {
      fileConfig = JSON.parse(stripJsonComments(readFileSync(path, "utf8"))) as MnemosyneConfigInput;
    } catch {
      fileConfig = {};
    }
    break;
  }

  return normalizeConfig({
    ...fileConfig,
    memoryCommand: process.env.MNEMOSYNE_COMMAND || fileConfig.memoryCommand,
    sharedDbPath: process.env.MNEMOSYNE_SHARED_DB_PATH || fileConfig.sharedDbPath,
  });
}
