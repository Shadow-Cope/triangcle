"use strict";

/* =====================================================================
   Triancle Studio - sign in
   Accounts are created on the main Triancle website; Studio only signs in.
   Every account can use Studio. The Alpha Publisher badge is checked only
   when publishing, both here and in Supabase.
   ===================================================================== */
const StudioAuth = (function () {
  const $ = id => document.getElementById(id);
  const ALPHA_BADGE = "alpha";
  const OWNER_BADGE = "owner";
  const USERNAME_RE = /^[A-Za-z0-9_]{3,20}$/;

  let sb = null;
  let busy = false;
  let currentUser = null;
  let currentName = "";
  let currentBadges = [];
  let badgesChecked = false;
  let badgeError = false;

  function client() {
    if (sb) return sb;
    if (!window.supabase || !window.supabase.createClient) return null;
    if (!CFG.SUPABASE_URL || !CFG.SUPABASE_ANON_KEY) return null;
    sb = window.supabase.createClient(CFG.SUPABASE_URL, CFG.SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
    });
    return sb;
  }

  function setState(which) {
    $("stAuthLoading").hidden = which !== "loading";
    $("stLoginForm").hidden = which !== "login";
    $("stAuth").hidden = which === "open";
    $("stMenu").hidden = which !== "open";
  }

  function loginMsg(text, kind) {
    const m = $("stLoginMsg");
    m.textContent = text || "";
    m.className = "stAuthMsg" + (kind ? " " + kind : "");
  }

  function showLogin(message) {
    setState("login");
    loginMsg(message || "");
    setTimeout(() => $("stLoginUser").focus(), 30);
  }

  function hasAlpha() {
    return currentBadges.includes(ALPHA_BADGE) || currentBadges.includes(OWNER_BADGE);
  }

  async function refreshBadges(user) {
    const u = user || currentUser;
    if (!sb || !u) { currentBadges = []; badgesChecked = true; badgeError = false; return false; }
    try {
      const r = await sb.from("badges").select("badge").eq("user_id", u.id);
      if (r.error) throw r.error;
      currentBadges = (r.data || []).map(row => row.badge);
      badgesChecked = true;
      badgeError = false;
      return true;
    } catch (_) {
      badgesChecked = true;
      badgeError = true;
      return false;
    }
  }

  async function canPublish(user) {
    const u = user || currentUser;
    if (!u) return false;
    if (!badgesChecked || badgeError) await refreshBadges(u);
    return hasAlpha();
  }

  function setAccount(name) {
    $("stAccountUser").textContent = name;
    $("stAccountSub").textContent = "Studio";
    $("stAccountAvatar").textContent = (name || "T").slice(0, 1).toUpperCase();
    const top = $("stMenuAvatar");
    if (top) { top.textContent = (name || "T").slice(0, 1).toUpperCase(); top.title = name || "Studio"; }
    const badge = $("stAccountBadge");
    if (badge) badge.hidden = !hasAlpha();
  }

  function openStudio(user, name) {
    currentUser = user;
    currentName = name;
    setAccount(name);
    $("stAccountMenu").hidden = true;
    $("stAccount").setAttribute("aria-expanded", "false");
    setState("open");
    studioConnect(user, sb);
    if (window.StudioTeam && StudioTeam.onSignedIn) { try { StudioTeam.onSignedIn(user, name); } catch (_) {} }
    if (window.StudioPlugins && StudioPlugins.onSignedIn) { try { StudioPlugins.onSignedIn(user, name); } catch (_) {} }
  }

  function closeAccountMenu() {
    $("stAccountMenu").hidden = true;
    $("stAccount").setAttribute("aria-expanded", "false");
  }

  async function profileName(user) {
    let name = (user.user_metadata && user.user_metadata.username) || String(user.email || "").split("@")[0] || "Player";
    try {
      const r = await sb.from(CFG.SAVE_TABLE).select("username").eq("id", user.id).maybeSingle();
      if (!r.error && r.data && r.data.username) name = r.data.username;
    } catch (_) {}
    return String(name).slice(0, 20);
  }

  async function checkAccess(user) {
    setState("loading");
    currentUser = user;
    const name = await profileName(user);
    currentName = name;
    await refreshBadges(user);
    openStudio(user, name);
  }

  function friendlyAuthError(e) {
    const code = String(e && e.code || ""), msg = String(e && e.message || "");
    if (code === "invalid_credentials" || /invalid login/i.test(msg)) return "Wrong username or password.";
    if (code === "over_request_rate_limit" || (e && e.status === 429)) return "Too many tries, wait a minute and try again.";
    if (code === "email_not_confirmed") return "This account can't sign in right now.";
    return msg || "Couldn't sign in.";
  }

  async function submitLogin(e) {
    if (e) e.preventDefault();
    if (busy) return;
    const username = $("stLoginUser").value.trim();
    const password = $("stLoginPass").value;
    if (!USERNAME_RE.test(username)) return loginMsg("Username: 3-20 letters, numbers or _", "err");
    if (!password) return loginMsg("Enter your password.", "err");
    busy = true;
    $("stLoginGo").disabled = true;
    loginMsg("Signing in…");
    try {
      let email = username.toLowerCase() + "@" + CFG.AUTH_EMAIL_DOMAIN;
      try {
        const r = await sb.rpc("login_email_for", { p_username: username });
        if (!r.error && r.data) {
          if (r.data === "!") { loginMsg("Wrong username or password.", "err"); return; }
          email = r.data;
        }
      } catch (_) {}
      const res = await sb.auth.signInWithPassword({ email, password });
      if (res.error) { loginMsg(friendlyAuthError(res.error), "err"); return; }
      const user = res.data && res.data.user;
      if (!user) { loginMsg("Couldn't sign in.", "err"); return; }
      $("stLoginPass").value = "";
      loginMsg("");
      await checkAccess(user);
    } catch (_) {
      loginMsg("Couldn't reach the server. Try again.", "err");
    } finally {
      busy = false;
      $("stLoginGo").disabled = false;
    }
  }

  async function signOut() {
    closeAccountMenu();
    try { if (sb) await sb.auth.signOut({ scope: "local" }); } catch (_) {}
    currentUser = null;
    currentName = "";
    currentBadges = [];
    badgesChecked = false;
    badgeError = false;
    studioUseAccount(null, null);
    if (window.StudioEditor && StudioEditor.isOpen && StudioEditor.isOpen()) {
      try { StudioEditor.close(false); } catch (_) {}
    }
    if (window.StudioTeam && StudioTeam.onSignedOut) { try { StudioTeam.onSignedOut(); } catch (_) {} }
    showLogin();
  }

  function bindAccount() {
    $("stAccount").addEventListener("click", e => {
      e.stopPropagation();
      const menu = $("stAccountMenu");
      const open = menu.hidden;
      menu.hidden = !open;
      $("stAccount").setAttribute("aria-expanded", open ? "true" : "false");
    });
    $("stSignOut").addEventListener("click", signOut);
    document.addEventListener("pointerdown", e => {
      if (!e.target.closest(".rsAccountWrap")) closeAccountMenu();
    });
    window.addEventListener("keydown", e => { if (e.key === "Escape") closeAccountMenu(); });
  }

  async function init() {
    bindAccount();
    $("stLoginForm").addEventListener("submit", submitLogin);
    try {
      const url = new URL("index.html", location.href);
      $("stCreateLink").href = url.href;
    } catch (_) {}

    const c = client();
    if (!c) {
      showLogin("Studio sign-in isn't configured. Add SUPABASE_URL and SUPABASE_ANON_KEY in js/core/config.js.");
      $("stLoginGo").disabled = true;
      return;
    }

    sb.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        studioUseAccount(null, null);
        currentUser = null;
        currentName = "";
        currentBadges = [];
        badgesChecked = false;
        badgeError = false;
        if (window.StudioEditor && StudioEditor.isOpen && StudioEditor.isOpen()) {
          try { StudioEditor.close(false); } catch (_) {}
        }
        showLogin();
      }
    });

    try {
      const { data, error } = await sb.auth.getSession();
      if (error) throw error;
      if (data && data.session && data.session.user) await checkAccess(data.session.user);
      else showLogin();
    } catch (_) {
      showLogin("Couldn't check your account. Try again.");
    }
  }

  const api = {
    init, signOut, checkAccess, showLogin, refreshBadges, canPublish, hasAlpha,
    badgeError: () => badgeError,
    currentUser: () => currentUser,
    user: () => currentUser,
    name: () => currentName,
    client: () => { try { return client(); } catch (_) { return null; } },
  };
  return api;
})();

StudioAuth.init();
window.StudioAuth = StudioAuth;
