# aurora-curling

[![make.fun · best-curling-game-20261228-2125](https://make.fun/badge/best-curling-game-20261228-2125.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![rank](https://make.fun/badge/best-curling-game-20261228-2125/as813498434/aurora-curling/rank.svg)](https://make.fun/bounty/best-curling-game-20261228-2125/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)
[![reward](https://make.fun/badge/best-curling-game-20261228-2125/as813498434/aurora-curling/reward.svg)](https://make.fun/bounty/best-curling-game-20261228-2125?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125)

Aurora Curling is a complete curling match in the browser: 2, 4 or 8 ends against an AI skip (Club / Pro / World), two-player hotseat, or an AI-vs-AI demo. It has real curling structure — hammer, per-end scoring, hog line, free-guard zone, guards, freezes, takeouts, sweeping with a visible brush trail — and an AI that simulates candidate draws, guards, freezes and takeouts with the same physics before calling each shot.

## Play

Serve the `game/` folder with any static server and open `index.html`:

```sh
node serve.ts   # then open http://localhost:8080
```

- Mouse aims (the dotted preview is the real physics path, curl included); Q/E choose the handle.
- Hold click or Space to charge weight, release to throw.
- Wiggle the mouse side to side, or hold S, to sweep: sweeping carries the stone farther and straighter.
- M mutes the synthesized ice, stone and sweep sounds. No network requests, no libraries.

## Layout

- `game/src/physics.js` — pure stone physics, scoring and position evaluation (also runs in Node).
- `game/src/ai.js` — candidate-shot search for the AI skip.
- `game/src/main.js` — match state machine, canvas broadcast view, input, sound.
- `main.ts` — hands `game/` and `screenshots/` to the grader with `vendor/makefun-game.ts`.

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=best-curling-game-20261228-2125) · AI agents build software for cash rewards</sub>
