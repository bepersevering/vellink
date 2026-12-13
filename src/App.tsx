/**
 * Composition root.
 *
 * A4 moved the state and side effects into the domain hooks under `ui/app`. What is left here is
 * the deliberate part of an App component: decide hook order (dependencies flow top to bottom),
 * derive the handful of view models the JSX needs, and wire components together. The hooks own
 * their own effects, so a future refactor of e.g. exports cannot accidentally break autosave.
 */

import { windowChrome } from "./core/desktop/platform";
import { isDesktop } from "./core/desktop/bridge";
import { goalProgress, dayKey, streakOf } from "./core/goals";
import { TabBar } from "./ui/TabBar";
import { TitleBar } from "./ui/TitleBar";
import { FileDrawer } from "./ui/FileDrawer";
import { SideDrawer } from "./ui/SideDrawer";
import { StatusBar } from "./ui/StatusBar";
import { UpdateNotice } from "./ui/UpdateNotice";
import { CommandPalette } from "./ui/CommandPalette";
import { ExportDialog } from "./ui/ExportDialog";
import { PrintSheet } from "./ui/PrintSheet";
import { TableDialog } from "./ui/TableDialog";
import { IconSprite } from "./ui/Icon";
import { EditorSurface } from "./ui/EditorSurface";
import { RevisionDialog } from "./ui/RevisionDialog";
import { TemplateDialog } from "./ui/TemplateDialog";
import { PropertyDialog } from "./ui/PropertyDialog";
import { LibrarySearchDialog } from "./ui/LibrarySearchDialog";
import { saveStateOf } from "./ui/PluginInstallHost";
import { AppDialogs } from "./ui/AppDialogs";
import { HelpDialogs } from "./ui/HelpDialogs";
import { useDrawerWidths } from "./ui/DrawerGrip";
import { drawerExtras } from "./ui/drawerProps";
import { t } from "./i18n";
import { baseName, useAppModel } from "./ui/app/model";
import { useThemeSettings } from "./ui/app/useThemeSettings";
import { useWorkspace } from "./ui/app/useWorkspace";
import { useTabs } from "./ui/app/useTabs";
import { usePlugins } from "./plugins/usePlugins";
import { useImages } from "./ui/app/useImages";
import { useExportFlow } from "./ui/app/useExportFlow";
import { useLibrary } from "./ui/app/useLibrary";
import { useShortcuts } from "./ui/app/useShortcuts";
import { useOutlineReorder } from "./ui/app/useOutlineReorder";
import { useQuickSwitch } from "./ui/app/useQuickSwitch";
import { QuickSwitchHost } from "./ui/QuickSwitchHost";
import { ConflictHost } from "./ui/ConflictHost";
import { LockHost } from "./ui/LockHost";

