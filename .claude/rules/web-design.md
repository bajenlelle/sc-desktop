---
paths:
  - "apps/web/src/app/**"
  - "apps/web/src/components/**"
  - "**/apps/web/src/app/**"
  - "**/apps/web/src/components/**"
---

# Web design system

Loaded because you touched a web screen or component. The full system is
`docs/web-design-system.md`; read it before designing a new screen. The short version:

- **Every row or card has a picture anchor:** a league portrait, a crest, a real video frame or a big number. No text-only rows, no placeholders, no grey explanatory paragraphs. Each row gets one meta line.
- **One hero per screen** in `type-hero` (condensed Archivo). Titles use `type-title` (the platform font). Figures are tabular.
- **Colour:**
  - the warm neutral ground;
  - **ink for the action and for selection** (ink buttons, ink chips, a 2 px ink outline on a chosen tile);
  - neutral fills (`bg-fill-1/2`) for hover, press, the current row and menu highlights;
  - cyan only for the brand, links and focus rings;
  - the player's team colour (`useTeamColour`) only on what is theirs.
- **Reuse the parts:** `Button size="xl"`, `FocusedStep`, `ChoiceTiles`, `TeamPicker`, `PlayFace`, `HairlineList`/`ProfileRow`, chips/`SegmentedControl`, `Switch`, `EmptyState` (with `ghost`), poster grid, story card. The table in section 5 of the doc says where each lives.
- **Copy:** sv + en through `useCopy`, Swedish first, short and outcome-first.
- **Motion:** springs from `lib/motion.ts`, one entrance per screen, playful only in proportion. Test at 375 px, in light and dark, and with reduced motion.
- **Process:** invoke the `apple-design` skill as `CLAUDE.md` says, and run the checklist in section 1 of the doc before shipping.
