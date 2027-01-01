// Small stroke icons (24px grid, drawn for Hepi). Decorative: always paired with text or an aria-label.
const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${body}</svg>`;

export const ICONS = {
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  minimise: svg('<path d="M5 12h14"/>'),
  send: svg('<path d="M5 12h13M13 6l6 6-6 6"/>'),
  stop: svg('<rect x="6" y="6" width="12" height="12" rx="2"/>'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  done: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),
  working: svg('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3" fill="currentColor"/>'),
  waiting: svg('<circle cx="12" cy="12" r="8"/>'),
  failed: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5v.01"/>'),
  skipped: svg('<circle cx="12" cy="12" r="8"/><path d="M8 12h8"/>'),
  attention: svg('<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17v.01"/>'),
  form: svg('<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h3"/>'),
  eye: svg('<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  doc: svg('<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4M9 12h6M9 16h6"/>'),
  search: svg('<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>'),
  mic: svg('<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21"/>'),
  pen: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>'),
  ear: svg('<path d="M7 9a5 5 0 0 1 10 0c0 3-3 4-3 7a3 3 0 0 1-5.5 1.5"/><path d="M10 9.5a2 2 0 0 1 4 0"/>'),
  settings: svg('<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>'),
};

/** The Hepi logo mark: an H with a smiling crossbar, plus a focus dot. Colours follow the panel theme. */
export const MARK = `<svg viewBox="0 0 128 128" aria-hidden="true" focusable="false">
  <path d="M42 34v60M81 34v60" stroke="currentColor" stroke-width="13" stroke-linecap="round" fill="none"/>
  <path d="M42 59q19.5 25 39 0" stroke="currentColor" stroke-width="13" stroke-linecap="round" fill="none"/>
  <circle class="dot" cx="100" cy="30" r="8"/></svg>`;
