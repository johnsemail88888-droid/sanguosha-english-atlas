# Reactions: fire, water, lightning, wind and the map's things

Code: `src/sim/react/` (`reactions.ts` ground and elements, `thingRules.ts` things and F, `materials.ts` every
number, `things.ts` volumes and helpers shared with map and client, `playground.ts` the 演武场 test ground),
`src/sim/ai/elements.ts` (brains). Tests: `tests/unit/sim/react.test.ts`.

A map gets this when it has `ground`, `things` or `wind`; on any other map `World.react` is null and nothing runs.

Three rules: elements change materials; elements change elements; materials never change each other. Everybody is
hurt, the one who lit it and his soldiers too (on nobody's account); damage to others is credited to the lighter.
The same seed and inputs give the same fire (`World.rng` only).

## Fire on the ground (3 m cells, 5 thinks a second)
| | |
|---|---|
| catching | heat adds up: flame 4 /s, fire blast 1.7, grenade 0.6, lightning 0.6, a burning round 0.3; warm ground cools 0.15 /s |
| warning | `kindle` hazard for 0.6 s, harmless; then `blaze` (`hp / maxHp` = fuel left, out of 10) |
| reach | 25 m down a 6 m/s wind through dry grass, about 9 m across it, 3–4 m against it; no wind: a round patch of about 10 m |
| speed | about 3 m/s downwind (walking is 5) |
| damage | 16–26 per second by material, every 0.5 s, then 1.5 s of burning (8 /s); riders are thrown |
| limits | 48 cells at once (the rest wait their turn), 12 clouds; a burnt cell never relights |

Nothing burns under water except reeds. A 6 m gap of bare ground stops any fire.

## Water
Out of the river, or splashed by a jar: wet for 12 s (`VF_WET`). A wet person stops burning, does not catch fire and
takes half of all fire damage. A jar wets 4 m of ground for 15 s and puts fires out (`douse`, a `steam` cloud). Fire on
wet grass only smokes. `smoke` and `steam` drift at half the wind's speed and hide people from bots, soldiers and
turrets (`SimExt.sightLine`); bullets pass (`lineOfSight`). A blast blows them away.

## Lightning
Any `thunder` blast, bolt or hit. Into water: everybody in the connected water (or on wet ground) within 8 m, once per
0.5 s. On a linked or iron thing: everybody standing on it and up to 6 links away. A bolt does 35 and stuns 0.5 s, a
thunder round 12. It also lights dry grass and straw.

## Things
State is on the entity (`kind: 'thing'`, `sub` = type, `name` = `MapThing.id`): `hp / maxHp`, `VF_BURNING`, `VF_WET`,
`VF_OPENED`, `VF_DEAD` (a wreck: its volumes are off), `shield` = rounds stuck in the straw. A thing within 90 m, or one
that has ever changed, is in the viewer's snapshot; one that is missing is as the map has it.

| thing | what happens |
|---|---|
| boat, strawBoat | burns 25 s (straw 10 s), then sinks. Its links catch after about 5 s downwind, 10 s across, 16 s upwind |
| ropeBridge | 500 hp; shots and fire wear it down, `creak` at 66 % and 33 %, then it falls |
| strawBoat, strawMan, hay | keep up to 160 / 60 / 60 rounds; F 0.8 s puts them in the reserve of the gun in hand |
| lantern | any shot near it cuts the string; it falls and burns 3 s where it lands. Flames under it do the same |
| brazier | 40 hp; its coals land 0.8, 2.3 and 3.8 m on, the way the shot went |
| waterJar, oilJar | 30 hp; water see above, oil makes 4 m of any ground burn at a touch |
| crate, tent, banner, hay | burn down (25 / 6 / 6 / 10 s) and leave nothing solid; a crate also has 250 hp |
| gong | F or a shot: soldiers, camps and bots within 40 m with nothing to do come and look (12 s) |
| altar | hold F 3 s: `windWarn` now, 20 s later the wind blows where the drummer faced (6 m/s at least), then 60 s rest |
| gate | F 0.4 s opens and shuts it, for feet, bullets, sight and paths |
| qin | F 0.5 s: for 12 s no enemy soldier or camp and three bots in four come within 25 m of the nearest open gate (≤ 40 m) |
| dam | 800 hp, then gone; no flood yet |

F prefers a fallen friend, loot or a crate at the same distance. Standing on a burning deck hurts little for 5 s.

## Volumes and paths
`physics.setRange(cw, first, count, on)` takes volumes out of a `CollisionWorld`; `things.syncThingColliders` does it
from a snapshot (`net/clientView` calls it). The nav grid is patched the same way (`nav.rebuildNavAreas`, on the world's
own copy, when somebody next asks for a path): `SimExt.navGrid()` is the grid as it is now.

## Brains (`ai/elements.ts`)
Fires: 0.5 / 0.7 / 0.9 s (hard / normal / easy) to notice, then out toward safe ground, off a burning deck over the
rail, into water when alight; round a blaze, not through it; off a bridge at a run once its first rope is gone, and
nobody steps onto one that is being cut.

Hero bots with nothing better to do look for a trick every second or so (easy sees one chance in three), one per 6 s:
the bridge under an enemy, the lamp or basin whose fire would reach him, a fire gun at the reeds he vanished into, the
drum when a fire that burns (or a lamp) would then go for him; never when a friend stands in the way. On their own boat
they cut the chain to a burning one. Left alone they rob straw: when short of rounds, or full of an enemy's arrows
(`ent.ownerId`), and then go for its owner.

Straw men and straw boats 25 m off take bots in: 8 / 5 / 3 rounds, at most 3 / 2 / 1 times a match (easy / normal /
hard); a bot's soldiers for a second, once per figure.

## Reeds hide
Whoever stands in standing reeds is not seen beyond 8 m (20 m when he sprints, rides or has fired in the last 1.5 s) by
bots, soldiers, camps, turrets and target locks: `World.canSee` → `reedsHide`. Whom he hits knows where he is; marks and
outlines show him. Burnt reeds hide nobody. 伏兵 (a squad holding in reeds): soldiers carry `VF_OPENED`, to be drawn low
and without a nameplate.

## Small maps
On a ground under 200 m with things the bots' clocks and distances shrink with its size (`ai/tempo.ts`), and the idle go
where the shooting is. When every living role is public (`knowledge.ts openWar`) everybody attacks from the first second.

## For map makers
Keep a bridge at least 4 m wide, or centre it on an odd metre: paths use a 2 m grid. A gate must close its gap.

## Cost
演武场, 43 cells burning: 0.02 ms a tick on average, 1 ms at worst (something solid went: paths are worked out again,
3–4 ms on a 320 m map), 200 bytes more per snapshot. Nothing burning: 0.003 ms. Maps without the data: nothing.
