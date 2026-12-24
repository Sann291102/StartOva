import type { ThemeName } from '../store/workspaceStore';

export interface SearchResult {
  id: string;
  title: string;
  subtitle?: string;
  /** Where it leads, for "open in a new tab". A command has none. */
  href?: string;
  action: () => void;
}

/** Everything a provider needs to actually DO something (navigate, mutate
 *  workspace state) without importing hooks into a plain lib module. */
export interface SearchContext {
  navigate: (href: string) => void;
  setSelectedSymbol: (symbol: string) => void;
  setTheme: (theme: ThemeName) => void;
  toggleSidebar: () => void;
  openNotifications: () => void;
  openShortcutsHelp: () => void;
  resetLayout: () => void;
  newWorkspaceTab: () => void;
  askAssistant: (question: string) => void;
}

export interface SearchProvider {
  id: string;
  label: string;
  search: (query: string, ctx: SearchContext) => SearchResult[];
}
