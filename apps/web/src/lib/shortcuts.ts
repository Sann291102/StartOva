/**
 * The keys that work, as the window "Keyboard shortcuts" lists them. The matching
 * is in useKeyboardShortcuts and in the search window; keep them in step.
 *
 * A key without Ctrl works only while nobody is typing.
 */
export const SHORTCUTS: ReadonlyArray<{ group: string; keys: ReadonlyArray<{ combo: string; description: string }> }> = [
  {
    group: 'Everywhere',
    keys: [
      { combo: 'Ctrl K', description: 'Search' },
      { combo: '?', description: 'This list' },
      { combo: '[', description: 'Open or close the menu' },
      { combo: 'Esc', description: 'Close a window' },
    ],
  },
  {
    group: 'In search',
    keys: [
      { combo: 'Up and Down', description: 'Move' },
      { combo: 'Enter', description: 'Open' },
      { combo: 'Ctrl Enter', description: 'Open in a new tab' },
    ],
  },
  {
    group: 'On the picture of a day in Intelligence',
    keys: [
      { combo: 'Left and Right', description: 'A candle back or on, with the time strip chosen' },
      { combo: 'Home and End', description: 'The first candle, the latest' },
      { combo: 'Esc', description: 'Close the guide, leave full screen' },
    ],
  },
  {
    group: 'Also',
    keys: [
      { combo: 'Ctrl P', description: 'Search' },
      { combo: 'Ctrl Shift F', description: 'Search' },
      { combo: 'Ctrl B', description: 'Open or close the menu' },
      { combo: 'Ctrl /', description: 'This list' },
    ],
  },
];
