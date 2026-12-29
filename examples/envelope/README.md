# Envelope

An invitation inside an envelope that opens on click, or with scroll through a ScrollVars pin.

Serve the repository root (`npx serve .`), then open:

- `/examples/envelope/`: click mode. A button opens and closes the envelope. The closed letter is `inert`.
- `/examples/envelope/?modo=rolagem`: scroll mode. `SV.track(track, { pin: '220vh' })` drives the opening through `--sv-pin`.

The invitation is plain HTML. Without JavaScript, with reduced motion or in a window shorter than 34rem, the envelope is not shown and the letter is readable straight away.

The study uses flat colours. To print artwork on the paper and the envelope, set `--print` in `envelope.css` to an image you have the rights to use.

The interface text is in Portuguese, as in the original study. This example is not part of the npm package.

Browser check: `demo/bench/harness/example-studies-gate.mjs`.
