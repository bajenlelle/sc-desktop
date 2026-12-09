---
paths:
  - "apps/mobile/src/**"
  - "**/apps/mobile/src/**"
---

# Mobile design system

Loaded because you touched the mobile app. The house look is `docs/web-design-system.md`; section 9 is
the phone. The short version:

- **A picture on every row:** `ClipFrame` (a real frame from the clip), `PlayFace` (league portrait), a
  crest, or a big number. No hash-coloured covers, no text-only rows, one meta line.
- **One hero per screen** in Barlow Condensed (`displayStyle`); titles in `titleStyle(size)`.
- **Ink for actions and selection** (`Button` default, `size="xl"` for the one action), neutral fills
  for press, cyan only for links and focus, the player's team colour only on what is theirs.
- **Chrome:** the app's own tab bar and glass buttons; glass never on content.
- **Copy:** Swedish and English through `useCopy` and `lib/i18n/messages/`; dates through `lib/format-lang.ts`.
- **Haptics** only for meaning; springs from `lib/motion.ts`; check Reduce Motion and large text.
- **App Store:** no outbound links, no plan tier (see `app/(app)/(tabs)/highlights/index.tsx`'s header).
- **Gotchas:** Reanimated views ignore `className`; no `aspectRatio` on a `Pressable`; no `mixBlendMode`
  on expo-image.
