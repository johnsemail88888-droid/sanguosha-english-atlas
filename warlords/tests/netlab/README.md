# netlab — how online play feels on a bad network, in numbers

Runs a real match (server relay, a host in Node, up to 7 guests that walk, fight and dodge) over
**real TCP** through a simulated last mile: every guest sits in a network namespace of its own
behind a TUN device whose packets `link.py` delays, jitters, loses and stalls. TCP then does what
it does on such a line — resends, waits behind a lost packet, backs off — which a WebSocket with
an artificial delay does not show. The random numbers are seeded: two trees see the same line.

Linux, root (namespaces), Python 3, Node, `ip` (iproute2). Not part of the test suite or CI.
It never talks to the official server.

```bash
cd warlords
python3 tests/netlab/run.py --tree . --profile wifi,mobile --seconds 25 --clients 4 --jobs 1
# two versions on the same network (a second checkout, with node_modules)
python3 tests/netlab/run.py --tree /path/to/main/warlords --tree . --profile far --runs 2
# he walks out of the door: another network, the old connection just goes silent
python3 tests/netlab/run.py --tree . --profile wifi --fault switch --clients 3
```

| file | |
|---|---|
| `run.py` | builds, starts everything, prints one row per tree and profile (`PROFILES`) |
| `link.py` | the line: one-way delay, jitter, loss in bursts, stalls, bandwidth |
| `relay.mjs` | the tree's own `server/relay.mjs` |
| `host.ts`, `client.ts` | a `HostSession` with the real sim; guests with the real `ClientSession` / `ClientView` at 60 frames a second |
| `analyze.py` | joins the logs of both sides (one machine, one clock) |

What is measured, for guests:

- **input** — from a key to the host's hero acting on it.
- **corrections** — times a minute the own hero is pulled by more than 5 cm.
- **age** — how old the picture of the others is.
- **jumps** — times a minute another hero moves on screen as he never does (a teleport).
- **aim** — distance between where a target is shown and where the host looks for it when the shot
  arrives; share of the time it is more than 30 cm.
- **recover** — with `--fault`: seconds without news.

More than `--jobs 2` on four cores and the numbers measure the machine, not the code.
