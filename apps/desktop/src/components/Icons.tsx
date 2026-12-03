// One stroke-icon family (SF Symbols-like weight) so toolbar and rail read as one system.
const paths: Record<string, string> = {
  brush: 'M16 3.5 20.5 8 10 18.5 5.5 14Z M5.5 14 3.5 20.5 10 18.5',
  eraser: 'M8.5 19.5h11 M4.2 15.3l8.5-8.5a2 2 0 0 1 2.8 0l3.7 3.7a2 2 0 0 1 0 2.8l-6.9 6.9H8.5l-4.3-4.3a2 2 0 0 1 0-2.8Z M9 10.7l5.8 5.8',
  remove: 'M12 3v2.5 M12 18.5V21 M3 12h2.5 M18.5 12H21 M6.3 6.3l1.8 1.8 M15.9 15.9l1.8 1.8 M6.3 17.7l1.8-1.8 M15.9 8.1l1.8-1.8 M9.5 12a2.5 2.5 0 1 0 5 0 2.5 2.5 0 1 0-5 0',
  upscale: 'M4 9V4h5 M15 4h5v5 M20 15v5h-5 M9 20H4v-5 M9.5 14.5l5-5 M10.5 9.5h4v4',
  sparkles: 'M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8Z M18.5 15l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8Z',
  home: 'M4 11.5 12 4.5l8 7 M6.5 9.5V19.5h11V9.5',
  undo: 'M9 14 4 9l5-5 M4 9h10.5a5.5 5.5 0 0 1 0 11H11',
  redo: 'M15 14l5-5-5-5 M20 9H9.5a5.5 5.5 0 0 0 0 11H13',
  gear: 'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z M19.4 13.6l1.5 1.2-2 3.4-1.8-.6a7.6 7.6 0 0 1-2.2 1.3l-.3 1.9h-4l-.3-1.9a7.6 7.6 0 0 1-2.2-1.3l-1.8.6-2-3.4 1.5-1.2a7.7 7.7 0 0 1 0-2.6l-1.5-1.2 2-3.4 1.8.6a7.6 7.6 0 0 1 2.2-1.3l.3-1.9h4l.3 1.9a7.6 7.6 0 0 1 2.2 1.3l1.8-.6 2 3.4-1.5 1.2a7.7 7.7 0 0 1 0 2.6Z',
  share: 'M12 15V3.5 M7.5 8 12 3.5 16.5 8 M5 12.5v6.5a1.5 1.5 0 0 0 1.5 1.5h11a1.5 1.5 0 0 0 1.5-1.5v-6.5',
  compare: 'M12 3v18 M4 5.5h5v13H4Z M15 5.5h5v13h-5Z',
  minus: 'M5 12h14',
  plus: 'M12 5v14 M5 12h14',
  fit: 'M4 9V4h5 M20 9V4h-5 M4 15v5h5 M20 15v5h-5',
  select: 'M5 4.5h3 M11 4.5h2 M16 4.5h3v3 M19.5 11v2 M19.5 16v3h-3 M13 19.5h-2 M8 19.5H5v-3 M4.5 13v-2 M4.5 8V5',
  close: 'M6 6l12 12 M18 6 6 18',
  check: 'M5 12.5 10 17.5 19 7',
  keyboard: 'M3.5 7.5h17v10h-17Z M7 11h.01 M10.5 11h.01 M14 11h.01 M17 11h.01 M8 14.5h8',
  folder: 'M3.5 7.5V18a1.5 1.5 0 0 0 1.5 1.5h14a1.5 1.5 0 0 0 1.5-1.5V9a1.5 1.5 0 0 0-1.5-1.5h-7l-2-2.5H5A1.5 1.5 0 0 0 3.5 6.5Z',
  photo: 'M4 5.5h16v13H4Z M4 15.5l4.5-4.5 4 4 2.5-2.5 5 5 M15.5 9.5h.01',
  cutout: 'M8 7.5a4 4 0 1 1 8 0v1a4 4 0 0 1-8 0Z M5 20.5c.8-3.5 3.6-5.5 7-5.5s6.2 2 7 5.5 M3.5 3.5h3 M17.5 3.5h3 M3.5 3.5v3 M20.5 3.5v3',
  sliders: 'M4 7h10 M18 7h2 M16 5v4 M4 17h4 M12 17h8 M10 15v4 M4 12h6 M14 12h6 M12 10v4',
  clock: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17Z M12 7.5V12l3 2',
  stack: 'M12 3.5 20.5 8 12 12.5 3.5 8Z M3.5 12 12 16.5 20.5 12 M3.5 16 12 20.5 20.5 16',
  trash: 'M5 7h14 M10 7V5h4v2 M7 7l1 12h8l1-12',
};

export function Icon({name, size = 18}: {name: keyof typeof paths | string; size?: number}) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7}
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={paths[name] ?? ''} />
    </svg>
  );
}
