# MewPup Photo Editor

Static browser-only photo editor, intended for GitHub Pages. Open index.html or serve the folder locally. No server/API, customer images are not transmitted.

- Inputs: JPG/JPEG, PNG, WebP, GIF, BMP, AVIF. HEIC/HEIF and TIFF are accepted when the browser can decode them; otherwise convert to JPG or PNG. Animated images use a static frame.
- Photo crop 23:24; output 1840 × 1920 PNG (lossless, preserving transparency) named after the customer's pet.
- Photo zoom, drag, keyboard arrows, contrast adjustment.
- V8 approximate preview with a fixed virtual circle center outside the top-left, 0.68 mm spacing and tone-dependent 0.22–0.535 mm black line width.
- It exports the adjusted **photo**, not the preview or a print file. Put that PNG in the project's incoming directory and use the existing workflow. Preview approximates preprocessing and arc drawing using browser Canvas; physical printing, clipping, antialiasing and printed type texture may differ. Name preview uses the supplied Kimpo Bold typeface and matches the V8 8.3 mm name center above the bottom edge.

To publish on GitHub Pages, place index.html, styles.css, editor.js and the font directory in the repository's selected Pages publishing folder. No build step or external dependency.
