import { Icon, type IconName } from "./Icon";
import { t, getLocale } from "../i18n";
import type { DocStats } from "./Editor";
import type { SaveState } from "../core/workspace-storage";
import type { LockView } from "../core/file-lock";
import type { GoalProgress } from "../core/goals";

interface Props {
  pluginCount: number;
  stats: DocStats;
  /** 当前文档的落盘状态。 */
  saveState: SaveState | "dirty";
  savedAt: number | null;
  docCount: number;
  dirtyCount: number;
  /** 文档存在本地文件夹还是浏览器里。 */
  storageKind: "files" | "browser";
  storagePath: string | null;
  /** 目录实时监听是否可用（不可用时退回定时检查）。 */
  liveWatch?: boolean;
  /** 当前文档的文件锁状态。 */
  lockView?: LockView;
  /** 点击锁徽标重新尝试获取。 */
  onRetryLock?: () => void;
  /** 当前构建版本号，显示在右下角，点一下手动检查更新。 */
  version: string;
  /** 今日写作目标进度；goal 为 0 时不显示该组件。 */
  goal: GoalProgress;
  /** 连续写作天数（含今天；今天未写时允许从昨天续）。 */
  streak: number;
  onCheckUpdate: () => void;
}

function saveLabel(state: SaveState | "dirty", savedAt: number | null): string {
  if (state === "saving") return t("status.saving");
  if (state === "error") return t("status.saveFailed");
  if (state === "dirty") return t("status.dirty");
  if (savedAt) {
    const time = new Date(savedAt).toLocaleTimeString(getLocale(), {
      hour: "2-digit",
      minute: "2-digit",
    });
    return t("status.savedAt", { time });
  }
  return t("status.saved");
}

export function StatusBar({
  pluginCount,
  stats,
  saveState,
  savedAt,
  docCount,
  dirtyCount,
  storageKind,
  storagePath,
  liveWatch = false,
  lockView,
  onRetryLock,
  version,
  goal,
  streak,
  onCheckUpdate,
}: Props) {
  const icon: IconName = saveState === "error" ? "cloud" : "check";
  const goalOn = goal.goal > 0;
  const lockLabel =
    !lockView || lockView.state === "idle"
      ? null
      : lockView.state === "held"
        ? t("status.lockHeld", { owner: lockView.info?.owner ?? "unknown" })
        : lockView.state === "owned"
          ? t("status.lockOwned")
          : t("status.lockUnavailable");
  return (
    <footer className="statusbar">
      <div className={`status-i ${saveState}`}>
        <Icon name={icon} />
        {saveLabel(saveState, savedAt)}
      </div>
      <div className="status-i">
        <Icon name="file" />
        {t("status.docs", { count: docCount, dirty: dirtyCount })}
      </div>
      <div className="status-i" title={storagePath ?? undefined}>
        <Icon name="folder" />
        {storageKind === "files" ? t("status.storageLocal") : t("status.storageBrowser")}
      </div>
      {storageKind === "files" && (
        <div className="status-i" title={t("status.watchHint")}>
          <Icon name="eye" />
          {liveWatch ? t("status.watchLive") : t("status.watchPoll")}
        </div>
      )}
      {lockLabel && (
        <button
          className={`status-i lock ${lockView?.state ?? "idle"}`}
          onClick={onRetryLock}
          title={t("status.lockRetry")}
        >
          <Icon name="lock" />
          {lockLabel}
        </button>
      )}
      <div className="sp" />
      {goalOn && (
        <div
          className={`goal ${goal.done ? "done" : ""}`}
          title={
            t("status.goalHint", { written: goal.written, goal: goal.goal }) +
            (streak > 1 ? `\n${t("status.streak", { days: streak })}` : "")
          }
        >
          <span className="goal-bar" aria-hidden="true">
            <span className="goal-fill" style={{ width: `${goal.percent}%` }} />
          </span>
          <span className="goal-text">
            {goal.done
              ? t("status.goalDone", { goal: goal.goal })
              : t("status.goal", { written: goal.written, goal: goal.goal })}
          </span>
        </div>
      )}
      <div>
        {t("status.lineChars", {
          line: stats.line,
          chars: stats.chars.toLocaleString(),
        })}
      </div>
      <div title={t("status.readingHint")}>{t("status.reading", { minutes: stats.reading })}</div>
      <div title={t("status.pmSource", { pm: stats.pm, source: stats.source })}>
        UTF-8　Markdown　PM {stats.pm} ⇄ src {stats.source}
      </div>
      <div className="status-i">
        <Icon name="plug" />
        {t("status.pluginsEnabled", { count: pluginCount })}
      </div>
      <button className="status-version" onClick={onCheckUpdate} title={t("status.checkUpdate")}>
        v{version}
      </button>
    </footer>
  );
}
