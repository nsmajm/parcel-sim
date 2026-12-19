import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { runSimulation, validateScenario, type LoggedEvent } from "./engine/simulator.js";
import { buildSummary, formatSummary } from "./report/summary.js";

export interface CliOptions {
  scenario: string;
  seed: number;
  outDir: string;
}

export function parseCliArgs(argv: string[]): CliOptions {
  const { values } = parseArgs({
    args: argv,
    options: {
      scenario: { type: "string" },
      seed: { type: "string" },
      out: { type: "string" },
    },
    strict: true,
  });

  if (!values.scenario) {
    throw new Error("Missing --scenario <file>");
  }
  const seed = Number(values.seed ?? "1");
  if (!Number.isInteger(seed)) {
    throw new Error(`--seed must be an integer, got "${values.seed}"`);
  }
  return { scenario: values.scenario, seed, outDir: values.out ?? "out" };
}

function loadScenario(file: string) {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    throw new Error(`Cannot read scenario file "${file}"`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    throw new Error(`Scenario file "${file}" is not valid JSON: ${(err as Error).message}`);
  }
  return validateScenario(raw);
}

function main(): void {
  let options: CliOptions;
  try {
    options = parseCliArgs(process.argv.slice(2));
  } catch (err) {
    console.error((err as Error).message);
    console.error("Usage: npm run sim -- --scenario <file> --seed <number>");
    process.exitCode = 1;
    return;
  }

  try {
    const scenario = loadScenario(options.scenario);
    const lines: string[] = [];
    const result = runSimulation(scenario, options.seed, {
      onEvent: (e: LoggedEvent) => lines.push(JSON.stringify(e)),
    });
    const summary = buildSummary(result);

    mkdirSync(options.outDir, { recursive: true });
    const eventsPath = join(options.outDir, "events.jsonl");
    const summaryPath = join(options.outDir, "summary.json");
    writeFileSync(eventsPath, lines.length > 0 ? lines.join("\n") + "\n" : "");
    writeFileSync(summaryPath, JSON.stringify(summary, null, 2) + "\n");

    console.log(formatSummary(summary));
    console.log("");
    console.log(`Wrote ${lines.length} events to ${eventsPath}`);
    console.log(`Wrote summary to ${summaryPath}`);
  } catch (err) {
    console.error((err as Error).message);
    process.exitCode = 1;
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  main();
}
