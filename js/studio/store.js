"use strict";

/* =====================================================================
   Triancle Studio - account-scoped local saves + private cloud drafts
   A studio game uses the same part-row format as the game maps:
   [sx, sy, sz, x, y, z, rotation(3x3), colour, transparency, canCollide, shape]
   ===================================================================== */
const STUDIO_LS = "triangle_studio_games";
let studioAccount = null, studioClient = null, studioQueue = Promise.resolve(), studioEpoch = 0;
function studioProjectId(id) {
  let s = String(id || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (s.charAt(0) === "s") s = s.slice(1);
  s = s.slice(0, 20);
  while (s.length < 3) s += "0";
  return "c" + s;
}
function studioChanged(detail) { window.dispatchEvent(new CustomEvent("studio-games-changed", { detail: detail || {} })); }
function studioUseAccount(user, client) {
  const id = user && user.id || null;
  if (id !== studioAccount) { studioEpoch++; studioQueue = Promise.resolve(); }
  studioAccount = id; studioClient = client || null;
  if (!id) return;
  // Old saves had no account field. Claim them once on this device; never show
  // another account's already-claimed drafts after switching accounts.
  try {
    const legacy = JSON.parse(localStorage.getItem(STUDIO_LS) || "{}");
    const own = JSON.parse(localStorage.getItem(STUDIO_LS + ":" + id) || "{}");
    let changed = false;
    for (const [key, game] of Object.entries(legacy)) {
      if (!game || !game.map || !Array.isArray(game.map.parts) || (game.created_by && game.created_by !== id)) continue;
      if (!game.created_by) game.created_by = id;
      if (!own[key]) { own[key] = { ...game, cloudDirty: true }; }
      delete legacy[key]; changed = true;
    }
    localStorage.setItem(STUDIO_LS + ":" + id, JSON.stringify(own));
    if (changed) localStorage.setItem(STUDIO_LS, JSON.stringify(legacy));
  } catch (_) { /* A storage failure is surfaced by the next explicit save. */ }
}

function studioBaseplateMap() {
  return {
    spawn: [0, 3, 0],
    parts: [
      [512, 20, 512, 0, -10, 0, [1, 0, 0, 0, 1, 0, 0, 0, 1], 0x636262, 0, 1, 1],
      [12, 1, 12, 0, 0.5, 0, [1, 0, 0, 0, 1, 0, 0, 0, 1], 0xa3a2a5, 0, 1, 1],
    ],
  };
}

function studioNewGame(name) {
  const now = Date.now();
  return {
    id: "s" + now.toString(36) + Math.random().toString(36).slice(2, 6),
    name: studioCleanName(name) || "Untitled game",
    created: now,
    updated: now,
    thumb: "",
    created_by: studioAccount,
    map: studioBaseplateMap(),
  };
}

function studioCleanName(name) {
  return typeof name === "string"
    ? name.replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40)
    : "";
}

function studioLoadAll() {
  if (!studioAccount) return [];
  try {
    const raw = JSON.parse(localStorage.getItem(STUDIO_LS + ":" + studioAccount) || "{}");
    if (!raw || typeof raw !== "object") return [];
    return Object.keys(raw)
      .map(id => raw[id])
      .filter(g => g && typeof g.id === "string" && g.map && Array.isArray(g.map.parts))
      .sort((a, b) => (b.updated || 0) - (a.updated || 0));
  } catch (_) {
    return [];
  }
}

function studioWriteAll(list) {
  if (!studioAccount) return false;
  try {
    const out = {};
    for (const g of list) out[g.id] = g;
    localStorage.setItem(STUDIO_LS + ":" + studioAccount, JSON.stringify(out));
    return true;
  } catch (_) {
    return false;
  }
}

function studioGet(id) {
  return studioLoadAll().find(g => g.id === id) || null;
}

function studioUpsert(game) {
  if (!studioAccount || (game.created_by && game.created_by !== studioAccount)) return false;
  game.created_by = studioAccount;
  game.cloudDirty = true;
  const list = studioLoadAll();
  const i = list.findIndex(g => g.id === game.id);
  if (i >= 0) list[i] = game; else list.push(game);
  if (!studioWriteAll(list)) return false;
  studioChanged({ id: game.id });
  studioEnqueue(game);
  return game;
}

