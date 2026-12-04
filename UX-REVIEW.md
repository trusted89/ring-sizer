# Ring Sizer public experience review

Reviewed December 4, 2026 against the existing Ring Sizer and two public references:
[Measure Ring Size](https://measureringsize.com/) and
[Moon Magic Ring Sizer](https://ringsizer.moonmagic.com/).

## What matters in the first minute

| Flow | Useful pattern | What we do differently |
| --- | --- | --- |
| Measure Ring Size | Names the physical tools before starting and supports sizing without an existing ring. | Make users choose by what they have, show the required tools in that method, and keep the conversion table off the critical path. |
| Moon Magic | Instructs users to look straight down and match the inner ring edge; gives one task at a time. | Put the choice ahead of calibration. Keep the no-ring method usable with a paper strip and ruler, without a card or calibration. Support desktop as well as mobile. |
| Previous Ring Sizer | Shows the photo evidence, rejects weak inputs, remembers screen calibration, and supplies sample images. | Preserve these strengths without opening on a printer requirement, showing a pile of sample choices, or downloading the vision engine for a card or ruler estimate. |

## Product and implementation

- Open with the screen method for an existing ring; show “Finger” and “Photo” as parallel routes. On phones and desktops the same three tasks are available. The diagram teaches inside rather than outside diameter.
- Keep the card calibration, fitting guardrails, stored calibration and image measurement algorithms intact. The paper-and-ruler route only converts a user-entered circumference on the supported size chart and never invents a confidence interval.
- Keep the photo wizard, four samples, print-size correction and camera opt-in. Download OpenCV only when an actual photo or live camera path needs it. Leave unclear photos unmeasured.
- Keep the tool free of account creation, analytics integrations and image uploads. Label results estimates and put the seller-chart check next to the answer, not only in the notes.
- Use keyboard-reachable controls, native dialogs, visible focus, semantic section headings and status announcements. Check narrow layouts, back navigation, multiple photos and missing inputs.

## What not to claim

This improves workflow, not proven measurement accuracy. The photo checks and existing test assets are retained. A browser test can confirm the calculation, rendering, rejection and privacy flows, not how accurately someone physically matches a ring or prints the sheet. The existing camera-card option stays experimental. Before advertising sizing precision, compare against known-size rings and a physical gauge, including narrow and wide bands, across several phones. Use the seller’s chart for purchases.

## Visual and reference pass

Method diagrams now show the physical match: the card’s straight edges, the ring’s inside edge, the paper strip on a ruler, and the printed marker beside a ring. The separate size reference converts a known inside diameter or circumference without a camera. It reuses the same ISO and approximate US/Canada chart, labels user input separately from derived values, and remains out of the first-time flow. These are reference conversions, not a calibrated gauge or an accuracy claim.

## Minimal visual pass

The public entry leads with Ring, Finger and Photo. The current method has one action and a diagram sized to teach the physical match rather than a long introduction. Reference conversions, the full sizing chart, and calibration or photo caveats remain reachable without competing with the first action. Photo results lead with the reading or retake, with processing and detailed checks behind a disclosure. The site remains static and client-side; this visual redesign does not change repository visibility or licensing.
