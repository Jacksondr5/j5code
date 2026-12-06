import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import type { DesktopEnvironment } from "../app/DesktopEnvironment.ts";
import * as IpcChannels from "../ipc/channels.ts";
import * as DesktopIpc from "../ipc/DesktopIpc.ts";
import { onLocaleChange } from "../i18n/messages.ts";
import { findBarHtml, findMatchesLabel } from "./findBarPage.ts";
import {
  FIND_BAR_COMMAND_CHANNEL,
  FIND_BAR_FOCUS_CHANNEL,
  FIND_BAR_MATCHES_CHANNEL,
  type FindBarCommand,
} from "./findBarProtocol.ts";
import {
  isFindShortcut,
  makeFindController,
  type FindArea,
  type FindController,
} from "./findController.ts";

const controllers = new WeakMap<Electron.WebContents, FindController>();

// Duplicates the markers and frame name in apps/web/src/j5/artifacts/artifactFind.ts.
const ARTIFACT_PREVIEW_FRAME_NAME = "j5-artifact-preview";
const FOCUSED_ARTIFACT_AREA_SCRIPT = `(() => {
  const surface = document.activeElement?.closest("[data-j5-artifacts-surface]");
  if (!surface) return null;
  const rect = (surface.querySelector("[data-j5-artifact-find-area]") ?? surface).getBoundingClientRect();
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
})()`;
// findInPage can clear the page's focus before a script records it, so a close focuses what a
// click on the preview does: the HTML artifact's iframe, or the scroll viewport around the text.
const FOCUS_ARTIFACT_PREVIEW_SCRIPT = `(() => {
  const area = document.querySelector("[data-j5-artifact-find-area]");
  const target = area?.querySelector('iframe[name="${ARTIFACT_PREVIEW_FRAME_NAME}"]') ?? area?.querySelector("[tabindex]");
  target?.focus({ preventScroll: true });
})()`;

const FindAreaSchema = Schema.Struct({
  x: Schema.Finite,
  y: Schema.Finite,
  width: Schema.Finite,
  height: Schema.Finite,
});
const isFindArea = Schema.is(FindAreaSchema);

/** The HTML artifact's iframe, or a frame inside it. Other frames, such as HTML renders, keep their keys. */
function isInArtifactPreviewFrame(frame: Electron.WebFrameMain | null | undefined): boolean {
  for (let current = frame; current?.parent; current = current.parent) {
    if (current.name === ARTIFACT_PREVIEW_FRAME_NAME) return true;
  }
  return false;
}

/**
 * Gives a main window J5's find bar: a page in its own view laid over the window, so
 * `findInPage` leaves the bar's field focused and its own text out of the count.
 */
export function installFindBar(
  window: Electron.BrowserWindow,
  environment: Pick<DesktopEnvironment["Service"], "path" | "dirname" | "platform">,
): void {
  const preload = environment.path.join(environment.dirname, "j5-find-bar-preload.cjs");
  const contents = window.webContents;
  let view: Electron.WebContentsView | null = null;
  let loaded: Promise<void> = Promise.resolve();
  const loadPage = (bar: Electron.WebContents) =>
    bar
      .loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(findBarHtml())}`)
      .catch(() => undefined);
  // The page is built in the UI language, so a switch closes the bar and builds the page again.
  const stopFollowingLocale = onLocaleChange(() => {
    if (view === null || view.webContents.isDestroyed()) return;
    controller.close();
    loaded = loadPage(view.webContents);
  });
  const whenLoaded = (run: (bar: Electron.WebContents) => void) => {
    const bar = view?.webContents;
    if (bar) void loaded.then(() => !bar.isDestroyed() && run(bar));
  };
  const ensureView = () => {
    if (view !== null) return view;
    view = new Electron.WebContentsView({
      webPreferences: {
        preload,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    view.setBackgroundColor("#00000000");
    view.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    view.webContents.on("will-navigate", (event) => event.preventDefault());
    view.webContents.ipc.on(FIND_BAR_COMMAND_CHANNEL, (_event, command: FindBarCommand) => {
      if (command.type === "query") controller.query(String(command.text));
      else if (command.type === "next") controller.next();
      else if (command.type === "previous") controller.previous();
      else if (command.type === "close") controller.close();
    });
    loaded = loadPage(view.webContents);
    return view;
  };

  const controller = makeFindController(
    {
      findInPage: (text, findOptions) => contents.findInPage(text, findOptions),
      stopFindInPage: () => contents.stopFindInPage("clearSelection"),
      restoreFocus: () => {
        contents.focus();
        void contents.executeJavaScript(FOCUS_ARTIFACT_PREVIEW_SCRIPT).catch(() => undefined);
      },
      zoomFactor: () => contents.getZoomFactor(),
      contentSize: () => {
        const [width = 0, height = 0] = window.getContentSize();
        return { width, height };
      },
    },
    {
      show: (bounds) => {
        const bar = ensureView();
        // Adding again also raises it above views added since.
        window.contentView.addChildView(bar);
        bar.setBounds(bounds);
      },
      place: (bounds) => view?.setBounds(bounds),
      hide: () => {
        if (view !== null) window.contentView.removeChildView(view);
      },
      focus: (query, isCurrent) =>
        whenLoaded((bar) => {
          if (!isCurrent()) return;
          bar.focus();
          bar.send(FIND_BAR_FOCUS_CHANNEL, query);
        }),
      matches: (matches) =>
        whenLoaded((bar) => bar.send(FIND_BAR_MATCHES_CHANNEL, findMatchesLabel(matches))),
      isFocused: () =>
        view !== null && !view.webContents.isDestroyed() && view.webContents.isFocused(),
    },
  );
  controllers.set(contents, controller);

  contents.on("found-in-page", (_event, result) => controller.found(result));
  contents.on("did-navigate", () => controller.close({ forget: true }));
  // The app's routes change in the same document.
  contents.on("did-navigate-in-page", (_event, _url, isMainFrame) => {
    if (isMainFrame) controller.close({ forget: true });
  });
  // Ctrl+wheel; menu zoom has no event, and the next resize closes the bar instead.
  contents.on("zoom-changed", () => controller.close());
  window.on("resize", () => controller.relayout());
  // The artifact iframe's keys never reach the page, whose own handler opens the bar for the main frame.
  contents.on("before-input-event", (event, input) => {
    if (!isFindShortcut(input, environment.platform)) return;
    if (!isInArtifactPreviewFrame(contents.focusedFrame)) return;
    event.preventDefault();
    contents
      .executeJavaScript(FOCUSED_ARTIFACT_AREA_SCRIPT)
      .then((area: unknown) => {
        if (isFindArea(area)) controller.open(area);
      })
      .catch(() => undefined);
  });
  window.once("closed", () => {
    stopFollowingLocale();
    if (view !== null && !view.webContents.isDestroyed()) view.webContents.close();
  });
}

/** Opens the bar over `area`; `null`, sent when the Artifacts surface unmounts, closes it. */
export const setFindBar = DesktopIpc.makeIpcMethod({
  channel: IpcChannels.SET_FIND_BAR_CHANNEL,
  payload: Schema.NullOr(FindAreaSchema),
  result: Schema.Void,
  handler: Effect.fn("desktop.ipc.j5.setFindBar")(function* (area: FindArea | null, event) {
    if (event === undefined) return;
    const sender = Electron.webContents.fromId(event.sender.id);
    const controller = sender === undefined ? undefined : controllers.get(sender);
    if (controller === undefined) return;
    yield* Effect.sync(() =>
      area === null ? controller.close({ forget: true }) : controller.open(area),
    );
  }),
});
