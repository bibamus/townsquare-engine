# UI/UX

Status: future feature (post-MVP roadmap item 5, plus storyteller tooling from item 4).

Make the client pleasant to use for a full evening of play, on desktop and mobile, for both
players and the storyteller.

## Current state

- React + Tailwind, single dark theme, generic token visuals.
- Room page: a full-screen game table. The town square fills the screen; an identity card sits
  top-left, a toolbar top-right (mic, deafen, camera, _Players_ dialog with room code /
  participants, and the
  storyteller's _Setup_ dialog), and phase / alive count / room code bottom-right. Panels open as
  drawers from edge rails: _Game_, _Voice_ and _Chat_ on the left; _Characters_, _Night order_
  (storyteller, at night) and _Grimoire_ (storyteller; opens when a seat is clicked) on the right.
- Responsive only at a basic level; no sounds, notifications or onboarding.

## Planned

### Layout

- [x] Game-first layout: the town square takes the main area; panels move into tabs or
      collapsible sections (e.g. _Game_, _Voice_, _Chat_, _Script_) instead of one long
      sidebar
- [x] Phase-aware UI: show what matters now (night order at night, nominations and the vote
      during the day, setup only in setup) and hide the rest
- [x] Voting overlay on the town square (clock hand, raised hands, tally) instead of a
      separate panel
- [x] Unread badges for chat, whispers and private info

### Mobile

- [ ] Portrait layout: town square on top, bottom sheet / tab bar for panels
- [ ] Touch-friendly token and hand-raise targets; push-to-talk as a large hold button
- [ ] Keep the screen awake during a game (Screen Wake Lock API) where supported

### Storyteller tools

- [ ] Night walkthrough: step through the night order, highlight the current seat, open the
      matching info composer and 1:1 voice channel in one click
- [ ] Quick actions on tokens (kill/revive, reminders, drunk/poisoned) via context menu or
      long press instead of the seat editor only
- [ ] Drag and drop to reorder seats and place reminder tokens
- [ ] Keyboard shortcuts for frequent actions (next phase, open vote, mute all)
- [x] Hidden night deaths: at night the storyteller marks seats as _Dies at dawn_; only the
      storyteller sees the mark, and the deaths happen for everyone when the day begins

### Players

- [ ] Onboarding: join flow with mic check and device picker before entering the room
- [ ] Short in-app help for nominating, voting and whispering
- [ ] Optional sounds and browser notifications (nominated, private info received, vote
      reaches you, private call request)
- [x] Private notes on the town square: a guessed character and own reminder tokens per seat
      (_Notes…_ in the seat menu), shown dashed and only to the player who wrote them
- [x] Raise a hand to speak (toolbar button or `Space`): everyone sees the queue with each
      player's place in line; the storyteller can lower hands. A hand that is up when a
      nomination opens counts as a vote for players who can vote, and `Space` toggles the
      vote while a nomination is open

### Accessibility

- [ ] Full keyboard navigation of the town square and grimoire
- [ ] Screen reader labels for seats, tokens and vote state; announce phase changes
- [ ] Colour-independent team/alignment markers, WCAG AA contrast, `prefers-reduced-motion`

### Look and feel

- [ ] Themes (dark/light, high contrast)
- [ ] i18n of the UI (role texts come from scripts/role libraries and stay untranslated)
- [ ] Custom token art from role library `image` fields and operator-provided theme assets

## Constraints

- No official artwork, logos or branding (see the legal section of the
  [MVP plan](../mvp-plan.md)); everything shipped must be original or permissively licensed.
- No role-specific UI: anything role-dependent must come from script/role library data.

## Open questions

- Component library (e.g. Radix primitives, MIT) or keep hand-rolled Tailwind components?
- Which device should be the design baseline: phone portrait or desktop?
