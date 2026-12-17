import React, { useState, useEffect, useRef, useCallback } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter";
import "@fontsource-variable/newsreader/opsz.css";
import "@fontsource-variable/newsreader/opsz-italic.css";
import "./style.css";
import {Automations} from "./automations.jsx";
import { api } from "./api.mjs";
import { refreshQueue } from "./refresh-queue.mjs";
import { resolveFileLink } from "./file-links.mjs";
import { installListCopy } from "./list-copy.mjs";
import { mergeContextSnapshots } from "./context.mjs";
import { serverClock } from "./clock.mjs";
import { createTurnSound } from "./turn-sound.mjs";
import { Icon, Mark, Modal } from "./components.jsx";
import { ChatPane } from "./chat-pane.jsx";
import { ChatRow } from "./chat-row.jsx";
import {
  ShellMenu,
  TerminalRow,
  TerminalSession,
  TerminalView,
} from "./terminal-session.jsx";
import { terminalGroups } from "./terminal-groups.mjs";
import { BrowserPane } from "./browser-pane.jsx";
import { RulesModal, ReviewerSettingsForm } from "./rules-modal.jsx";
import { SkillsModal } from "./skills-modal.jsx";
import { ReportsModal } from "./reports-modal.jsx";
import { UsageGlance } from "./usage-glance.jsx";
import { ClaudeResets } from "./claude-resets.jsx";
import { ClaudeSignIn } from "./claude-sign-in.jsx";
import { OpenRouterSettings } from "./openrouter-settings.jsx";
import { readPendingRestart, useRestartProgress } from "./restart-progress.jsx";
import {
  activeChats,
  attentionCount,
  cursorMonthlyReset,
  cursorResetLabel,
  pinnedChats,
  recentChats,
  sidebarOrder,
  usageVerificationLabel,
  workspacePeers,
  workspacePeersLabel,
} from "./status.mjs";
import { keepPendingMessages, readAllPending } from "./outbox.mjs";
import { unusedClosedChats } from "./discard.mjs";
import { applyWork, verbLabels } from "../core/steps.mjs";
import { ResizeHandle, useSidebarLayout } from "./sidebar-layout.jsx";
import {
  changeFolders,
  folderPage,
  INITIAL_CHAT_LIMIT,
  folderStorageKey,
  openFolderIds,
  readExpandedFolders,
} from "./sidebar-folders.mjs";
import {
  canOpenAnother,
  closePane,
  focusedPane,
  focusPane,
  initialPanes,
  movePane,
  openBeside,
  openInFocused,
  openTerminal,
  parseSearch,
  readLayout,
  readPanes,
  restoreLayout,
  saveLayout,
  savePanes,
  setPaneChat,
  showHome,
  toSearch,
  visibleCount,
  visiblePanes,
} from "./panes.mjs";

const terminalsKey = "harness.terminals.open.v1";
const projectsKey = "harness.projects.open.v1";
const recentsKey = "harness.recents.open.v1";
const NO_DIRECTORY = "no-directory";
const folderOfChat = (chat) =>
  chat?.directoryless ? NO_DIRECTORY : chat?.project_id;
function loadSectionOpen(key) {
  try {
    return localStorage.getItem(key) !== "false";
  } catch {
    return true;
  }
}

function loadExpandedFolders() {
  try {
    return readExpandedFolders(localStorage.getItem(folderStorageKey));
  } catch {
    return null;
  }
}

// The host names this page's script by the build it served (/app.js?v=…).
const loadedBuild = new URL(
  document.querySelector('script[src*="app.js"]')?.src ?? location.href,
).searchParams.get("v");

