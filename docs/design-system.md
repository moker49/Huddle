# Design system

Use Material Design 3 as the design reference. The browser implementation uses semantic HTML, [shared CSS](../src/web/style.css) and Material Design Icons.

## Color and type

Keep semantic colors in CSS custom properties. Use surface and panel roles for the page and controls, ink and muted for text, primary for actions and the accent pair for prominent and selected controls. Preserve light and dark color schemes. Use the system font, clear headings, readable supporting text and a 4px spacing grid.

## Interactions

- Keep the layout usable on narrow browsers and constrain the content width on large screens.
- Use one search field for members and huddles. Show selectable avatars in a horizontal rail. Preserve focus while toggling a member and expose the selected state with aria-pressed.
- Use filled icons where available. Supply an accessible label for every icon button. Pair huddle icons with title text and use an initial when no icon is selected.
- Use HTML forms, visible focus rings and keyboard-operable controls. Ensure dialogs have a clear exit and support Escape.
- Place the primary creation action within reach without obscuring the last list item. Keep the message composer visible while history scrolls.
- Distinguish system activity from messages, group related messages and keep reply context readable.

## Verification

Check keyboard navigation, touch targets, text scaling, long names, empty states, errors, light and dark themes and compact browser layouts. Review any new pattern against Material guidance before adding a custom control.
