/** 文档属性卡片：把 frontmatter 摘要画进 atom 占位 DOM（与公式/图表同一套「渲染器只改 DOM」策略）。 */

import { t } from "../i18n";
import { renderFrontmatter } from "../core/view/frontmatter-view";

/** t() 在调用时读取当前语言，所以切换语言后下一次渲染即生效。 */
export function renderFrontmatterCards(host: HTMLElement): void {
  renderFrontmatter(host, {
    title: (count) => t("props.cardTitle", { count }),
    empty: t("props.cardEmpty"),
    hint: t("props.clickToEdit"),
  });
}
