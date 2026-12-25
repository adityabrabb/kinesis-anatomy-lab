# Kinesis Anatomy Lab

A human body you can take apart in the browser: click a part to look closer, cut it open, or bend its joint and see how hard the muscles work to hold it.

**Live:** https://kinesis-anatomy-lab.vercel.app

The start screen has three doors. The other two stay at the edge, and one button at the top left says where it leads back to.

- **LOOK:** body → region → part, by a click or by name. **See inside** cuts a part open, with muscle bundles, compact bone, marrow and fat on the cut face. Layers show or hide the skin, skeleton, muscles, nerves, arteries and veins
- **MOVE:** sliders bend any joint and tell how hard its muscles pull. **Show the numbers** adds the lever class, the moment arms and the torque balance τ = r·F·sin θ, worked out live from the muscle paths
- **LEARN:** ten lessons with one Next button: levers, tiptoe, text neck, lifting, single-leg stance, the brachial plexus, the thigh in cross-section, the sarcomere
- **Keyboard:** Tab to the model, arrow keys turn it, + and − zoom, Esc goes back, / searches

The bones, skin, muscles, vessels, heart and brain are real scanned anatomy, fitted to one moving skeleton. The nerves are drawn by hand from textbook courses. It is a teaching model, not a tool for clinical decisions.

## Build

```sh
node build.mjs
```

This writes `kinesis-anatomy-lab.html` (one file that opens from disk) and `dist/` (for the web, with a loading bar). Both load Three.js, GSAP and the fonts from public CDNs.

| File | Holds |
| --- | --- |
| `00-*.js` | The scanned shapes, written by `tools/bones/` in Blender, and the lab round the body (`tools/lab.py`, then `tools/lab_pack.py`) |
| `01-kb.js` | Anatomy facts, muscle paths, joints, lessons |
| `02-engine.js` | Renderer, tissue shader, rig, soft tissue, skin |
| `03-app.js` | Poses, mechanics, navigation, interface |
| `shell.html` | Markup and styles |
| `doors/` | The three pictures on the start screen, rendered from the model |

`node test.mjs [WIDTHxHEIGHT]` drives the built page in headless Chrome; `node tools/stretch.mjs` checks how far the tissue stretches when joints move.

## Credits

BodyParts3D, © The Database Center for Life Science licensed under CC Attribution 4.0 International. The shapes were fitted to this model, simplified, mirrored and smoothed.
