"use strict";

/* Shared by live games and Studio's real-game iframe. Test ownership is memory-only. */
const Gamepasses = (() => {
  let context = null, active = null, ready = Promise.resolve();
  window.addEventListener("keydown", e => {
    if (!active || active.el.contains(e.target)) return;
    // Disabled checkout buttons can briefly leave focus on the document body.
    e.preventDefault(); e.stopImmediatePropagation();
    if (e.key === "Escape" && !active.busy) close(false);
  }, true);
  const validId = id => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(id));
  const escape = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const safeIcon = value => {
    const s = String(value || "");
    return /^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(s) || /^https:\/\//i.test(s) || /^assets\//.test(s) ? s : "";
  };
  const message = err => {
    const m = String(err && err.message || err || "");
    if (/already_owned/.test(m)) return "You already own this gamepass.";
    if (/insufficient_funds/.test(m)) return "You don't have enough Shapes.";
    if (/price_changed/.test(m)) return "The price changed. Cancel and open the prompt again to review it.";
    if (/own_item/.test(m)) return "You can't buy your own gamepass in a live game. Use Studio to test it.";
    if (/not_for_sale/.test(m)) return "This gamepass is unavailable or off sale.";
    if (/not_logged_in/.test(m)) return "Log in to buy gamepasses.";
    if (/42P01|PGRST|schema cache|does not exist|could not find/i.test(m)) return "Gamepasses need supabase_gamepasses.sql installed on the server.";
    return "Couldn't complete the request. Please try again.";
  };
  function close(result) {
    if (!active) return;
    const modal = active; active = null;
    modal.el.remove();
    if (modal.focus && modal.focus.isConnected) modal.focus.focus();
    modal.resolve(!!result);
  }
  function start(gameId, test) {
    close(false);
    const ctx = context = { gameId: String(gameId || ""), test: !!test, owned: new Set(), userId: null };
    ready = (async () => {
      const sb = getSB();
      if (!sb) return;
      try {
        const r = await sb.auth.getSession();
        const user = r.data && r.data.session && r.data.session.user;
        ctx.userId = user && user.id;
        // Studio tests deliberately start without real entitlements.
        if (ctx.test || !ctx.userId) return;
        const passes = await sb.from("gamepasses").select("id").eq("game_id", ctx.gameId);
        if (passes.error) return;
        const ids = (passes.data || []).map(p => p.id);
        if (!ids.length) return;
        const inventory = await sb.from("gamepass_inventory").select("pass_id").eq("user_id", ctx.userId).in("pass_id", ids);
        if (!inventory.error) for (const p of inventory.data || []) ctx.owned.add(p.pass_id);
      } catch (_) { /* A later explicit prompt can report a connection error. */ }
    })();
    return ready;
  }
  function owns(id) { return !!context && context.owned.has(String(id).toLowerCase()); }
  async function check(id) {
    const ctx = context;
    await ready;
    if (!ctx || ctx !== context || !validId(id)) return false;
    id = String(id).toLowerCase();
    if (ctx.test) return owns(id);
    const sb = getSB();
    if (!sb || !ctx.userId) return false;
    const r = await sb.rpc("owns_gamepass", { p_game: ctx.gameId, p_pass: id });
    if (r.error) throw r.error;
    if (r.data === true) ctx.owned.add(id); else ctx.owned.delete(id);
    return r.data === true;
  }
  async function prompt(id) {
    const ctx = context;
    if (!ctx || active) return false;
    // Reserve the one prompt slot before any network work to debounce touch/loop scripts.
    let resolve;
    const done = new Promise(r => { resolve = r; });
    const overlay = document.createElement("div");
    overlay.className = "passOverlay";
    overlay.innerHTML = '<section class="passDialog" role="dialog" aria-modal="true" aria-labelledby="passTitle"><h2 id="passTitle">Buy Gamepass</h2><div class="passPromptBody">Loading gamepass…</div><div class="passPromptActions"><button type="button" data-cancel>Cancel</button><button type="button" data-buy disabled>Buy</button></div><p class="passPromptMsg" role="status" aria-live="polite"></p></section>';
    const modal = active = { el: overlay, resolve, focus: document.activeElement, busy: false };
    document.body.appendChild(overlay);
    // Keep prompt interactions from relocking the mouse or moving the avatar.
    for (const type of ["pointerdown", "mousedown", "mousemove", "wheel", "keyup"]) overlay.addEventListener(type, e => e.stopPropagation());
    try { if (typeof keys !== "undefined") for (const key of Object.keys(keys)) keys[key] = false; } catch (_) {}
    try { if (typeof freeMouse === "function") freeMouse(); } catch (_) {}
    try { if (typeof KEY_HANDLERS !== "undefined") for (const handler of KEY_HANDLERS) handler.down = false; } catch (_) {}
    const cancel = overlay.querySelector("[data-cancel]"), buy = overlay.querySelector("[data-buy]");
    const status = overlay.querySelector(".passPromptMsg");
    const dismiss = () => { if (!modal.busy && active === modal) close(false); };
    cancel.onclick = dismiss;
    overlay.addEventListener("keydown", e => {
      e.stopPropagation();
      if (e.key === "Escape") { e.preventDefault(); dismiss(); }
      if (e.key === "Tab") {
        const buttons = [...overlay.querySelectorAll("button:not(:disabled)")];
        if (buttons.length) { e.preventDefault(); const i = buttons.indexOf(document.activeElement); buttons[(i + (e.shiftKey ? buttons.length - 1 : 1)) % buttons.length].focus(); }
      }
    });
    cancel.focus();
    try {
      if (!validId(id)) throw new Error("not_for_sale");
      id = String(id).toLowerCase();
      await ready;
      if (active !== modal || context !== ctx) return done;
      const sb = getSB();
      if (!sb) throw new Error("connection");
      const r = await sb.from("gamepasses").select("id,game_id,name,description,icon,price,on_sale").eq("id", id).eq("game_id", ctx.gameId).single();
      if (r.error) throw r.error;
      if (active !== modal || context !== ctx) return done;
      const pass = r.data;
      if (!pass || !pass.on_sale) throw new Error("not_for_sale");
      const icon = safeIcon(pass.icon);
      overlay.querySelector(".passPromptBody").innerHTML = (icon ? '<img class="passPromptIcon" alt="" src="' + escape(icon) + '">' : '<div class="passPromptFallback" aria-hidden="true">' + escape(pass.name.slice(0, 1)) + '</div>')
        + '<p>Would you like to buy “' + escape(pass.name) + '”?</p>'
        + (pass.description ? '<p class="passPromptDescription">' + escape(pass.description) + '</p>' : "");
      if (await check(id)) { status.textContent = "You already own this gamepass."; return done; }
      if (active !== modal || context !== ctx) return done;
      buy.textContent = Number(pass.price).toLocaleString() + " Shapes";
      buy.disabled = false;
      status.textContent = ctx.test ? "This is a test purchase. No Shapes will be spent." : "Permanent gamepass · One-time purchase";
      buy.onclick = async () => {
        if (modal.busy || active !== modal) return;
        modal.busy = true; buy.disabled = true; cancel.disabled = true;
        status.textContent = ctx.test ? "Testing purchase…" : "Completing purchase…";
        try {
          if (!ctx.test) {
            if (!ctx.userId) throw new Error("not_logged_in");
            const result = await sb.rpc("buy_gamepass", { p_game: ctx.gameId, p_pass: id, p_expected_price: pass.price });
            if (result.error) throw result.error;
            WAL.bal = Number(result.data); walletUI();
          }
          if (context !== ctx || active !== modal) return;
          ctx.owned.add(id);
          if (typeof codePush === "function") codePush("gamepass", id);
          window.dispatchEvent(new CustomEvent("triancle-gamepass-purchased", { detail: { id, gameId: ctx.gameId, test: ctx.test } }));
          close(true);
        } catch (e) {
          if (active !== modal) return;
          status.textContent = message(e);
          // A fresh prompt is required to review any changed price.
          buy.disabled = /price_changed|already_owned|own_item|not_for_sale/.test(String(e.message));
          cancel.disabled = false; modal.busy = false;
        }
      };
    } catch (e) {
      if (active === modal) { status.textContent = message(e); overlay.querySelector(".passPromptBody").textContent = "Gamepass unavailable"; }
    }
    return done;
  }
  return { start, prompt, owns, check, ready: () => ready, isOpen: () => !!active, safeIcon, message };
})();
