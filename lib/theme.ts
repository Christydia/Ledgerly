export const THEME_STORAGE_KEY = 'ledgerly-theme'

export const THEME_IDS = ['grove', 'ocean', 'plum', 'sunset'] as const
export type ThemeId = (typeof THEME_IDS)[number]

/** Runs before hydration so the saved theme never flashes the default palette. */
export const themeInitScript = `try{var t=localStorage.getItem('${THEME_STORAGE_KEY}');if(t&&${JSON.stringify([...THEME_IDS])}.indexOf(t)>-1){document.documentElement.dataset.theme=t}}catch(e){}`
