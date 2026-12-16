<p align="center"><img src="banner.webp" alt="Final Mile" width="420"></p>

# Final Mile

A 3D disaster driving game that runs in the browser. Drive an armoured truck down a highway at the end of the world: outrun earthquakes, lava, tsunamis, avalanches and tornadoes, dodge a T-rex, a yeti and Siren Head, shoot or flatten the dead, and upgrade the truck between runs. Every run takes a different route.

Plain HTML and JavaScript with [Three.js](https://threejs.org/) (loaded from a CDN). There is no build step.

## Play

**Play online: https://shannon0103.github.io/Final-Mile/**

Or run it yourself. You need [Node.js](https://nodejs.org/) (any recent version).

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
- **Online**: two trucks, the same disasters. Race the computer (easy, normal or hard) or play two players on one keyboard. Player 1 uses `A` `D` / `W` jump / `S` fire; player 2 uses `←` `→` / `↑` jump / `↓` fire. Whoever is still driving when the other is wrecked wins.
- **Online, with a friend** (same menu): race a friend over the internet. Create a room and send them the 5-letter code (or the invite link), or press *Find a player* to be matched with whoever else is searching. Both of you drive the same route and disasters on your own machines and see each other as a see-through ghost truck; furthest distance wins. Connections go straight between the two browsers (WebRTC through the free PeerJS broker), so there is no game server.
- **Saving**: progress (coins, upgrades, missions, best distance) saves automatically in your browser, so you carry on where you left off. It stays on that browser and device; use **Settings → Save data** to download your save, or copy it, and load it on another device.

## Credits

Engine and zombie sounds are CC0 recordings from OpenGameArt (see `sounds/CREDITS.txt`); the rest is synthesised. Three.js is MIT licensed.
