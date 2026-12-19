# parcel-sim

A discrete-event simulation of one US parcel receiving warehouse, written in TypeScript for Node.js.

Customers place orders of 1 to 5 parcels. The parcels arrive at the warehouse at different times. Each one is scanned and put on a holding shelf until every parcel in its order has arrived. Then the order is packed into one box, loaded at the outbound dock and sent out on the daily pickup. The simulator runs a week of this and reports where work piles up and how many boxes miss their pickup.

All data is synthetic. Customers, orders, parcels and workers have generated identifiers such as `CUST-00001`, `ORD-000001`, `P-000001` and `W-001`. Nothing refers to real people, addresses or companies.

## How it works

```
parcel arrives
  -> receiving and scanning   (receiving workers)
  -> holding shelf put-away   (no worker)
  -> waits on the shelf until every parcel of the order is there
  -> packing: whole order into one box   (packing workers)
  -> outbound dock loading    (outbound workers)
  -> leaves on the next daily pickup
```

- **Event loop.** A priority queue of timed events: parcel arrived, service started, service finished, shift started, shift ended and pickup departed. Time is in floating-point minutes from the start of the run. Events at the same time have no defined order.
- **Random numbers.** One shared seeded generator (Mulberry32) is used for every random draw: first to generate arrivals, then for service times. The same scenario and seed always give the same run.
- **Arrivals.** Parcels arrive only during a daily window, for example 06:00 to 22:00. Orders start at a base rate, multiplied on chosen peak days. An order's first parcel arrives when the order starts, and the rest follow after random delays.
- **Stations.** Each station has a capacity (how many jobs it serves at once) and a service time distribution: `fixed`, `uniform`, `triangular`, `exponential` or `lognormal`. Jobs wait in a first-in, first-out queue.
- **Workers and shifts.** Each worker belongs to one shift and one area: receiving, packing or outbound. A job at a station in an area needs a free slot at the station and a free on-shift worker from that area. Workers never change area. A worker whose shift ends mid-job finishes the job first.
- **Consolidation.** An order is packed only when every one of its parcels has arrived, been scanned and been shelved. This rule is fixed.
- **Outbound.** Boxes leave on one fixed daily pickup. A box loaded after the pickup waits for the next day's.
- **Station choice** follows fixed rules, not decisions: parcel *n* goes to receiving station *n* mod (number of receiving stations), and likewise for orders at packing and boxes at the outbound dock.

## Requirements

- Node.js 22 or newer
- npm

There are no runtime dependencies. The only dev dependencies are `typescript` and `@types/node`.

## Install, build, run and test

Install:

```bash
npm install
```

Build to `dist/`:

```bash
npm run build
```

Run a scenario (this also builds first):

```bash
npm run sim -- --scenario scenarios/baseline.json --seed 42
```

```bash
npm run sim -- --scenario scenarios/peak-week.json --seed 42
```

The compiled CLI can also be run directly with `node dist/cli.js --scenario <file> --seed <number>`. `--seed` defaults to 1. `--out <dir>` changes the output folder from `out/`.

Run the tests:

```bash
npm test
```

## Output

The command prints a summary like this (baseline, seed 42, shortened):

```
Scenario: baseline   seed: 42   days: 7

Parcels received            5000
Parcels packed              4807
Parcels still in warehouse  193
Boxes packed                2176
Boxes shipped               2037
Boxes awaiting pickup       139
Boxes that missed a pickup  84
...
Station          kind       cap  utilisation  max queue
receiving-1      receiving    1        ...
```

It also writes two files:

- `out/events.jsonl`: one JSON object per processed event, for example `{"time":376.98,"type":"serviceStarted","stationId":"receiving-1","parcelId":"P-000001","workerId":"W-001","duration":3.1}`
- `out/summary.json`: the summary as JSON

How the figures are defined:

- **Parcels still in warehouse**: received but not yet packed at the end of the run. Received = packed + still in warehouse.
- **Boxes that missed a pickup**: boxes that did not leave on the first pickup after their order's last parcel arrived. A box still waiting at the end counts only if that pickup has already happened.
- **Time in warehouse**: from a parcel's arrival until its box leaves on a pickup, averaged over parcels that shipped. Parcels still in the building at the end are left out.
- **Utilisation**: busy job-minutes divided by capacity × the full run length, including nights. It can never exceed 100%.
- **Max queue length**: the most jobs waiting at a station at any moment.

## Scenarios

Scenarios are JSON files in `scenarios/`:

- `baseline.json`: steady arrivals over 7 days, about 5,000 parcels.
- `peak-week.json`: a sale peak, with arrivals at 4x the base rate on days 3 to 5. The base rate is lower, so the weekly volume is about the same as the baseline but bunched into the peak. Receiving queues grow to hundreds of parcels, and missed pickups rise roughly tenfold.

Both use 8 stations (3 receiving, 1 holding shelf, 3 packing, 1 outbound dock), 30 workers on two overlapping shifts and a 17:00 pickup.

The format:

```jsonc
{
  "name": "baseline",
  "days": 7,
  "customers": 1200,
  "pickupTime": "17:00",
  "arrivals": {
    "windowStart": "06:00",
    "windowEnd": "22:00",
    "baseParcelsPerHour": 48,
    "parcelsPerOrderWeights": [35, 25, 20, 12, 8],  // orders of 1..5 parcels
    "followUpDelayMeanHours": 10,                   // mean gap between an order's parcels
    "peak": { "multiplier": 4, "days": [3, 4, 5] }  // optional, days are 1-based
  },
  "stations": [
    { "id": "receiving-1", "kind": "receiving", "capacity": 1,
      "serviceTime": { "type": "lognormal", "mean": 3.0, "sd": 1.0 } }
    // kinds: receiving, holding, packing, outbound (at least one of each)
  ],
  "shifts": [
    { "name": "early", "start": "06:00", "end": "14:30",
      "workers": { "receiving": 5, "packing": 6, "outbound": 4 } }
  ]
}
```

Service times are in minutes. A shift whose end is earlier than its start runs past midnight. Invalid scenario files are rejected with a message that names the field.

## Project layout

```
src/engine/     eventQueue.ts, simulator.ts
src/model/      parcel.ts, order.ts, station.ts, worker.ts
src/generate/   arrivals.ts
src/report/     summary.ts
src/cli.ts
scenarios/      baseline.json, peak-week.json
test/           *.test.ts
docs/           requirements.md
```

## Known limitations

v0 deliberately leaves out the following:

- Integer-millisecond time. Time is floating-point minutes.
- Deterministic tie-breaking for simultaneous events. Events at the same time are processed in no defined order.
- Separate random streams per station or worker. One shared generator is used for every draw.
- Event-log checksums.
- Snapshots, forking or branch comparison of runs.
- More than one site, an air link, flight schedules or cut-offs, or a destination hub.
- Adaptive consolidation, moving workers between areas, or routing decisions.
- Queueing-theory checks (Erlang C, Little's Law).
- Randomised scenario fuzzing or invariant fuzzing.
- Worker threads or parallel scenario runs.
- Policy search.
- Any web interface.

Other simplifications in this version:

- Parcels that would arrive after the last simulated day are never generated, so some orders stay incomplete at the end of the run.
- Station assignment is a fixed round-robin by sequence number, so a parcel can wait at a busy station while another of the same kind is idle.
- The holding shelf has unlimited storage. Its capacity limits only how many parcels are put away at once.

## License

MIT. See [LICENSE](LICENSE).
