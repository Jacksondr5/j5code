/**
 * The 0.0.55 page's pieces: J5 Connect's invitation and People, Fleet with a Crew seat on another
 * machine, the tool rows of a thread that starts work there, and the MCP apps setting beside a
 * thread it changes. Each piece can be put back as it started; whatsNew0052.ts mounts them.
 */
import { select } from "./whatsNew";
import { mountPieces, setPick, type Wire } from "./whatsNew0052";
import {
  CONNECT_HOST,
  initialsOf,
  LOGIN_HOST,
  SERVER as CONNECT_SERVER,
} from "../components/whats-new/people";
import { INBOX_STRINGS, type Locale } from "../components/whats-new/languages";

const one = <T extends HTMLElement = HTMLElement>(root: ParentNode, selector: string) =>
  root.querySelector<T>(selector);

const SERVER_HOST = `${CONNECT_SERVER}.lumenworks.example`;
const INVITE_URL = `${SERVER_HOST}/pair#token=k7Rq2mPz9VwX4bTn`;

// A word joiner after a hyphen keeps a word such as "studio-mac" on one line.
const HYPHEN = /(?<=[\p{L}\p{N}])-(?=[\p{L}\p{N}])/gu;
const keep = (text: string) => text.replaceAll(HYPHEN, "-⁠");

/** Keeps every hyphenated word on the page whole, before the pieces take their Start over copies. */
function keepHyphenatedWords(root: HTMLElement) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: (node) =>
      node.parentElement?.closest("pre, code, script, style, textarea, .mono")
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT,
  });
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const text = node.textContent ?? "";
    if (HYPHEN.test(text)) node.textContent = keep(text);
    HYPHEN.lastIndex = 0;
  }
}

/** A hostname that never breaks: the invite piece's .inv__host is white-space: nowrap. */
const hostSpan = (host: string) => {
  const span = document.createElement("span");
  span.className = "inv__host";
  span.textContent = host;
  return span;
};

/** A typed label in quotes: one line, shortened with "…" when it can't fit, and whole on hover. */
function quotedLabel(label: string) {
  const name = document.createElement("span");
  name.className = "inv__label-name";
  name.title = label;
  name.textContent = keep(`“${label}”`);
  return name;
}

/**
 * PersonCard.tsx: an avatar opens its person's card after a short hover, or on a tap, and closes
 * when the pointer leaves it, on Escape, or on a tap elsewhere.
 */
/** The card opens at its trigger's start, as the app's does, and moves left only as far as its window needs. */
function fitPersonCard(popup: HTMLElement) {
  popup.style.removeProperty("left");
  popup.style.removeProperty("max-width");
  const frame = popup.closest(".app")?.getBoundingClientRect();
  if (!frame) return;
  popup.style.maxWidth = `${Math.min(288, frame.width - 16)}px`;
  const box = popup.getBoundingClientRect();
  const over = box.right - (frame.right - 8);
  if (over > 0) popup.style.left = `${-Math.min(over, box.left - (frame.left + 8))}px`;
}

function wirePersonCards(piece: HTMLElement, signal: AbortSignal) {
  const cards = select(piece, "[data-pcard]");
  const show = (card: HTMLElement, open: boolean) => {
    const popup = one(card, "[data-pcard-popup]");
    if (!popup || popup.hidden === !open) return;
    if (open) for (const other of cards) if (other !== card) show(other, false);
    popup.hidden = !open;
    if (open) fitPersonCard(popup);
    one(card, "[data-pcard-trigger]")?.setAttribute("aria-expanded", String(open));
    if (open) one(card, "[data-hot]")?.removeAttribute("data-hot");
  };
  for (const card of cards) {
    const trigger = one(card, "[data-pcard-trigger]");
    let timer = 0;
    const later = (open: boolean, ms: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => show(card, open), ms);
    };
    card.addEventListener("pointerenter", (event) => {
      if (event.pointerType === "mouse") later(true, 400);
    });
    card.addEventListener("pointerleave", (event) => {
      if (event.pointerType === "mouse") later(false, 100);
    });
    trigger?.addEventListener("click", () => {
      window.clearTimeout(timer);
      show(card, one(card, "[data-pcard-popup]")?.hidden !== false);
    });
    card.addEventListener("keydown", (event) => {
      if (event.key !== "Escape") return;
      show(card, false);
      trigger?.focus();
    });
  }
  document.addEventListener(
    "pointerdown",
    (event) => {
      for (const card of cards) if (!card.contains(event.target as Node)) show(card, false);
    },
    { signal },
  );
}

