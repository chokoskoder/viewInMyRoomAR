# Manual device testing

Run through this after the first deploy and after any change to `build/` or `site/`.
Use the deployed URL (HTTPS): `https://chokoskoder.github.io/viewInMyRoomAR/ar.html?id=<slug>`.

Record device, OS version and result for each row.

## Before you start

- [ ] `npm run validate` passes (also runs in CI).
- [ ] You have a tape measure, a plain wall with a light switch or frame nearby, and the original photo
      of a real painting on a second screen for the colour check.

## iPhone with LiDAR (iPhone 12 Pro or newer Pro)

- [ ] Page shows title, size in inches and cm, 3D preview, the hint text and "View on your wall".
- [ ] Tapping the button opens AR Quick Look straight away (no "converting" delay).
- [ ] Quick Look places the painting **on the wall**, not the floor, and it sits flat against it.
- [ ] Painting is **upright and not mirrored** (`test-grid`: "TOP ↑" is at the top and reads left-to-right).
- [ ] Pinch does **not** resize it (fixed scale). If Quick Look shows a "%" badge, it must say 100%.
- [ ] **True size:** measure the `test-grid` red border on the wall: 91.4 cm × 76.2 cm (36 × 30 in), within ~2 cm.
      One 1-inch square should measure 2.54 cm.
- [ ] Walk 1–2 m away and back. The painting stays anchored without drifting.

## iPhone without LiDAR (e.g. iPhone SE / 11 / 13 non-Pro)

- [ ] Same as above. Wall detection may need more texture: point at a switch, door frame or picture.
- [ ] True size within ~3–5 cm (no-LiDAR depth is less accurate; note the result).

## Android phone 1 (recent Pixel or Samsung, Chrome)

- [ ] "View on your wall" opens Google's Scene Viewer (or the in-browser WebXR view).
- [ ] Painting goes on the wall, upright, not mirrored, and can't be resized.
- [ ] True size: red border 91.4 × 76.2 cm within ~2–3 cm.

## Android phone 2 (different brand / older, Chrome)

- [ ] Same checks. If the phone has no ARCore, the page should show
      "This phone doesn't support AR…" with the 3D preview still working.

## Desktop (Chrome / Safari / Firefox)

- [ ] 3D preview loads and can be turned ±60°. No AR button.
- [ ] QR code shows. Scanning it with a phone opens the same painting.
- [ ] "Copy link" copies the page URL.

## In-app browsers

- [ ] **Instagram** (iOS and Android): open the link from a DM or bio. Yellow "Open in Safari/Chrome to use AR"
      notice shows. "Copy link" works. On Android, "Open in Chrome" switches to Chrome.
- [ ] **Facebook** / **WhatsApp**: same notice (WhatsApp often opens links in the real browser; then no notice is correct).
- [ ] After moving to Safari/Chrome, AR works.

## Colour check

- [ ] With a real painting (not the test grid), compare AR against the original photo on another screen.
      Colours should match the photo, not get brighter or darker as you move the phone or change the room lighting
      (the material is unlit).
- [ ] `test-grid` swatches: red, orange, yellow, teal, navy, purple, black, grey are distinguishable and not washed out.
- [ ] Note: the camera feed's exposure affects how the surrounding wall looks. Judge the painting itself.

## Errors and edge cases

- [ ] `ar.html` (no id) → "This link is missing the painting's id." + "Back to the shop".
- [ ] `ar.html?id=does-not-exist` → "We couldn't find that painting…" + "Back to the shop".
- [ ] Slow connection (Chrome DevTools "Slow 4G"): poster shows first, then the model.
- [ ] Portrait and very wide paintings (when you have them): correct proportions in AR.
