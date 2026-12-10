// Original line-art navigation for the unofficial Pillar UI customization.
// These paths are not copied from Zashboard or from the screenshot.
export const NAV_ICON_PATHS = {
  nav_grid: "M5 3h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm11 0h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM5 14h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2Zm11 0h3a2 2 0 0 1 2 2v3a2 2 0 0 1-2 2h-3a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2Z",
  nav_globe: "M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 3c-4.5 4.2-4.5 13.8 0 18m0-18c4.5 4.2 4.5 13.8 0 18M3.6 8.7c5.2 1.6 11.6 1.6 16.8 0M3.6 15.3c5.2-1.6 11.6-1.6 16.8 0",
  nav_arrows: "M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4",
  nav_document: "M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9l-6-6Zm0 0v6h6M8 13h8m-8 4h5",
  nav_settings: "m10 3 .6-1h2.8l.6 1 .4 2 1.3.7 1.9-.7 1.2.2 1.4 2.4-.4 1.2-1.5 1.3v1.8l1.5 1.3.4 1.2-1.4 2.4-1.2.2-1.9-.7-1.3.7-.4 2-.6 1h-2.8l-.6-1-.4-2-1.3-.7-1.9.7-1.2-.2-1.4-2.4.4-1.2 1.5-1.3v-1.8L3.8 9.8l-.4-1.2L4.8 6.2 6 6l1.9.7 1.3-.7.4-2Zm5.5 9a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0Z",
} as const;
export type NavIconName = keyof typeof NAV_ICON_PATHS;
