# Rubix

An arcade-style 3D Rubik's cube solver built with pure HTML5 Canvas and vanilla JavaScript.

## Overview

Rubix brings a tactile Rubik's cube into a cyberpunk arcade interface rendered entirely from scratch using quaternion math and perspective projection. Every run begins freshly scrambled at a 35° perspective angle, letting you rotate slices directly by dragging cubie faces and inspect all six sides with free 360° camera orbiting or precision view sliders.

Best solve times and move counts persist locally in your browser's `localStorage`. All mechanical and arcade sound effects are synthesized locally with the Web Audio API—zero external libraries, fonts, or audio assets required.

### Key Features

- **Direct 3D slice manipulation**: Drag any cubie face along its screen-space tangent to rotate that row or column slice with smooth eased animations and accurate perspective face picking.
- **360° camera inspection**: Orbit freely by dragging empty background space, fine-tune yaw and pitch with horizontal and vertical sliders, or snap back to the default 35° angle with `RESET VIEW`.
- **Non-cancelling scramble & solve detection**: Generates fresh 28-move scrambles avoiding immediate cancellations, detects any valid solved orientation (including middle-slice reorientations), and tracks elapsed time from your first move.
- **Responsive desktop & mobile layout**: Adapts automatically between portrait and landscape viewports with HiDPI scaling, safe-area support, and non-overlapping touch targets.
- **Self-contained Web Audio SFX**: Mechanical plastic slide and magnetic snap-lock slice sounds, scramble clack cascade, camera reset whoosh, 90° slider ticks, start/quit cues, and celebratory solve and record fanfares, with a persisted mute toggle.
- **Zero external dependencies**: Pure HTML5, CSS, and vanilla JavaScript with an inline SVG favicon.

## File Structure

```text
rubix/
├── index.html   # Full-viewport HTML5 shell, inline SVG favicon, and mobile meta tags
├── game.js      # Quaternion 3D engine, layout, rendering, input handling, and Web Audio SFX
├── .gitignore   # Git ignore rules for local tooling and test artifacts
└── README.md    # Project documentation
```

## How to Play

1. Open `index.html` in any modern web browser (or serve the directory locally via HTTP).
2. Tap, click, or press **Enter** / **Space** on the title screen to start a scrambled cube.
3. Drag directly on any cubie face up, down, left, or right to turn that slice. The timer starts on your first move.
4. Drag empty background space—or use the vertical and horizontal sliders—to rotate the camera around the cube.
5. Use **RESET VIEW** (**R**) to return to the 35° default angle, **SHUFFLE** for a new scramble, or **QUIT** (**Esc**) to return to the title screen.
6. Match all six faces to finish the run and record your time and move count. Toggle sound anytime with **M** or the top-right mute button.

### Controls

| Action | Keyboard | Mouse / Touch |
| --- | --- | --- |
| Start / Play again | `Enter` or `Space` | Click / Tap anywhere |
| Rotate slice | — | Click / Touch & drag any cubie face |
| Orbit camera | — | Drag background or vertical / horizontal sliders |
| Reset view | `R` | `RESET VIEW` button |
| Shuffle cube | — | `SHUFFLE` button |
| Quit to title | `Esc` | `QUIT` button |
| Mute / Unmute SFX | `M` | Top-right Mute button |
