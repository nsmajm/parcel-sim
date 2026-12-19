import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

export interface CliOptions {
  scenario: string;
  seed: number;
}

export function parseCliArgs(argv: string[]): CliOptions {
  const { values } = parseArgs({
    args: argv,
    options: {
      scenario: { type: "string" },
      seed: { type: "string" },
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
  return { scenario: values.scenario, seed };
}

function main(): void {
  try {
    const options = parseCliArgs(process.argv.slice(2));
    console.log(`parcel-sim: scenario=${options.scenario} seed=${options.seed}`);
    console.log("Simulator not implemented yet.");
  } catch (err) {
    console.error((err as Error).message);
    console.error("Usage: npm run sim -- --scenario <file> --seed <number>");
    process.exitCode = 1;
  }
}

const entry = process.argv[1];
if (entry && import.meta.url === pathToFileURL(entry).href) {
  main();
}
