/**
 * The 0.0.55 page's pieces: Fleet with a Crew seat on another machine, the tool rows of a thread
 * that starts work there, and the MCP apps setting beside a thread it changes. Each piece can be
 * put back as it started; whatsNew0052.ts mounts them.
 */
import { select } from "./whatsNew";
import { mountPieces, setPick, type Wire } from "./whatsNew0052";

const one = <T extends HTMLElement = HTMLElement>(root: ParentNode, selector: string) =>
  root.querySelector<T>(selector);

/** Work-log rows that open what they name, by id, as the app's rows and groups do. */
function wireWorkLog(piece: HTMLElement) {
  for (const toggle of select(piece, "[data-wl-toggle]")) {
    const target = piece.querySelector<HTMLElement>(`#${toggle.dataset.wlToggle}`);
    if (!target) continue;
    const flip = () => {
      const open = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", String(open));
      target.hidden = !open;
    };
    toggle.addEventListener("click", flip);
    if (toggle.tagName !== "BUTTON")
      toggle.addEventListener("keydown", (event) => {
        if (event.target !== toggle || (event.key !== "Enter" && event.key !== " ")) return;
        event.preventDefault();
        flip();
      });
  }
}

const SEATS = ["builder", "web", "ios"] as const;

const wireFleet: Wire = (piece, signal) => {
  const window_ = one(piece, ".fl__window:not(.fl__window--away)");
  if (!window_) return;
  const state = { running: true, linked: true, archived: false, fresh: false };
  const initialActivity = new Map(
    select(piece, "[data-fl-agent]").map((row) => [
      row.dataset.flAgent ?? "",
      one(row, "[data-fl-activity]")?.textContent ?? "",
    ]),
  );
  const row = (id: string) => one(piece, `[data-fl-agent="${id}"]`);
  const followed = (id: string) => id !== "ios" || state.linked;
  const seatRunning = (id: string) => state.running && followed(id);

  const facts = (id: string) => {
    const known = followed(id);
    const status = one(row(id) ?? piece, "[data-fl-status]")?.textContent ?? "?";
    const activity = one(row(id) ?? piece, "[data-fl-activity]")?.textContent ?? "";
    const lines = known
      ? [
          `Status: ${status}`,
          `Environment read: ${state.fresh ? "just now (2:15 PM)" : "1m ago (2:14 PM)"}`,
          `Provenance: ${id === "captain" ? "Unrecorded." : "Spawned by an agent."}`,
          "Owes 0",
          id === "captain" ? "Awaiting 1" : "Awaiting 0",
          `Last activity: ${activity}`,
          "Problems",
          "No measured problems.",
        ]
      : [
          "Status: The live Fleet read has not provided this fact.",
          "Environment read: 1m ago (2:14 PM)",
          "Provenance: Spawned by an agent.",
          "Owes 0",
          "Awaiting 0",
          "Last activity: The live Fleet read has not provided this fact.",
          "Problems",
          "Runtime facts are unavailable.",
        ];
    return lines;
  };

  const paintFacts = () => {
    for (const agent of select(piece, "[data-fl-agent]")) {
      const body = one(agent, "[data-fl-facts-body]");
      if (!body || body.hidden) continue;
      body.replaceChildren(
        ...facts(agent.dataset.flAgent ?? "").map((text) => {
          const line = document.createElement("p");
          line.textContent = text;
          return line;
        }),
      );
    }
  };

  const paint = () => {
    for (const id of SEATS) {
      const seat = row(id);
      if (!seat) continue;
      const status = one(seat, "[data-fl-status]");
      const activity = one(seat, "[data-fl-activity]");
      const known = followed(id);
      if (status) status.textContent = !known ? "?" : state.running ? "Working" : "Idle just now";
      if (activity)
        activity.textContent = !known
          ? ""
          : state.running
            ? (initialActivity.get(id) ?? "")
            : "Turn ended just now";
      if (id !== "ios") continue;
      const where = one(seat, "[data-fl-where]");
      if (where)
        where.textContent = known
          ? `On studio-mac · as of ${state.fresh ? "just now" : "1m"}`
          : "No longer followed on studio-mac";
      const problems = one(seat, "[data-fl-problems]");
      if (problems) problems.hidden = known;
      const open = one<HTMLButtonElement>(seat, "[data-fl-open]");
      if (open) {
        // A seat this machine no longer follows has no thread here to open.
        open.disabled = !known;
        if (!known) open.removeAttribute("data-hot");
      }
    }
    const counts = new Map<string, number>();
    for (const id of SEATS) {
      const label = !followed(id) ? "unknown" : seatRunning(id) ? "working" : "idle";
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    const summary = one(piece, "[data-fl-summary]");
    if (summary)
      summary.textContent = [...counts].map(([label, count]) => `${count} ${label}`).join(" · ");
    const running = SEATS.some(seatRunning);
    const stop = one(piece, "[data-fl-stop]");
    if (stop) stop.hidden = !running;
    for (const [index, consequence] of select(piece, "[data-fl-consequence]").entries())
      consequence.hidden = !seatRunning(SEATS[index] ?? "builder");
    const confirm = one(piece, '[data-fl-confirm="archive"]');
    if (confirm) confirm.textContent = running ? "Archive anyway" : "Archive";
    paintFacts();
  };

  const views = select(piece, "[data-fl-view]");
  const back = one(document, "[data-fl-back]");
  const show = (view: string) => {
    for (const each of views) each.hidden = each.dataset.flView !== view;
    if (back) back.hidden = view !== "thread";
  };
  one(piece, '[data-fl-open="ios"]')?.addEventListener("click", () => {
    show("thread");
    back?.focus({ preventScroll: true });
  });
  back?.addEventListener(
    "click",
    () => {
      show("roster");
      one(piece, '[data-fl-open="ios"]')?.focus({ preventScroll: true });
    },
    { signal },
  );

  let returnFocus: HTMLElement | null = null;
  const dialogs = select(piece, "[data-fl-dialog]");
  const closeDialogs = () => {
    for (const dialog of dialogs) dialog.hidden = true;
    returnFocus?.focus({ preventScroll: true });
    returnFocus = null;
  };
  const openDialog = (name: string, from: HTMLElement | null) => {
    show("roster");
    returnFocus = from;
    const dialog = one(piece, `[data-fl-dialog="${name}"]`);
    if (!dialog) return;
    dialog.hidden = false;
    one(dialog, "[data-fl-cancel]")?.focus({ preventScroll: true });
  };
  for (const dialog of dialogs) {
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog || (event.target as Element).closest("[data-fl-cancel]"))
        closeDialogs();
    });
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Escape") closeDialogs();
    });
  }

  const unlink = one<HTMLButtonElement>(document, "[data-fl-unlink]");
  unlink?.addEventListener("click", () => openDialog("unlink", unlink), { signal });
  one(piece, '[data-fl-confirm="unlink"]')?.addEventListener("click", () => {
    state.linked = false;
    closeDialogs();
    if (unlink) unlink.disabled = true;
    const away = one(piece, "[data-fl-away]");
    if (away) away.hidden = false;
    paint();
    one(piece, "[data-fl-summary]")?.closest("li")?.scrollIntoView({ block: "nearest" });
  });

  one(piece, "[data-fl-stop]")?.addEventListener("click", () => {
    state.running = false;
    state.fresh = state.linked;
    paint();
    one(piece, "[data-fl-archive]")?.focus({ preventScroll: true });
  });

  const archive = one(piece, "[data-fl-archive]");
  archive?.addEventListener("click", () => openDialog("archive", archive));
  one(piece, '[data-fl-confirm="archive"]')?.addEventListener("click", () => {
    state.archived = true;
    state.running = false;
    for (const dialog of dialogs) dialog.hidden = true;
    returnFocus = null;
    const crew = one(piece, "[data-fl-crew]");
    if (crew) crew.hidden = true;
    const anchor = one(piece, "[data-fl-anchor]");
    if (anchor) anchor.hidden = true;
    const count = one(piece, "[data-fl-count]");
    if (count) count.textContent = "1 agent across 1 project";
    const retired = one(piece, "[data-fl-retired]");
    if (retired) retired.hidden = false;
    one(piece, "[data-fl-retired-toggle]")?.focus({ preventScroll: true });
    paint();
  });

  for (const [toggleSelector, bodySelector] of [
    ["[data-fl-retired-toggle]", "[data-fl-retired-list]"],
    ["[data-fl-retired-row]", "[data-fl-retired-body]"],
  ] as const) {
    const toggle = one(piece, toggleSelector);
    const body = one(piece, bodySelector);
    toggle?.addEventListener("click", () => {
      const open = toggle.getAttribute("aria-expanded") !== "true";
      toggle.setAttribute("aria-expanded", String(open));
      if (body) body.hidden = !open;
    });
  }

  const crewToggle = one(piece, "[data-fl-crew-toggle]");
  crewToggle?.addEventListener("click", () => {
    const open = crewToggle.getAttribute("aria-expanded") !== "true";
    crewToggle.setAttribute("aria-expanded", String(open));
    const members = one(piece, "[data-fl-members]");
    if (members) members.hidden = !open;
  });

  for (const button of select(piece, "[data-fl-facts]")) {
    button.addEventListener("click", () => {
      const open = button.getAttribute("aria-expanded") !== "true";
      button.setAttribute("aria-expanded", String(open));
      const body = button.nextElementSibling as HTMLElement | null;
      if (body) body.hidden = !open;
      paintFacts();
    });
  }

  one(piece, "[data-fl-refresh]")?.addEventListener("click", () => {
    window_.toggleAttribute("data-refreshing", false);
    void window_.offsetWidth;
    window_.toggleAttribute("data-refreshing", true);
    state.fresh = state.linked;
    const read = one(piece, "[data-fl-read]");
    if (read) read.textContent = "2:15 PM";
    paint();
  });

  // Start over puts the page's own controls back too.
  signal.addEventListener("abort", () => {
    if (unlink) unlink.disabled = false;
    if (back) back.hidden = true;
  });
  paint();
};

