# MewPup Photo Editor

Static browser-only photo editor, intended for GitHub Pages. Open index.html or serve the folder locally. No server/API, customer images are not transmitted.

- Inputs: JPG/JPEG, PNG, WebP, GIF, BMP, AVIF. HEIC/HEIF and TIFF are accepted when the browser can decode them; otherwise convert to JPG or PNG. Animated images use a static frame.
- Photo crop 1:1 (68 × 68 mm on the 76 × 90 × 0.8 mm sample), output 2720 × 2720 PNG (lossless, preserving transparency) named after the customer's pet.
- Photo zoom, drag, keyboard arrows, contrast adjustment.
- V16 connected arc preview with a fixed virtual circle center outside the top-left, 0.78 mm spacing and tone-dependent 0.28–0.51 mm black line width.
- It exports the adjusted **photo**, not the preview or a print file. Put that PNG in the project's incoming directory and use the existing workflow. Preview approximates preprocessing and arc drawing using browser Canvas; physical printing, clipping, antialiasing and printed type texture may differ. Name preview uses the supplied Kimpo Bold typeface and matches the V16 9.35 mm name center above the bottom edge.

The editor follows the general V16 workflow for exported photos. The original April sample has a separate crop and eye enhancement that do not apply to re-exported photos. V16 uses percentile exposure adjustment, local contrast, fine detail and edge-sensitive arc sampling. Near-flat crops are blocked. Review low-resolution and low-detail crops before printing. The preview draws nominal black paths. White infill and physical filament spreading are not simulated.

To publish on GitHub Pages, place index.html, styles.css, editor.js and the font directory in the repository's selected Pages publishing folder. No build step or external dependency.
