/** 命令面板数据与插件卡片类型（真实文档列表由 Workspace 提供）。 */

export interface PluginInfo {
  id: string;
  name: string;
  desc: string;
  tag: string;
  icon: "folder" | "ai" | "chart";
  tone: "i1" | "i2" | "i3";
  enabled: boolean;
}

export interface CommandItem {
  id: string;
  /** i18n key；显示文案经 t() 解析，运行时翻译。 */
  label: string;
  icon:
    | "edit"
    | "ai"
    | "cloud"
    | "file"
    | "folder"
    | "search"
    | "down"
    | "up"
    | "set"
    | "chart"
    | "code"
    | "eye"
    | "sun"
    | "plus";
  hint?: string;
  group: string;
  action: string;
}

export const commands: CommandItem[] = [
  {
    id: "c-find",
    label: "cmd.find",
    icon: "search",
    hint: "⌘F",
    group: "group.recent",
    action: "find",
  },
  {
    id: "c-source",
    label: "cmd.toggleSource",
    icon: "edit",
    hint: "⌘1",
    group: "group.recent",
    action: "source",
  },
  {
    id: "c-new",
    label: "cmd.newDoc",
    icon: "file",
    hint: "⌘N",
    group: "group.recent",
    action: "new-doc",
  },
  {
    id: "c-daily-note",
    label: "cmd.dailyNote",
    icon: "file",
    group: "group.periodic",
    action: "periodic:daily",
  },
  {
    id: "c-weekly-note",
    label: "cmd.weeklyNote",
    icon: "file",
    group: "group.periodic",
    action: "periodic:weekly",
  },
  {
    id: "c-monthly-note",
    label: "cmd.monthlyNote",
    icon: "file",
    group: "group.periodic",
    action: "periodic:monthly",
  },
  {
    id: "c-quarterly-note",
    label: "cmd.quarterlyNote",
    icon: "file",
    group: "group.periodic",
    action: "periodic:quarterly",
  },
  {
    id: "c-yearly-note",
    label: "cmd.yearlyNote",
    icon: "file",
    group: "group.periodic",
    action: "periodic:yearly",
  },
  {
    id: "c-new-template",
    label: "cmd.newFromTemplate",
    icon: "edit",
    group: "group.recent",
    action: "new-from-template",
  },
  {
    id: "c-ai-continue",
    label: "cmd.aiSelContinue",
    icon: "ai",
    group: "group.ai",
    action: "ai-selection-continue",
  },
  {
    id: "c-ai-polish",
    label: "cmd.aiSelPolish",
    icon: "ai",
    group: "group.ai",
    action: "ai-polish",
  },
  {
    id: "c-ai-translate",
    label: "cmd.aiSelTranslate",
    icon: "ai",
    group: "group.ai",
    action: "ai-translate",
  },
  {
    id: "c-save",
    label: "cmd.save",
    icon: "cloud",
    hint: "⌘S",
    group: "group.recent",
    action: "save",
  },
  {
    id: "c-undo",
    label: "cmd.undo",
    icon: "edit",
    hint: "⌘Z",
    group: "group.recent",
    action: "undo",
  },
  {
    id: "c-redo",
    label: "cmd.redo",
    icon: "edit",
    hint: "⌘⇧Z",
    group: "group.recent",
    action: "redo",
  },
  {
    id: "c-continue",
    label: "cmd.aiContinue",
    icon: "ai",
    hint: "⌘J",
    group: "group.recent",
    action: "ai-continue",
  },
  {
    id: "c-import",
    label: "cmd.importDocs",
    icon: "up",
    hint: "⌘⇧O",
    group: "group.recent",
    action: "import",
  },
  {
    id: "c-open-folder",
    label: "cmd.openFolder",
    icon: "folder",
    hint: "⌘O",
    group: "group.recent",
    action: "open-folder",
  },
  {
    id: "c-open-file",
    label: "cmd.openFile",
    icon: "file",
    hint: "⌘⌥O",
    group: "group.recent",
    action: "open-file",
  },
  {
    id: "c-table",
    label: "cmd.insertTable",
    icon: "chart",
    hint: "⌘⇧T",
    group: "group.recent",
    action: "insert-table",
  },
  {
    id: "c-export",
    label: "cmd.export",
    icon: "down",
    hint: "⌘E",
    group: "group.recent",
    action: "export",
  },
  {
    id: "c-copy-source",
    label: "cmd.copySource",
    icon: "code",
    hint: "⌘⇧C",
    group: "group.recent",
    action: "copy-source",
  },
  {
    id: "c-focus-mode",
    label: "cmd.toggleFocusMode",
    icon: "eye",
    group: "group.recent",
    action: "toggle-focus",
  },
  {
    id: "c-theme",
    label: "cmd.toggleTheme",
    icon: "sun",
    group: "group.recent",
    action: "toggle-theme",
  },
  {
    id: "c-search-library",
    label: "cmd.searchLibrary",
    icon: "search",
    hint: "⌘⇧F",
    group: "group.recent",
    action: "search-library",
  },
  {
    id: "c-properties",
    label: "cmd.properties",
    icon: "edit",
    hint: "⌘⇧P",
    group: "group.recent",
    action: "properties",
  },
  {
    id: "c-revisions",
    label: "cmd.revisions",
    icon: "cloud",
    group: "group.recent",
    action: "revisions",
  },
  {
    id: "c-snapshot",
    label: "cmd.snapshot",
    icon: "plus",
    group: "group.recent",
    action: "snapshot",
  },
  {
    id: "c-settings",
    label: "cmd.settings",
    icon: "set",
    hint: "⌘,",
    group: "group.recent",
    action: "settings",
  },
  {
    id: "c-sync",
    label: "cmd.syncAll",
    icon: "cloud",
    hint: "⌘⇧S",
    group: "group.recent",
    action: "sync",
  },
  {
    id: "c-check-update",
    label: "cmd.checkUpdate",
    icon: "cloud",
    hint: "⌘U",
    group: "group.recent",
    action: "check-update",
  },
  {
    id: "c-shortcuts",
    label: "cmd.shortcuts",
    icon: "code",
    group: "group.recent",
    action: "shortcuts",
  },
  {
    id: "c-about",
    label: "cmd.about",
    icon: "eye",
    group: "group.recent",
    action: "about",
  },
];
