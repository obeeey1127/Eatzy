# Design: Eatzy（易吃）

The locked design system for `@eatzy/mobile` (iOS, Android, and Expo Web). Every screen, sheet, and component reads `apps/mobile/src/theme/tokens.ts` and obeys this contract. Change it intentionally; this file is the rule.

## System
- **Direction**: Contemporary Chinese Editorial Kitchen Ledger（当代东方家宴手账）— derived from the `品牌 logo.jpeg` seal (raw xuan paper, carved ink Songti strokes, single dry-brush cinnabar mark).
- **Genre**: editorial · **Scope**: app screen (React Native + Expo Router, 27 routes)
- **Theme**: custom (`brand` preserved & elevated · vibe: "quiet xuan paper, sharp ink, single cinnabar seal")
- **Axes**: warm xuan-paper ladder / Songti display + PingFang body / restrained cinnabar seal · **posture**: Restrained (cinnabar <= 5% of viewport)
- **Pre-emit critique**: P5 H5 E5 S5 R5 V4 · weakest: V, family-kitchen domain naturally shares paper warmth; differentiated by replacing pill-and-card soup with crisp square-seal geometry, hairline ledger dividers, zero emoji icons, and flat paper-well layering.

## Tokens
`apps/mobile/src/theme/tokens.ts` is the single source of truth (no raw hex or `rgba()` literals outside it).

```css
/* Hallmark · shape: app screen · genre: editorial · theme: Eatzy Xuan Ledger (brand) · posture: restrained · redesign: full · v2.0.0 */
:root {
  /* Paper ladder (no pure #fff or #000) */
  --color-paper: #F4EFE4;         /* bg: raw xuan canvas */
  --color-paper-2: #FBF8F1;       /* bgCard: clean ledger sheet */
  --color-paper-3: #EAE2D2;       /* bgSunken: inset paper well (borderless) */
  --color-paper-press: #E2D8C4;   /* bgPressed: tactile paper press */

  /* Ink & hairline rules (WCAG AA >= 4.5:1 for all body/caption text) */
  --color-ink: #1F1D1B;           /* primary charcoal ink (>14:1) */
  --color-ink-2: #4C463E;         /* secondary ink (>7.5:1) */
  --color-muted: #756D62;         /* caption / helper ink (>=4.6:1 on paper-2) */
  --color-rule: #DFD6C5;          /* 1px hairline ledger rule */
  --color-rule-strong: #C9BFA9;   /* emphasized structural divider / secondary button border */

  /* Restrained signals */
  --color-accent: #B53824;        /* cinnabar seal: primary CTA, unread count, active mark */
  --color-accent-press: #952C1B;
  --color-accent-ink: #FBF8F1;    /* onCinnabar */
  --color-accent-wash: #F4E4DE;
  --color-accent-wash-press: #EAD2C8;
  --color-accent-line: #DFB5A9;

  --color-moss: #3F6240;          /* confirmed / bought / cooking (>=6.2:1) */
  --color-moss-wash: #E6EFE5;
  --color-moss-line: #B8CEB6;

  --color-amber: #9A6315;         /* pending / wish / dietary caution (>=4.8:1) */
  --color-amber-wash: #F6ECD7;
  --color-amber-line: #DEC493;

  /* Typography */
  --font-display: "Songti SC", Georgia, serif;
  --font-body: "PingFang SC", system-ui, sans-serif;
  --font-outlier: "Menlo", monospace; /* tabular numerals & timers only */

  /* Square-seal geometry (no pill overload) */
  --radius-xs: 4px;               /* seal badges */
  --radius-sm: 8px;               /* chips, thumbs, inner wells */
  --radius-control: 10px;         /* buttons, inputs, segmented bar */
  --radius-card: 12px;            /* ledger sheets */
  --radius-sheet: 20px;           /* bottom sheet top corners */
  --radius-round: 999px;          /* avatars & circular icon buttons ONLY */
  --rule-hair: 1px;
  --shadow-card: none;            /* cards use hairline border, never border + shadow */
}
```

## Surface & Component Rules
1. **Surface ladder, zero card-in-card**: Canvas (`bg`) → Ledger sheet (`bgCard` + 1px `line`, zero drop shadow) → Inside a sheet, separate sections with `1px line` hairlines or borderless `bgSunken` paper wells. Never nest a bordered card inside a card.
2. **One primary button per viewport**: Primary uses solid `cinnabar` with `radius.control` (10pt). Secondary uses `bgCard` + `lineStrong` border + `ink` text. Ghost uses no fill/border. Danger uses `cinnabarWash` + `cinnabarLine` + `cinnabar` text. Never place two solid cinnabar CTAs side by side.
3. **Square-seal badges (`TagBadge`)**: `radius.xs` (4pt), subtle wash fill, no heavy saturated border except chef seal mark. Never pill-shaped rainbow borders.
4. **Zero emoji icons**: All UI icons come from `lucide-react-native` (`strokeWidth={1.75}`) or `apps/mobile/src/components/icons.tsx`. Never use Unicode emojis (`🔥 🥩 🥬 🏠 ⏰ 🔍 ⚙️ 📅 🌟`) as UI icons.
5. **No template punctuation**: No glued `→` arrows in buttons/links (use `ChevronRight` or plain verbs), no decorative status dots, no eyebrows announcing headings.
6. **Hard Eatzy runtime invariants**:
   - Single `<BottomSheet>` step-machine per screen (never nested `<Modal>` or same-tick close+open).
   - Every touch target >= 44pt real `minHeight` (unclipped by parent).
   - Never bare-import `expo-notifications` (always `notifications-safe.ts`).
   - TabBar keeps explicit comfortable height and bottom padding so icons and labels never clip on iOS/Android/Web.

## Motion
- Character: calm & deliberate (`fast: 140ms`, `base: 220ms`, `sheet: 260ms`). `transform` and `opacity` only. No bounce on standard UI states. Tab switches remain instant (`animation: 'none'`).

## Exports
- React Native / Expo source of truth: `apps/mobile/src/theme/tokens.ts`
