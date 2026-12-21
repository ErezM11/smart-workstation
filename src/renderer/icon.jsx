const paths = {
  work: 'M3 7h18v13H3z M8 7V4h8v3 M3 12c5 4 13 4 18 0 M12 13v3',
  gaming: 'M7.5 7h9c2.5 0 3.5 2.3 4 4.5l1 4a2 2 0 0 1-3.4 2l-2.6-2.7h-7L6 17.5a2 2 0 0 1-3.5-2l1-4c.5-2.2 1.5-4.5 4-4.5Z M7.5 9v5 M5 11.5h5 M15 11h.01M17.5 13h.01',
  personal: 'M12 4 3.5 11h2v9h13v-9h2z M10 20v-6h4v6',
  code: 'm8 7-5 5 5 5m8-10 5 5-5 5m-2-13-4 16',
  music: 'M4 13v-2a8 8 0 0 1 16 0v2 M4 13h4v7H6a2 2 0 0 1-2-2z M20 13h-4v7h2a2 2 0 0 0 2-2z',
  book: 'M12 6v14 M12 6c-3-2-6-2-9-1v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1Z',
  creative: 'm14 5 5 5 M4 20l1-5L17 3l4 4L9 19z M13 20h8',
  star: 'm12 3 2.7 5.6 6.2.9-4.5 4.4 1.1 6.2-5.5-3-5.5 3 1.1-6.2-4.5-4.4 6.2-.9z',
};

export function WorkspaceGlyph({ name }) {
  return <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d={paths[name]} />
  </svg>;
}
