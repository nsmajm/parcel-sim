# parcel-sim v0: Requirements

A working discrete-event simulation of one US parcel receiving warehouse.

## 1. Stack

- TypeScript on Node.js 22.
- Dev dependencies only: `typescript` and `@types/node`. No runtime dependencies.
- Tests use Node's built-in `node:test` runner.
- Build with `tsc` to `dist/`. Run with `node dist/cli.js`.
- No database, no web server, no Docker, no network access.

## 2. Scale

- About 5,000 parcels, 1 site, 8 stations, 30 workers, 7 simulated days.
- A full run finishes in a few seconds on a normal laptop.

## 3. Functional requirements

### 3.1 Synthetic arrivals

- Generate customers and orders. Each order has 1 to 5 parcels.
- Parcels of the same order arrive at different random times over the simulated period.
- Arrival rate follows a base rate with a configurable peak multiplier for chosen days (for example 4x on days 3 to 5).
- All data is synthetic. No real names, addresses, companies or figures.

### 3.2 Stations

- Receiving and scanning
- Holding shelf (parcels wait here until their order is complete)
- Packing (consolidates all parcels of one order into one box)
- Outbound dock
- Each station has a capacity and a service time distribution set in the scenario file.

### 3.3 Workers and shifts

- About 30 workers on shift patterns set in the scenario file.
- Each worker is assigned to one area (receiving, packing or outbound) for the whole shift.
- Workers never move between areas during a shift.

### 3.4 Consolidation rule

- An order is packed only when every one of its parcels has arrived and been scanned.
- The rule is fixed. It does not adapt to queue length or pickup time.

### 3.5 Outbound

- Boxes leave on one fixed daily pickup at a time set in the scenario file.
- A box packed after the pickup time waits for the next day's pickup.

### 3.6 Event loop

- A priority queue of timed events.
- Event types: parcel arrived, service started, service finished, shift started, shift ended, pickup departed.
- Time is measured in floating-point minutes.
- Events at the same time have no defined tie-break order.
- One shared seeded random number generator is used for all random draws.

### 3.7 Scenarios

- Scenarios are JSON files in `scenarios/`.
- Provide `baseline.json` (steady arrivals) and `peak-week.json` (sale peak).
- The peak scenario must show missed pickups rising compared with the baseline.

### 3.8 Command line

- Command: `npm run sim -- --scenario <file> --seed <number>`
- Prints a summary with:
  - parcels received
  - boxes packed and shipped
  - boxes that missed a pickup
  - average and longest time a parcel spends in the warehouse
  - utilisation and maximum queue length for each station
- Writes `out/events.jsonl` (one event per line) and `out/summary.json`.

## 4. Out of scope for v0

These must not be built in v0:

- Integer-millisecond time
- Deterministic tie-breaking for simultaneous events
- Separate random streams per station or worker
- Event-log checksums
- Snapshots, forking or branch comparison
- More than one site, an air link, flight schedules or cut-offs, or a destination hub
- Adaptive consolidation, moving workers between areas, or routing decisions
- Queueing-theory checks (Erlang C, Little's Law)
- Randomised scenario fuzzing or invariant fuzzing
- Worker threads or parallel scenario runs
- Policy search
- Any web interface

## 5. Tests

All must pass with `npm test`:

1. The event queue returns events in time order.
2. Conservation: parcels received equals parcels packed plus parcels still in the warehouse at the end of the run.
3. No box leaves before all of its parcels have been packed.
4. No station's utilisation goes above 100%.
5. Both scenarios run from start to finish without errors.

## 6. Project layout

```
src/engine/     eventQueue.ts, simulator.ts
src/model/      parcel.ts, order.ts, station.ts, worker.ts
src/generate/   arrivals.ts
src/report/     summary.ts
src/cli.ts
scenarios/      baseline.json, peak-week.json
test/           *.test.ts
README.md
LICENSE         MIT
package.json
tsconfig.json
.gitignore
```

## 7. README contents

- What the simulator does
- How to install, build, run and test
- A "Known limitations" section listing every item in section 4

## 8. Repository rules

- Contains no AGENTS.md, CLAUDE.md, `.claude` folder or other AI assistant configuration files.
- Contains no secrets, keys, tokens or real personal data.
- `out/` and `dist/` are listed in `.gitignore`.
