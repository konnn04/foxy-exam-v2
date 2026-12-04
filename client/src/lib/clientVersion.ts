import { emitTo } from "@tauri-apps/api/event";
import { dialog } from "./dialog";
import { translate } from "./i18n";
import { AppWindow, openPopup } from "./windowNav";

export const CLIENT_VERSION: string = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.0.0";

let shown = false;

/** Server answered 426 CLIENT_OUTDATED: tell the student once, then open the updater window and start the check. */
export async function handleClientOutdated(minVersion?: string): Promise<void> {
  if (shown) return;
  shown = true;
  try {
    await dialog.alert({
      title: translate("update.outdatedTitle"),
      text: translate("update.outdatedText", { version: minVersion ?? "" }),
      tone: "warning",
      confirmLabel: translate("update.outdatedAction"),
    });
    await openPopup(AppWindow.Update);
    await emitTo(AppWindow.Update, "tray://check-update");
  } catch (err) {
    console.error("[client-version] could not open the updater", err);
  } finally {
    shown = false;
  }
}
