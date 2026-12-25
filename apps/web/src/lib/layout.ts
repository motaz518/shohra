// Pure, DOM-free layout model. Used by the shell at runtime and by layout tests.
export type Breakpoint = 'xs' | 'sm' | 'md' | 'lg' | 'xl' | 'uw';
export type NavMode = 'bottom-tabs' | 'sidebar';

export const BREAKPOINTS = {
  xs: 0,
  sm: 480,
  md: 768,
  lg: 1024,
  xl: 1440,
  uw: 1920,
} as const;

/** 320px phones → xs · 480px → sm · 768px tablets → md · 1024px laptops → lg · 1440px desktops → xl */
export function breakpointFor(width: number): Breakpoint {
  if (width >= BREAKPOINTS.uw) return 'uw';
  if (width >= BREAKPOINTS.xl) return 'xl';
  if (width >= BREAKPOINTS.lg) return 'lg';
  if (width >= BREAKPOINTS.md) return 'md';
  if (width >= BREAKPOINTS.sm) return 'sm';
  return 'xs';
}

export interface ShellLayout {
  width: number;
  breakpoint: Breakpoint;
  /** Phones + tablets use bottom tabs + slide-over drawer; laptops and up use a collapsible sidebar. */
  navMode: NavMode;
  showSidebar: boolean;
  showBottomTabs: boolean;
  showCommandBar: boolean;
  gutterPx: number;
  kpiColumns: number;
  mediaColumns: number;
  containerMaxPx: number | null;
  touchMinPx: number;
}

export function shellLayoutFor(width: number): ShellLayout {
  const w = Number.isFinite(width) && width > 0 ? width : 320;
  const bp = breakpointFor(w);
  const navMode: NavMode = w >= BREAKPOINTS.lg ? 'sidebar' : 'bottom-tabs';
  const gutters: Record<Breakpoint, number> = { xs: 16, sm: 20, md: 24, lg: 28, xl: 32, uw: 40 };
  const kpis: Record<Breakpoint, number> = { xs: 1, sm: 2, md: 2, lg: 4, xl: 4, uw: 5 };
  const media: Record<Breakpoint, number> = { xs: 1, sm: 2, md: 3, lg: 3, xl: 4, uw: 5 };
  const maxes: Record<Breakpoint, number | null> = { xs: null, sm: null, md: null, lg: 1320, xl: 1560, uw: 1720 };
  return {
    width: w,
    breakpoint: bp,
    navMode,
    showSidebar: navMode === 'sidebar',
    showBottomTabs: navMode === 'bottom-tabs',
    showCommandBar: navMode === 'sidebar',
    gutterPx: gutters[bp],
    kpiColumns: kpis[bp],
    mediaColumns: media[bp],
    containerMaxPx: maxes[bp],
    // Apple HIG / WCAG friendly minimum touch target.
    touchMinPx: 44,
  };
}

/** Bottom tabs fit at most 5 items; extra routes live in the "More" drawer. */
export const MAX_BOTTOM_TABS = 5;
