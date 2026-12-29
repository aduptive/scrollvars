# Glass comparison

ScrollVars Glass (WebGL) next to a CSS and SVG lens, over the same scene. A slider moves both lenses. The measure button alternates them over the same path and reports the `requestAnimationFrame` rate and the 95th percentile frame interval on the current device.

Serve the repository root (`npx serve .`), then open `/examples/glass-comparison/`.

- **Chromium:** the second lens bends the page behind it with an SVG displacement map.
- **Other browsers:** the second lens is CSS frosted glass, without displacement, so the two panels do not show the same effect. The page labels which one is running.
- **Reduced motion:** the slider and the measurement are disabled.

`scene.svg` is a provisional scene drawn in code for this study. To use another image, replace it in both panels of `index.html` with a 4:3 file you have the rights to use, from the same origin.

The interface text is in Portuguese, as in the original study. This example is not part of the npm package.

Browser check: `demo/bench/harness/example-studies-gate.mjs`.
