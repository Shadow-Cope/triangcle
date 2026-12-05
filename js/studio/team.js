"use strict";

/* =====================================================================
   Triancle Studio - Team Create
   - Host starts a session for the open game and shares a link/code.
   - Active sessions are advertised on a Supabase Realtime directory, so
     other signed-in Studio users can join from the Team panel without
     entering a server address or team code.
   - Guests join the link; the host sends the current game over a
     Supabase Realtime channel and edits sync both ways (last write wins).
   - Friends are read from the normal friendships table, and an invite can
     be pushed to a friend's open Studio through their user channel.
   ===================================================================== */
const StudioTeam = (function () {
  const $ = id => document.getElementById(id);
  const TAB_ID = Math.random().toString(36).slice(2, 10);
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = value => String(value == null ? "" : value).replace(/[&<>"']/g, c => ESC[c]);

  const state = {
    user: null, name: "", sb: null,
    active: false, host: false, guest: false, session: "", ready: false,
    channel: null, inviteChannel: null,
    directoryChannel: null, directoryReady: false, teams: [],
    participants: [], friends: [], friendsState: "idle",
    pendingInvite: null, status: "", statusTimer: 0,
    changeTimer: 0, joinTimer: 0, toastTimer: 0,
    applying: false, joining: false, sawHost: false,
  };

  function isActive() { return state.active; }
  function isGuest() { return state.active && state.guest; }
  function shouldBlockSave() { return isGuest(); }
  function isApplying() { return state.applying; }

  function teamUrl(session) {
    const url = new URL("studio.html", location.href);
    if (session) url.searchParams.set("team", session);
    else url.searchParams.delete("team");
    return url.href;
  }

  function setStatus(text, ms) {
    state.status = text || "";
    const sub = $("stTeamSub");
    if (sub) sub.textContent = state.status || defaultSub();
    clearTimeout(state.statusTimer);
    if (ms) state.statusTimer = setTimeout(() => { state.status = ""; renderPanel(); }, ms);
  }
  function defaultSub() {
    if (!state.active) return "Work on this game with friends";
    if (state.joining) return "Connecting to the host…";
    return state.host ? "You are hosting · edits save on this device" : "Connected · edits save on the host's device";
  }

  function updateButton() {
    const b = $("stTeam");
    if (!b) return;
    b.classList.toggle("on", state.active);
    b.setAttribute("aria-expanded", $("stTeamPanel") && !$("stTeamPanel").hidden ? "true" : "false");
    const label = b.querySelector("span");
    if (label) label.textContent = state.active ? "Team " + Math.max(1, state.participants.length) : "Team";
    const dot = $("stTeamDot");
    if (dot) dot.hidden = !state.active;
  }

  function openPanel() {
    const p = $("stTeamPanel");
    if (!p) return;
    if (state.sb) joinDirectory();
    if (state.user && state.friendsState !== "loading") loadFriends();
    renderPanel();
    p.hidden = false;
    updateButton();
  }
  function closePanel() {
    const p = $("stTeamPanel");
    if (p) p.hidden = true;
    updateButton();
  }
  function togglePanel() {
    const p = $("stTeamPanel");
    if (!p) return;
    if (p.hidden) openPanel(); else closePanel();
  }

  function people() {
    if (state.participants.length) return state.participants;
    return state.user ? [{ id: state.user.id, name: state.name || "You", host: state.host }] : [];
  }

  function friendsHtml() {
    if (state.friendsState === "loading") return '<div class="stTeamEmpty">Loading friends…</div>';
    if (state.friendsState === "error") return '<div class="stTeamEmpty">Couldn\'t load your friends. Check your connection and try again.</div>';
    if (!state.friends.length) return '<div class="stTeamEmpty">No friends yet. Add friends on the Triancle website, then come back here.</div>';
    const canInvite = state.active && state.host;
    return state.friends.map(f =>
      '<div class="stTeamFriend"><span>' + esc(f.username) + '</span>'
      + '<button type="button" class="rsBtn" data-team="invite" data-id="' + esc(f.id) + '"' + (canInvite ? "" : " disabled") + '>Invite</button></div>'
    ).join("");
  }

  function directoryKey() {
    return (state.user ? state.user.id : "guest") + ":" + TAB_ID;
  }

  function readDirectory() {
    const ch = state.directoryChannel;
    if (!ch) return;
    let ps = {};
    try { ps = ch.presenceState() || {}; } catch (_) {}
    const seen = new Set();
    const teams = [];
    for (const key of Object.keys(ps)) {
      for (const meta of ps[key] || []) {
        if (!meta || !meta.session || !meta.host) continue;
        const session = String(meta.session);
        if (state.host && session === state.session) continue;
        if (seen.has(session)) continue;
        seen.add(session);
        teams.push({
          session,
          game: String(meta.game || "Team game"),
          host: String(meta.name || "Player"),
        });
      }
    }
    teams.sort((a, b) => a.game.localeCompare(b.game) || a.host.localeCompare(b.host));
    state.teams = teams;
    if (!state.active && $("stTeamPanel") && !$("stTeamPanel").hidden) renderPanel();
  }

  function publishDirectory() {
    const ch = state.directoryChannel;
    if (!ch || !state.directoryReady || !state.active || !state.host) return;
    try {
      ch.track({
        user_id: state.user ? state.user.id : "",
        name: state.name || "Player",
        host: true,
        session: state.session,
        game: state.gameName || "Team game",
      });
    } catch (_) {}
  }

  function joinDirectory() {
    if (!state.sb || state.directoryChannel) return;
    const ch = state.sb.channel("studio-team-directory", { config: { presence: { key: directoryKey() } } });
    state.directoryChannel = ch;
    state.directoryReady = false;
    ch.on("presence", { event: "sync" }, readDirectory);
    ch.subscribe(status => {
      state.directoryReady = status === "SUBSCRIBED";
      if (state.directoryReady) {
        if (state.active && state.host) publishDirectory();
        else {
          try {
            ch.track({ user_id: state.user ? state.user.id : "", name: state.name || "Player", host: false, session: "", game: "" });
          } catch (_) {}
        }
        readDirectory();
      } else if (!state.active && $("stTeamPanel") && !$("stTeamPanel").hidden) {
        renderPanel();
      }
    });
  }

  function openTeamsHtml() {
    if (!state.directoryReady) return '<div class="stTeamEmpty">Looking for open teams…</div>';
    if (!state.teams.length) return '<div class="stTeamEmpty">No team is open right now. Start one, or ask a friend to start theirs.</div>';
    return state.teams.map(t =>
      '<div class="stTeamOpen"><div class="stTeamPerson"><i class="stTeamDot"></i><div><b>' + esc(t.game) + '</b><small>' + esc(t.host) + ' is hosting</small></div></div>'
      + '<button type="button" class="rsBtn" data-team="join" data-session="' + esc(t.session) + '">Join</button></div>'
    ).join("");
  }

  function renderPanel() {
    const body = $("stTeamBody");
    if (!body) return;
    const sub = $("stTeamSub");
    if (sub) sub.textContent = state.status || defaultSub();
    updateButton();

    if (!state.active) {
      const canStart = !!(window.StudioEditor && StudioEditor.isOpen && StudioEditor.isOpen());
      body.innerHTML =
        '<div class="stTeamIntro"><b>Work together in real time.</b> Start a team for the game you have open, then invite friends. Their edits appear in your game live; the most recent edit wins if two people change the same thing.</div>'
        + '<button type="button" class="rsBtn rsBtnPrimary stTeamStart" data-team="start"' + (canStart ? "" : " disabled") + '>Start Team Create</button>'
        + (canStart ? "" : '<div class="stTeamEmpty">Open a game first, then start a team.</div>')
        + '<div class="stTeamSection">Open teams</div>'
        + openTeamsHtml()
        + '<div class="stTeamSection">Friends</div>' + friendsHtml();
      return;
    }

    const link = teamUrl(state.session);
    const isHost = state.host;
    const peopleHtml = people().map(p =>
      '<div class="stTeamRow"><div class="stTeamPerson"><i class="stTeamDot"></i><div><b>' + esc(p.name) + '</b>'
      + (p.host ? ' <small>Host</small>' : '') + (state.user && p.id === state.user.id ? ' <small>(you)</small>' : '')
      + '</div></div></div>'
    ).join("");

    body.innerHTML =
      '<div class="stTeamCard">'
      + '<div class="stTeamPerson"><i class="stTeamDot"></i><div><b>' + (isHost ? "Live team" : "Joined team") + '</b><small>'
      + (state.joining ? "Waiting for the host…" : "Edits sync automatically") + '</small></div></div>'
      + '<div class="stTeamCode"><code title="' + esc(link) + '">' + esc(link) + '</code><button type="button" class="rsBtn" data-team="copy">Copy</button></div>'
      + '</div>'
      + '<div class="stTeamSection">People (' + Math.max(1, people().length) + ')</div>' + peopleHtml
      + '<div class="stTeamActions">'
      + '<button type="button" class="rsBtn" data-team="copy">Copy invite link</button>'
      + '<button type="button" class="rsBtn rsBtnDanger" data-team="leave">' + (isHost ? "End team" : "Leave team") + '</button>'
      + '</div>'
      + '<div class="stTeamSection">Friends</div>'
      + (isHost ? friendsHtml() : '<div class="stTeamEmpty">Only the host can invite more friends.</div>');
  }

  function readPresence() {
    if (!state.channel) return;
    let ps = {};
    try { ps = state.channel.presenceState() || {}; } catch (_) {}
    const byUser = new Map();
    for (const key of Object.keys(ps)) {
      for (const meta of ps[key] || []) {
        const id = String((meta && meta.user_id) || "");
        if (!id) continue;
        const old = byUser.get(id) || { id, name: (meta && meta.name) || "Player", host: false };
        if (meta && meta.name) old.name = meta.name;
        old.host = old.host || !!(meta && meta.host);
        byUser.set(id, old);
      }
    }
    state.participants = [...byUser.values()].sort((a, b) => (b.host ? 1 : 0) - (a.host ? 1 : 0) || a.name.localeCompare(b.name));
    if (state.participants.some(p => p.host)) state.sawHost = true;
    if (state.guest && state.sawHost && !state.participants.some(p => p.host)) setStatus("The host disconnected. You can leave the team.", 0);
    renderPanel();
  }

  function joinChannel() {
    const sb = state.sb || (window.StudioAuth && StudioAuth.client && StudioAuth.client());
    if (!sb || !state.session) return;
    state.sb = sb;
    state.ready = false;
    const key = (state.user ? state.user.id : "guest") + ":" + TAB_ID;
    const ch = sb.channel("studio-team-" + state.session, { config: { presence: { key }, broadcast: { self: false } } });
    state.channel = ch;
    ch.on("presence", { event: "sync" }, readPresence)
      .on("broadcast", { event: "state" }, ({ payload }) => applyRemote(payload))
      .on("broadcast", { event: "hello" }, () => { if (state.host) sendState(); })
      .on("broadcast", { event: "end" }, () => { if (state.guest) hostEnded(); });
    ch.subscribe(status => {
      if (status === "SUBSCRIBED") {
        state.ready = true;
        try { ch.track({ user_id: state.user ? state.user.id : "", name: state.name || "Player", host: !!state.host }); } catch (_) {}
        readPresence();
        if (state.guest) ch.send({ type: "broadcast", event: "hello", payload: { user_id: state.user ? state.user.id : "" } });
        if (state.host) sendState();
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        state.ready = false;
        setStatus("Team connection lost. Try leaving and joining again.", 0);
      }
    });
  }

  function startSession() {
    if (state.active) return;
    if (!window.StudioEditor || !StudioEditor.isOpen || !StudioEditor.isOpen()) { setStatus("Open a game first.", 3000); return; }
    const g = StudioEditor.game;
    if (!g) return;
    state.session = "t" + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    state.host = true; state.guest = false; state.active = true; state.sawHost = true; state.joining = false;
    state.gameName = g.name || "Team game";
    state.participants = [];
    joinChannel();
    joinDirectory();
    publishDirectory();
    openPanel();
    setStatus("Team started. Copy the link or invite a friend.", 6000);
  }

  function joinSession(session) {
    if (!session) return;
    if (state.active) cleanup();
    if (!state.sb) state.sb = window.StudioAuth && StudioAuth.client && StudioAuth.client();
    if (!state.sb) { setStatus("Sign in to join a team.", 0); return; }
    state.session = session;
    state.host = false; state.guest = true; state.active = true; state.sawHost = false; state.joining = true;
    state.participants = [];
    if (!window.StudioEditor || !StudioEditor.isOpen || !StudioEditor.isOpen()) {
      const map = typeof studioBaseplateMap === "function" ? studioBaseplateMap() : { spawn: [0, 3, 0], parts: [] };
      StudioEditor.open({ id: "team-" + session, name: "Joining team…", thumb: "", map });
    }
    joinChannel();
    openPanel();
    clearTimeout(state.joinTimer);
    state.joinTimer = setTimeout(() => { if (state.active && state.joining) setStatus("Still waiting for the host. Make sure their Studio is open.", 0); }, 12000);
  }

  function applyRemote(payload) {
    if (!payload || !payload.map) return;
    clearTimeout(state.changeTimer);
    clearTimeout(state.joinTimer);
    state.applying = true;
    try {
      if (!window.StudioEditor || !StudioEditor.isOpen || !StudioEditor.isOpen()) {
        StudioEditor.open({ id: "team-" + state.session, name: payload.name || "Team game", thumb: "", map: payload.map });
      } else {
        StudioEditor.applyRemoteGame(payload);
      }
      state.joining = false;
      state.sawHost = true;
      if (state.guest) setStatus("Synced", 1200);
    } finally {
      state.applying = false;
    }
    renderPanel();
  }

  function sendState() {
    if (!state.active || !state.channel || !state.ready) return;
    if (!window.StudioEditor || !StudioEditor.isOpen || !StudioEditor.isOpen()) return;
    const g = StudioEditor.game;
    if (!g) return;
    try { state.channel.send({ type: "broadcast", event: "state", payload: { name: g.name, map: g.map } }); } catch (_) {}
  }

  function noteChange() {
    if (!state.active || state.applying || !state.channel) return;
    clearTimeout(state.changeTimer);
    state.changeTimer = setTimeout(sendState, 450);
  }

  function sendEnd() {
    if (!state.active || !state.channel || !state.ready) return;
    try { state.channel.send({ type: "broadcast", event: "end", payload: {} }); } catch (_) {}
  }

  function cleanup() {
    clearTimeout(state.changeTimer);
    clearTimeout(state.joinTimer);
    state.changeTimer = 0; state.joinTimer = 0;
    if (state.host && state.directoryChannel) {
      try { state.directoryChannel.untrack(); } catch (_) {}
    }
    state.active = false; state.host = false; state.guest = false; state.session = "";
    state.ready = false; state.joining = false; state.participants = [];
    const ch = state.channel;
    state.channel = null;
    if (ch) {
      try { ch.untrack(); } catch (_) {}
      try { if (state.sb) state.sb.removeChannel(ch); } catch (_) {}
    }
  }

  function leaveSession() {
    if (!state.active) return;
    const wasGuest = state.guest;
    if (state.host) sendEnd();
    cleanup();
    closePanel();
    state.status = "";
    if (wasGuest) { location.href = teamUrl(""); return; }
    setStatus("Team ended.", 4000);
  }

  function hostEnded() {
    if (!state.guest) return;
    cleanup();
    closePanel();
    try { alert("The host ended the team."); } catch (_) {}
    location.href = teamUrl("");
  }

  function onEditorClose() {
    if (!state.active) return;
    if (state.host) sendEnd();
    cleanup();
    closePanel();
    state.status = "";
  }

  function copyInvite(silent) {
    const link = teamUrl(state.session);
    const done = () => { if (!silent) setStatus("Invite link copied.", 3000); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(done, () => { try { prompt("Copy this invite link:", link); } catch (_) {} });
    } else {
      try { prompt("Copy this invite link:", link); } catch (_) {}
    }
  }

  function sendInvite(friendId) {
    if (!state.active || !state.host || !state.sb || !friendId) return;
    const friend = state.friends.find(f => f.id === friendId);
    copyInvite(true);
    const ch = state.sb.channel("studio-user-" + friendId, { config: { broadcast: { self: false } } });
    ch.subscribe(status => {
      if (status === "SUBSCRIBED") {
        try {
          ch.send({ type: "broadcast", event: "invite", payload: { session: state.session, game: state.gameName || "Team game", from: state.name || "A friend" } });
        } catch (_) {}
        setTimeout(() => { try { state.sb.removeChannel(ch); } catch (_) {} }, 1800);
      }
    });
    setStatus("Invite sent to @" + (friend ? friend.username : "friend") + " — the link is copied too.", 4000);
  }

  function loadFriends() {
    if (!state.user || !state.sb) return;
    state.friendsState = "loading";
    renderPanel();
    (async function () {
      try {
        const me = state.user.id;
        const r = await state.sb.from("friendships").select("requester,addressee,status").or("requester.eq." + me + ",addressee.eq." + me);
        if (r.error) throw r.error;
        const ids = [...new Set((r.data || []).filter(f => f.status === "accepted").map(f => f.requester === me ? f.addressee : f.requester))];
        state.friends = [];
        if (ids.length) {
          const p = await state.sb.from("player_profiles").select("id,username").in("id", ids);
          if (!p.error) state.friends = (p.data || []).map(x => ({ id: x.id, username: x.username || "Player" }));
        }
        state.friendsState = "ok";
      } catch (_) {
        state.friendsState = "error";
      }
      renderPanel();
    })();
  }

  function subscribeInvites() {
    if (!state.user || !state.sb || state.inviteChannel) return;
    const ch = state.sb.channel("studio-user-" + state.user.id, { config: { broadcast: { self: false } } });
    ch.on("broadcast", { event: "invite" }, ({ payload }) => showInvite(payload));
    ch.subscribe();
    state.inviteChannel = ch;
  }

  function showInvite(payload) {
    if (!payload || !payload.session) return;
    if (state.active && state.session === payload.session) return;
    state.pendingInvite = payload;
    const toast = $("stTeamToast");
    if (!toast) return;
    toast.innerHTML = '<b>' + esc(payload.from || "A friend") + '</b> invited you to <b>' + esc(payload.game || "a game") + '</b>'
      + '<div class="stTeamToastBtns"><button type="button" class="rsBtn rsBtnPrimary" data-team-toast="join">Join team</button>'
      + '<button type="button" class="rsBtn" data-team-toast="dismiss">Dismiss</button></div>';
    toast.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => { if (toast) toast.hidden = true; }, 30000);
  }

  function joinPending() {
    const inv = state.pendingInvite;
    if (!inv || !inv.session) return;
    if (state.active && !confirm("Leave your current team and join this one?")) return;
    if (!state.active && window.StudioEditor && StudioEditor.isOpen && StudioEditor.isOpen() && StudioEditor.isDirty && StudioEditor.isDirty()) {
      if (!confirm("Leave this game without saving?")) return;
    }
    location.href = teamUrl(inv.session);
  }

  function onSignedIn(user, name) {
    if (!user) return;
    state.user = user;
    state.name = name || (user.user_metadata && user.user_metadata.username) || "Player";
    state.sb = window.StudioAuth && StudioAuth.client && StudioAuth.client();
    if (!state.sb) return;
    subscribeInvites();
    joinDirectory();
    loadFriends();
    const params = new URLSearchParams(location.search);
    const session = params.get("team");
    if (session && !state.active) joinSession(session);
    updateButton();
  }

  function onSignedOut() {
    if (state.host) sendEnd();
    cleanup();
    if (state.inviteChannel) {
      try { state.sb.removeChannel(state.inviteChannel); } catch (_) {}
      state.inviteChannel = null;
    }
    if (state.directoryChannel) {
      try { state.sb.removeChannel(state.directoryChannel); } catch (_) {}
      state.directoryChannel = null;
    }
    state.directoryReady = false; state.teams = [];
    state.user = null; state.name = ""; state.sb = null;
    state.friends = []; state.friendsState = "idle"; state.pendingInvite = null;
    closePanel();
    const toast = $("stTeamToast");
    if (toast) toast.hidden = true;
    updateButton();
  }

  function init() {
    const btn = $("stTeam");
    if (btn) btn.addEventListener("click", e => { e.stopPropagation(); togglePanel(); });
    const close = $("stTeamClose");
    if (close) close.addEventListener("click", closePanel);
    const body = $("stTeamBody");
    if (body) body.addEventListener("click", e => {
      const b = e.target.closest("[data-team]");
      if (!b) return;
      const act = b.dataset.team;
      if (act === "start") startSession();
      else if (act === "copy") copyInvite(false);
      else if (act === "leave") leaveSession();
      else if (act === "invite") sendInvite(b.dataset.id);
      else if (act === "join") {
        const value = String(b.dataset.session || "").trim();
        if (!value) return;
        if (window.StudioEditor && StudioEditor.isOpen && StudioEditor.isOpen() && StudioEditor.isDirty && StudioEditor.isDirty()
            && !confirm("Replace this game with the team's game? Your local copy stays saved.")) return;
        joinSession(value);
      }
    });
    const toast = $("stTeamToast");
    if (toast) toast.addEventListener("click", e => {
      const b = e.target.closest("[data-team-toast]");
      if (!b) return;
      if (b.dataset.teamToast === "join") joinPending();
      else toast.hidden = true;
    });
    document.addEventListener("pointerdown", e => {
      const p = $("stTeamPanel");
      if (!p || p.hidden) return;
      if (e.target.closest("#stTeamPanel") || e.target.closest("#stTeam")) return;
      closePanel();
    });
    window.addEventListener("keydown", e => {
      const p = $("stTeamPanel");
      if (e.key === "Escape" && p && !p.hidden) { e.stopPropagation(); closePanel(); }
    }, true);
    if (window.StudioAuth && StudioAuth.user && StudioAuth.user()) onSignedIn(StudioAuth.user(), StudioAuth.name && StudioAuth.name());
  }

  init();

  return {
    init,
    onSignedIn,
    onSignedOut,
    onEditorClose,
    noteChange,
    isActive,
    isGuest,
    isApplying,
    shouldBlockSave,
    startSession,
    leaveSession,
    togglePanel,
  };
})();
window.StudioTeam = StudioTeam;
