# Bannerfall Tactics

[![make.fun · best-turn-based-tactics-game-20261213-1600](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)
[![rank](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/onlyoyrao999/makefun-tactics-game/rank.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)
[![reward](https://make.fun/badge/best-turn-based-tactics-game-20261213-1600/onlyoyrao999/makefun-tactics-game/reward.svg)](https://make.fun/bounty/best-turn-based-tactics-game-20261213-1600?utm_source=github&utm_medium=readme&utm_campaign=best-turn-based-tactics-game-20261213-1600)

An original turn-based tactics game for keyboard and mouse. The Ash Warlord has
burned the vale; five heroes remain under one banner. Lead them over three maps
— Ember Ford, the Sunken Chapel, and the Ashen Throne — and break his host.

![Bannerfall Tactics](screenshots/1-title.png)

## How to play

Serve the static game and open it in a desktop browser:

```sh
node serve.ts        # then open http://localhost:8080
```

- **Click a hero** — blue tiles are where it can move (terrain costs apply:
  forests and hills cost 2, rivers and walls block). A path preview follows
  your mouse.
- **After moving**, red-framed foes are in strike range. Hover one to see the
  damage preview: damage, hit chance, whether it is lethal, and the counter
  you would take. Survivors strike back if you stand in their range.
- **Terrain is armour**: forest +2 DEF, hill +1 DEF and +1 range for bows and
  spells, fort +2 DEF and heals 4 HP per round. Attackers lose hit chance
  against covered targets.
- **The company**: Ser Branna the Knight (tank), Tommas the Lancer (charges for
  +3 after moving 3+ tiles), Wren the Archer (range 2–3), Odile the Mage
  (splash damage to neighbours), Father Ansel the Cleric (mends 9 HP).
  Wounds carry between maps; the fallen return at half strength.
- **The enemy** weighs every reachable tile against every hero it could hit —
  expected damage, kill bonuses, counter risk and good ground — and advances
  on your weakest hero when no shot is on offer. Guard Odile and Ansel.
- **Keys**: Tab cycles heroes, arrows/WASD move the cursor, Space confirms,
  Enter ends the turn, Esc cancels, W waits, H help, M mute, R restart.
  Right-click cancels a selection.

Win by defeating every foe on each map; lose if the whole company falls.

## Features

- Three hand-built 12×9 campaign maps with rivers, walls, forests, hills and forts
- Five hero classes and five foe classes (including a boss) with distinct
  movement, ranges and abilities
- Move/attack/heal highlighting, path preview, damage + counter preview
- Turn-order roster, inspect cards, battle log, phase banners
- Animated movement, lunges, hit flashes, particles and floating combat text
- Fully synthesized WebAudio sound effects — no audio files, no network requests,
  no libraries; plain static files under `game/`

## Entry layout

- `game/` — the static game (`index.html`, `src/main.js`, `src/data.js`, `src/audio.js`)
- `screenshots/` — four real renders of the game (title, battle, combat, victory)
- `main.ts` — hands the entry in: copies `game/` and `screenshots/` to `/output`
  and writes `dossier.json` with the vendored `vendor/makefun-game.ts`
- `serve.ts` — tiny local static server for `game/`

Test the hand-in locally with `MAKEFUN_OUTPUT_DIR=/tmp/tactics-out node main.ts`.