const wireRemoteTools: Wire = (piece) => wireWorkLog(piece);

const wireMcpApps: Wire = (piece) => {
  wireWorkLog(piece);
  const thread = one(piece, "[data-mcp-thread]");
  const pick = one(piece, '[data-pick="mcp-display"]');
  const reset = one(piece, "[data-mcp-reset]");
  if (!thread || !pick) return;
  const apps = select(thread, "[data-mcp-app]");
  const setMode = (mode: string) => {
    thread.dataset.mode = mode;
    if (reset) reset.hidden = mode === "inline";
    // Whether a line is open isn't kept: each one starts closed.
    for (const app of apps) {
      app.removeAttribute("data-open");
      one(app, "[data-mcp-line]")?.setAttribute("aria-expanded", "false");
    }
  };
  pick.addEventListener("pick", (event) => setMode((event as CustomEvent<string>).detail));
  reset?.addEventListener("click", () => {
    setPick(pick, "inline");
    setMode("inline");
    one(pick, "[data-pick-trigger]")?.focus();
  });
  for (const app of apps) {
    const line = one(app, "[data-mcp-line]");
    line?.addEventListener("click", () => {
      const open = !app.hasAttribute("data-open");
      app.toggleAttribute("data-open", open);
      line.setAttribute("aria-expanded", String(open));
    });
  }
};

export function startPieces0055(root: HTMLElement) {
  mountPieces(root, { fleet: wireFleet, "remote-tools": wireRemoteTools, "mcp-apps": wireMcpApps });
}