async function studioRemove(id) {
  let game = studioGet(id);
  const epoch = studioEpoch;
  if (game && game.publish && game.publish.id) throw new Error("This game is published. Its project must stay available for editing.");
  await studioQueue;
  if (epoch !== studioEpoch) throw new Error("Your account changed. Try again.");
  game = studioGet(id);
  if (game && game.publish && game.publish.id) throw new Error("This game is published. Its project must stay available for editing.");
  if (game && game.cloudVersion && studioClient) {
    const r = await studioClient.from("studio_games").delete().eq("id", studioProjectId(id)).eq("created_by", studioAccount).select("id");
    if (r.error) throw r.error;
    if (!r.data || !r.data.length) throw new Error("Couldn't delete this draft. Published projects cannot be deleted here.");
  }
  const list = studioLoadAll().filter(g => g.id !== id);
  if (!studioWriteAll(list)) throw new Error("Couldn't update local storage.");
  studioChanged();
}

function studioFromCloud(row, published) {
  const map = typeof row.map === "string" ? JSON.parse(row.map) : row.map;
  if (!map || !Array.isArray(map.parts)) throw new Error("Invalid saved map");
  return { id: row.studio_id, created_by: row.created_by, name: row.name, description: row.description || "", owner_name: row.owner_name || "", max_players: row.max_players || 12,
    icon: row.icon || "", thumb: row.thumb || "", map, created: Date.parse(row.created_at) || Date.now(), updated: Date.parse(row.updated_at) || Date.now(),
    cloudVersion: row.updated_at, cloudName: row.name, cloudDirty: false,
    ...(published ? { publish: { id: row.id, name: row.name, description: row.description || "", maxPlayers: row.max_players || 12 } } : {}) };
}
function studioMetadata(game) {
  const prev = game.publish || {};
  return { name: studioCleanName(game.name) || "Untitled game", description: game.description == null ? prev.description || "" : game.description,
    owner_name: game.owner_name || "", max_players: Math.max(1, Math.min(100, Number(game.max_players || prev.maxPlayers) || 12)), icon: game.icon || game.thumb || "" };
}
function studioEnqueue(game) {
  if (!studioClient || !studioAccount) return Promise.resolve(false);
  const sb = studioClient, userId = studioAccount, epoch = studioEpoch;
  const snapshot = JSON.parse(JSON.stringify(game));
  studioQueue = studioQueue.catch(() => {}).then(async () => {
    if (epoch !== studioEpoch) return false;
    const id = (snapshot.publish && snapshot.publish.id) || studioProjectId(snapshot.id);
    const metadata = studioMetadata(snapshot);
    const existing = await sb.from("studio_games").select("*").eq("id", id).eq("created_by", userId).maybeSingle();
    if (existing.error) throw existing.error;
    let query;
    if (existing.data) {
      // Saving map edits must not overwrite metadata edited in Create elsewhere.
      const patch = { ...snapshot.metadataDirty, map: JSON.stringify(snapshot.map), thumb: snapshot.thumb || null, updated_at: new Date().toISOString() };
      if (snapshot.name !== (snapshot.cloudName || existing.data.name)) patch.name = metadata.name;
      query = sb.from("studio_games").update(patch).eq("id", id).eq("created_by", userId);
    } else {
      query = sb.from("studio_games").insert({ id, studio_id: snapshot.id, created_by: userId, ...metadata, thumb: snapshot.thumb || null, map: JSON.stringify(snapshot.map) });
    }
    const r = await query.select("*").single();
    if (r.error) throw r.error;
    if (epoch !== studioEpoch) return false;
    const current = studioGet(snapshot.id);
    if (current && current.updated === snapshot.updated) {
      const remote = r.data, previousName = snapshot.name;
      Object.assign(current, { name: remote.name, description: remote.description, owner_name: remote.owner_name, max_players: remote.max_players, icon: remote.icon,
        cloudVersion: remote.updated_at, cloudName: remote.name, cloudDirty: false, metadataDirty: null });
      const list = studioLoadAll().map(g => g.id === current.id ? current : g);
      if (!studioWriteAll(list)) throw new Error("Cloud draft saved, but local storage is full.");
      if (game.name === snapshot.name) Object.assign(game, { name: current.name, cloudName: current.cloudName, cloudVersion: current.cloudVersion, cloudDirty: false,
        description: current.description, owner_name: current.owner_name, max_players: current.max_players, icon: current.icon, metadataDirty: null });
      studioChanged({ id: current.id, previousName, name: current.name, synced: true });
    }
    return true;
  }).catch(error => {
    if (epoch === studioEpoch) studioChanged({ error: "Saved on this device. Cloud drafts need supabase_studio_drafts.sql and a working connection.", cause: String(error.message || error) });
    return false;
  });
  return studioQueue;
}
async function studioConnect(user, sb) {
  studioUseAccount(user, sb);
  const epoch = studioEpoch;
  studioChanged({ syncing: true });
  if (!studioAccount || !sb) return false;
  try {
    const [cloud, live] = await Promise.all([
      sb.from("studio_games").select("*").eq("created_by", studioAccount),
      sb.from("custom_games").select("id").eq("created_by", studioAccount)
    ]);
    if (cloud.error) throw cloud.error;
    if (epoch !== studioEpoch) return false;
    const published = new Set((live.data || []).map(g => g.id));
    const local = new Map(studioLoadAll().map(g => [g.id, g]));
    for (const row of cloud.data || []) {
      try {
        const remote = studioFromCloud(row, published.has(row.id)), own = local.get(remote.id);
        if (!own || !own.cloudDirty || (!own.cloudVersion && remote.updated > own.updated)) local.set(remote.id, remote);
      } catch (_) { /* Keep a corrupt cloud row from hiding other games. */ }
    }
    if (!studioWriteAll([...local.values()])) throw new Error("Local storage is full.");
    studioChanged();
    let synced = true;
    for (const game of local.values()) if (game.cloudDirty && !await studioEnqueue(game)) synced = false;
    if (synced) studioChanged({ synced: true });
    return synced;
  } catch (error) {
    studioChanged({ error: "Cloud drafts aren't available. Run supabase_studio_drafts.sql; local drafts are still editable.", cause: String(error.message || error) });
    return false;
  }
}
function studioLocalProjectRows() {
  return studioLoadAll().map(game => ({ id: (game.publish && game.publish.id) || studioProjectId(game.id), studio_id: game.id, created_by: game.created_by,
    ...studioMetadata(game), thumb: game.thumb, updated_at: new Date(game.updated || Date.now()).toISOString(), localOnly: true, published: !!(game.publish && game.publish.id) }));
}
function studioCacheMetadata(id, patch, cloudSaved = true) {
  const game = studioLoadAll().find(g => ((g.publish && g.publish.id) || studioProjectId(g.id)) === id);
  if (!game) return;
  const previousName = game.name;
  Object.assign(game, patch, { updated: Date.now(), cloudName: patch.name || game.name });
  if (!cloudSaved) { game.metadataDirty = { ...game.metadataDirty, ...patch }; game.cloudDirty = true; }
  if (game.publish) Object.assign(game.publish, { name: game.name, description: game.description, maxPlayers: game.max_players });
  studioWriteAll(studioLoadAll().map(g => g.id === game.id ? game : g));
  studioChanged({ id: game.id, previousName, name: game.name });
  if (!cloudSaved) studioEnqueue(game);
}
window.addEventListener("storage", event => {
  if (studioAccount && event.key === STUDIO_LS + ":" + studioAccount) studioChanged({ external: true });
});

function studioTimeAgo(ts) {
  const secs = Math.max(0, Math.floor((Date.now() - (ts || 0)) / 1000));
  if (secs < 45) return "just now";
  const mins = Math.floor(secs / 60);
  if (mins < 60) return mins + (mins === 1 ? " minute ago" : " minutes ago");
  const hours = Math.floor(mins / 60);
  if (hours < 24) return hours + (hours === 1 ? " hour ago" : " hours ago");
  const days = Math.floor(hours / 24);
  if (days < 30) return days + (days === 1 ? " day ago" : " days ago");
  return new Date(ts).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}
