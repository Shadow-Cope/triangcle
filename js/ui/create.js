"use strict";

/* Account-owned cloud games. #/mygames remains an alias for old links. */
const CREATE = { rows: [], selected: null, request: 0, passes: [], passRequest: 0 };
const createEscape = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const createEl = id => document.getElementById(id);
function createArt(row) {
  const src = Gamepasses.safeIcon(row.icon || row.thumb);
  return src ? '<img alt="" src="' + createEscape(src) + '">' : '<span aria-hidden="true">' + createEscape((row.name || "Game").slice(0, 1)) + '</span>';
}
function createNotice(text) { createEl("createMsg").textContent = text; }
function setCreateArea(area) {
  createEl("createImagesPanel").hidden = area !== "images";
  createEl("createDashboard").hidden = area !== "games";
  createEl("createEditor").hidden = true;
  for (const [id, value] of [["createGamesNav", "games"], ["createImagesNav", "images"]]) {
    createEl(id).classList.toggle("on", area === value);
    createEl(id).setAttribute("aria-pressed", String(area === value));
  }
}
function renderMyGames() { return renderCreate(); }
async function renderCreate(id) {
  const request = ++CREATE.request;
  CREATE.selected = null;
  CREATE.rows = []; CREATE.passes = [];
  setCreateArea(id === "images" ? "images" : "games");
  if (id === "images") { await renderCreateImages(); return; }
  const grid = createEl("createGrid");
  grid.innerHTML = "";
  createNotice("Loading your games…");
  if (!acct.user) { createNotice("Log in to manage your games."); return; }
  const userId = acct.user.id;
  const sb = getSB();
  studioUseAccount(acct.user, sb);
  const localRows = studioLocalProjectRows();
  const paint = (drafts, published) => {
    const rows = new Map((published || []).map(row => [row.id, { ...row, published: true, cloudDraft: false }]));
    for (const draft of drafts || []) rows.set(draft.id, { ...draft, cloudDraft: true, published: rows.has(draft.id) });
    for (const local of localRows) {
      const cloud = rows.get(local.id), game = studioGet(local.studio_id);
      if (!cloud) rows.set(local.id, local);
      else if (game && game.cloudDirty && Date.parse(local.updated_at) > Date.parse(cloud.updated_at || 0)) rows.set(local.id, { ...cloud, ...local, localOnly: !cloud.cloudDraft && !cloud.published, cloudDraft: cloud.cloudDraft, published: cloud.published });
    }
    CREATE.rows = [...rows.values()].sort((a,b) => Date.parse(b.updated_at || 0) - Date.parse(a.updated_at || 0));
    grid.innerHTML = CREATE.rows.map(row => '<button class="createCard" type="button" data-create-game="' + createEscape(row.id) + '"><div class="createArt">' + createArt(row) + '</div><strong>' + createEscape(row.name) + '</strong><span>' + (row.published ? "Published game" : row.localOnly ? "Private draft · This device" : "Private draft") + '</span></button>').join("");
  };
  paint([], []);
  if (!sb) { createNotice("Offline. You can edit drafts saved on this device."); if (id) await openCreateGame(id, false); return; }
  try {
    const [live, drafts] = await Promise.all([
      sb.from("custom_games").select("id,name,owner_name,description,max_players,thumb,icon,created_by,updated_at").eq("created_by", userId).order("updated_at", { ascending: false }),
      sb.from("studio_games").select("id,studio_id,name,owner_name,description,max_players,thumb,icon,created_by,updated_at").eq("created_by", userId).order("updated_at", { ascending: false })
    ]);
    if (request !== CREATE.request || !acct.user || acct.user.id !== userId) return;
    paint(drafts.error ? [] : drafts.data, live.error ? [] : live.data);
    createNotice(drafts.error ? "Cloud drafts need supabase_studio_drafts.sql. Drafts on this device are still editable." : live.error ? "Couldn't load published games. Your private drafts are shown." : CREATE.rows.length ? "" : "No games yet. Create one in Studio — publishing is optional.");
    if (id) await openCreateGame(id, false);
  } catch (_) {
    if (request === CREATE.request) createNotice("Couldn't load your games. Check your connection and the custom_games database setup.");
  }
}
async function openCreateGame(id, updateRoute = true) {
  const row = CREATE.rows.find(g => g.id === id);
  if (!row) { createNotice("This game isn't available in your account."); return; }
  CREATE.selected = row;
  createEl("createDashboard").hidden = true;
  createEl("createEditor").hidden = false;
  createEl("createGameTitle").textContent = row.name;
  createEl("createGameArt").innerHTML = createArt(row);
  createEl("createName").value = row.name || "";
  createEl("createBy").value = row.owner_name || acct.username || "";
  createEl("createDescription").value = row.description || "";
  createEl("createMax").value = row.max_players == null ? 12 : row.max_players;
  createEl("createGameIcon").value = "";
  createEl("createSaveMsg").textContent = "";
  createEl("createGameId").textContent = row.id;
  createEl("createGameStatus").textContent = row.published ? "Published on Triancle" : row.localOnly ? "Private draft · Saved on this device" : "Private draft · Saved to your account";
  const studioLink = createEl("createOpenStudio");
  studioLink.href = "studio.html?edit=" + encodeURIComponent(row.studio_id || "s" + row.id.slice(1));
  studioLink.hidden = !row.studio_id && !row.cloudDraft;
  createEl("createAddPass").disabled = !!row.localOnly;
  createEl("createDescCount").textContent = createEl("createDescription").value.length + "/600";
  createEl("createPassEditor").hidden = true;
  if (updateRoute) routeSet("create", id);
  if (row.localOnly) { CREATE.passes = []; ++CREATE.passRequest; createEl("createPassGrid").innerHTML = '<p class="note">Save this draft to your account to prepare gamepasses. Cloud saves need supabase_studio_drafts.sql.</p>'; return; }
  await loadCreatePasses(row.id);
}
async function loadCreatePasses(gameId) {
  const request = ++CREATE.passRequest;
  const grid = createEl("createPassGrid");
  grid.innerHTML = '<p class="note">Loading gamepasses…</p>';
  CREATE.passes = [];
  try {
    const r = await getSB().from("gamepasses").select("id,game_id,name,description,icon,price,on_sale").eq("game_id", gameId).order("created_at");
    if (r.error) throw r.error;
    if (request !== CREATE.passRequest || !CREATE.selected || CREATE.selected.id !== gameId) return;
    CREATE.passes = r.data || [];
    grid.innerHTML = CREATE.passes.length ? CREATE.passes.map(pass => '<button type="button" class="createCard" data-create-pass="' + createEscape(pass.id) + '"><div class="createArt">' + createArt(pass) + '</div><strong>' + createEscape(pass.name) + '</strong><span>' + Number(pass.price).toLocaleString() + ' Shapes' + (pass.on_sale ? "" : " · Off sale") + '</span><small>ID: ' + createEscape(pass.id) + '</small></button>').join("") : '<p class="note">No gamepasses yet. Add your first permanent perk.</p>';
    return true;
  } catch (e) {
    if (request === CREATE.passRequest && CREATE.selected && CREATE.selected.id === gameId) grid.innerHTML = '<p class="note">' + createEscape(Gamepasses.message(e)) + '</p>';
  }
}
async function createReadIcon(file) {
  if (!file) return null;
  if (!["image/png", "image/jpeg", "image/webp"].includes(file.type) || file.size > 2 * 1024 * 1024) throw new Error("Choose a PNG, JPEG or WebP image up to 2 MB.");
  const bitmap = await createImageBitmap(file);
  try {
    const canvas = document.createElement("canvas"); canvas.width = canvas.height = 256;
    const ctx = canvas.getContext("2d");
    const side = Math.min(bitmap.width, bitmap.height);
    ctx.drawImage(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side, 0, 0, 256, 256);
    const value = canvas.toDataURL("image/png");
    if (value.length > 750000) throw new Error("The image is too large. Choose a simpler icon.");
    return value;
  } finally { bitmap.close(); }
}
function editCreatePass(id) {
  const pass = CREATE.passes.find(p => p.id === id);
  const editor = createEl("createPassEditor");
  editor.hidden = false;
  editor.dataset.id = pass ? pass.id : "";
  editor.dataset.game = CREATE.selected.id;
  createEl("createPassTitle").textContent = pass ? "Edit gamepass" : "Add gamepass";
  createEl("createPassName").value = pass ? pass.name : "";
  createEl("createPassDescription").value = pass ? pass.description : "";
  createEl("createPassPrice").value = pass ? pass.price : 100;
  createEl("createPassSale").checked = pass ? pass.on_sale : true;
  createEl("createPassIcon").value = "";
  createEl("createPassPreview").innerHTML = createArt(pass || {name:"?"});
  createEl("createPassId").textContent = pass ? pass.id : "Assigned when you save";
  createEl("createCopyId").hidden = !pass;
  createEl("createPassMsg").textContent = "";
  createEl("createPassName").focus();
  editor.scrollIntoView({ block: "nearest", behavior: "smooth" });
}
createEl("createRefresh").onclick = () => renderCreate();
createEl("createGamesNav").onclick = () => showTab("create");
createEl("createImagesNav").onclick = () => showTab("create", "images");
createEl("createBack").onclick = () => showTab("create");
createEl("createGrid").onclick = e => { const card = e.target.closest("[data-create-game]"); if (card) openCreateGame(card.dataset.createGame); };
createEl("createPassGrid").onclick = e => { const card = e.target.closest("[data-create-pass]"); if (card) editCreatePass(card.dataset.createPass); };
createEl("createAddPass").onclick = () => editCreatePass();
createEl("createPassCancel").onclick = () => { createEl("createPassEditor").hidden = true; };
createEl("createDescription").oninput = e => { createEl("createDescCount").textContent = e.target.value.length + "/600"; };
createEl("createCopyId").onclick = async () => {
  try { await navigator.clipboard.writeText(createEl("createPassEditor").dataset.id); createEl("createPassMsg").textContent = "ID copied."; }
  catch (_) { createEl("createPassMsg").textContent = "Select and copy the ID above."; }
};
createEl("createPassIcon").onchange = async e => {
  const file = e.target.files[0];
  try {
    const src = await createReadIcon(file);
    if (src && e.target.files[0] === file) createEl("createPassPreview").innerHTML = '<img alt="Gamepass icon preview" src="' + src + '">';
  } catch (err) { createEl("createPassMsg").textContent = err.message; }
};
createEl("createGameForm").onsubmit = async e => {
  e.preventDefault();
  const row = CREATE.selected;
  if (!row || !acct.user || row.created_by !== acct.user.id) return;
  const button = createEl("createGameSave"), msg = createEl("createSaveMsg");
  if (button.disabled) return;
  button.disabled = true; msg.textContent = "Saving…";
  try {
    const name = createEl("createName").value.trim();
    const max = Number(createEl("createMax").value);
    if (!name || name.length > 40 || !Number.isInteger(max) || max < 1 || max > 100) throw new Error("Enter a name and a server size from 1 to 100.");
    const patch = { name, owner_name: createEl("createBy").value.trim(), description: createEl("createDescription").value.trim(), max_players: max, updated_at: new Date().toISOString() };
    const icon = await createReadIcon(createEl("createGameIcon").files[0]);
    if (icon) patch.icon = icon;
    if (row.cloudDraft) {
      const r = await getSB().rpc("update_studio_game_details", { p_id: row.id, p_name: patch.name, p_owner_name: patch.owner_name, p_description: patch.description, p_max_players: patch.max_players, p_icon: icon });
      if (r.error) throw r.error;
    } else if (!row.localOnly) {
      const r = await getSB().from("custom_games").update(patch).eq("id", row.id).eq("created_by", acct.user.id).select("id").single();
      if (r.error) throw r.error;
    }
    studioCacheMetadata(row.id, patch, !row.localOnly);
    Object.assign(row, patch);
    const game = GAMES.find(g => g.id === row.id);
    if (game) {
      Object.assign(game.def, { name, by: patch.owner_name, about: patch.description });
      game.maxPlayers = max;
      for (const k of ["name", "by", "about"]) delete game.ovr[k];
      if (icon) { game.def.icon = icon; delete game.ovr.icon; }
    }
    if (CREATE.selected === row) {
      createEl("createGameTitle").textContent = name;
      createEl("createGameArt").innerHTML = createArt(row);
      createEl("createGameIcon").value = "";
      msg.textContent = row.localOnly ? "Changes saved on this device. Publish isn't required; install the cloud drafts migration to sync across apps." : "Changes saved.";
    }
  } catch (err) { msg.textContent = err.message || "Couldn't save changes."; }
  finally { button.disabled = false; }
};
createEl("createPassForm").onsubmit = async e => {
  e.preventDefault();
  const row = CREATE.selected, editor = createEl("createPassEditor");
  if (!row || !acct.user || row.created_by !== acct.user.id || editor.dataset.game !== row.id) return;
  const button = createEl("createPassSave"), msg = createEl("createPassMsg");
  if (button.disabled) return;
  const id = editor.dataset.id, previous = CREATE.passes.find(p => p.id === id);
  button.disabled = true; msg.textContent = "Saving…";
  try {
    const name = createEl("createPassName").value.trim(), price = Number(createEl("createPassPrice").value);
    if (!name || name.length > 60 || !Number.isInteger(price) || price < 0 || price > 1000000) throw new Error("Enter a name and a whole price from 0 to 1,000,000 Shapes.");
    const icon = await createReadIcon(createEl("createPassIcon").files[0]);
    const patch = { name, description: createEl("createPassDescription").value.trim(), price, on_sale: createEl("createPassSale").checked, icon: icon === null ? (previous ? previous.icon : "") : icon };
    const sb = getSB();
    const query = id ? sb.from("gamepasses").update(patch).eq("id", id).eq("game_id", row.id) : sb.from("gamepasses").insert({ ...patch, game_id: row.id });
    const r = await query.select("id").single();
    if (r.error) throw r.error;
    if (CREATE.selected !== row) return;
    const refreshed = await loadCreatePasses(row.id);
    if (CREATE.selected !== row) return;
    if (!refreshed) CREATE.passes.push({ ...patch, id: r.data.id, game_id: row.id });
    editCreatePass(r.data.id);
    msg.textContent = refreshed ? "Gamepass saved. Use its ID in Blocks or Code." : "Gamepass saved. Refresh to reload the gamepass list.";
  } catch (err) {
    msg.textContent = /PGRST|42P01|schema cache|does not exist/i.test(String(err.code || "") + String(err.message)) ? Gamepasses.message(err) : (err.message || "Couldn't save gamepass.");
  } finally { button.disabled = false; }
};
