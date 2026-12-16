<p align="center"><img src="banner.webp" alt="Final Mile" width="420"></p>

# Final Mile

A 3D disaster driving game that runs in the browser. Drive an armoured truck down a highway at the end of the world: outrun earthquakes, lava, tsunamis, avalanches and tornadoes, dodge a T-rex, a yeti and Siren Head, shoot or flatten the dead, and upgrade the truck between runs. Every run takes a different route.

Plain HTML and JavaScript with [Three.js](https://threejs.org/) (loaded from a CDN). There is no build step.

## Play

You need [Node.js](https://nodejs.org/) (any recent version).

```
node server.js --open
```

On Windows you can double-click `play.bat` instead. The game opens at http://localhost:8317.

## Controls

| | |
|---|---|
| Steer | `A` `D` or `←` `→` |
| Jump | `Space` |
| Fire | `J`, `W` or `↑` |
| Pause | `P` or `Esc` |
| Mute | `M` |

## Modes

- **Drive**: the main game. Earn coins, buy upgrades in the garage, finish missions to rank up.
- **Versus**: two trucks on one road. Race the computer (easy, normal or hard) or play two players on one keyboard. Player 1 uses `A` `D` / `W` jump / `S` fire; player 2 uses `←` `→` / `↑` jump / `↓` fire. Whoever is still driving when the other is wrecked wins.

## Development

```
node --test          # unit tests for the rules
node server.js       # local server
python tools/single_file.py   # packs everything into one HTML file
```

Add `?debug` to the address for a test hook (`window.__game`); runs in debug mode never touch your saved progress. `?trailer` makes the game film its own trailer.

The creature, truck and ship models are made in Blender by the scripts in `tools/blender`. `tools/make_sounds.py` builds the sound pack.

## Credits

Engine and zombie sounds are CC0 recordings from OpenGameArt (see `sounds/CREDITS.txt`); the rest is synthesised. Three.js is MIT licensed.