function App() {
  const [automationDraft, setAutomationDraft] = useState(null);
  const [reportId, setReportId] = useState(null);
  useEffect(() => {
    const show = e => { setAutomationDraft(e.detail); setModal("automations"); };
    window.addEventListener("automation-draft", show);
    return () => window.removeEventListener("automation-draft", show);
  }, []);
  const [turnSound] = useState(createTurnSound);
  const [soundEnabled, setSoundEnabled] = useState(turnSound.isEnabled);
  useEffect(() => turnSound.listen(setSoundEnabled), [turnSound]);
  const [state, setState] = useState({
      projects: [],
      conversations: [],
      providers: [],
    }),
    [ready, setReady] = useState(false),
    [needsPair, setNeedsPair] = useState(false),
    [pair, setPair] = useState(""),
    [error, setError] = useState(""),
    [toastKind, setToastKind] = useState("error");
  const [chats, setChats] = useState({}),
    [view, setView] = useState(() => initialPanes()),
    [paneDrop, setPaneDrop] = useState(null),
    [selectedProject, setSelectedProject] = useState(""),
    [expandedFolders, setExpandedFolders] = useState(loadExpandedFolders),
    [archivedOpen, setArchivedOpen] = useState([]),
    [folderLimits, setFolderLimits] = useState({}),
    [terminalsOpen, setTerminalsOpen] = useState(() =>
      loadSectionOpen(terminalsKey),
    ),
    [projectsOpen, setProjectsOpen] = useState(() =>
      loadSectionOpen(projectsKey),
    ),
    [recentsOpen, setRecentsOpen] = useState(() => loadSectionOpen(recentsKey)),
    [windowVisible, setWindowVisible] = useState(
      () => document.visibilityState === "visible",
    );
  const [panel, setPanel] = useState("review"),
    [fileOpen, setFileOpen] = useState(null),
    [overlayPanel, setOverlayPanel] = useState(false),
    [sidebar, setSidebar] = useState(false),
    [modal, setModal] = useState(null),
    [online, setOnline] = useState(true),
    [busy, setBusy] = useState(false),
    [savingHistory, setSavingHistory] = useState(false);
  const {
    layout,
    setLayout,
    mobile,
    docked,
    columnBudget,
    leftWidth,
    rightWidth,
    leftMax,
    rightMax,
  } = useSidebarLayout(view.panes.length);
  const sidebarVisible = mobile ? sidebar : layout.leftOpen;
  const usable = state.providers.filter(
    (p) => p.connected && !p.blockReason,
  ).length;
  const showPanel = docked ? layout.rightOpen : overlayPanel;
  const setShowPanel = (open) => {
    if (docked) setLayout((current) => ({ ...current, rightOpen: open }));
    else setOverlayPanel(open);
  };
  // An agent's browser action marks the Browser tab until it is looked at.
  const [browserUnseen, setBrowserUnseen] = useState(false),
    watchingBrowser = showPanel && panel === "browser",
    watchingBrowserRef = useRef(watchingBrowser);
  watchingBrowserRef.current = watchingBrowser;
  useEffect(() => {
    if (watchingBrowser) setBrowserUnseen(false);
  }, [watchingBrowser]);
  const toggleSidebar = () => {
    if (mobile) setSidebar((open) => !open);
    else setLayout((current) => ({ ...current, leftOpen: !current.leftOpen }));
  };
  useEffect(() => {
    if (expandedFolders === null) return;
    try {
      localStorage.setItem(
        folderStorageKey,
        JSON.stringify({ expanded: expandedFolders }),
      );
    } catch {
      // Folders still open and close for this visit when storage is unavailable.
    }
  }, [expandedFolders]);
  useEffect(() => {
    setSidebar(false);
    setOverlayPanel(false);
  }, [mobile, docked]);
  useEffect(() => {
    const dismiss = (event) => {
      if (event.key === "Escape") {
        setSidebar(false);
        setOverlayPanel(false);
      }
    };
    window.addEventListener("keydown", dismiss);
    return () => window.removeEventListener("keydown", dismiss);
  }, []);
  // Plain-text copies of visible lists include their numbers and bullets.
  useEffect(() => installListCopy(document), []);
  const [search, setSearch] = useState(""),
    [results, setResults] = useState([]),
    [searchScope, setSearchScope] = useState("project");
  const [projectName, setProjectName] = useState(""),
    [projectDirectory, setProjectDirectory] = useState("");
  const tracked = useRef(new Set()),
    lastEvent = useRef(0),
    floors = useRef({}),
    selection = useRef({
      provider: "codex",
      model: "",
      effort: "",
      permissions: "auto",
    }),
    paneRefs = useRef({}),
    draggedPane = useRef(null),
    limit = useRef(columnBudget),
    marking = useRef(new Set()),
    errorTimer = useRef(null),
    build = useRef(loadedBuild);
  limit.current = columnBudget;
  const report = useCallback((e, kind = "error") => {
    if (e.selfRestart?.gated) {
      setState((s) => ({ ...s, selfRestart: e.selfRestart }));
      return;
    }
    setToastKind(kind);
    setError(e.message ?? String(e));
    clearTimeout(errorTimer.current);
    errorTimer.current = setTimeout(() => setError(""), 14000);
  }, []);
  useEffect(() => {
    const offline = () => setOnline(false),
      online = () =>
        api("/api/state")
          .then(() => setOnline(true))
          .catch(() => setOnline(false));
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    return () => {
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
    };
  }, []);
  const stateRefresh = useRef(null);
  stateRefresh.current ??= refreshQueue(() => api("/api/state"), (next) => {
    setState((previous) => previous.lastEventId > next.lastEventId ? previous : next);
    setSelectedProject(
      (p) => p || next.projects.find((p) => !p.scratch)?.id || NO_DIRECTORY,
    );
  });
  const refresh = useCallback(() => stateRefresh.current(), []);
  // A chat is tracked from the moment its snapshot arrives, so no streamed
  // text between that snapshot and the next render is dropped.
  const admit = useCallback((next) => {
    if (next.lastEventId < (floors.current[next.id] ?? 0)) return next;
    floors.current[next.id] = next.lastEventId;
    tracked.current.add(next.id);
    setChats((all) => {
      const prev = all[next.id];
      const merged = keepPendingMessages(prev, next);
      return {
        ...all,
        [next.id]: {
          ...merged,
          contextByProvider: mergeContextSnapshots(
            prev?.contextByProvider,
            next.contextByProvider,
            next.lastEventId,
          ),
        },
      };
    });
    return next;
  }, []);
  // The composer clears immediately. The row stays until a snapshot confirms it.
  const stageSend = useCallback((chatId, actionId, spec) => {
    setChats((all) => {
      const chat = all[chatId];
      if (!chat) return all;
      const messages = (chat.messages ?? []).filter(
        (message) => !(message.pending && message.actionId === actionId),
      );
      const queue = (chat.queue ?? []).filter(
        (item) => !(item.pending && item.actionId === actionId),
      );
      if (spec?.queued)
        queue.push({
          id: "pending:" + actionId,
          pending: true,
          actionId,
          text: spec.text || "Attachment",
        });
      else if (spec)
        messages.push({
          id: "pending:" + actionId,
          pending: true,
          actionId,
          role: "user",
          content: spec.text ?? "",
          attachments: spec.attachments ?? [],
          run_id: spec.runId ?? null,
          created_at: new Date().toISOString(),
        });
      return { ...all, [chatId]: { ...chat, messages, queue } };
    });
  }, []);
  const reloadJobs = useRef(new Map());
  const reload = useCallback(
    async (id) => {
      if (!reloadJobs.current.has(id)) reloadJobs.current.set(id,
        refreshQueue(() => api("/api/chats/" + id), (next) => {
          if (tracked.current.has(id)) admit(next);
        }));
      return reloadJobs.current.get(id)();
    },
    [admit],
  );
  // The "update complete" notice clears itself after a few seconds; a failed
  // update stays until it is retried or dismissed.
  const [dismissedUpdate, setDismissedUpdate] = useState(null);
  const finishedUpdate =
    state.selfRestart?.status === "updated" ? state.selfRestart.id : null;
  useEffect(() => {
    if (!finishedUpdate) return;
    const timer = setTimeout(() => setDismissedUpdate(finishedUpdate), 7000);
    return () => clearTimeout(timer);
  }, [finishedUpdate]);
  const showRestartNotice =
    state.selfRestart && dismissedUpdate !== state.selfRestart.id;
  const restartedWorkspace = useRef(null);
  async function loadDeferredRestartChats() {
    const loaded = restartedWorkspace.current;
    if (!loaded || loaded.deferredStarted) return;
    loaded.deferredStarted = true;
    for (const id of loaded.deferred) {
      while (tracked.current.has(id)) {
        try {
          await reload(id);
          break;
        } catch (error) {
          if (error.status === 404) {
            setView((previous) => {
              const pane = previous.panes.find((item) => item.chatId === id);
              return pane ? closePane(previous, pane.key, selectedProject) : previous;
            });
            break;
          }
          await new Promise((resolve) => setTimeout(resolve, 2000));
        }
      }
    }
  }
  const restartProgress = useRestartProgress({
    restart: state.selfRestart,
    ready: ready && !needsPair,
    ensureReady: ensureRestartReady,
    onDismiss: loadDeferredRestartChats,
  });
  // Latest values for callbacks that must not change identity.
  const live = useRef({});
  live.current = { chats, conversations: state.conversations, view };
  // Recently closed chats, so reopening one shows it at once.
  const closedChats = useRef(new Map());
  const [loadingChats, setLoadingChats] = useState(() => new Set());
  const opening = useRef(0);
  // The view switches at once. A chat that is already open is live and needs
  // no reload; otherwise its pane shows a recent copy or a loading state until
  // the snapshot arrives.
  const openChat = useCallback(
    async (id, beside = false, known = null) => {
      const place = (chat) => {
        setView((current) =>
          beside
            ? openBeside(current, id, chat.project_id, limit.current)
            : openInFocused(current, id, chat.project_id),
        );
        const folder = folderOfChat(chat);
        setSelectedProject(folder);
        setExpandedFolders((saved) =>
          changeFolders(saved, folder, folder, "expand"),
        );
        setSidebar(false);
      };
      if (known) {
        const next = admit(known);
        place(next);
        return next;
      }
      const open = live.current.chats[id];
      if (open && tracked.current.has(id)) {
        place(open);
        return open;
      }
      const sequence = ++opening.current;
      const cached = closedChats.current.get(id);
      const summary =
        cached ?? live.current.conversations.find((c) => c.id === id);
      if (cached)
        setChats((all) => (all[id] ? all : { ...all, [id]: cached }));
      else if (summary)
        setLoadingChats((ids) => new Set(ids).add(id));
      if (summary) place(summary);
      try {
        const next = await api("/api/chats/" + id);
        // A quicker click elsewhere already replaced this chat.
        if (
          summary &&
          sequence !== opening.current &&
          !live.current.view.panes.some((p) => p.chatId === id)
        )
          return next;
        admit(next);
        if (!summary) place(next);
        return next;
      } catch (error) {
        if (summary)
          setView((current) => {
            const pane = current.panes.find((p) => p.chatId === id);
            return pane ? closePane(current, pane.key) : current;
          });
        throw error;
      } finally {
        setLoadingChats((ids) => {
          if (!ids.has(id)) return ids;
          const rest = new Set(ids);
          rest.delete(id);
          return rest;
        });
      }
    },
    [admit],
  );
  const openIds = view.panes.map((p) => p.chatId).filter(Boolean),
    terminalIds = view.panes.map((p) => p.terminalId).filter(Boolean);
  const previousOpen = useRef([]);
  useEffect(() => {
    const open = new Set(openIds),
      closed = unusedClosedChats(
        previousOpen.current,
        openIds,
        (id) => chats[id] ?? state.conversations.find((c) => c.id === id),
      );
    previousOpen.current = openIds;
    for (const id of tracked.current)
      if (!open.has(id)) {
        tracked.current.delete(id);
        reloadJobs.current.delete(id);
      }
    setChats((all) => {
      const kept = Object.entries(all).filter(([id]) => open.has(id));
      if (kept.length === Object.keys(all).length) return all;
      for (const [id, chat] of Object.entries(all)) {
        if (open.has(id)) continue;
        closedChats.current.delete(id);
        closedChats.current.set(id, chat);
      }
      for (const id of closedChats.current.keys())
        if (closedChats.current.size > 8) closedChats.current.delete(id);
      return Object.fromEntries(kept);
    });
    if (!ready) return;
    for (const id of closed)
      api("/api/chats/" + id, undefined, "DELETE").then(refresh, (error) => {
        if ([400, 404, 409].includes(error.status)) return;
        report(error);
      });
    history.replaceState({}, "", toSearch(view));
    savePanes(view);
    saveLayout(view);
  }, [openIds.join(","), terminalIds.join(","), view.focused, ready]);
  // A terminal nothing was ever run in is dropped when its pane goes away.
  const previousTerminals = useRef([]);
  useEffect(() => {
    const closed = previousTerminals.current.filter(
      (id) => !terminalIds.includes(id),
    );
    previousTerminals.current = terminalIds;
    if (!ready) return;
    for (const id of closed)
      api(`/api/terminals/group/${id}/release`, {}).catch(report);
  }, [terminalIds.join(","), ready]);
  useEffect(() => {
    try {
      localStorage.setItem(terminalsKey, String(terminalsOpen));
    } catch {
      // The section still opens and closes for this visit.
    }
  }, [terminalsOpen]);
  useEffect(() => {
    try {
      localStorage.setItem(projectsKey, String(projectsOpen));
    } catch {
      // The section still opens and closes for this visit.
    }
  }, [projectsOpen]);
  useEffect(() => {
    try {
      localStorage.setItem(recentsKey, String(recentsOpen));
    } catch {
      // The section still opens and closes for this visit.
    }
  }, [recentsOpen]);
  useEffect(() => {
    let ignore = false,
      retry;
    const start = async (attempt = 0) => {
      try {
        const fragment = new URLSearchParams(location.hash.slice(1));
        if (fragment.has("pair")) {
          await api("/api/pair", { code: fragment.get("pair") });
          history.replaceState({}, "", location.pathname + location.search);
        }
        const marker = readPendingRestart();
        const expectedHost = marker?.verifiedHost;
        const bootHost = expectedHost ? await usableHost() : null;
        const resumed = bootHost && bootHost.instanceId === expectedHost.instanceId &&
          bootHost.build === expectedHost.build ? bootHost : null;
        const next = await refresh();
        if (ignore) return;
        lastEvent.current = next.lastEventId;
        // Chats with an unconfirmed send come first, then the address, then the last layout.
        const linked = parseSearch(location.search),
          saved = readPanes(),
          unconfirmed = Object.values(readAllPending())
            .filter((submission) => !submission.rejectedByRestart)
            .map((submission) => submission.chatId),
          wanted = parseSearch(
            "?chat=" +
              [
                ...unconfirmed,
                ...(linked.length ? linked : saved.chats),
              ].join(","),
          );
        const found = resumed
          ? wanted.map((id) => next.conversations.find((chat) => chat.id === id)).filter(Boolean)
          : (await Promise.all(
              wanted.map((id) => api("/api/chats/" + id).catch(() => null)),
            )).filter(Boolean);
        if (ignore) return;
        // Terminals are not in the address, so the saved arrangement brings them
        // back, unless the address names a different set of chats.
        const layout = readLayout(),
          unsent = unconfirmed.filter(
            (id) => !layout.items.some((item) => item.chatId === id),
          ),
          layoutChats = layout.items.map((item) => item.chatId).filter(Boolean),
          rebuilt =
            (!linked.length || linked.join() === layoutChats.join()) &&
            layout.items.some((item) => item.terminalId)
              ? restoreLayout(
                  [...unsent.map((chatId) => ({ chatId })), ...layout.items],
                  layout.focused + unsent.length,
                  (item) =>
                    item.terminalId
                      ? next.terminals?.some(
                          (t) => t.groupId === item.terminalId,
                        )
                      : found.some((c) => c.id === item.chatId),
                )
              : null;
        // A reload returns to the pane that had focus; a link to other chats does not.
        const remembered =
          !linked.length || linked.join() === saved.chats.join()
            ? saved.chats[saved.focused]
            : linked[0];
        const restored = rebuilt ?? (found.length ? initialPanes(
            found.map((c) => c.id),
            Math.max(
              0,
              found.findIndex((c) => c.id === remembered),
            ),
          ) : null);
        const focus = restored && focusedPane(restored);
        if (resumed) {
          const primary = focus?.chatId ? await api("/api/chats/" + focus.chatId) : null;
          if (ignore) return;
          if (primary) admit(primary);
          const deferred = found.map((chat) => chat.id).filter((id) => id !== primary?.id);
          for (const id of deferred) tracked.current.add(id);
          restartedWorkspace.current = { ...resumed, requestId: marker.id, deferred };
          build.current = resumed.build;
        } else {
          found.forEach(admit);
        }
        if (restored) {
          setView(restored);
          setSelectedProject(
            folderOfChat(found.find((c) => c.id === focus.chatId)) ??
              (focus.projectId || next.projects.find((p) => !p.scratch)?.id || NO_DIRECTORY),
          );
        }
        setOnline(true);
        setReady(true);
      } catch (e) {
        if (ignore) return;
        if (e.status === 401) setNeedsPair(true);
        else {
          // An unreachable host is not a pairing problem; keep trying.
          setOnline(false);
          retry = setTimeout(
            () => start(attempt + 1),
            Math.min(1000 * 2 ** attempt, 10000),
          );
        }
      }
    };
    start();
    return () => {
      ignore = true;
      clearTimeout(retry);
    };
  }, []);
  // A page keeps running the code it loaded with, so after a rebuild or a
  // restart from Hub it reloads itself. Drafts and unsent messages are saved.
  // Hub rebuilds before it restarts the host, so a new build is trusted only
  // once the same host has reported it twice, a few seconds apart.
  // The raw reading lets the restart dialog tell a stopped host from one
  // that is starting or waiting for activation.
  async function hostHealth() {
    try {
      const response = await fetch("/health", {
        cache: "no-store",
        signal: AbortSignal.timeout(3000),
      });
      if (!response.ok) return { reachable: false };
      const h = await response.json();
      return h.app === "Agentic Harness"
        ? { ...h, reachable: true }
        : { reachable: false };
    } catch {
      return { reachable: false };
    }
  }
  const usableHealth = (h) =>
    h.reachable && h.ready !== false && h.acceptingWork !== false && h.build
      ? h
      : null;
  async function usableHost() {
    return usableHealth(await hostHealth());
  }
  async function checkBuild(onVerifiedBuild, onHealth, restart) {
    const health = await hostHealth();
    onHealth?.(health);
    const first = usableHealth(health);
    if (!first) return null;
    const latest = first.build;
    if (!build.current) {
      build.current = latest;
      return first;
    }
    if (build.current === latest) return first;
    if (restart?.status === "restarting" && restart.hostInstance &&
        first.instanceId && first.instanceId !== restart.hostInstance &&
        restart.target && first.revision === restart.target &&
        first.ready === true && first.acceptingWork === true) {
      onVerifiedBuild?.(first);
      location.reload();
      return null;
    }
    await new Promise((resolve) => setTimeout(resolve, 3000));
    const second = await usableHost();
    if (second?.instanceId === first.instanceId && second.build === latest) {
      onVerifiedBuild?.();
      location.reload();
    }
    return null;
  }
  // Reloading counts the verified host, this client, the workspace, each open
  // chat and the final host check, in that order.
  async function ensureRestartReady(onWorkspaceLoading, clientReady, report = {}, restart) {
    const host = await checkBuild((verified) => {
      if (verified) report.verifiedHost?.(verified);
      else onWorkspaceLoading();
    }, report.health, restart);
    if (!host) return false;
    onWorkspaceLoading();
    const loaded = restartedWorkspace.current;
    if (clientReady && loaded && loaded.requestId === restart?.id &&
        loaded.instanceId === host.instanceId && loaded.build === host.build) {
      report.reload?.(3, 4);
      const latest = await usableHost();
      return latest?.instanceId === host.instanceId && latest.build === host.build;
    }
    const chats = [...tracked.current],
      total = 4 + chats.length;
    let done = 1;
    report.reload?.(done, total);
    if (!clientReady) return false;
    report.reload?.(++done, total);
    await refresh();
    report.reload?.(++done, total);
    await Promise.all(
      chats.map((id) => reload(id).then(() => report.reload?.(++done, total))),
    );
    const latest = await usableHost();
    return (
      latest?.instanceId === host.instanceId && latest.build === host.build
    );
  }
  useEffect(() => {
    const visible = () =>
      document.visibilityState === "visible" && checkBuild();
    document.addEventListener("visibilitychange", visible);
    return () => document.removeEventListener("visibilitychange", visible);
  }, []);
  useEffect(() => {
    if (!ready) return;
    const stream = new EventSource("/api/events?after=" + lastEvent.current);
    stream.onopen = () => {
      setOnline(true);
      checkBuild();
    };
    stream.onerror = () => setOnline(false);
    stream.addEventListener("resync", async (event) => {
      lastEvent.current = JSON.parse(event.data).lastEventId;
      await refresh();
      await Promise.all([...tracked.current].map((id) => reload(id)));
    });
    stream.onmessage = (event) => {
      const e = JSON.parse(event.data);
      if (e.id <= lastEvent.current) return;
      lastEvent.current = e.id;
      turnSound.completed(e);
      if (e.type === "providers")
        setState((s) => ({ ...s, providers: e.payload.providers }));
      if (e.type === "self-restart") {
        setState((s) => ({ ...s, selfRestart: e.payload }));
        if (e.payload?.status === "updated") checkBuild();
      }
      // Marking a chat read changes one flag; nothing needs reloading.
      const read = e.type === "chat" && e.payload?.read === true;
      if (read)
        setState((s) => ({
          ...s,
          conversations: s.conversations.map((c) =>
            c.id === e.conversationId ? { ...c, unread: false } : c,
          ),
        }));
      if (
        !read &&
        [
          "projects",
          "chat",
          "run",
          "approval",
          "approval-resolved",
          "rules",
          "settings",
          "automations",
          "skills",
          "terminals",
        ].includes(e.type)
      )
        refresh().catch(report);
      if (e.type === "chat" && e.payload?.deleted)
        setView((v) => {
          const open = v.panes.find((p) => p.chatId === e.conversationId);
          return open ? closePane(v, open.key) : v;
        });
      if (e.type.startsWith("terminal-"))
        window.dispatchEvent(new CustomEvent(e.type, { detail: e.payload }));
      if (e.type === "usage" && e.payload.provider) {
        const { provider, ...usage } = e.payload;
        setState((s) => ({
          ...s,
          providers: s.providers.map((p) =>
            p.id === provider ? { ...p, usage } : p,
          ),
        }));
      }
      if (
        e.type === "work" &&
        e.payload?.kind === "browser-tool" &&
        !watchingBrowserRef.current
      )
        setBrowserUnseen(true);
      if (["run", "reliability-update", "reliability-transition"].includes(e.type) || (e.type === "context-usage" && e.payload.state === "compacting"))
        window.dispatchEvent(new CustomEvent("harness-reliability", { detail: e }));
      if (!tracked.current.has(e.conversationId)) return;
      if (e.type === "goal-progress" && e.id > (floors.current[e.conversationId] ?? 0))
        setChats((all) => {
          const chat = all[e.conversationId];
          return chat ? { ...all, [chat.id]: { ...chat, goalProgress: e.payload } } : all;
        });
      if (e.type === "work" && ["provider-startup", "cancellation"].includes(e.payload.kind))
        setChats((all) => {
          const chat = all[e.conversationId];
          if (!chat || e.id <= (floors.current[chat.id] ?? 0)) return all;
          const key = e.payload.kind === "cancellation" ? "pause" : "startup";
          if (chat.activeRun?.id === e.runId)
            return { ...all, [chat.id]: { ...chat, ...(key === "pause" && { pause: e.payload }), activeRun: { ...chat.activeRun, [key]: e.payload } } };
          if (key === "pause" && chat.runs?.[0]?.id === e.runId)
            return { ...all, [chat.id]: { ...chat, pause: e.payload } };
          return all;
        });
      if (e.type === "context-usage" && e.id > (floors.current[e.conversationId] ?? 0))
        setChats((all) => {
          const c = all[e.conversationId];
          if (!c) return all;
          return { ...all, [c.id]: { ...c, contextByProvider: { ...c.contextByProvider, [e.payload.provider]: { ...e.payload, eventId: e.id } } } };
        });
      if (e.type === "text" && e.id > (floors.current[e.conversationId] ?? 0))
        setChats((all) => {
          const c = all[e.conversationId];
          if (!c) return all;
          const p = e.payload,
            existing = c.messages.find((m) => m.id === p.messageId);
          const next = existing
            ? {
                ...existing,
                content:
                  p.text !== undefined
                    ? p.text
                    : existing.content + (p.delta ?? ""),
              }
            : {
                id: p.messageId,
                run_id: e.runId,
                role: "assistant",
                provider: p.provider,
                model: p.model,
                content: p.text ?? p.delta ?? "",
                created_at: new Date().toISOString(),
              };
          return {
            ...all,
            [c.id]: {
              ...c,
              messages: existing
                ? c.messages.map((m) => (m.id === next.id ? next : m))
                : [...c.messages, next],
            },
          };
        });
      if (
        e.type === "work" &&
        e.runId &&
        e.id > (floors.current[e.conversationId] ?? 0)
      )
        setChats((all) => {
          const c = all[e.conversationId],
            steps = c?.steps?.[e.runId] ?? [],
            reply = c?.messages.findLast(
              (m) => m.role === "assistant" && m.run_id === e.runId,
            ),
            next = c && applyWork(steps, e.payload, reply?.id ?? null, e.id);
          if (!c || next === steps) return all;
          return {
            ...all,
            [c.id]: { ...c, steps: { ...c.steps, [e.runId]: next } },
          };
        });
      if (
        [
          "run",
          "approval",
          "approval-resolved",
          "chat",
          "queue",
          "proposed-plan",
          "plan-review",
        ].includes(e.type) &&
        !read
      )
        reload(e.conversationId).catch(report);
      window.dispatchEvent(new CustomEvent("harness-activity", { detail: e }));
    };
    return () => stream.close();
  }, [ready]);
  useEffect(() => {
    const changed = () =>
      setWindowVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", changed);
    return () => document.removeEventListener("visibilitychange", changed);
  }, []);
  const shown = visiblePanes(
      view,
      visibleCount(view.panes.length, columnBudget),
    ),
    current = focusedPane(view),
    chat = (current.chatId && chats[current.chatId]) || null;
  const finishPaneDrag = () => {
    draggedPane.current = null;
    setPaneDrop(null);
  };
  const paneHeaderDrag = (key) => ({
    onDragStart: (event) => {
      draggedPane.current = key;
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("application/x-harness-pane", key);
    },
    onDragEnd: finishPaneDrag,
    onDragOver: (event) => {
      if (!draggedPane.current || draggedPane.current === key) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = "move";
      setPaneDrop(key);
    },
    onDragLeave: (event) => {
      if (!event.currentTarget.contains(event.relatedTarget))
        setPaneDrop((target) => (target === key ? null : target));
    },
    onDrop: (event) => {
      if (!draggedPane.current) return;
      event.preventDefault();
      const source = draggedPane.current;
      finishPaneDrag();
      setView((v) => movePane(v, source, key));
    },
  });
  const paneProject = (p) =>
    state.projects.find(
      (candidate) =>
        (p.chatId || !candidate.scratch) &&
        candidate.id ===
        (chats[p.chatId]?.project_id ?? (p.projectId || selectedProject)),
    );
  // The work panel and breadcrumb follow whichever pane has focus.
  const project = paneProject(current);
  useEffect(() => {
    if (project)
      setSelectedProject(project.scratch ? NO_DIRECTORY : project.id);
  }, [view.focused]);
  // Looking at a chat is what marks its finished turn as read.
  const shownIds = shown.map((p) => p.chatId).filter(Boolean);
  useEffect(() => {
    if (!windowVisible) return;
    for (const id of shownIds) {
      const unread = state.conversations.find((c) => c.id === id)?.unread;
      if (!unread || marking.current.has(id)) continue;
      marking.current.add(id);
      api(`/api/chats/${id}/read`, {})
        .catch(() => {})
        .finally(() => marking.current.delete(id));
    }
  }, [windowVisible, shownIds.join(","), state.conversations]);
  useEffect(() => {
    const jump = (event) => {
      const target = event.altKey && shown[Number(event.key) - 1];
      if (!target || event.ctrlKey || event.metaKey) return;
      event.preventDefault();
      setView((v) => focusPane(v, target.key));
      paneRefs.current[target.key]?.focus();
    };
    window.addEventListener("keydown", jump);
    return () => window.removeEventListener("keydown", jump);
  }, [shown.map((p) => p.key).join(",")]);
  // The taskbar shows how many chats are waiting while the window is in the background.
  const projects = state.projects.filter((p) => !p.scratch),
    sidebarProjects = [
      { id: NO_DIRECTORY, name: "No directory", scratch: true },
      ...projects,
    ],
    active = activeChats(state.conversations),
    pinned = pinnedChats(state.conversations),
    recent = recentChats(state.conversations.filter(c=>c.origin_source !== "automation")),
    recentLimit = folderLimits.recents ?? INITIAL_CHAT_LIMIT,
    projectNameOf = (c) =>
      state.projects.find((p) => p.id === c.project_id)?.name,
    attention = attentionCount(state.conversations) + (state.automations?.unread ?? 0),
    foldersOpen = openFolderIds(expandedFolders, selectedProject);
  useEffect(() => {
    document.title =
      (attention ? `(${attention}) ` : "") + "Harness — Your coding workspace";
  }, [attention]);
  const occupied = (p) => !!(p.chatId || p.terminalId),
    sessions = state.terminals ?? [],
    groups = terminalGroups(sessions),
    groupOf = (p) => groups.find((g) => g.id === p.terminalId),
    currentGroup = groupOf(current);
  const emptyPane = (projectId) =>
    setView((v) => openInFocused(v, null, projectId));
  async function dismissUsage(chatId) {
    await api("/api/chats/" + chatId, { usageStopped: false }, "PATCH");
    await reload(chatId);
    await refresh();
  }
  async function archiveChat(c, archived) {
    await api("/api/chats/" + c.id, { archived }, "PATCH");
    if (archived)
      setView((v) => {
        const open = v.panes.find((p) => p.chatId === c.id);
        return open ? closePane(v, open.key, selectedProject) : v;
      });
    await refresh();
  }
  const chatRow = (c, detail, openLabel) => (
    <ChatRow
      key={c.id}
      chat={c}
      detail={detail}
      openLabel={openLabel}
      placement={
        c.id === chat?.id ? "selected" : openIds.includes(c.id) ? "open" : ""
      }
      canSplit={
        !mobile &&
        occupied(current) &&
        !openIds.includes(c.id) &&
        canOpenAnother(view.panes.length, columnBudget)
      }
      onOpen={(beside) => action(() => openChat(c.id, beside))()}
      onRename={(title) =>
        action(() => api("/api/chats/" + c.id, { title }, "PATCH"))()
      }
      onPin={(pinned) =>
        action(() => api("/api/chats/" + c.id, { pinned }, "PATCH"))()
      }
      onArchive={(archived) => action(() => archiveChat(c, archived))()}
      onDismissUsage={() => action(() => dismissUsage(c.id))()}
    />
  );
  const pagedChats = (items, key, limit, detailFor) => {
    const page = folderPage(items.length, limit);
    return (
      <>
        {items.slice(0, page.visible).map((c) => {
          const name = detailFor?.(c);
          return chatRow(c, name, name ? `${c.title}, ${name}` : undefined);
        })}
        {page.more > 0 && (
          <button
            className="folder-more"
            onClick={() =>
              setFolderLimits((limits) => ({
                ...limits,
                [key]: page.next,
              }))
            }
          >
            Show {page.more} more
          </button>
        )}
        {limit > INITIAL_CHAT_LIMIT && (
          <button
            className="folder-more"
            onClick={() =>
              setFolderLimits((limits) => ({
                ...limits,
                [key]: INITIAL_CHAT_LIMIT,
              }))
            }
          >
            Show fewer
          </button>
        )}
      </>
    );
  };
  async function newTerminal(beside = false, shell = "powershell") {
    const target = state.projects.find((p) => p.id === selectedProject);
    if (!target) {
      setModal("project");
      return;
    }
    const session = await api("/api/terminals", {
      projectId: target.id,
      shell,
    });
    await refresh();
    openShell({ id: session.groupId, projectId: session.projectId }, beside);
  }
  function openShell(group, beside = false) {
    setView((v) =>
      openTerminal(v, group.id, group.projectId, beside, limit.current),
    );
    setTerminalsOpen(true);
    setSelectedProject(group.projectId);
    setSidebar(false);
  }
  // A new tab joins the terminal it was opened from, in the same folder.
  async function addTab(group, shell) {
    if (!group) return null;
    const session = await api("/api/terminals", {
      projectId: group.projectId,
      groupId: group.id,
      shell,
    });
    await refresh();
    return session;
  }
  async function closeTab(group, tab) {
    if (!group) return;
    if (group.tabs.length === 1) return endTerminal(group);
    await api(`/api/terminals/${tab.id}/close`, {});
    await refresh();
  }
  async function endTerminal(group) {
    if (!group) return;
    await Promise.all(
      group.tabs.map((t) => api(`/api/terminals/${t.id}/close`, {})),
    );
    setView((v) => {
      const open = v.panes.find((p) => p.terminalId === group.id);
      return open ? closePane(v, open.key, selectedProject) : v;
    });
    await refresh();
  }
  async function newChat(beside = false, projectId = selectedProject) {
    const target = state.projects.find((p) => p.id === projectId);
    const c = await api("/api/chats", {
      projectId: target && !target.scratch ? target.id : null,
      ...selection.current,
    });
    await openChat(c.id, beside, c);
    await refresh();
  }
  // The pane that asked keeps its key, so its composer survives the chat's creation.
  async function ensureChat(p, chosen) {
    const c = await api("/api/chats", {
      projectId: chosen.projectId ?? paneProject(p)?.id,
      ...chosen,
    });
    const next = admit(c);
    setView((v) => setPaneChat(v, p.key, c.id));
    refresh().catch(report);
    return next;
  }
  async function followLink(id, beside, anchor) {
    await openChat(id, beside);
    if (anchor)
      setTimeout(
        () =>
          document.getElementById(anchor)?.scrollIntoView({ block: "start" }),
        60,
      );
  }
  async function changePaneProject(p, target, chosen) {
    if (target) setState((s) => ({ ...s, projects: [...s.projects.filter((item) => item.id !== target.id), target] }));
    if (p.chatId) {
      admit(await api("/api/chats/" + p.chatId, { projectId: target?.id ?? null }, "PATCH"));
      refresh().catch(report);
    } else {
      await ensureChat(p, { ...chosen, projectId: target?.id ?? null });
    }
    setView((v) => ({
      ...v,
      panes: v.panes.map((pane) =>
        pane.key === p.key
          ? { ...pane, projectId: target?.id ?? NO_DIRECTORY }
          : pane,
      ),
    }));
    const folder = target?.scratch ? NO_DIRECTORY : (target?.id ?? NO_DIRECTORY);
    setSelectedProject(folder);
    setExpandedFolders((saved) =>
      changeFolders(saved, folder, folder, "expand"),
    );
  }
  const action = (fn) => async () => {
    try {
      await fn();
    } catch (e) {
      report(e);
    }
  };
  const refreshProviders = action(async () => {
    setBusy(true);
    try {
      const r = await api("/api/providers/refresh", {});
      setState((s) => ({ ...s, providers: r.providers }));
    } finally {
      setBusy(false);
    }
  });
  async function connectBrowser() {
    try {
      await api("/api/pair", { code: pair.trim() });
      setNeedsPair(false);
      await refresh();
      setReady(true);
    } catch (e) {
      report(e);
    }
  }
  if (needsPair)
    return (
      <main className="pair-page">
        {restartProgress}
        <Mark />
        <h1>Your workspace, connected.</h1>
        <p>Enter the pairing code from Harness on your Windows computer.</p>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            connectBrowser();
          }}
        >
          <label>
            Pairing code
            <input
              autoFocus
              value={pair}
              onChange={(e) => setPair(e.target.value)}
              autoComplete="off"
            />
          </label>
          <button className="primary">Connect this browser</button>
        </form>
        <p className="muted">
          On the host, double-click Launch Harness to open a paired browser.
        </p>
        {error && <p className="error-text">{error}</p>}
      </main>
    );
  if (!ready)
    return (
      <main className="pair-page">
        {restartProgress}
        <Mark />
        <p>
          {online
            ? "Opening your workspace…"
            : "Waiting for Harness on your Windows computer. It may be restarting; this page keeps trying."}
        </p>
      </main>
    );
  return (
    <div
      className={
        "workspace " +
        (showPanel && docked ? "with-panel " : "") +
        (sidebarVisible ? "sidebar-open" : "sidebar-collapsed")
      }
      style={{
        "--sidebar-width": `${leftWidth}px`,
        "--panel-width": `${rightWidth}px`,
        "--panes": shown.length,
      }}
    >
      {restartProgress}
      {mobile && sidebar && (
        <button
          className="sidebar-backdrop"
          aria-label="Dismiss sidebar"
          onClick={() => setSidebar(false)}
        />
      )}
      <aside
        className="sidebar"
        id="project-sidebar"
        aria-label="Projects and conversations"
        hidden={!sidebarVisible}
      >
        <div className="brand">
          <button
            type="button"
            className="brand-home"
            title="New conversation"
            aria-label="Harness, new conversation"
            onClick={() => {
              setView((current) => showHome(current, selectedProject));
              setSidebar(false);
            }}
          >
            <Mark />
            <span className="wordmark">Harness</span>
          </button>
          <button
            className="icon-button sidebar-close"
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
            aria-controls="project-sidebar"
            aria-expanded={sidebarVisible}
            onClick={toggleSidebar}
          >
            <Icon name="sidebar" size={17} />
          </button>
        </div>
        <button
          className="new-chat"
          title="New conversation. Ctrl-click to open it beside this one."
          onClick={(e) => action(() => newChat(e.ctrlKey || e.metaKey))()}
        >
          <Icon name="plus" />
          New conversation
        </button>
        <div className="new-terminal">
          <button
            className="sidebar-action"
            title="Open a PowerShell terminal in this project. Ctrl-click to open it beside this one."
            onClick={(e) => action(() => newTerminal(e.ctrlKey || e.metaKey))()}
          >
            <Icon name="terminal" />
            New terminal
          </button>
          <ShellMenu
            label="Choose a shell for a new terminal"
            className="icon-button"
            onPick={(shell, e) =>
              action(() => newTerminal(e.ctrlKey || e.metaKey, shell))()
            }
          >
            <Icon name="chevron" size={13} />
          </ShellMenu>
        </div>
        <button className="sidebar-action" onClick={() => setModal("search")}>
          <Icon name="search" />
          Search conversations
        </button>
        {groups.length > 0 && (
          <>
            <button
              className="section-label section-toggle"
              aria-expanded={terminalsOpen}
              aria-controls="terminal-list"
              onClick={() => setTerminalsOpen(!terminalsOpen)}
            >
              <span>
                <Icon name="chevron" size={12} />
                Terminals
              </span>
              {!terminalsOpen && <small>{groups.length}</small>}
            </button>
            <div
              className="active-list"
              id="terminal-list"
              role="group"
              aria-label="Terminals"
              hidden={!terminalsOpen}
            >
              {groups.map((t) => (
                <TerminalRow
                  key={t.id}
                  group={t}
                  project={state.projects.find((p) => p.id === t.projectId)}
                  placement={
                    t.id === current.terminalId
                      ? "selected"
                      : view.panes.some((p) => p.terminalId === t.id)
                        ? "open"
                        : ""
                  }
                  onOpen={(beside) => openShell(t, beside)}
                  onEnd={() => action(() => endTerminal(t))()}
                />
              ))}
            </div>
          </>
        )}
        {active.length > 0 && (
          <>
            <div className="section-label">Active</div>
            <div className="active-list" aria-label="Active chats">
              {active.map((c) =>
                chatRow(
                  c,
                  state.projects.find((p) => p.id === c.project_id)?.name,
                ),
              )}
            </div>
          </>
        )}
        {pinned.length > 0 && (
          <>
            <div className="section-label">Pinned</div>
            <div className="active-list" role="group" aria-label="Pinned chats">
              {pinned.map((c) =>
                chatRow(
                  c,
                  state.projects.find((p) => p.id === c.project_id)?.name,
                ),
              )}
            </div>
          </>
        )}
        <div
          className={
            "sidebar-lists" + (projectsOpen ? "" : " projects-collapsed")
          }
        >
        <div className="section-label">
          <button
            className="section-toggle"
            aria-expanded={projectsOpen}
            aria-controls="project-list"
            title={projectsOpen ? "Collapse projects" : "Expand projects"}
            onClick={() => setProjectsOpen((open) => !open)}
          >
            <span>
              <Icon name="chevron" size={12} />
              Projects
            </span>
            {!projectsOpen && projects.length > 0 && (
              <small>{projects.length}</small>
            )}
          </button>
          <button
            className="icon-button"
            aria-label="Add project"
            onClick={() => setModal("project")}
          >
            <Icon name="plus" size={15} />
          </button>
        </div>
        <div className="project-list" id="project-list" hidden={!projectsOpen}>
          {sidebarProjects.map((p) => {
            const mine = state.conversations.filter(
                (c) => folderOfChat(c) === p.id,
              ),
              archived = sidebarOrder(mine.filter((c) => c.archived_at)),
              scheduledChats = sidebarOrder(mine.filter(c => !c.archived_at && c.origin_source === "automation")),
              openChats = sidebarOrder(mine.filter((c) => !c.archived_at && c.origin_source !== "automation")),
              open = foldersOpen.includes(p.id),
              showingArchived = archivedOpen.includes(p.id);
            const chatLimit = folderLimits[p.id] ?? INITIAL_CHAT_LIMIT,
              archiveKey = p.id + ":archived",
              archiveLimit = folderLimits[archiveKey] ?? INITIAL_CHAT_LIMIT;
            return (
              <div key={p.id} className="project">
                <div
                  className={
                    "project-row " +
                    (p.id === selectedProject ? "selected" : "")
                  }
                >
                  <button
                    className="folder-toggle"
                    aria-label={`${open ? "Collapse" : "Expand"} ${p.name}`}
                    aria-expanded={open}
                    aria-controls={`project-${p.id}-chats`}
                    title={open ? "Collapse folder" : "Expand folder"}
                    onClick={() =>
                      setExpandedFolders((saved) =>
                        changeFolders(saved, selectedProject, p.id, "toggle"),
                      )
                    }
                  >
                    <Icon name="chevron" size={14} />
                  </button>
                  <button
                    className="project-open"
                    onClick={() => {
                      setSelectedProject(p.id);
                      // Browsing another project never closes a chat that is open.
                      if (!current.chatId) emptyPane(p.id);
                      setExpandedFolders((saved) =>
                        changeFolders(saved, selectedProject, p.id, "expand"),
                      );
                      setSidebar(false);
                    }}
                  >
                    <Icon name="folder" />
                    <span>{p.name}</span>
                    <small>{mine.length - archived.length}</small>
                  </button>
                  <button
                    className="icon-button folder-new-chat"
                    aria-label={
                      p.scratch
                        ? "New conversation without a directory"
                        : `New conversation in ${p.name}`
                    }
                    title={
                      p.scratch
                        ? "New conversation without a directory"
                        : `New conversation in ${p.name}`
                    }
                    onClick={(e) =>
                      action(() => newChat(e.ctrlKey || e.metaKey, p.id))()
                    }
                  >
                    <Icon name="plus" size={15} />
                  </button>
                </div>
                {open && (
                  <div id={`project-${p.id}-chats`}>
                    {pagedChats(openChats, p.id, chatLimit)}
                    {!!scheduledChats.length && <details>
                      <summary className="archived-toggle">Scheduled ({scheduledChats.length})</summary>
                      {pagedChats(scheduledChats, p.id + ":scheduled", folderLimits[p.id + ":scheduled"] ?? INITIAL_CHAT_LIMIT)}
                    </details>}
                    {archived.length > 0 && (
                      <button
                        className="archived-toggle"
                        aria-expanded={showingArchived}
                        onClick={() =>
                          setArchivedOpen((ids) =>
                            ids.includes(p.id)
                              ? ids.filter((id) => id !== p.id)
                              : [...ids, p.id],
                          )
                        }
                      >
                        {showingArchived
                          ? "Hide archived"
                          : `Show archived (${archived.length})`}
                      </button>
                    )}
                    {showingArchived &&
                      pagedChats(archived, archiveKey, archiveLimit)}
                  </div>
                )}
              </div>
            );
          })}
          {!projects.length && (
            <p className="sidebar-hint">
              Start a chat without a directory, or add a project folder.
            </p>
          )}
        </div>
        {recent.length > 0 && (
          <>
            <button
              className="section-label section-toggle"
              aria-expanded={recentsOpen}
              aria-controls="recent-list"
              title={recentsOpen ? "Collapse recents" : "Expand recents"}
              onClick={() => setRecentsOpen((open) => !open)}
            >
              <span>
                <Icon name="chevron" size={12} />
                Recents
              </span>
              {!recentsOpen && <small>{recent.length}</small>}
            </button>
            <div
              className="recent-list active-list"
              id="recent-list"
              role="group"
              aria-label="Recent chats"
              hidden={!recentsOpen}
            >
              {pagedChats(recent, "recents", recentLimit, projectNameOf)}
            </div>
          </>
        )}
        </div>
        <div className="sidebar-bottom">
          <button
            className="sidebar-action"
            onClick={() => setModal("connections")}
          >
            <Icon name="settings" />
            <span>Connections & usage</span>
            {/* Only worth a look when an agent can't work. */}
            {usable < state.providers.length && (
              <span className="connection-count attention">
                {usable}/{state.providers.length}
              </span>
            )}
          </button>
          <button className="sidebar-action" onClick={() => setModal("rules")}>
            <Icon name="rules" />
            <span>Agent rules</span>
            <span className="connection-count">
              {state.rules?.delegate.enabled ? "On" : ""}
            </span>
          </button>
          <button className="sidebar-action" onClick={() => setModal("skills")}>
            <Icon name="skill" />
            <span>Skills</span>
            <span className="connection-count">
              {state.skills?.length ? state.skills.length : ""}
            </span>
          </button>
          <button className="sidebar-action" onClick={() => {setAutomationDraft(null);setModal("automations")}}>
            <Icon name="clock" />
            <span>Automations</span>
            <span className="connection-count">{state.automations?.unread || (state.automations?.enabled === false ? "Paused" : "")}</span>
          </button>
          <button className="sidebar-action" onClick={() => {setReportId(null);setModal("reports")}}>
            <Icon name="activity" />
            <span>Failure reports</span>
            <span className="connection-count">
              {state.failureReports?.due ? "Due" : ""}
            </span>
          </button>
          {!online && (
            <div className="host-status">
              <span className="status-dot offline" />
              <span>Reconnecting to your PC…</span>
            </div>
          )}
        </div>
        <ResizeHandle
          side="left"
          controls="project-sidebar"
          width={leftWidth}
          min={220}
          max={leftMax}
          onResize={(leftWidth) =>
            setLayout((current) => ({ ...current, leftWidth }))
          }
        />
      </aside>
      <main className="chat-main">
        <header className="topbar">
          <button
            className="icon-button"
            aria-label={sidebarVisible ? "Hide sidebar" : "Show sidebar"}
            title={sidebarVisible ? "Hide sidebar" : "Show sidebar"}
            aria-controls="project-sidebar"
            aria-expanded={sidebarVisible}
            onClick={toggleSidebar}
          >
            <Icon name="sidebar" />
          </button>
          <div className="breadcrumbs">
            <span>{project?.name ?? "No directory"}</span>
            <b>/</b>
            <strong>
              {current.terminalId
                ? (currentGroup?.title ?? "Terminal")
                : (chat?.title ?? "New conversation")}
            </strong>
          </div>
          <UsageGlance
            providers={state.providers}
            onOpenConnections={() => setModal("connections")}
            onRefresh={refreshProviders}
            refreshing={busy}
          />
          {!mobile && (
            <button
              className="icon-button"
              aria-label="Add a pane beside"
              title={
                canOpenAnother(view.panes.length, columnBudget)
                  ? "Open another chat beside this one"
                  : "No room for another chat at this window size"
              }
              disabled={
                !canOpenAnother(view.panes.length, columnBudget) ||
                !occupied(current)
              }
              onClick={() =>
                setView((v) =>
                  openBeside(v, null, project?.id ?? "", limit.current),
                )
              }
            >
              <Icon name="split" />
            </button>
          )}
          <button
            className={"icon-button " + (showPanel ? "active" : "")}
            aria-label="Toggle work panel"
            title={
              showPanel
                ? "Collapse work panel"
                : browserUnseen
                  ? "Show work panel · An agent is using the browser"
                  : "Show work panel"
            }
            aria-controls="work-panel"
            aria-expanded={showPanel}
            onClick={() => setShowPanel(!showPanel)}
          >
            <Icon name="panel" />
            {browserUnseen && !showPanel && (
              <span className="tab-dot" aria-hidden="true" />
            )}
          </button>
        </header>
        {!online && (
          <div className="reconnect-banner">
            Reconnecting… Work continues on the host. Your messages won’t be
            sent twice.
          </div>
        )}
        {showRestartNotice && (
          <div
            className="reconnect-banner self-restart-notice"
            role="status"
            aria-label="Harness update status"
          >
            {
              {
                queued: "Harness update queued.",
                preparing: "Preparing and checking a Harness update.",
                waiting: "Harness will update when work finishes.",
                restarting: "Harness is restarting. Your drafts are saved.",
                recovering: "Restoring the previous Harness version.",
                updated: "Harness update complete.",
                failed:
                  "Harness update could not finish. The previous version was kept or restored.",
              }[state.selfRestart.status]
            }
            {!!state.selfRestart.blockers?.length && (
              <span>
                {" "}
                Waiting for:{" "}
                {state.selfRestart.blockers.join(", ").toLowerCase()}.
              </span>
            )}
            {["queued", "preparing", "waiting"].includes(
              state.selfRestart.status,
            ) &&
              state.selfRestart.idleTerminals > 0 && (
                <span>
                  {" "}
                  {state.selfRestart.idleTerminals === 1
                    ? "1 idle terminal"
                    : `${state.selfRestart.idleTerminals} idle terminals`}{" "}
                  will close when it updates.
                </span>
              )}
            {state.selfRestart.status === "failed" && (
              <span className="self-restart-actions">
                <button
                  className="secondary"
                  onClick={action(async () => {
                    const r = await api("/api/self-restart/retry", {});
                    setState((s) => ({ ...s, selfRestart: r.selfRestart }));
                  })}
                >
                  Try again
                </button>
                <button
                  className="secondary"
                  onClick={() => setDismissedUpdate(state.selfRestart.id)}
                >
                  Dismiss
                </button>
              </span>
            )}
            {state.selfRestart.error && (
              <details>
                <summary>Update details</summary>
                <pre>{state.selfRestart.error}</pre>
              </details>
            )}
          </div>
        )}
        <div className={"pane-strip" + (shown.length === 4 ? " quad" : "")}>
          {shown.map((p) =>
            p.terminalId ? (
              <TerminalSession
                key={p.key}
                ref={(handle) => {
                  if (handle) paneRefs.current[p.key] = handle;
                  else delete paneRefs.current[p.key];
                }}
                group={groupOf(p)}
                project={paneProject(p)}
                focused={p.key === current.key}
                headerDrag={
                  shown.length > 1 ? paneHeaderDrag(p.key) : undefined
                }
                dropTarget={paneDrop === p.key}
                onFocus={() => setView((v) => focusPane(v, p.key))}
                onClose={() =>
                  setView((v) => closePane(v, p.key, selectedProject))
                }
                onEnd={() => action(() => endTerminal(groupOf(p)))()}
                onAddTab={(shell) => addTab(groupOf(p), shell)}
                onCloseTab={(tab) => action(() => closeTab(groupOf(p), tab))()}
                report={report}
              />
            ) : p.chatId && !chats[p.chatId] &&
                (loadingChats.has(p.chatId) ||
                  restartedWorkspace.current?.deferred.includes(p.chatId)) ? (
              <section key={p.key} className="chat-pane" role="status">Loading chat…</section>
            ) : (
              <ChatPane
                key={p.key}
                ref={(handle) => {
                  if (handle) paneRefs.current[p.key] = handle;
                  else delete paneRefs.current[p.key];
                }}
                chat={(p.chatId && chats[p.chatId]) || null}
                project={paneProject(p)}
                projects={projects}
                onChangeProject={(target, chosen) =>
                  changePaneProject(p, target, chosen)
                }
                providers={state.providers}
                focused={p.key === current.key}
                solo={view.panes.length === 1}
                mobile={mobile}
                compact={shown.length === 4}
                headerDrag={
                  shown.length > 1 ? paneHeaderDrag(p.key) : undefined
                }
                dropTarget={paneDrop === p.key}
                peers={workspacePeers(
                  state.conversations,
                  paneProject(p)?.id,
                  p.chatId,
                )}
                selection={selection.current}
                onSelection={(chosen) => {
                  if (p.key === view.focused) selection.current = chosen;
                }}
                onFocus={() => setView((v) => focusPane(v, p.key))}
                onClose={() =>
                  setView((v) => closePane(v, p.key, selectedProject))
                }
                onOpenChat={(id, beside, anchor) =>
                  followLink(id, beside, anchor).catch(report)
                }
                ensureChat={(chosen) => ensureChat(p, chosen)}
                skills={state.skills ?? []}
                onOpenSkills={() => setModal("skills")}
                reload={reload}
                stageSend={stageSend}
                refresh={refresh}
                report={report}
                onOpenConnections={() => setModal("connections")}
                onDismissUsage={() =>
                  p.chatId && action(() => dismissUsage(p.chatId))()
                }
                onOpenWork={() => {
                  setView((v) => focusPane(v, p.key));
                  setPanel("activity");
                  setShowPanel(true);
                }}
                onOpenFile={(target) => {
                  setView((v) => focusPane(v, p.key));
                  const root = paneProject(p);
                  const opened = resolveFileLink(target.file, {
                    line: target.line,
                    worktree: (p.chatId && chats[p.chatId]?.worktree?.path) || "",
                    project: root?.path ?? "",
                    references: root?.repositories ?? [],
                  });
                  if (!opened) {
                    report(new Error("That file is outside this project."));
                    return;
                  }
                  setPanel("files");
                  setShowPanel(true);
                  setFileOpen({ ...opened, id: crypto.randomUUID() });
                }}
              />
            ),
          )}
        </div>
      </main>
      {showPanel && (
        <aside
          className={
            "work-panel " + (chat?.provider ?? "") + (docked ? "" : " overlay")
          }
          id="work-panel"
          aria-label="Work panel"
        >
          {!mobile && (
            <ResizeHandle
              side="right"
              controls="work-panel"
              width={rightWidth}
              min={320}
              max={rightMax}
              onResize={(rightWidth) =>
                setLayout((current) => ({ ...current, rightWidth }))
              }
            />
          )}
          <header className="panel-tabs">
            {[
              ["review", "review", "Review"],
              ["activity", "activity", "Work"],
              ["files", "file", "Files"],
              ["terminal", "terminal", "Terminal"],
              ["browser", "globe", "Browser"],
            ].map(([id, icon, label]) => (
              <button
                title={
                  id === "browser" && browserUnseen
                    ? "Browser · An agent is using it"
                    : label
                }
                key={id}
                className={panel === id ? "active" : ""}
                onClick={() => setPanel(id)}
              >
                <Icon name={icon} size={16} />
                <span>{label}</span>
                {id === "browser" && browserUnseen && (
                  <span className="tab-dot" aria-hidden="true" />
                )}
              </button>
            ))}
            <button
              className="icon-button panel-close"
              aria-label="Close work panel"
              title="Collapse work panel"
              aria-controls="work-panel"
              aria-expanded={showPanel}
              onClick={() => setShowPanel(false)}
            >
              <Icon name="close" size={16} />
            </button>
          </header>
          {panel === "browser" ? (
            <BrowserPane report={report} />
          ) : project ? (
            <WorkspacePanel
              panel={panel}
              project={project}
              chat={chat}
              fileOpen={fileOpen}
              peers={workspacePeers(state.conversations, project.id, chat?.id)}
              onRevision={(text) => paneRefs.current[current.key]?.send(text)}
              onChatRefresh={() => chat && reload(chat.id)}
              report={report}
            />
          ) : (
            <div className="panel-empty">
              <Icon name="folder" size={30} />
              <h3>A place for the work</h3>
              <p>
                Add a project to browse files, review changes, and open a
                terminal.
              </p>
              <button className="secondary" onClick={() => setModal("project")}>
                Add project
              </button>
            </div>
          )}
        </aside>
      )}
      {error && (
        <div className={"toast " + toastKind} role="alert">
          <span>{error}</span>
          <button
            className="icon-button"
            onClick={() => setError("")}
            aria-label="Dismiss error"
          >
            <Icon name="close" size={15} />
          </button>
        </div>
      )}
      {modal === "project" && (
        <Modal title="Add a project" onClose={() => setModal(null)}>
          <p>
            Choose a folder on the Windows host. Harness works directly with the
            files in this folder.
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              action(async () => {
                const p = await api("/api/projects", {
                  name: projectName || undefined,
                  path: projectDirectory,
                });
                await refresh();
                setSelectedProject(p.id);
                setExpandedFolders((saved) =>
                  changeFolders(saved, p.id, p.id, "expand"),
                );
                emptyPane(p.id);
                setModal(null);
                setProjectName("");
                setProjectDirectory("");
              })();
            }}
          >
            <label>
              Project folder
              <input
                autoFocus
                required
                placeholder="C:\Users\Joshua\Projects\my-project"
                value={projectDirectory}
                onChange={(e) => setProjectDirectory(e.target.value)}
              />
            </label>
            <label>
              Name <span className="muted">optional</span>
              <input
                value={projectName}
                onChange={(e) => setProjectName(e.target.value)}
              />
            </label>
            <button className="primary">Add project</button>
          </form>
        </Modal>
      )}
      {modal === "connections" && (
        <Modal title="Connections & usage" wide onClose={() => setModal(null)}>
          <div className="modal-intro">
            <p>Codex and Claude Code use native subscription sign-in. OpenRouter uses a separate connection to its current free models.</p>
            <button
              className="secondary"
              disabled={busy}
              onClick={refreshProviders}
            >
              <Icon name="refresh" size={14} />
              {busy ? "Checking…" : "Refresh"}
            </button>
          </div>
          <div className="connections">
            {state.providers.map((p) => {
              const usageLabel = usageVerificationLabel(p, serverClock.now());
              return (
              <section className={"connection " + p.id} key={p.id}>
                <header>
                  <span className={"provider-dot " + p.id} />
                  <h3>{p.name}</h3>
                  <span className={"badge " + (p.connected ? "ok" : "off")}>
                    {p.connected ? "Connected" : "Not connected"}
                  </span>
                </header>
                <p>
                  {p.route} <span className="muted">· {p.plan}</span>
                </p>
                {p.blockReason && <p className="error-text">{p.blockReason}</p>}
                {p.signIn && (
                  <ClaudeSignIn
                    request={p.signIn}
                    disabled={busy}
                    report={report}
                    onProviders={(providers) =>
                      setState((s) => ({ ...s, providers }))
                    }
                  />
                )}
                {usageLabel && (
                  <p className="muted small" role="status" title={p.usage.lastConfirmedAt}>
                    {usageLabel}
                  </p>
                )}
                {p.id === "openrouter" && p.usage?.requestsRemaining != null ? (
                  <p>{p.usage.requestsRemaining} of {p.usage.requestsLimit} free-model requests remaining today.</p>
                ) : (p.usage?.windows ?? []).some(
                  (w) => typeof w.usedPercent === "number",
                ) ? (
                  p.usage.windows
                    .filter((w) => typeof w.usedPercent === "number")
                    .map((w, i) => (
                    <div className="usage-meter" key={i}>
                      <div>
                        <span>
                          {w.label ?? w.bucket}
                          {w.windowMinutes
                            ? " · " +
                              (w.windowMinutes >= 1440
                                ? Math.round(w.windowMinutes / 1440) + " days"
                                : Math.round(w.windowMinutes / 60) + " hours")
                            : ""}
                        </span>
                        <strong>
                          {Math.max(0, 100 - w.usedPercent)}% remaining
                        </strong>
                      </div>
                      <progress
                        max="100"
                        value={Math.max(0, 100 - w.usedPercent)}
                      />
                      <small>
                        {w.resetsAt
                          ? "Resets " +
                            new Date(
                              typeof w.resetsAt === "number"
                                ? w.resetsAt * 1000
                                : w.resetsAt,
                            ).toLocaleString()
                          : ""}
                      </small>
                    </div>
                  ))
                ) : (
                  <>
                    {p.id === "cursor" && (
                      <p
                        className="cursor-reset"
                        title="Assumed noon local time on the 14th of each month"
                      >
                        {cursorResetLabel(cursorMonthlyReset(serverClock.now()))}
                      </p>
                    )}
                    <div className="unavailable">
                      Quota information unavailable through this integration
                    </div>
                  </>
                )}
                {p.note && <p className="muted small">{p.note}</p>}
                {p.id === "claude" && (
                  <ClaudeResets onRefresh={refreshProviders} refreshing={busy} />
                )}
                {p.id === "cursor" && (
                  <div className="confirmation">
                    <a
                      href="https://cursor.com/dashboard"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Open Cursor spending settings ↗
                    </a>
                    <button
                      className="secondary"
                      onClick={action(async () => {
                        const r = await api("/api/providers/cursor/confirm", {
                          disabled: true,
                        });
                        setState((s) => ({ ...s, providers: r.providers }));
                      })}
                    >
                      I’ve verified on-demand usage is off
                    </button>
                    <small>
                      This confirmation stays with the signed-in Cursor account.
                      Model responses are not billing proof.
                    </small>
                    <button
                      className="secondary"
                      onClick={action(async () => {
                        const r = await api("/api/providers/cursor/enabled", { enabled: false });
                        setState((s) => ({ ...s, cursorEnabled: r.cursorEnabled, providers: r.providers }));
                      })}
                    >
                      Turn off Cursor
                    </button>
                  </div>
                )}
                <div className="capability-list">
                  <span>{p.capabilities?.nativeResume === false ? "Harness transcript" : "Native sessions"}</span>
                  {p.capabilities?.nativeSubagents && (
                    <span>Native subagents</span>
                  )}
                  <span>
                    {p.capabilities?.effort
                      ? "Effort controls"
                      : p.id === "openrouter" ? "Model defaults" : "Fixed effort presets"}
                  </span>
                </div>
              </section>
              );
            })}
            {state.cursorEnabled === false && (
              <section className="connection cursor">
                <header>
                  <span className="provider-dot cursor" />
                  <h3>Cursor</h3>
                  <span className="badge off">Turned off</span>
                </header>
                <p className="muted small">
                  Cursor is hidden from the header and agent menus and does not run.
                  Earlier Cursor chats stay readable and continue on another agent.
                </p>
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={action(async () => {
                    const r = await api("/api/providers/cursor/enabled", { enabled: true });
                    setState((s) => ({ ...s, cursorEnabled: r.cursorEnabled, providers: r.providers }));
                  })}
                >
                  Turn on
                </button>
              </section>
            )}
          </div>
          <OpenRouterSettings onChanged={async () => {
            const next = await api("/api/state");
            setState((prior) => ({ ...prior, providers: next.providers }));
          }} />
          {state.rules && (
            <ReviewerSettingsForm
              rules={state.rules}
              providers={state.providers}
              onSaved={refresh}
            />
          )}
          <section className="sound-settings">
            <h3>Sounds</h3>
            <label>
              <input
                type="checkbox"
                checked={soundEnabled}
                aria-describedby="sound-settings-help"
                onChange={(e) => {
                  turnSound.setEnabled(e.target.checked);
                  setSoundEnabled(e.target.checked);
                }}
              />
              Play a sound when an agent finishes
            </label>
            <p id="sound-settings-help">
              A soft chime for completed turns in any chat. Saved in this browser.
            </p>
            <button className="secondary" onClick={() => turnSound.preview()}>
              Preview sound
            </button>
          </section>
          <section className="history-settings">
            <h3>Conversation history</h3>
            <label>
              History for new conversations
              <select
                value={state.settings?.defaultHistoryScope ?? "all"}
                disabled={savingHistory}
                aria-describedby="history-settings-help"
                onChange={(e) => {
                  setSavingHistory(true);
                  api(
                    "/api/settings",
                    { defaultHistoryScope: e.target.value },
                    "PATCH",
                  )
                    .then((settings) => setState((s) => ({ ...s, settings })))
                    .catch(report)
                    .finally(() => setSavingHistory(false));
                }}
              >
                <option value="none">This conversation</option>
                <option value="project">This project</option>
                <option value="all">All projects</option>
              </select>
            </label>
            <p id="history-settings-help">
              Choose which saved conversations agents can search. Saved on this
              host and applied to new conversations. Existing conversations keep
              their current history access.
            </p>
          </section>
          <section className="remote-settings">
            <h3>Remote access</h3>
            <p>
              {state.remoteOrigin ? (
                <>
                  Private remote address:{" "}
                  <a href={state.remoteOrigin}>{state.remoteOrigin}</a>
                </>
              ) : (
                "This host is currently available only on this computer. Secure remote access setup is pending."
              )}
            </p>
            <button
              className="secondary"
              onClick={action(async () => {
                const b = await api("/api/backup", {});
                report(
                  { message: "Backup saved on the Windows host: " + b.path },
                  "info",
                );
              })}
            >
              Back up workspace
            </button>
            <button
              className="secondary"
              disabled={busy}
              onClick={action(async () => {
                setBusy(true);
                try {
                  const result = await api("/api/history/import", {});
                  await refresh();
                  report(
                    {
                      message: result.imported
                        ? `Imported ${result.imported} conversations from Cursor, Codex, and Claude.`
                        : "No new local conversations to import.",
                    },
                    "info",
                  );
                } finally {
                  setBusy(false);
                }
              })}
            >
              {busy ? "Importing…" : "Import local conversations"}
            </button>
            <a className="export-link" href="/api/export" download>
              Export conversation history ↓
            </a>
          </section>
        </Modal>
      )}
      {modal === "rules" && state.rules && (
        <RulesModal
          rules={state.rules}
          providers={state.providers}
          delegation={state.delegation ?? {}}
          onSaved={refresh}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "skills" && (
        <SkillsModal
          skills={state.skills ?? []}
          onSaved={refresh}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "automations" && (
        <Automations state={state} draft={automationDraft} close={()=>setModal(null)}
          openChat={async id=>{await openChat(id);setModal(null)}}
          reports={id=>{setReportId(id);setModal("reports")}} />
      )}
      {modal === "reports" && (
        <ReportsModal initialId={reportId}
          onOpenChat={async (id) => {
            await openChat(id);
            setModal(null);
          }}
          onChanged={refresh}
          onClose={() => setModal(null)}
        />
      )}
      {modal === "search" && (
        <Modal title="Search conversations" wide onClose={() => setModal(null)}>
          <form
            className="search-form"
            onSubmit={(e) => {
              e.preventDefault();
              api(
                "/api/search?q=" +
                  encodeURIComponent(search) +
                  (searchScope === "project" && selectedProject
                    ? selectedProject === NO_DIRECTORY
                      ? "&directoryless=true"
                      : "&projectId=" + selectedProject
                    : ""),
              )
                .then(setResults)
                .catch(report);
            }}
          >
            <input
              autoFocus
              aria-label="Search history"
              placeholder="Find a decision, file, or earlier discussion…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              aria-label="Search scope"
              value={searchScope}
              onChange={(e) => setSearchScope(e.target.value)}
            >
              <option value="project">
                {selectedProject === NO_DIRECTORY ? "No directory" : "This project"}
              </option>
              <option value="all">All projects</option>
            </select>
            <button className="primary">Search</button>
          </form>
          <div className="search-results">
            {results.map((r) => (
              <button
                key={r.id}
                onClick={action(async () => {
                  await openChat(r.conversation_id);
                  setModal(null);
                })}
              >
                <strong>{r.title}</strong>
                <span className="muted">
                  {r.provider ?? "You"} ·{" "}
                  {new Date(r.created_at).toLocaleDateString()}
                </span>
                <p>{r.excerpt}</p>
              </button>
            ))}
            {!results.length && (
              <p className="muted">
                Search the saved text of your conversations. Results always link
                back to their source.
              </p>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

function WorkspacePanel({
  panel,
  project,
  chat,
  fileOpen,
  peers,
  onRevision,
  onChatRefresh,
  report,
}) {
  const [repo, setRepo] = useState("primary"),
    [state, setState] = useState(null),
    [selectedFile, setSelectedFile] = useState(""),
    [diff, setDiff] = useState(null),
    [file, setFile] = useState(null),
    [line, setLine] = useState(1),
    [comment, setComment] = useState(""),
    [filter, setFilter] = useState(""),
    [events, setEvents] = useState([]),
    [loading, setLoading] = useState(false),
    [problem, setProblem] = useState("");
  const [savingComment, setSavingComment] = useState(false);
  const preview = useRef(null);
  // Declared before the open effect so a repository change caused by opening
  // a file applies that file after the query reset. A later manual repository
  // change does not reopen it, because the pending open is cleared once applied.
  const pendingOpen = useRef(null);
  const [reference, setReference] = useState(""),
    [showReference, setShowReference] = useState(false),
    [checkCommand, setCheckCommand] = useState(project.check_command ?? "");
  // A chat in its own worktree shows that worktree as its repository.
  const query =
    "projectId=" +
    project.id +
    "&repo=" +
    encodeURIComponent(repo) +
    (chat?.worktree ? "&chatId=" + chat.id : "");
  // The panel follows the focused chat, so an answer for the repository it
  // just left must not overwrite the one it is showing now.
  const wanted = useRef(query);
  wanted.current = query;
  const refresh = useCallback(async () => {
    if (project.scratch) {
      setState({ files: [], changes: [] });
      setProblem("");
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const next = await api("/api/repository?" + query);
      if (wanted.current !== query) return;
      setState(next);
      setProblem("");
    } catch (e) {
      if (wanted.current === query) setProblem(e.message);
    } finally {
      if (wanted.current === query) setLoading(false);
    }
  }, [query, project.scratch]);
  useEffect(() => {
    setDiff(null);
    setFile(null);
    setState(null);
    setProblem("");
    const open = pendingOpen.current;
    if (open && open.repo === repo) {
      setSelectedFile(open.file);
      if (open.line) setLine(open.line);
      pendingOpen.current = null;
    } else setSelectedFile("");
    refresh();
  }, [query]);
  useEffect(() => {
    if (!fileOpen) return;
    pendingOpen.current = fileOpen;
    if (repo !== fileOpen.repo) setRepo(fileOpen.repo);
    else {
      setSelectedFile(fileOpen.file);
      if (fileOpen.line) setLine(fileOpen.line);
      pendingOpen.current = null;
    }
  }, [fileOpen]);
  useEffect(() => {
    if (!selectedFile) return;
    (panel === "review"
      ? api(
          "/api/diff?" + query + "&file=" + encodeURIComponent(selectedFile),
        ).then(setDiff)
      : api(
          "/api/file?" + query + "&file=" + encodeURIComponent(selectedFile),
        ).then(setFile)
    ).catch(report);
  }, [selectedFile, panel, query]);
  useEffect(() => {
    const pre = preview.current;
    if (!pre || !fileOpen?.line || fileOpen.file !== selectedFile) return;
    const style = getComputedStyle(pre);
    const lineHeight = parseFloat(style.lineHeight);
    if (!Number.isFinite(lineHeight) || lineHeight <= 0) return;
    const pad = parseFloat(style.paddingTop) || 0;
    pre.scrollTop = pad + (fileOpen.line - 1) * lineHeight;
  }, [file, fileOpen, selectedFile]);
  useEffect(() => {
    if (panel === "activity" && chat) {
      api("/api/activity?chatId=" + chat.id)
        .then(setEvents)
        .catch(report);
      const onEvent = (e) => {
        if (e.detail.conversationId === chat.id)
          setEvents((list) => [e.detail, ...list].slice(0, 150));
      };
      window.addEventListener("harness-activity", onEvent);
      return () => window.removeEventListener("harness-activity", onEvent);
    }
  }, [panel, chat?.id]);
  const act = (fn) => async () => {
    try {
      await fn();
    } catch (e) {
      report(e);
    }
  };
  if (panel === "terminal")
    return <TerminalPane project={project} chat={chat} report={report} />;
  if (panel === "activity")
    return (
      <div className="activity-panel">
        <div className="panel-heading">
          <h3>Work log</h3>
          <span className="badge">{chat?.activeRun ? "Live" : "Saved"}</span>
        </div>
        <p className="muted small">
          Native agent work and verification results. Subagents are labeled by
          the provider that runs them.
        </p>
        {events.length ? (
          events.map((e, i) => {
            const p = e.payload,
              item = p.item ?? {},
              step = applyWork([], p)[0];
            return (
              <details className="work-item" key={e.id ?? i}>
                <summary>
                  <span
                    className={
                      "work-symbol " +
                      (p.kind === "native-subagent" ? "delegated" : "")
                    }
                  >
                    <Icon
                      name={p.kind === "native-subagent" ? "chat" : "activity"}
                      size={14}
                    />
                  </span>
                  <span>
                    <strong>
                      {step
                        ? verbLabels[step.verb]
                        : p.kind === "tool-result"
                          ? p.isError
                            ? "Result · failed"
                            : "Result"
                          : p.kind === "native-subagent"
                          ? "Native subagent"
                          : (item.title ??
                            item.name ??
                            p.kind ??
                            p.status ??
                            e.type)}
                    </strong>
                    <small>
                      {step?.target ??
                        (p.kind === "tool-result"
                          ? item.file?.filePath?.split(/[\\/]/).at(-1)
                          : null) ??
                        item.command ??
                        item.description ??
                        p.error ??
                        p.reason ??
                        p.provider ??
                        ""}
                    </small>
                  </span>
                </summary>
                <pre>
                  {item.aggregatedOutput ??
                    item.text ??
                    JSON.stringify(p, null, 2)}
                </pre>
              </details>
            );
          })
        ) : (
          <div className="panel-empty">
            <Icon name="activity" size={28} />
            <p>
              Commands, plans, subagent progress, and results appear here as
              work runs.
            </p>
          </div>
        )}
      </div>
    );
  if (project.scratch && panel === "review")
    return (
      <div className="panel-empty">
        <Icon name="chat" size={28} />
        <h3>No project directory</h3>
        <p>Start a chat in a project folder to review code changes.</p>
      </div>
    );
  let newLine = 0;
  return (
    <div className="repository-panel">
      <div className="repo-toolbar">
        <select
          aria-label="Repository"
          value={repo}
          onChange={(e) => setRepo(e.target.value)}
        >
          <option value="primary">{project.name}</option>
          {project.repositories?.map((r, i) => (
            <option key={r.path} value={String(i)}>
              {r.name} · read-only reference
            </option>
          ))}
        </select>
        <button
          className="icon-button"
          title="Refresh files and changes"
          aria-label="Refresh repository"
          onClick={refresh}
        >
          <Icon name="refresh" size={15} />
        </button>
      </div>
      {!project.scratch && (
        <div className="branch-line">
          <span>⑂ {state?.branch ?? "Repository"}</span>
          <span>{state?.changes?.length ?? 0} changed</span>
        </div>
      )}
      {peers.length > 0 && (
        <p className="notice workspace-peers">
          {workspacePeersLabel(peers)}: {peers.map((c) => c.title).join(", ")}.
          These changes may belong to more than one chat.
        </p>
      )}
      {problem && <p className="notice">{problem}</p>}
      {panel === "review" ? (
        <>
          <div className="file-list changes">
            {state?.changes?.map((c) => (
              <button
                key={c.file}
                className={selectedFile === c.file ? "selected" : ""}
                onClick={() => {
                  setSelectedFile(c.file);
                  setLine(1);
                }}
              >
                <Icon name="file" size={14} />
                <span title={c.file}>{c.file}</span>
                <b className="file-status">{c.status.trim()}</b>
              </button>
            ))}
            {!state?.changes?.length && !problem && (
              <div className="panel-empty">
                <Icon name="check" size={26} />
                <h3>
                  {loading ? "Checking changes…" : "Working tree is clean"}
                </h3>
                <p>Code changes will appear here for review.</p>
              </div>
            )}
          </div>
          {selectedFile && diff && (
            <div className="diff-view">
              <header>
                <strong>{selectedFile}</strong>
                <small>Click a line to comment</small>
              </header>
              <div className="diff-lines">
                {diff.diff.split("\n").map((text, i) => {
                  const hunk = text.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
                  if (hunk) newLine = Number(hunk[1]) - 1;
                  const isContent =
                    !text.startsWith("@@") &&
                    !text.startsWith("---") &&
                    !text.startsWith("+++") &&
                    !text.startsWith("diff ") &&
                    !text.startsWith("index ");
                  if (isContent && !text.startsWith("-")) newLine++;
                  const number =
                    isContent && !text.startsWith("-") ? newLine : null;
                  return (
                    <button
                      key={i}
                      className={
                        "diff-line " +
                        (text.startsWith("+")
                          ? "added "
                          : text.startsWith("-")
                            ? "removed "
                            : text.startsWith("@@")
                              ? "hunk "
                              : "") +
                        (number === line ? "anchored" : "")
                      }
                      disabled={!number || number < 1}
                      onClick={() => setLine(number)}
                    >
                      <span>{number ?? ""}</span>
                      <code>{text || " "}</code>
                    </button>
                  );
                })}
              </div>
              <div className="review-comment">
                <label>
                  Comment on line {line}
                  <textarea
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder="Describe the change you’d like…"
                  />
                </label>
                <button
                  className="secondary"
                  disabled={!chat || !comment.trim() || savingComment}
                  onClick={act(async () => {
                    setSavingComment(true);
                    try {
                      await api("/api/comments", {
                        conversationId: chat.id,
                        repo,
                        file: selectedFile,
                        line,
                        body: comment,
                        revision: diff.revision,
                      });
                      setComment("");
                      await onChatRefresh();
                    } finally {
                      setSavingComment(false);
                    }
                  })}
                >
                  Save comment
                </button>
              </div>
            </div>
          )}
          {chat?.comments?.length > 0 && (
            <div className="review-summary">
              <h4>{chat.comments.length} review comments</h4>
              {chat.comments.slice(-5).map((c) => (
                <p key={c.id}>
                  <strong>
                    {c.file}:{c.line}
                  </strong>
                  <br />
                  {c.body}
                </p>
              ))}
              <button
                className="primary"
                disabled={!!chat.activeRun || savingComment || !!comment.trim()}
                onClick={() =>
                  onRevision(
                    "Please address these review comments. Inspect the current diff and run relevant verification:\n\n" +
                      chat.comments
                        .map(
                          (c) =>
                            `${c.file}:${c.line} (reviewed diff ${c.revision})\n${c.body}`,
                        )
                        .join("\n\n"),
                  )
                }
              >
                Ask for revisions
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <div className="file-filter">
            <Icon name="search" size={14} />
            <input
              aria-label="Filter files"
              placeholder="Find a file…"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <div className="file-list tree">
            {state?.files
              ?.filter((f) => f.toLowerCase().includes(filter.toLowerCase()))
              .slice(0, 300)
              .map((f) => (
                <button
                  key={f}
                  className={selectedFile === f ? "selected" : ""}
                  onClick={() => setSelectedFile(f)}
                >
                  <Icon name="file" size={14} />
                  <span title={f}>{f}</span>
                </button>
              ))}
          </div>
          {file && selectedFile && (
            <div className="file-preview">
              <header>
                <strong>{file.file}</strong>
                <button
                  className="secondary"
                  disabled={!chat}
                  onClick={act(async () => {
                    await api("/api/artifacts", {
                      conversationId: chat.id,
                      repo,
                      file: selectedFile,
                    });
                    await onChatRefresh();
                  })}
                >
                  Pin artifact
                </button>
              </header>
              <pre ref={preview}>{file.content}</pre>
            </div>
          )}
          <section className="saved-context">
            <h3>Artifacts</h3>
            {chat?.artifacts?.length ? (
              chat.artifacts.map((a) => (
                <button
                  className="artifact-row"
                  key={a.id}
                  onClick={() => {
                    setSelectedFile(a.file);
                    const index = project.repositories.findIndex(
                      (r) => r.path === a.repository,
                    );
                    setRepo(index < 0 ? "primary" : String(index));
                  }}
                >
                  <Icon name="file" />
                  <span>
                    <strong>{a.title}</strong>
                    <small>{a.file}</small>
                  </span>
                  <span>↗</span>
                </button>
              ))
            ) : (
              <p className="muted small">
                Open a file and pin it to keep it with this conversation.
              </p>
            )}
            <button
              className="text-button"
              onClick={() => setShowReference(!showReference)}
            >
              + Add upstream reference
            </button>
            {showReference && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  act(async () => {
                    await api("/api/projects/" + project.id + "/references", {
                      path: reference,
                    });
                    setReference("");
                    setShowReference(false);
                    location.reload();
                  })();
                }}
              >
                <label>
                  Read-only reference folder
                  <input
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    placeholder="C:\path\to\upstream"
                    required
                  />
                </label>
                <p className="muted small">
                  One-way reference for this project. Its Git state stays
                  separate.
                </p>
                <button className="secondary">Add reference</button>
              </form>
            )}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                act(async () => {
                  const saved = await api(
                    "/api/projects/" + project.id + "/check",
                    { checkCommand },
                    "PUT",
                  );
                  setCheckCommand(saved.check_command ?? "");
                })();
              }}
            >
              <label>
                Check before landing
                <input
                  value={checkCommand}
                  onChange={(e) => setCheckCommand(e.target.value)}
                  placeholder="npm test"
                />
              </label>
              <p className="muted small">
                Runs on a chat's rebased branch before land_changes moves it
                onto the project's branch. Leave empty to land without a check.
              </p>
              <button className="secondary">Save check</button>
            </form>
          </section>
        </>
      )}
    </div>
  );
}

function TerminalPane({ project, chat, report }) {
  const container = useRef(null),
    terminal = useRef(null),
    active = useRef(null),
    [sessions, setSessions] = useState([]),
    [id, setId] = useState("");
  useEffect(() => {
    api("/api/terminals")
      .then((all) => {
        const list = all.filter((s) => s.projectId === project.id);
        setSessions(list);
        setId(list.at(-1)?.id ?? "");
      })
      .catch(report);
  }, [project.id]);
  return (
    <div className="terminal-panel">
      <div className="terminal-toolbar">
        <select
          aria-label="Terminal session"
          value={id}
          onChange={(e) => setId(e.target.value)}
        >
          {sessions.length ? (
            sessions.map((s, i) => (
              <option key={s.id} value={s.id}>
                {s.title}
              </option>
            ))
          ) : (
            <option>No terminal</option>
          )}
        </select>
        <button
          className="icon-button"
          aria-label="New terminal"
          onClick={() =>
            api("/api/terminals", { projectId: project.id, chatId: chat?.id })
              .then((s) => {
                setSessions([...sessions, s]);
                setId(s.id);
              })
              .catch(report)
          }
        >
          <Icon name="plus" size={16} />
        </button>
        {id && (
          <button
            className="icon-button"
            aria-label="Close terminal"
            onClick={() =>
              api(`/api/terminals/${id}/close`, {})
                .then(() => {
                  setSessions(sessions.filter((s) => s.id !== id));
                  setId("");
                })
                .catch(report)
            }
          >
            <Icon name="close" size={15} />
          </button>
        )}
      </div>
      {id ? (
        <TerminalView id={id} report={report} />
      ) : (
        <div className="panel-empty">
          <Icon name="terminal" size={28} />
          <h3>Your project terminal</h3>
          <p>
            Open a PowerShell session in {project.name}. It keeps running when
            you change panels or disconnect.
          </p>
          <button
            className="secondary"
            onClick={() =>
              api("/api/terminals", { projectId: project.id, chatId: chat?.id })
                .then((s) => {
                  setSessions([...sessions, s]);
                  setId(s.id);
                })
                .catch(report)
            }
          >
            Open terminal
          </button>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")).render(<App />);
