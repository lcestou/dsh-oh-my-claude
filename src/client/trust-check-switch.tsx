// Settings: the workspace trust check's switch, beside the test gate's row: both guard what a
// folder's own files can make Claude Code run.
import { t, useLocale } from "./i18n.js";
import { useHintValue } from "./hints.js";
import { Switch } from "./switch.js";
import { T } from "./shared.js";
import type { ClientCtx } from "./shared.js";
import { TestGateRow } from "./test-gate-settings.js";
import { TRUST_CHECK_KEY, trustValueOn } from "../trust-check.js";

/** The switch over the `trustCheck` hint. A box whose hints never set it reads as
 *  `TRUST_CHECK_DEFAULT`, so flipping that constant moves every such box. Applies at a session's
 *  next spawn, and the card at its next open. */
export function TrustCheckSwitch() {
  useLocale();
  const [value, set] = useHintValue(TRUST_CHECK_KEY);
  const on = trustValueOn(value);

  return (
    <div
      data-omc-trust-check-switch=""
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 12,
        fontSize: 13,
        marginBottom: 12,
      }}
    >
      <div>
        <div>{t("main.settingsUi.trustTitle")}</div>
        <div style={{ color: T.faint, fontSize: 12 }}>{t("main.settingsUi.trustDesc")}</div>
      </div>
      <Switch on={on} onChange={(next) => set(next)} label={t("main.settingsUi.trustTitle")} />
    </div>
  );
}

/** The test gate's row and the trust switch, mounted as one so the Settings card's list stays the
 *  length it was. */
export function GuardRows({ ctx }: { ctx: ClientCtx }) {
  return (
    <>
      <TestGateRow ctx={ctx} />
      <TrustCheckSwitch />
    </>
  );
}