const reducedMotion = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Work-log rows that open what they name, by id, as the app's rows and groups do. */
function wireWorkLog(piece: HTMLElement) {
  for (const toggle of select(piece, "[data-wl-toggle]")) {
    const target = piece.querySelector<HTMLElement>(`#${toggle.dataset.wlToggle}`);
    if (!target) continue;
    const flip = () => {
      // Used from the keyboard too, so the ring goes here rather than only on a click.
      toggle.removeAttribute("data-hot");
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
          ? keep(`On studio-mac · as of ${state.fresh ? "just now" : "1m"}`)
          : keep("No longer followed on studio-mac");
      const problems = one(seat, "[data-fl-problems]");
      if (problems) problems.hidden = known;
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

  let returnFocus: HTMLElement | null = null;
  const dialogs = select(piece, "[data-fl-dialog]");
  const closeDialogs = () => {
    for (const dialog of dialogs) dialog.hidden = true;
    returnFocus?.focus({ preventScroll: true });
    returnFocus = null;
  };
  const openDialog = (name: string, from: HTMLElement | null) => {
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
    // studio-mac keeps the state the seat had when the link ended; nothing from here reaches it now.
    const awayStatus = one(piece, "[data-fl-away-status]");
    if (awayStatus)
      awayStatus.textContent = state.archived
        ? "Archived"
        : state.running
          ? "Working"
          : "Idle just now";
    const awayActivity = one(piece, "[data-fl-away-activity]");
    if (awayActivity && !state.running) awayActivity.textContent = "Turn ended just now";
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

  // Start over puts the page's own control back too.
  signal.addEventListener("abort", () => {
    if (unlink) unlink.disabled = false;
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

const pickValue = (pick: HTMLElement | null) =>
  pick?.querySelector<HTMLElement>('[role="option"][aria-selected="true"]')?.dataset.value ?? "";

const LEVEL_LABEL: Record<string, string> = {
  viewer: "Viewer",
  collaborator: "Collaborator",
  owner: "Owner",
};

const historyNote = (what: string) =>
  what === "server"
    ? "Sharing the server shares every project and thread on it, including any agents they spawned."
    : "Sharing a project shares every thread in it and its artifacts, including any agents they spawned.";

const FAVICON: Record<string, string> = { "invoice-app": "IA", "billing-api": "BA" };

/** A sentence with the app's level tag in it, built from fixed words only. */
function invitedSentence(target: HTMLElement, what: string, level: string) {
  const tag = document.createElement("span");
  tag.className = "inv__tag";
  tag.textContent = LEVEL_LABEL[level] ?? "";
  const parts: Array<Node | string> = ["You have been invited to "];
  if (what === "server") parts.push(keep(CONNECT_SERVER));
  else {
    const strong = document.createElement("strong");
    strong.textContent = keep(what);
    parts.push(strong);
  }
  parts.push(level === "owner" ? " as an " : " as a ", tag, ".");
  target.replaceChildren(...parts);
}

const wireInvite: Wire = (piece, signal) => {
  wirePersonCards(piece, signal);
  const owner = one(piece, ".inv__owner");
  const scrim = one(piece, "[data-inv-dialog]");
  const whatPick = one(piece, '[data-pick="invite-what"]');
  const levelPick = one(piece, '[data-pick="invite-level"]');
  const label = one<HTMLInputElement>(piece, "[data-inv-label]");
  if (!owner || !scrim || !whatPick || !levelPick) return;
  let mode = "person";

  const views = select(piece, "[data-inv-view]");
  const showView = (name: string) => {
    for (const view of views) view.hidden = view.dataset.invView !== name;
  };
  const screens = select(piece, "[data-inv-screen]");
  const address = one(piece, "[data-inv-address]");
  // Signing in moves on by itself; showing any other screen cancels that.
  let signing = 0;
  signal.addEventListener("abort", () => window.clearTimeout(signing));
  const showScreen = (name: string, url: string) => {
    if (name !== "signing") window.clearTimeout(signing);
    for (const screen of screens) screen.hidden = screen.dataset.invScreen !== name;
    if (address) address.textContent = url;
  };

  const paint = () => {
    const what = pickValue(whatPick);
    const title = one(piece, "[data-inv-title]");
    if (title) title.textContent = what === "server" ? "Share this server" : keep(`Share ${what}`);
    const favicon = one(piece, "[data-inv-favicon]");
    if (favicon) {
      favicon.hidden = what === "server";
      favicon.textContent = FAVICON[what] ?? "";
    }
    const history = one(piece, "[data-inv-history]");
    if (history) history.textContent = historyNote(what);
    // Owner is offered only for the whole server.
    const ownerOption = one(levelPick, '[data-value="owner"]');
    if (ownerOption) ownerOption.hidden = what !== "server";
    if (what !== "server" && pickValue(levelPick) === "owner") setPick(levelPick, "collaborator");
    const person = mode === "person";
    const personFields = one(piece, "[data-inv-person]");
    if (personFields) personFields.hidden = !person;
    const levelControl = one(piece, "[data-inv-level-pick]");
    if (levelControl) levelControl.hidden = !person;
    const levelFixed = one(piece, "[data-inv-level-fixed]");
    if (levelFixed) levelFixed.hidden = person;
    const expiry = one(piece, "[data-inv-expiry-help]");
    if (expiry)
      expiry.textContent = person
        ? "One person, on any of their devices."
        : "Anyone who opens it signs in to join. Nobody new can join after it ends.";
    const warn = one(piece, "[data-inv-warn]");
    if (warn) warn.hidden = !person || pickValue(levelPick) === "viewer";
    // On a project, people who hold the whole server show where their level comes from.
    for (const wider of select(piece, "[data-inv-wider]")) wider.hidden = what === "server";
    for (const here of select(piece, "[data-inv-here]")) here.hidden = what !== "server";
    // Until the invitation is made, the page it will open follows the dialog.
    if (landing?.hasAttribute("data-preview"))
      paintLanding(what, person ? pickValue(levelPick) : "viewer");
  };

  const landing = one(piece, '[data-inv-screen="landing"]');
  const paintLanding = (what: string, level: string) => {
    const sentence = one(piece, "[data-inv-sentence]");
    if (sentence) invitedSentence(sentence, what, level);
    const viewerNote = one(piece, "[data-inv-viewer-note]");
    if (viewerNote) viewerNote.hidden = level !== "viewer";
  };

  whatPick.addEventListener("pick", paint);
  levelPick.addEventListener("pick", paint);
  for (const toggle of select(piece, "[data-inv-mode]")) {
    toggle.addEventListener("click", () => {
      mode = toggle.dataset.invMode ?? "person";
      for (const each of select(piece, "[data-inv-mode]"))
        each.setAttribute("aria-pressed", String(each === toggle));
      paint();
    });
  }

  one(piece, "[data-inv-make]")?.addEventListener("click", () => {
    const what = pickValue(whatPick);
    const level = mode === "anyone" ? "viewer" : pickValue(levelPick);
    const typed = label?.value.trim() ?? "";
    const madeTitle = one(piece, "[data-inv-made-title]");
    if (madeTitle) {
      if (mode === "anyone") madeTitle.textContent = "Invitation for anyone";
      else if (typed === "") madeTitle.textContent = "Invitation for one person";
      else madeTitle.replaceChildren("Invitation for ", quotedLabel(typed));
    }
    const madeDesc = one(piece, "[data-inv-made-desc]");
    if (madeDesc)
      madeDesc.replaceChildren(
        ...(mode === "anyone"
          ? [
              "Anyone new who opens it can sign in with ",
              hostSpan(CONNECT_HOST),
              " and join as a Viewer. People already here keep the access they have.",
            ]
          : [
              "Send it only to the person it's for. They sign in with ",
              hostSpan(CONNECT_HOST),
              " to use it, and the first account to sign in that isn't already on this server is the one that joins. They'll appear under the name their account gives.",
            ]),
      );
    showView("made");
    one(piece, "[data-inv-copy]")?.focus({ preventScroll: true });
    paintLanding(what, level);
    landing?.removeAttribute("data-preview");
    const previewNote = one(piece, "[data-inv-preview-note]");
    if (previewNote) previewNote.hidden = true;
    const signIn = one<HTMLButtonElement>(piece, "[data-inv-signin]");
    if (signIn) {
      signIn.disabled = false;
      signIn.setAttribute("data-hot", "");
    }
    piece.dataset.what = what;
    piece.dataset.level = level;
    showScreen("landing", INVITE_URL);
  });

  const copyLabel = one(piece, "[data-inv-copy-label]");
  // Copy puts the invented link on the clipboard and says whether it got there.
  let copyReset = 0;
  one(piece, "[data-inv-copy]")?.addEventListener("click", () => {
    const report = (text: string) => {
      if (copyLabel) copyLabel.textContent = text;
      window.clearTimeout(copyReset);
      copyReset = window.setTimeout(() => {
        if (copyLabel) copyLabel.textContent = "Copy";
      }, 1500);
    };
    const written = navigator.clipboard?.writeText(`https://${INVITE_URL}`);
    if (!written) return report("Couldn't copy");
    written.then(
      () => report("Copied"),
      () => report("Couldn't copy"),
    );
  });
  one(piece, "[data-inv-back]")?.addEventListener("click", () => {
    showView("form");
    one(piece, "[data-inv-make]")?.focus({ preventScroll: true });
  });

  const reopen = one(piece, "[data-inv-reopen]");
  const page = one(piece, "[data-inv-page]");
  const close = () => {
    scrim.hidden = true;
    owner.toggleAttribute("data-closed", true);
    page?.removeAttribute("aria-hidden");
    if (reopen) {
      reopen.tabIndex = 0;
      reopen.focus({ preventScroll: true });
    }
  };
  for (const done of select(piece, "[data-inv-done], [data-inv-close]"))
    done.addEventListener("click", close);
  reopen?.addEventListener("click", () => {
    scrim.hidden = false;
    owner.toggleAttribute("data-closed", false);
    page?.setAttribute("aria-hidden", "true");
    reopen.tabIndex = -1;
    showView("form");
    one(whatPick, "[data-pick-trigger]")?.focus({ preventScroll: true });
  });

  // Who opens the invitation is picked in the try line, outside the piece: Priya is new, Sam is here.
  // Picking the other name after the invitee has landed takes their window back to the Join page.
  let opener = "new";
  const openers = select(document, "[data-inv-who]");
  const pressOpener = () => {
    for (const button of openers)
      button.setAttribute("aria-pressed", String(button.dataset.invWho === opener));
  };
  pressOpener();
  for (const button of openers)
    button.addEventListener(
      "click",
      () => {
        const who = button.dataset.invWho ?? "new";
        if (who === opener) return;
        opener = who;
        pressOpener();
        const past = screens.find(
          (screen) => !screen.hidden && screen.dataset.invScreen !== "landing",
        );
        if (!past || landing?.hasAttribute("data-preview")) return;
        showScreen("landing", INVITE_URL);
        one(piece, "[data-inv-signin]")?.setAttribute("data-hot", "");
      },
      { signal },
    );
  one(piece, "[data-inv-signin]")?.addEventListener("click", () => {
    showScreen("signing", LOGIN_HOST);
    one(piece, "[data-inv-signing]")?.focus({ preventScroll: true });
    window.clearTimeout(signing);
    signing = window.setTimeout(() => {
      if (opener === "new") return landed();
      showScreen("already", INVITE_URL);
      one(piece, "[data-inv-open-server]")?.focus({ preventScroll: true });
    }, 1500);
  });
  // A Viewer's composer says it can't send, as the app's does (sharing/viewOnlyComposer.logic.ts).
  const showServer = (viewer: boolean) => {
    const prompt = one(piece, "[data-inv-composer]");
    if (prompt)
      prompt.textContent = viewer
        ? "You can read this thread, but not send anything to it."
        : "Ask anything. @ files, $ skills, / commands";
    showScreen("server", SERVER_HOST);
    one(piece, '[data-inv-screen="server"]')?.focus({ preventScroll: true });
  };
  const landed = () => {
    const what = piece.dataset.what ?? "server";
    if (what === "server") return showServer(piece.dataset.level === "viewer");
    const project = one(piece, "[data-inv-shared-project]");
    if (project) project.textContent = keep(what);
    const favicon = one(piece, "[data-inv-shared-favicon]");
    if (favicon) favicon.textContent = FAVICON[what] ?? "";
    const threads = select(piece, "[data-inv-shared-thread]");
    const titles =
      what === "billing-api"
        ? ["Retry failed card charges", "Rate-limit the webhooks"]
        : ["Fix the export totals", "Add a CSV export"];
    threads.forEach((thread, index) => (thread.textContent = keep(titles[index] ?? "")));
    showScreen("shared", SERVER_HOST);
    one(piece, '[data-inv-screen="shared"]')?.focus({ preventScroll: true });
  };
  // Sam is a Viewer of the whole server.
  one(piece, "[data-inv-open-server]")?.addEventListener("click", () => showServer(true));
  paint();
};

const LEVEL_RANK: Record<string, number> = { Owner: 1, Collaborator: 2, Viewer: 3 };

const wirePeople: Wire = (piece, signal) => {
  wirePersonCards(piece, signal);
  const list = one(piece, "[data-ppl-rows]");
  const count = one(piece, "[data-ppl-count]");
  const search = one<HTMLInputElement>(piece, "[data-ppl-search]");
  const clear = one(piece, "[data-ppl-clear]");
  const empty = one(piece, "[data-ppl-empty]");
  if (!list) return;
  const rows = () => select(list, "[data-ppl-person]");
  const filter = () => {
    const query = search?.value.trim().toLowerCase() ?? "";
    let shown = 0;
    for (const row of rows()) {
      const match = (row.dataset.name ?? "").toLowerCase().includes(query);
      row.hidden = !match;
      if (match) shown += 1;
    }
    const total = rows().length;
    if (count)
      count.textContent =
        query === ""
          ? `${total} ${total === 1 ? "person" : "people"}`
          : `${shown} of ${total} people`;
    if (clear) clear.hidden = query === "";
    if (empty) empty.hidden = shown > 0;
  };
  search?.addEventListener("input", filter);
  clear?.addEventListener("click", () => {
    if (search) search.value = "";
    filter();
    search?.focus();
  });

  // Share… opens the Share dialog, which this page draws in the piece above.
  one(piece, "[data-ppl-share]")?.addEventListener("click", () => {
    const invite = one(document, '[data-piece="invite"]');
    if (!invite) return;
    if (one(invite, ".inv__owner")?.hasAttribute("data-closed"))
      one(invite, "[data-inv-reopen]")?.click();
    invite.scrollIntoView({ block: "center", behavior: reducedMotion() ? "auto" : "smooth" });
    one(invite, "[data-pick-trigger]")?.focus({ preventScroll: true });
  });

  const menuButton = one(piece, "[data-ppl-menu-button]");
  const menu = one(piece, "[data-ppl-menu]");
  const subs = select(piece, "[data-ppl-projects]");
  const showMenu = (open: boolean) => {
    if (!menu || !menuButton) return;
    menu.hidden = !open;
    menuButton.setAttribute("aria-expanded", String(open));
    for (const sub of subs) sub.hidden = true;
    if (open) one(menu, '[role="menuitem"]')?.focus();
  };
  menuButton?.addEventListener("click", () => showMenu(menu?.hidden !== false));
  for (const toggle of select(piece, "[data-ppl-submenu]")) {
    toggle.addEventListener("click", () => {
      const sub = one(piece, `[data-ppl-projects="${toggle.dataset.pplSubmenu}"]`);
      for (const other of subs) if (other !== sub) other.hidden = true;
      if (!sub) return;
      sub.hidden = !sub.hidden;
      toggle.setAttribute("aria-expanded", String(!sub.hidden));
      if (!sub.hidden) one(sub, '[role="menuitem"]')?.focus();
    });
  }
  menu?.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    showMenu(false);
    menuButton?.focus();
  });
  document.addEventListener(
    "pointerdown",
    (event) => {
      const target = event.target as Node;
      if (menu && !menu.hidden && !menu.contains(target) && !menuButton?.contains(target))
        showMenu(false);
    },
    { signal },
  );

  const row = one(piece, '[data-ppl-person="leo"]');
  const nameOf = () => row?.dataset.name ?? "";
  const dialog = one(piece, "[data-ppl-dialog]");
  const title = one(piece, "[data-ppl-dialog-title]");
  const desc = one(piece, "[data-ppl-dialog-desc]");
  const warn = one(piece, "[data-ppl-dialog-warn]");
  const input = one<HTMLInputElement>(piece, "[data-ppl-rename-input]");
  const confirm = one(piece, "[data-ppl-confirm]");
  let onConfirm: (() => void) | null = null;
  const closeDialog = () => {
    if (dialog) dialog.hidden = true;
    onConfirm = null;
    if (row?.isConnected) menuButton?.focus({ preventScroll: true });
    else search?.focus({ preventScroll: true });
  };
  const ask = (options: {
    title: string;
    desc: ReadonlyArray<string>;
    warn?: boolean;
    rename?: boolean;
    confirm: string;
    destructive?: boolean;
    run: () => void;
  }) => {
    showMenu(false);
    if (!dialog || !title || !desc || !confirm) return;
    title.textContent = keep(options.title);
    desc.replaceChildren(
      ...options.desc.map((line) => {
        const paragraph = document.createElement("p");
        paragraph.textContent = keep(line);
        return paragraph;
      }),
    );
    desc.hidden = options.desc.length === 0;
    if (warn) {
      warn.hidden = options.warn !== true;
      const name = nameOf();
      const lead = one(warn, "[data-ppl-warn-lead]");
      if (lead)
        lead.textContent = `You are giving ${name} the ability to talk to and control an AI agent on your device.`;
      const rest = one(warn, "[data-ppl-warn-rest]");
      if (rest)
        rest.textContent = `Make sure you trust them. Anything the agent can do, ${name} can ask it to do.`;
    }
    if (input) {
      input.hidden = options.rename !== true;
      input.value = nameOf();
    }
    confirm.textContent = options.confirm;
    confirm.classList.toggle("ppl__destructive", options.destructive === true);
    onConfirm = options.run;
    dialog.hidden = false;
    (options.rename ? input : one(dialog, "[data-ppl-cancel]"))?.focus({ preventScroll: true });
  };
  one(piece, "[data-ppl-cancel]")?.addEventListener("click", closeDialog);
  dialog?.addEventListener("keydown", (event) => {
    if (event.key === "Escape") closeDialog();
    if (event.key === "Enter" && event.target === input) confirm?.click();
  });
  confirm?.addEventListener("click", () => {
    const run = onConfirm;
    closeDialog();
    run?.();
  });

  const sortRows = () => {
    // As People sorts: by level, then by name.
    const sorted = rows().toSorted(
      (left, right) =>
        Number(left.dataset.rank) - Number(right.dataset.rank) ||
        (left.dataset.name ?? "").localeCompare(right.dataset.name ?? ""),
    );
    list.append(...sorted);
  };

  for (const item of select(piece, "[data-ppl-make]")) {
    item.addEventListener("click", () => {
      const level = item.dataset.pplMake ?? "Viewer";
      const scope = item.dataset.pplScope ?? "server";
      const name = nameOf();
      ask({
        title: `Make ${name} ${level} on ${scope === "server" ? "the whole server" : scope}?`,
        desc: [historyNote(scope)],
        warn: level !== "Viewer",
        confirm: `Make ${level}`,
        run: () => {
          if (!row) return;
          const summary = one(row, "[data-ppl-summary]");
          if (summary)
            summary.textContent = keep(
              `${level} on ${scope === "server" ? "whole server" : scope}`,
            );
          row.dataset.rank = String(LEVEL_RANK[level] ?? 4);
          sortRows();
          // Holding a level now, Leo's row is like the others: this page offers no menu there.
          one(row, ".ppl__menuwrap")?.remove();
          search?.focus({ preventScroll: true });
        },
      });
    });
  }

  one(piece, "button[data-ppl-rename]")?.addEventListener("click", () => {
    const name = nameOf();
    ask({
      title: `Rename ${name}`,
      desc: [
        "What people and agents on this server call them. Their earlier messages keep the name they had.",
      ],
      rename: true,
      confirm: "Rename",
      run: () => {
        const next = input?.value.trim() ?? "";
        if (!row || next === "") return;
        row.dataset.name = next;
        const label = one(row, "[data-ppl-name]");
        if (label) label.textContent = keep(next);
        // The colour comes from the person id, so only the initials change.
        for (const avatar of select(row, "[data-pcard-avatar] > span"))
          avatar.textContent = initialsOf(next);
        const card = one(row, "[data-pcard-name]");
        if (card) card.textContent = keep(next);
        one(row, "[data-pcard-trigger]")?.setAttribute("aria-label", next);
        one(row, "[data-pcard-popup]")?.setAttribute("aria-label", next);
        menuButton?.setAttribute("aria-label", `More actions for ${next}`);
      },
    });
  });

  // Leo has an account, so he's named by it and can't be renamed until his sign-in is removed.
  one(piece, "button[data-ppl-unsign]")?.addEventListener("click", () => {
    const name = nameOf();
    ask({
      title: `Remove ${name}'s sign-in?`,
      desc: [
        "This signs out every device that signed in as leo@lumenworks.example.",
        `${name} stays on ${CONNECT_SERVER} with the same levels, and devices paired by link keep working.`,
        "If that account signs in again, it will be waiting to be let in, like any new account.",
      ],
      confirm: "Remove sign-in",
      destructive: true,
      run: () => {
        if (!row) return;
        for (const item of select(piece, "[data-ppl-unsign]")) item.remove();
        for (const item of select(piece, "[data-ppl-rename]")) item.hidden = false;
        const signIn = one(row, "[data-ppl-signin]");
        if (signIn) signIn.hidden = false;
        one(row, "[data-pcard-email]")?.remove();
      },
    });
  });

  one(piece, "[data-ppl-remove]")?.addEventListener("click", () => {
    const name = nameOf();
    ask({
      title: `Remove ${name}? Everything they reach is taken away, every device paired as them is signed out at once and their unused links stop working. Their messages stay under their name.`,
      desc: [],
      confirm: "Remove person",
      destructive: true,
      run: () => {
        row?.remove();
        filter();
      },
    });
  });
};

/**
 * Settings › Language beside the Inbox: a language relabels both windows from the app's own
 * strings, and the ask can be answered into the Answered shelf.
 */
const wireLanguages: Wire = (piece) => {
  const pick = one(piece, '[data-pick="language"]');
  const reset = one(piece, "[data-lng-reset]");
  const count = one(piece, "[data-lng-count]");
  const reply = one<HTMLTextAreaElement>(piece, "[data-lng-reply]");
  const send = one<HTMLButtonElement>(piece, "[data-lng-send]");
  const setLocale = (locale: Locale) => {
    const strings = INBOX_STRINGS[locale];
    for (const window of select(piece, "[data-lng-window]")) window.lang = locale;
    for (const element of select(piece, "[data-l10n]"))
      element.textContent = keep(strings[element.dataset.l10n ?? ""] ?? "");
    for (const element of select(piece, "[data-l10n-placeholder]"))
      element.setAttribute("placeholder", strings[element.dataset.l10nPlaceholder ?? ""] ?? "");
    for (const element of select(piece, "[data-l10n-aria]"))
      element.setAttribute("aria-label", strings[element.dataset.l10nAria ?? ""] ?? "");
    if (pick) pick.dataset.pickLabel = strings.language;
    setPick(pick, locale);
    if (reset) reset.hidden = locale === "en";
  };
  pick?.addEventListener("pick", (event) => setLocale((event as CustomEvent<Locale>).detail));
  reset?.addEventListener("click", () => {
    setLocale("en");
    one(pick ?? piece, "[data-pick-trigger]")?.focus();
  });

  // Refresh reads the Inbox again: the button waits while it does.
  const refresh = one<HTMLButtonElement>(piece, "[data-lng-refresh]");
  refresh?.addEventListener("click", () => {
    refresh.disabled = true;
    window.setTimeout(() => (refresh.disabled = false), 600);
  });

  reply?.addEventListener("input", () => {
    if (send) send.disabled = reply.value.trim() === "";
  });
  send?.addEventListener("click", () => {
    const ask = one(piece, "[data-lng-ask]");
    if (ask) ask.hidden = true;
    const empty = one(piece, "[data-lng-empty]");
    if (empty) empty.hidden = false;
    const shelf = one(piece, "[data-lng-shelf]");
    if (shelf) shelf.hidden = false;
    if (count) count.dataset.l10n = "questionsOpen0";
    setLocale((one(piece, "[data-lng-window]")?.lang || "en") as Locale);
    one(shelf ?? piece, "summary")?.focus({ preventScroll: true });
  });
};

/** The hero story's Play again: the window plays its sequence once more. */
function wireReplay(root: HTMLElement) {
  for (const button of select(root, "[data-replay]")) {
    button.addEventListener("click", () => {
      const vignette = button.closest<HTMLElement>("[data-vignette]");
      if (!vignette) return;
      vignette.removeAttribute("data-play");
      void vignette.offsetWidth;
      vignette.setAttribute("data-play", "");
    });
  }
}

export function startPieces0055(root: HTMLElement) {
  keepHyphenatedWords(root);
  wireReplay(root);
  mountPieces(root, {
    fleet: wireFleet,
    "remote-tools": wireRemoteTools,
    "mcp-apps": wireMcpApps,
    invite: wireInvite,
    people: wirePeople,
    languages: wireLanguages,
  });
}