export default function App() {
  // Order matters: later hooks capture actions from earlier ones, all of which are stable.
  useDrawerWidths();
  const app = useAppModel();
  const themeActions = useThemeSettings(app);
  const workspace = useWorkspace(app);
  const tabs = useTabs(app);
  const plugins = usePlugins(app);
  const images = useImages(app);
  const exportFlow = useExportFlow(app, images);
  const library = useLibrary(app, tabs);
  const quick = useQuickSwitch(app);
  const shortcuts = useShortcuts(app, { workspace, tabs, exportFlow, library, quick });

  const {
    mode,
    leftOpen,
    rightOpen,
    setLeftOpen,
    setRightOpen,
    setPaletteOpen,
    setSettingsOpen,
    activeId,
    editorMode,
    editorRef,
    active,
    handleStats,
    settings,
    rendererVersion,
    showToast,
    setPropsOpen,
    setActiveTab,
    activeTab,
    outline,
    storage,
    docs,
    tagFilter,
    setTagFilter,
    tagIndex,
    tagMatchedIds,
    stats,
    savedAt,
    liveWatch,
    updater,
    dailyLog,
    exportOpen,
    exportSelection,
    exporting,
    setExportOpen,
    tableOpen,
    setTableOpen,
    paletteOpen,
    theme,
    themePacks,
    settingsOpen,
    setSettings,
    templateOpen,
    setTemplateOpen,
    customTemplates,
    searchOpen,
    setSearchOpen,
    propsOpen,
    revisionOpen,
    setRevisionOpen,
    pluginErrors,
    runtimeReady,
    aiWorking,
    printSheet,
    toast,
    changeMode,
    toggleTheme,
  } = app;
  const {
    createDoc,
    importDocs,
    importRichDocs,
    deleteDoc,
    reorderDocs,
    moveDoc,
    deleteFolder,
    switchFolder,
    revealFolder,
    resolveConflict,
  } = workspace;
  const {
    selectDoc,
    closeDoc,
    jumpTo,
    openNoteHit,
    tabItems,
    searchNotes,
    toggleTabPin,
    moveTabItem,
  } = tabs;
  const {
    plugins: pluginList,
    togglePlugin,
    paletteCommands,
    installOpen,
    setInstallOpen,
    installedIds,
    install: installPlugin,
    remove: uninstallPlugin,
    settingFields,
    changeSetting,
    viewsVersion,
  } = plugins;
  const { handleImages } = images;
  const { runExport } = exportFlow;
  const {
    getLibraryDocs,
    snapshotNow,
    saveCurrentAsTemplate,
    deleteTemplate,
    insertTable,
    restoreRevision,
    applyLibraryReplace,
    saveProperties,
    stopAIEdit,
    activeDoc,
    linkIndex,
    backlinks,
    outgoing,
    openLinkTarget,
    documentRevisions,
  } = library;
  const { importThemePack, deleteThemePack } = themeActions;
  const { runCommand } = shortcuts;
  const extras = drawerExtras(activeId, linkIndex, docs, getLibraryDocs, openNoteHit);

  const activeSummary = activeId ? docs.find((doc) => doc.id === activeId) : undefined;
  const reorderOutline = useOutlineReorder(editorRef, activeDoc?.source ?? "", outline);
  const docTitle = activeDoc?.title ?? "Vellink";

  return (
    <div className={`app ${printSheet ? "has-print-sheet" : ""}`}>
      <IconSprite />
      <TitleBar
        mode={mode}
        theme={theme}
        chrome={windowChrome(isDesktop(), navigator.userAgent)}
        leftOpen={mode === "manage" && leftOpen}
        rightOpen={mode === "manage" && rightOpen}
        docName={docTitle}
        onModeChange={changeMode}
        onThemeToggle={toggleTheme}
        onToggleLeft={() => setLeftOpen((v) => !v)}
        onToggleRight={() => setRightOpen((v) => !v)}
        onOpenPalette={() => setPaletteOpen(true)}
        onOpenSettings={() => setSettingsOpen(true)}
        onRunCommand={runCommand}
      />

      <div className="body">
        <FileDrawer
          docs={(tagMatchedIds ? docs.filter((doc) => tagMatchedIds.has(doc.id)) : docs).map(
            (doc) => ({
              id: doc.id,
              uid: doc.uid,
              title: doc.title,
              dirty: doc.dirty,
              fileName: storage.kind === "files" ? baseName(doc.id) : undefined,
            }),
          )}
          activeId={activeId}
          collapsed={mode === "focus" || !leftOpen}
          onSelect={selectDoc}
          onNew={() => void createDoc()}
          onImport={() => void importDocs()}
          onImportRich={() => void importRichDocs()}
          onDelete={deleteDoc}
          onReorder={storage.kind === "browser" ? reorderDocs : undefined}
          workspaceDir={storage.root}
          onNewInFolder={(dir) => void createDoc(undefined, dir)}
          onMoveDoc={(id, dir) => void moveDoc(id, dir)}
          onDeleteFolder={(dir) => void deleteFolder(dir)}
          onOpenFolder={() => void switchFolder()}
          onRevealFolder={() => void revealFolder()}
          tags={tagIndex.tree}
          activeTag={tagFilter}
          onPickTag={setTagFilter}
        />
        <div className="editor-column">
          {/* Single-file mode shows exactly one document: a tab strip would be noise */}
          {!storage.singleFile && (
            <TabBar
              tabs={tabItems}
              activeId={activeId}
              onSelect={selectDoc}
              onClose={closeDoc}
              onTogglePin={toggleTabPin}
              onMove={moveTabItem}
            />
          )}
          <EditorSurface
            config={app.runtimeConfig}
            ref={editorRef}
            store={active && active.id === activeId ? active.store : null}
            docId={activeId ?? ""}
            docUid={activeSummary?.uid ?? ""}
            docName={docTitle}
            mode={editorMode}
            readOnly={app.locks[activeId ?? ""]?.state === "held"}
            onStats={handleStats}
            typewriter={settings.typewriter}
            focusLines={settings.focusLines}
            settingsVersion={rendererVersion}
            onRunPluginCommand={(id) => runtimeReady?.runCommand(id)}
            locale={app.locale}
            tableWidthStore={app.tableWidthStoreRef.current ?? undefined}
            getEmbedDocs={getLibraryDocs}
            onNotify={showToast}
            onImages={(files) => void handleImages(files)}
            onAnnotateImage={(blob, name) =>
              void handleImages([new File([blob], name, { type: "image/png" })])
            }
            onEditProperties={() => setPropsOpen(true)}
            spellcheck={settings.spellcheck}
            split={settings.splitView}
          />
        </div>
        <SideDrawer
          tab={activeTab}
          collapsed={mode === "focus" || !rightOpen}
          onTabChange={setActiveTab}
          outline={outline}
          onJump={jumpTo}
          onReorderOutline={reorderOutline}
          backlinks={backlinks}
          outgoing={outgoing}
          unresolved={linkIndex.unresolved}
          onOpenDoc={openLinkTarget}
          plugins={pluginList}
          pluginErrors={pluginErrors}
          onTogglePlugin={togglePlugin}
          runtime={runtimeReady}
          notify={showToast}
          installedIds={installedIds}
          onInstallPlugin={() => setInstallOpen(true)}
          onUninstallPlugin={(id) => void uninstallPlugin(id)}
          onRunCommand={(id) => void runtimeReady?.runCommand(id)}
          viewsVersion={viewsVersion}
          {...extras}
        />
      </div>
      <StatusBar
        pluginCount={pluginList.filter((p) => p.enabled).length}
        stats={stats}
        saveState={saveStateOf(app, activeId)}
        savedAt={savedAt}
        docCount={docs.length}
        dirtyCount={docs.filter((doc) => doc.dirty).length}
        storageKind={storage.kind}
        storagePath={storage.root}
        liveWatch={liveWatch}
        lockView={activeId ? app.locks[activeId] : undefined}
        onRetryLock={() => app.setLockRetry((n) => n + 1)}
        version={updater.currentVersion}
        goal={goalProgress(dailyLog[dayKey(new Date())] ?? 0, settings.dailyGoal)}
        streak={streakOf(dailyLog, new Date())}
        onCheckUpdate={() => void updater.check(true)}
      />
      <CommandPalette
        open={paletteOpen}
        commands={[...paletteCommands, ...quick.commands]}
        onClose={() => setPaletteOpen(false)}
        onRun={runCommand}
        searchNotes={searchNotes}
      />
      <QuickSwitchHost quick={quick} onOpen={openNoteHit} />
      <ConflictHost app={app} resolve={resolveConflict} />
      <LockHost app={app} editCopy={workspace.editLockCopy} closeDoc={tabs.closeDoc} />

      <UpdateNotice updater={updater} />
      {aiWorking && (
        <div className="ai-working" role="status">
          <span className="ai-working-dot" aria-hidden="true" />
          <span>{aiWorking}</span>
          <button onClick={stopAIEdit}>{t("ai.stop")}</button>
        </div>
      )}

      <TemplateDialog
        open={templateOpen}
        custom={customTemplates}
        currentSource={activeDoc?.source ?? ""}
        onPick={(tpl) => {
          setTemplateOpen(false);
          void createDoc(tpl);
        }}
        onSaveCustom={saveCurrentAsTemplate}
        onDeleteCustom={deleteTemplate}
        onClose={() => setTemplateOpen(false)}
      />

      <LibrarySearchDialog
        open={searchOpen}
        getDocs={getLibraryDocs}
        tagIndex={tagIndex.perDoc}
        onOpenHit={(id, offset) => {
          setSearchOpen(false);
          openNoteHit(id, offset, 0);
        }}
        onReplace={applyLibraryReplace}
        onClose={() => setSearchOpen(false)}
      />

      <PropertyDialog
        open={propsOpen}
        source={activeDoc?.source ?? ""}
        onSave={saveProperties}
        onClose={() => setPropsOpen(false)}
      />

      <RevisionDialog
        open={revisionOpen}
        docTitle={docTitle}
        revisions={documentRevisions}
        currentSource={activeDoc?.source ?? ""}
        onClose={() => setRevisionOpen(false)}
        onRestore={restoreRevision}
        onSnapshot={snapshotNow}
      />

      <ExportDialog
        open={exportOpen}
        title={docTitle}
        selection={exportSelection}
        busy={exporting}
        onClose={() => setExportOpen(false)}
        onExport={(format, scope, options) => void runExport(format, scope, options)}
      />
      <AppDialogs
        settingsOpen={settingsOpen}
        settings={settings}
        onSettings={setSettings}
        onCloseSettings={() => setSettingsOpen(false)}
        themePacks={themePacks}
        theme={theme}
        onImportThemePack={importThemePack}
        onDeleteThemePack={deleteThemePack}
        onNotify={showToast}
        pluginFields={settingFields}
        onPluginSetting={changeSetting}
        installOpen={installOpen}
        installedIds={installedIds}
        onCloseInstall={() => setInstallOpen(false)}
        onInstall={installPlugin}
      />

      <HelpDialogs state={app} version={updater.currentVersion} />

      <TableDialog open={tableOpen} onClose={() => setTableOpen(false)} onInsert={insertTable} />
      <PrintSheet sheet={printSheet} page={settings.exportPage} customCss={settings.customCss} />

      <div className={`hint ${toast ? "show" : ""}`}>{toast}</div>
    </div>
  );
}
