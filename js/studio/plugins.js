"use strict";

/* =====================================================================
   Triancle Studio - Community plugins
   - Plugins are small Luau programs loaded into the open Studio game.
   - They receive a sandboxed studio.* API and can add ribbon buttons.
   - Published plugins live in Supabase (supabase_plugins.sql).
   ===================================================================== */
const StudioPlugins = (function () {
  const $ = id => document.getElementById(id);
  const LS_INSTALLED = "studio_plugins_installed";
  const LS_BUILTIN = "studio_plugins_builtin_seeded";
  const LS_DATA = "studio_plugin_data:";
  const CATEGORIES = ["Build", "UI", "Effects", "Utility", "Scripting", "Terrain"];
  const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  const esc = value => String(value == null ? "" : value).replace(/[&<>"']/g, c => ESC[c]);

  const state = {
    user: null, name: "", sb: null,
    panelOpen: false, tab: "browse",
    cloud: [], cloudLoading: false, cloudError: "",
    query: "", category: "All", sort: "new",
    installed: [],
    detail: null, detailReviews: [], detailLoading: false, detailError: "",
    reviewStars: 0, reviewText: "", reviewDirty: false,
    published: [], publishedLoading: false, publishedError: "",
    busy: false,
    contexts: new Map(), buttons: new Map(),
    uiNodes: new Map(), uiWindows: new Set(), uiSeq: 0, uiZ: 100,
    gameOpen: false, toastTimer: 0, statusTimer: 0,
  };

  function readLS(key, fallback) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return fallback;
      const value = JSON.parse(raw);
      return value == null ? fallback : value;
    } catch (_) { return fallback; }
  }
  function writeLS(key, value) {
    try { localStorage.setItem(key, JSON.stringify(value)); return true; } catch (_) { return false; }
  }
  function refreshInstalled() {
    state.installed = readLS(LS_INSTALLED, []);
    if (!Array.isArray(state.installed)) state.installed = [];
    const count = $("stInstalledCount");
    if (count) count.textContent = String(state.installed.length);
  }
  function refreshClient() {
    state.sb = window.StudioAuth ? StudioAuth.client() : null;
    state.user = window.StudioAuth ? StudioAuth.user() : null;
    state.name = window.StudioAuth ? StudioAuth.name() : "";
  }
  function seedBundled() {
    if (!window.QUICK_UI_PLUGIN_CODE) return;
    try {
      const list = readLS(LS_INSTALLED, []);
      if (!Array.isArray(list)) return;
      const existing = list.find(p => p.id === "builtin-quick-ui");
      if (existing) {
        if (existing.code !== window.QUICK_UI_PLUGIN_CODE) {
          existing.code = window.QUICK_UI_PLUGIN_CODE;
          existing.description = "Create, edit, anchor and delete UI objects without using the Properties panel.";
          existing.category = "UI";
          existing.author = "Triancle";
          existing.builtin = true;
          writeLS(LS_INSTALLED, list);
        }
        localStorage.setItem(LS_BUILTIN, "1");
        return;
      }
      if (localStorage.getItem(LS_BUILTIN) === "1") return;
      list.push({
        id: "builtin-quick-ui", cloudId: null, name: "Quick UI",
        description: "Create, edit, anchor and delete UI objects without using the Properties panel.",
        category: "UI", version: "1.0.0", author: "Triancle",
        code: window.QUICK_UI_PLUGIN_CODE, enabled: true, installedAt: Date.now(),
        builtin: true,
      });
      writeLS(LS_INSTALLED, list);
      localStorage.setItem(LS_BUILTIN, "1");
    } catch (_) {}
  }
  function cloud() { return state.sb || (window.StudioAuth ? StudioAuth.client() : null); }
  function formatNumber(n) {
    const v = Number(n) || 0;
    if (v >= 1000000) return (v / 1000000).toFixed(1).replace(/\.0$/, "") + "m";
    if (v >= 1000) return (v / 1000).toFixed(1).replace(/\.0$/, "") + "k";
    return String(v);
  }
  function formatDate(value) {
    const d = new Date(value);
    if (isNaN(d.getTime())) return "";
    return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  }
  function ratingLabel(avg, count) {
    if (!count) return "No ratings";
    return (Number(avg) || 0).toFixed(1) + " · " + count + (count === 1 ? " rating" : " ratings");
  }
  function starsHtml(avg, count) {
    const full = count ? Math.round(Number(avg) || 0) : 0;
    let html = '<span class="stStars">';
    for (let i = 1; i <= 5; i++) html += '<span class="' + (i <= full ? "on" : "") + '">★</span>';
    return html + "</span>";
  }
  function pluginIcon(category) {
    return '<span class="stPluginIcon"><svg viewBox="0 0 24 24"><path d="M8 4h8v4a3 3 0 1 0 0 6v6H8v-4a3 3 0 1 1 0-6z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg></span>';
  }
  function installedFor(cloudId) {
    return state.installed.find(p => p.cloudId === cloudId || p.id === cloudId) || null;
  }

  /* ---------- status / toast ---------- */
  function status(text, kind, ms) {
    const el = $("stCommunityStatus");
    if (!el) return;
    clearTimeout(state.statusTimer);
    el.textContent = text || "";
    el.className = "stCommunityStatus" + (kind ? " " + kind : "");
    el.hidden = !text;
    if (text && ms !== 0) state.statusTimer = setTimeout(() => { el.hidden = true; }, ms || 4200);
  }
  function toast(text) {
    const el = $("stCommunityToast");
    if (!el) return;
    clearTimeout(state.toastTimer);
    el.textContent = text || "";
    el.hidden = !text;
    if (text) state.toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
  }

  /* ---------- plugin runtime ---------- */
  let LUAU = null;
  async function loadLuau() {
    if (!LUAU) LUAU = import("https://cdn.jsdelivr.net/npm/luau-web@1.5.1/src/index.js");
    return LUAU;
  }
  const BOOTSTRAP = String.raw`
studio = {
  notify = function(text) return __notify(text) end,
  log = function(text) return __log(text) end,
  dialog = function(title, body) return __dialog(title, body) end,
  addButton = function(label, fn) return __addButton(label, fn) end,
  removeButton = function(id) return __removeButton(id) end,
  addPart = function(name, shape, x, y, z, sx, sy, sz, color) return __addPart(name, shape, x, y, z, sx, sy, sz, color) end,
  renamePart = function(name, newName) return __renamePart(name, newName) end,
  duplicatePart = function(name, dx, dy, dz) return __duplicatePart(name, dx, dy, dz) end,
  rotatePart = function(name, x, y, z) return __rotatePart(name, x, y, z) end,
  addFolder = function(name, parent) return __addFolder(name, parent) end,
  addObject = function(class, name, parent) return __addObject(class, name, parent) end,
  setParent = function(object, parent) return __setParent(object, parent) end,
  deleteFolder = function(id) return __deleteFolder(id) end,
  setPartParent = function(name, folderId) return __setPartParent(name, folderId) end,
  addLight = function(part, type, color, brightness, range, face, angle) return __addLight(part, type, color, brightness, range, face, angle) end,
  setLight = function(id, prop, value) return __setLight(id, prop, value) end,
  removeLight = function(id) return __removeLight(id) end,
  addPrompt = function(part, action, object, hold, distance, key) return __addPrompt(part, action, object, hold, distance, key) end,
  setPrompt = function(id, prop, value) return __setPrompt(id, prop, value) end,
  removePrompt = function(id) return __removePrompt(id) end,
  addGui = function(class, name, parent) return __addGui(class, name, parent) end,
  setGui = function(name, prop, value) return __setGui(name, prop, value) end,
  getGui = function(name, prop) return __getGui(name, prop) end,
  deleteGui = function(name) return __deleteGui(name) end,
  guiCount = function() return __guiCount() end,
  guiName = function(index) return __guiName(index) end,
  guiNames = function(separator) return __guiNames(separator or ",") end,
  guiClass = function(name) return __guiClass(name) end,
  guiParent = function(name) return __guiParent(name) end,
  guiExists = function(name) return __guiExists(name) end,
  selectGui = function(name) return __selectGui(name) end,
  selectedGui = function() return __selectedGui() end,
  addScript = function(class, name, parent, code) return __addScript(class, name, parent, code) end,
  setScript = function(name, prop, value) return __setScript(name, prop, value) end,
  deleteScript = function(name) return __deleteScript(name) end,
  setPart = function(name, prop, value) return __setPart(name, prop, value) end,
  getPart = function(name, prop) return __getPart(name, prop) end,
  deletePart = function(name) return __deletePart(name) end,
  partCount = function() return __partCount() end,
  partName = function(index) return __partName(index) end,
  partNames = function(separator) return __partNames(separator or ",") end,
  selectedPart = function() return __selectedPart() end,
  selectPart = function(name) return __selectPart(name) end,
  setSpawn = function(x, y, z) return __setSpawn(x, y, z) end,
  gameName = function() return __gameName() end,
  gameId = function() return __gameId() end,
  getVar = function(name) return __getVar(name) end,
  setVar = function(name, value) return __setVar(name, value) end,
  storageGet = function(key) return __storageGet(key) end,
  storageSet = function(key, value) return __storageSet(key, value) end,
  onPlay = function(fn) return __onPlay(fn) end,
  onStop = function(fn) return __onStop(fn) end,
  every = function(seconds, fn) return __every(seconds, fn) end,
  after = function(seconds, fn) return __after(seconds, fn) end,
}
studio.ui = {
  window = function(title, width, height) return __uiWindow(title, width, height) end,
  frame = function(parent) return __uiNode(parent, "frame") end,
  row = function(parent) return __uiNode(parent, "row") end,
  column = function(parent) return __uiNode(parent, "column") end,
  label = function(parent, text) return __uiNode(parent, "label", text) end,
  button = function(parent, text, fn) return __uiButton(parent, text, fn) end,
  input = function(parent, placeholder, fn) return __uiInput(parent, placeholder, fn, false) end,
  textarea = function(parent, placeholder, fn) return __uiInput(parent, placeholder, fn, true) end,
  checkbox = function(parent, text, checked, fn) return __uiCheckbox(parent, text, checked, fn) end,
  slider = function(parent, min, max, value, fn) return __uiSlider(parent, min, max, value, fn) end,
  dropdown = function(parent, options, selected, fn) return __uiDropdown(parent, options, selected, fn) end,
  image = function(parent, src, width, height) return __uiImage(parent, src, width, height) end,
  separator = function(parent) return __uiNode(parent, "separator") end,
  set = function(id, prop, value) return __uiSet(id, prop, value) end,
  get = function(id) return __uiGet(id) end,
  show = function(id, on) return __uiShow(id, on) end,
  remove = function(id) return __uiRemove(id) end,
  clear = function(parent) return __uiClear(parent) end,
  onClick = function(id, fn) return __uiOn(id, "click", fn) end,
  onChange = function(id, fn) return __uiOn(id, "change", fn) end,
  onClose = function(id, fn) return __uiOn(id, "close", fn) end,
  close = function(id) return __uiClose(id) end,
  chooseImage = function(fn) return __uiChooseImage(fn) end,
}
studio.importImage = function(fn) return __uiChooseImage(fn) end`;

  function editor() { return window.StudioEditor && StudioEditor.isOpen && StudioEditor.isOpen() ? StudioEditor : null; }
  function pluginStorage(pluginId) {
    const all = readLS(LS_DATA + pluginId, {});
    return all && typeof all === "object" && !Array.isArray(all) ? all : {};
  }
  function setPluginStorage(pluginId, key, value) {
    const all = pluginStorage(pluginId);
    all[String(key)] = String(value == null ? "" : value);
    writeLS(LS_DATA + pluginId, all);
    return all[String(key)];
  }

  async function invoke(ctx, fn, ...args) {
    if (typeof fn !== "function") return undefined;
    if (ctx && !state.contexts.has(ctx.id)) return undefined;
    try { return await fn(...args); }
    catch (err) {
      const msg = String(err && err.message || err || "Plugin error");
      console.warn("[Studio plugin] " + (ctx ? ctx.plugin.name : "") + ":", err);
      toast("Plugin error: " + msg);
      return undefined;
    }
  }

  function addButton(ctx, label, fn) {
    const id = "pb" + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const button = { id, label: String(label == null ? "Plugin" : label).slice(0, 40) || "Plugin", fn, ctx };
    ctx.buttons.push(button);
    state.buttons.set(id, button);
    renderToolbar();
    return id;
  }
  function removeButton(id) {
    const button = state.buttons.get(String(id || ""));
    if (!button) return "";
    state.buttons.delete(button.id);
    const ctx = button.ctx;
    const i = ctx.buttons.findIndex(b => b.id === button.id);
    if (i >= 0) ctx.buttons.splice(i, 1);
    renderToolbar();
    return "";
  }

  function startTimer(ctx, seconds, fn, repeat) {
    const ms = Math.max(50, Math.round((Number(seconds) || 0) * 1000));
    const timer = repeat ? setInterval(() => invoke(ctx, fn), ms) : setTimeout(() => invoke(ctx, fn), ms);
    ctx.timers.push({ id: timer, repeat });
    return String(timer);
  }

  /* ---------- plugin windows and controls ---------- */
  function uiRoot() {
    let root = $("stPluginWindows");
    if (!root) {
      root = document.createElement("div");
      root.id = "stPluginWindows";
      root.className = "stPluginWindows";
      document.body.appendChild(root);
    }
    return root;
  }
  function uiNode(ctx, id) {
    const node = state.uiNodes.get(String(id || ""));
    return node && (!ctx || node.ctx === ctx) ? node : null;
  }
  function uiNewId() { return "u" + (++state.uiSeq).toString(36) + Math.random().toString(36).slice(2, 5); }
  function uiCssSize(value, fallback) {
    const raw = String(value == null ? "" : value).trim();
    if (!raw) return fallback;
    if (/^-?\d+(\.\d+)?$/.test(raw)) return raw + "px";
    return /^(-?\d+(\.\d+)?)(px|%|em|rem|vh|vw)$/.test(raw) ? raw : fallback;
  }
  function uiBool(value) { return !/^(false|0|no|off|)$/i.test(String(value)); }
  function uiFront(node) {
    if (!node || !node.el) return;
    state.uiZ++;
    node.el.style.zIndex = String(state.uiZ);
  }
  function uiAppend(node, el) {
    const host = node.type === "window" ? node.body : node.el;
    host.appendChild(el);
  }
  function uiCloseWindow(id, silent) {
    const node = state.uiNodes.get(String(id || ""));
    if (!node || node.type !== "window") return false;
    if (!silent) for (const fn of node.handlers.close || []) invoke(node.ctx, fn);
    removeUiNode(node.id);
    return true;
  }
  function removeUiNode(id) {
    const node = state.uiNodes.get(String(id || ""));
    if (!node) return;
    const children = [];
    for (const [childId, child] of state.uiNodes) if (child.parentId === id) children.push(childId);
    for (const childId of children) removeUiNode(childId);
    if (node.el && node.el.parentNode) node.el.parentNode.removeChild(node.el);
    if (node.type === "window") state.uiWindows.delete(node);
    state.uiNodes.delete(node.id);
  }
  function uiWindow(ctx, title, width, height) {
    const id = uiNewId();
    const root = uiRoot();
    const el = document.createElement("section");
    el.className = "stPluginWindow";
    el.dataset.uiNode = id;
    const maxW = Math.max(240, Math.min(900, Math.floor(window.innerWidth * .76)));
    const maxH = Math.max(180, Math.min(820, Math.floor(window.innerHeight * .8)));
    const w = Math.max(220, Math.min(maxW, Number(width) || 340));
    const h = Math.max(140, Math.min(maxH, Number(height) || 380));
    el.style.width = w + "px";
    el.style.height = h + "px";
    const step = state.uiWindows.size % 8;
    el.style.left = Math.max(10, Math.min(window.innerWidth - w - 20, 74 + step * 26)) + "px";
    el.style.top = Math.max(10, Math.min(window.innerHeight - h - 20, 92 + step * 26)) + "px";
    el.innerHTML = '<header class="stPluginWindowHead"><span class="stPluginWindowTitle"></span><button type="button" class="stPluginWindowClose" aria-label="Close">&times;</button></header><div class="stPluginWindowBody"></div>';
    el.querySelector(".stPluginWindowTitle").textContent = String(title == null ? "Plugin" : title).slice(0, 80) || "Plugin";
    const node = {
      id, type: "window", ctx, el, body: el.querySelector(".stPluginWindowBody"),
      titleEl: el.querySelector(".stPluginWindowTitle"), parentId: "", handlers: { close: [] },
    };
    state.uiNodes.set(id, node);
    state.uiWindows.add(node);
    root.appendChild(el);
    uiFront(node);
    el.querySelector(".stPluginWindowClose").addEventListener("click", () => uiCloseWindow(id, false));
    el.addEventListener("pointerdown", () => uiFront(node));
    const head = el.querySelector(".stPluginWindowHead");
    head.addEventListener("pointerdown", e => {
      if (e.target.closest(".stPluginWindowClose") || e.button !== 0) return;
      const rect = el.getBoundingClientRect();
      const ox = e.clientX - rect.left, oy = e.clientY - rect.top;
      const move = ev => {
        el.style.left = Math.max(0, Math.min(window.innerWidth - 80, ev.clientX - ox)) + "px";
        el.style.top = Math.max(0, Math.min(window.innerHeight - 40, ev.clientY - oy)) + "px";
      };
      const up = () => {
        document.removeEventListener("pointermove", move);
        document.removeEventListener("pointerup", up);
      };
      document.addEventListener("pointermove", move);
      document.addEventListener("pointerup", up);
      e.preventDefault();
    });
    return id;
  }
  function uiCreateNode(ctx, parentId, type, text) {
    const parent = uiNode(ctx, parentId);
    if (!parent) return "";
    const id = uiNewId();
    let el;
    if (type === "label") {
      el = document.createElement("div");
      el.className = "stUILabel";
      el.textContent = String(text == null ? "" : text);
    } else if (type === "frame") {
      el = document.createElement("div");
      el.className = "stUIFrame";
    } else if (type === "row") {
      el = document.createElement("div");
      el.className = "stUIRow";
    } else if (type === "column") {
      el = document.createElement("div");
      el.className = "stUIColumn";
    } else if (type === "separator") {
      el = document.createElement("div");
      el.className = "stUISeparator";
    } else {
      return "";
    }
    el.dataset.uiNode = id;
    uiAppend(parent, el);
    const node = { id, type, ctx, el, parentId: parent.id, handlers: { click: [], change: [] } };
    state.uiNodes.set(id, node);
    uiAttachClick(node);
    return id;
  }
  function uiAttachClick(node) {
    if (!node || !node.el || node._clickBound) return;
    node._clickBound = true;
    node.el.addEventListener("click", e => {
      if (e.target.closest("input, textarea, select, button") && node.type !== "button") return;
      for (const fn of node.handlers.click || []) invoke(node.ctx, fn);
    });
  }
  function uiAttachChange(node) {
    if (!node || !node.el || node._changeBound) return;
    node._changeBound = true;
    const fire = () => {
      const value = uiGetNodeValue(node);
      for (const fn of node.handlers.change || []) invoke(node.ctx, fn, value);
    };
    if (node.type === "slider") node.el.addEventListener("input", fire);
    else node.el.addEventListener("change", fire);
  }
  function uiButton(ctx, parentId, text, fn) {
    const parent = uiNode(ctx, parentId);
    if (!parent) return "";
    const id = uiNewId();
    const el = document.createElement("button");
    el.type = "button";
    el.className = "stUIButton";
    el.dataset.uiNode = id;
    el.textContent = String(text == null ? "" : text);
    uiAppend(parent, el);
    const node = { id, type: "button", ctx, el, parentId: parent.id, handlers: { click: [], change: [] } };
    if (typeof fn === "function") node.handlers.click.push(fn);
    state.uiNodes.set(id, node);
    uiAttachClick(node);
    return id;
  }
  function uiInput(ctx, parentId, placeholder, fn, multiline) {
    const parent = uiNode(ctx, parentId);
    if (!parent) return "";
    const id = uiNewId();
    const el = document.createElement(multiline ? "textarea" : "input");
    if (!multiline) el.type = "text";
    el.className = multiline ? "stUITextarea" : "stUIInput";
    el.placeholder = String(placeholder == null ? "" : placeholder);
    el.dataset.uiNode = id;
    uiAppend(parent, el);
    const node = { id, type: multiline ? "textarea" : "input", ctx, el, input: el, parentId: parent.id, handlers: { click: [], change: [] } };
    if (typeof fn === "function") node.handlers.change.push(fn);
    state.uiNodes.set(id, node);
    uiAttachChange(node);
    return id;
  }
  function uiCheckbox(ctx, parentId, text, checked, fn) {
    const parent = uiNode(ctx, parentId);
    if (!parent) return "";
    const id = uiNewId();
    const el = document.createElement("label");
    el.className = "stUICheckbox";
    el.dataset.uiNode = id;
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = !!checked;
    const mark = document.createElement("span");
    mark.className = "stUICheckMark";
    const label = document.createElement("span");
    label.textContent = String(text == null ? "" : text);
    el.appendChild(input); el.appendChild(mark); el.appendChild(label);
    uiAppend(parent, el);
    const node = { id, type: "checkbox", ctx, el, input, parentId: parent.id, handlers: { click: [], change: [] } };
    if (typeof fn === "function") node.handlers.change.push(fn);
    state.uiNodes.set(id, node);
    uiAttachChange(node);
    return id;
  }
  function uiSlider(ctx, parentId, min, max, value, fn) {
    const parent = uiNode(ctx, parentId);
    if (!parent) return "";
    const id = uiNewId();
    const el = document.createElement("input");
    el.type = "range";
    el.className = "stUISlider";
    el.min = String(Number(min) || 0);
    el.max = String(Number(max) || 100);
    el.step = String(Number((Number(max) - Number(min)) / 100) || 1);
    el.value = String(Number(value) || Number(min) || 0);
    el.dataset.uiNode = id;
    uiAppend(parent, el);
    const node = { id, type: "slider", ctx, el, input: el, parentId: parent.id, handlers: { click: [], change: [] } };
    if (typeof fn === "function") node.handlers.change.push(fn);
    state.uiNodes.set(id, node);
    uiAttachChange(node);
    return id;
  }
  function uiDropdown(ctx, parentId, options, selected, fn) {
    const parent = uiNode(ctx, parentId);
    if (!parent) return "";
    const id = uiNewId();
    const el = document.createElement("select");
    el.className = "stUIDropdown";
    el.dataset.uiNode = id;
    const values = String(options == null ? "" : options).split(/[,\n]/).map(s => s.trim()).filter(Boolean);
    for (const value of values) {
      const opt = document.createElement("option");
      opt.value = value; opt.textContent = value;
      if (value === String(selected == null ? "" : selected)) opt.selected = true;
      el.appendChild(opt);
    }
    uiAppend(parent, el);
    const node = { id, type: "dropdown", ctx, el, input: el, parentId: parent.id, handlers: { click: [], change: [] } };
    if (typeof fn === "function") node.handlers.change.push(fn);
    state.uiNodes.set(id, node);
    uiAttachChange(node);
    return id;
  }
  function uiImage(ctx, parentId, src, width, height) {
    const parent = uiNode(ctx, parentId);
    if (!parent) return "";
    const id = uiNewId();
    const el = document.createElement("img");
    el.className = "stUIImage";
    el.alt = "";
    el.draggable = false;
    el.dataset.uiNode = id;
    const clean = String(src == null ? "" : src).trim();
    if (/^(https?:\/\/|data:image\/)/i.test(clean)) el.src = clean;
    if (width) el.style.width = uiCssSize(width, "100%");
    if (height) el.style.height = uiCssSize(height, "auto");
    else el.style.maxHeight = "260px";
    uiAppend(parent, el);
    const node = { id, type: "image", ctx, el, parentId: parent.id, handlers: { click: [], change: [] } };
    state.uiNodes.set(id, node);
    uiAttachClick(node);
    return id;
  }
  function uiGetNodeValue(node) {
    if (!node) return "";
    if (node.type === "checkbox") return node.input && node.input.checked ? "true" : "false";
    if (node.input) return String(node.input.value == null ? "" : node.input.value);
    if (node.type === "image") return node.el.src || "";
    if (node.type === "window") return node.titleEl ? node.titleEl.textContent : "";
    return String(node.el.textContent == null ? "" : node.el.textContent);
  }
  function uiSet(id, prop, raw) {
    const node = state.uiNodes.get(String(id || ""));
    if (!node) return false;
    const key = String(prop == null ? "" : prop).toLowerCase();
    const value = String(raw == null ? "" : raw);
    if (key === "text") {
      if (node.type === "window" && node.titleEl) node.titleEl.textContent = value;
      else if (node.input) node.input.value = value;
      else node.el.textContent = value;
      return true;
    }
    if (key === "title") { if (node.titleEl) node.titleEl.textContent = value; return true; }
    if (key === "value" || key === "checked") {
      if (node.type === "checkbox") node.input.checked = uiBool(raw);
      else if (node.input) node.input.value = value;
      if (node.type === "slider" && node.input) node.input.value = String(Number(raw) || 0);
      return true;
    }
    if (key === "src") {
      if (node.type !== "image") return false;
      const clean = value.trim();
      if (!clean) node.el.removeAttribute("src");
      else if (/^(https?:\/\/|data:image\/)/i.test(clean)) node.el.src = clean;
      else return false;
      return true;
    }
    if (key === "width" || key === "height") {
      const size = uiCssSize(value, key === "width" ? "100%" : "auto");
      node.el.style[key] = size;
      return true;
    }
    if (key === "visible" || key === "shown") { node.el.hidden = !uiBool(raw); return true; }
    if (key === "disabled") { if (node.input) node.input.disabled = uiBool(raw); if (node.el) node.el.classList.toggle("isDisabled", uiBool(raw)); return true; }
    if (key === "placeholder") { if (node.input) node.input.placeholder = value; return true; }
    if (key === "color" || key === "background") { node.el.style.background = value; return true; }
    if (key === "textcolor") { node.el.style.color = value; return true; }
    if (key === "fontsize") { node.el.style.fontSize = uiCssSize(value, "13px"); return true; }
    if (key === "bold") { node.el.style.fontWeight = uiBool(raw) ? "700" : "400"; return true; }
    if (key === "align") { node.el.style.textAlign = value; return true; }
    if (key === "padding") { node.el.style.padding = uiCssSize(value, "0"); return true; }
    if (key === "gap") { node.el.style.gap = uiCssSize(value, "0"); return true; }
    if (key === "radius") { node.el.style.borderRadius = uiCssSize(value, "0"); return true; }
    if (key === "bordercolor") { node.el.style.borderColor = value; return true; }
    if (key === "borderwidth") { node.el.style.borderWidth = uiCssSize(value, "0"); node.el.style.borderStyle = "solid"; return true; }
    if (key === "opacity") { const n = Number(raw); node.el.style.opacity = String(Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1); return true; }
    if (key === "tooltip") { node.el.title = value; return true; }
    if (key === "options") {
      if (node.type !== "dropdown") return false;
      const values = value.split(/[,\n]/).map(s => s.trim()).filter(Boolean);
      node.el.innerHTML = "";
      for (const option of values) {
        const opt = document.createElement("option");
        opt.value = option; opt.textContent = option;
        node.el.appendChild(opt);
      }
      return true;
    }
    if (key === "min" || key === "max" || key === "step") {
      if (node.type !== "slider" || !node.input) return false;
      node.input[key] = value;
      return true;
    }
    return false;
  }
  function uiShow(id, on) {
    const node = state.uiNodes.get(String(id || ""));
    if (!node) return false;
    node.el.hidden = !uiBool(on);
    if (on) uiFront(node);
    return true;
  }
  function uiClear(parentId) {
    const parent = state.uiNodes.get(String(parentId || ""));
    if (!parent) return false;
    const children = [];
    for (const [childId, child] of state.uiNodes) if (child.parentId === parent.id) children.push(childId);
    for (const childId of children) removeUiNode(childId);
    return true;
  }
  function uiOn(id, kind, fn) {
    const node = state.uiNodes.get(String(id || ""));
    if (!node || typeof fn !== "function") return false;
    const type = String(kind || "click").toLowerCase();
    if (!node.handlers[type]) node.handlers[type] = [];
    node.handlers[type].push(fn);
    if (type === "click") uiAttachClick(node);
    if (type === "change") uiAttachChange(node);
    if (type === "close" && node.type === "window") { /* stored */ }
    return true;
  }
  function uiChooseImage(ctx, fn) {
    if (typeof fn !== "function") return false;
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "image/*";
    input.style.cssText = "position:fixed;left:-1000px;top:-1000px;";
    document.body.appendChild(input);
    input.addEventListener("change", () => {
      const file = input.files && input.files[0];
      if (!file) { input.remove(); return; }
      if (file.size > 2 * 1024 * 1024) { toast("Image must be under 2 MB."); input.remove(); return; }
      const reader = new FileReader();
      reader.onload = () => { invoke(ctx, fn, String(reader.result || ""), file.name); input.remove(); };
      reader.onerror = () => { toast("Could not read that image."); input.remove(); };
      reader.readAsDataURL(file);
    });
    input.click();
    return true;
  }

  function unloadPlugin(id) {
    const ctx = state.contexts.get(String(id || ""));
    if (!ctx) return;
    for (const timer of ctx.timers) {
      if (timer.repeat) clearInterval(timer.id); else clearTimeout(timer.id);
    }
    ctx.timers.length = 0;
    for (const button of ctx.buttons) state.buttons.delete(button.id);
    ctx.buttons.length = 0;
    for (const win of Array.from(state.uiWindows)) if (win.ctx === ctx) uiCloseWindow(win.id, true);
    for (const [nodeId, node] of Array.from(state.uiNodes)) if (node.ctx === ctx) state.uiNodes.delete(nodeId);
    state.contexts.delete(String(id));
    renderToolbar();
  }
  function unloadAll() {
    for (const id of Array.from(state.contexts.keys())) unloadPlugin(id);
    state.buttons.clear();
    renderToolbar();
  }

  async function runPlugin(plugin, options) {
    if (!plugin || !plugin.code) return false;
    if (plugin.enabled === false && !(options && options.force)) return false;
    const id = String(plugin.id || plugin.cloudId || plugin.name || "plugin");
    unloadPlugin(id);
    const ctx = {
      plugin, id, buttons: [], timers: [], onPlay: [], onStop: [], state: null,
    };
    try {
      const mod = await loadLuau();
      const stateObj = await mod.LuauState.createAsync({
        print: (...args) => console.log("[Plugin " + (plugin.name || "Plugin") + "]", ...args),
        __notify: text => { toast(String(text == null ? "" : text)); return ""; },
        __log: text => { console.log("[Plugin " + (plugin.name || "Plugin") + "]", text); return ""; },
        __dialog: (title, body) => {
          if (window.StudioUI && StudioUI.dialog) {
            StudioUI.dialog({
              title: String(title == null ? plugin.name : title).slice(0, 80),
              body: '<div class="stPluginDialogText">' + esc(body == null ? "" : body).replace(/\n/g, "<br>") + "</div>",
            });
          }
          return "";
        },
        __addButton: (label, fn) => addButton(ctx, label, fn),
        __removeButton: id => removeButton(id),
        __addPart: (name, shape, x, y, z, sx, sy, sz, color) => {
          const ed = editor();
          return ed ? ed.pluginAddPart(name, shape, x, y, z, sx, sy, sz, color) : "";
        },
        __setPart: (name, prop, value) => { const ed = editor(); return ed ? ed.pluginSetPart(name, prop, value) : false; },
        __getPart: (name, prop) => { const ed = editor(); return ed ? ed.pluginGetPart(name, prop) : ""; },
        __deletePart: name => { const ed = editor(); return ed ? ed.pluginDeletePart(name) : false; },
        __partCount: () => { const ed = editor(); return ed ? ed.pluginPartNames().length : 0; },
        __partName: index => {
          const ed = editor(); if (!ed) return "";
          const list = ed.pluginPartNames();
          const i = Math.round(Number(index)) - 1;
          return list[i] || "";
        },
        __partNames: separator => {
          const ed = editor(); if (!ed) return "";
          return ed.pluginPartNames().join(String(separator == null ? "," : separator));
        },
        __selectedPart: () => { const ed = editor(); return ed ? ed.pluginSelectedPart() : ""; },
        __selectPart: name => { const ed = editor(); return ed ? ed.pluginSelectPart(name) : false; },
        __setSpawn: (x, y, z) => { const ed = editor(); return ed ? ed.pluginSetSpawn(x, y, z) : false; },
        __gameName: () => { const ed = editor(); return ed ? ed.pluginGameName() : ""; },
        __gameId: () => { const ed = editor(); return ed ? ed.pluginGameId() : ""; },
        __getVar: name => { const ed = editor(); return ed ? ed.pluginGetVar(name) : ""; },
        __setVar: (name, value) => { const ed = editor(); return ed ? ed.pluginSetVar(name, value) : ""; },
        __storageGet: key => {
          const all = pluginStorage(id);
          return Object.prototype.hasOwnProperty.call(all, String(key)) ? String(all[String(key)]) : "";
        },
        __storageSet: (key, value) => setPluginStorage(id, key, value),
        __onPlay: fn => { ctx.onPlay.push(fn); return ""; },
        __onStop: fn => { ctx.onStop.push(fn); return ""; },
        __every: (seconds, fn) => startTimer(ctx, seconds, fn, true),
        __after: (seconds, fn) => startTimer(ctx, seconds, fn, false),
        __renamePart: (name, newName) => { const ed = editor(); return ed ? ed.pluginRenamePart(name, newName) : false; },
        __duplicatePart: (name, dx, dy, dz) => { const ed = editor(); return ed ? ed.pluginDuplicatePart(name, dx, dy, dz) : ""; },
        __rotatePart: (name, x, y, z) => { const ed = editor(); return ed ? ed.pluginRotatePart(name, x, y, z) : false; },
        __addFolder: (name, parent) => { const ed = editor(); return ed ? ed.pluginAddFolder(name, parent) : ""; },
        __addObject: (cls, name, parent) => { const ed=editor(); return ed ? ed.pluginAddObject(cls,name,parent) : ""; },
        __setParent: (object, parent) => { const ed=editor(); return ed ? ed.pluginSetParent(object,parent) : false; },
        __deleteFolder: id => { const ed = editor(); return ed ? ed.pluginDeleteFolder(id) : false; },
        __setPartParent: (name, folderId) => { const ed = editor(); return ed ? ed.pluginSetPartParent(name, folderId) : false; },
        __addLight: (part, type, color, brightness, range, face, angle) => { const ed = editor(); return ed ? ed.pluginAddLight(part, type, color, brightness, range, face, angle) : ""; },
        __setLight: (id, prop, value) => { const ed = editor(); return ed ? ed.pluginSetLight(id, prop, value) : false; },
        __removeLight: id => { const ed = editor(); return ed ? ed.pluginRemoveLight(id) : false; },
        __addPrompt: (part, action, object, hold, distance, key) => { const ed = editor(); return ed ? ed.pluginAddPrompt(part, action, object, hold, distance, key) : ""; },
        __setPrompt: (id, prop, value) => { const ed = editor(); return ed ? ed.pluginSetPrompt(id, prop, value) : false; },
        __removePrompt: id => { const ed = editor(); return ed ? ed.pluginRemovePrompt(id) : false; },
        __addGui: (cls, name, parent) => { const ed = editor(); return ed ? ed.pluginAddGui(cls, name, parent) : ""; },
        __setGui: (name, prop, value) => { const ed = editor(); return ed ? ed.pluginSetGui(name, prop, value) : false; },
        __getGui: (name, prop) => { const ed = editor(); return ed ? ed.pluginGetGui(name, prop) : ""; },
        __deleteGui: name => { const ed = editor(); return ed ? ed.pluginDeleteGui(name) : false; },
        __guiCount: () => { const ed = editor(); return ed ? ed.pluginGuiNames().length : 0; },
        __guiName: index => {
          const ed = editor(); if (!ed) return "";
          const list = ed.pluginGuiNames(), i = Math.round(Number(index)) - 1;
          return list[i] || "";
        },
        __guiNames: separator => {
          const ed = editor(); if (!ed) return "";
          return ed.pluginGuiNames().join(String(separator == null ? "," : separator));
        },
        __guiClass: name => { const ed = editor(); return ed ? ed.pluginGuiClass(name) : ""; },
        __guiParent: name => { const ed = editor(); return ed ? ed.pluginGuiParent(name) : ""; },
        __guiExists: name => { const ed = editor(); return ed ? ed.pluginGuiExists(name) : false; },
        __selectGui: name => { const ed = editor(); return ed ? ed.pluginSelectGui(name) : false; },
        __selectedGui: () => { const ed = editor(); return ed ? ed.pluginSelectedGui() : ""; },
        __addScript: (cls, name, parent, code) => { const ed = editor(); return ed ? ed.pluginAddScript(cls, name, parent, code) : ""; },
        __setScript: (name, prop, value) => { const ed = editor(); return ed ? ed.pluginSetScript(name, prop, value) : false; },
        __deleteScript: name => { const ed = editor(); return ed ? ed.pluginDeleteScript(name) : false; },
        __uiWindow: (title, width, height) => uiWindow(ctx, title, width, height),
        __uiNode: (parent, type, text) => uiCreateNode(ctx, parent, type, text),
        __uiButton: (parent, text, fn) => uiButton(ctx, parent, text, fn),
        __uiInput: (parent, placeholder, fn, multiline) => uiInput(ctx, parent, placeholder, fn, !!multiline),
        __uiCheckbox: (parent, text, checked, fn) => uiCheckbox(ctx, parent, text, checked, fn),
        __uiSlider: (parent, min, max, value, fn) => uiSlider(ctx, parent, min, max, value, fn),
        __uiDropdown: (parent, options, selected, fn) => uiDropdown(ctx, parent, options, selected, fn),
        __uiImage: (parent, src, width, height) => uiImage(ctx, parent, src, width, height),
        __uiSet: (id, prop, value) => { const n = state.uiNodes.get(String(id || "")); return n && n.ctx === ctx ? uiSet(id, prop, value) : false; },
        __uiGet: id => { const node = state.uiNodes.get(String(id || "")); return node && node.ctx === ctx ? uiGetNodeValue(node) : ""; },
        __uiShow: (id, on) => { const n = state.uiNodes.get(String(id || "")); return n && n.ctx === ctx ? uiShow(id, on) : false; },
        __uiRemove: id => { const node = state.uiNodes.get(String(id || "")); if (!node || node.ctx !== ctx) return false; if (node.type === "window") return uiCloseWindow(id, false); removeUiNode(id); return true; },
        __uiClear: parent => { const n = state.uiNodes.get(String(parent || "")); return n && n.ctx === ctx ? uiClear(parent) : false; },
        __uiOn: (id, kind, fn) => { const n = state.uiNodes.get(String(id || "")); return n && n.ctx === ctx ? uiOn(id, kind, fn) : false; },
        __uiClose: id => {
          const node = state.uiNodes.get(String(id || ""));
          if (!node || node.ctx !== ctx) return false;
          if (node.type === "window") return uiCloseWindow(id, false);
          removeUiNode(id); return true;
        },
        __uiChooseImage: fn => uiChooseImage(ctx, fn),
      });
      ctx.state = stateObj;
      state.contexts.set(id, ctx);
      await stateObj.loadstring(BOOTSTRAP, "=studio-plugin", true)();
      await stateObj.loadstring(String(plugin.code), "=" + (plugin.name || "plugin"), true)();
      renderToolbar();
      return true;
    } catch (err) {
      unloadPlugin(id);
      const msg = String(err && err.message || err || "Plugin failed");
      console.warn("[Studio plugin] " + (plugin.name || plugin.id) + " failed:", err);
      toast("Plugin failed: " + msg);
      return false;
    }
  }

  async function runInstalled(plugin) {
    if (!editor()) { toast("Open a game first."); return; }
    const ok = await runPlugin(plugin, { force: true });
    if (ok) toast("Loaded " + (plugin.name || "plugin"));
  }

  function renderToolbar() {
    const box = $("stPluginTools"), empty = $("stPluginEmpty");
    if (!box) return;
    const groups = [];
    for (const ctx of state.contexts.values()) {
      if (!ctx.buttons.length) continue;
      groups.push(ctx.buttons.map(button =>
        '<button type="button" class="rsTool stPluginTool" data-plugin-button="' + esc(button.id) + '" title="' + esc(button.ctx.plugin.name) + '">'
        + '<svg viewBox="0 0 24 24"><path d="M8 4h8v4a3 3 0 1 0 0 6v6H8v-4a3 3 0 1 1 0-6z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>'
        + '<span>' + esc(button.label) + "</span></button>").join(""));
    }
    box.innerHTML = groups.join('<div class="rsSeparator"></div>');
    if (empty) empty.hidden = groups.length > 0;
  }

  /* ---------- Community panel ---------- */
  function setNav(tab) {
    state.tab = tab;
    for (const b of document.querySelectorAll("#stCommunityNav [data-ctab]")) b.classList.toggle("on", b.dataset.ctab === tab);
  }
  function open() {
    refreshClient();
    refreshInstalled();
    state.panelOpen = true;
    const dock = $("stCommunityDock");
    if (!dock) return;
    dock.hidden = false;
    const top = $("stCommunity");
    if (top) { top.classList.add("on"); top.setAttribute("aria-expanded", "true"); }
    setTimeout(() => window.dispatchEvent(new Event("resize")), 0);
    if (!state.cloud.length && !state.cloudLoading) loadCloud();
    render();
  }
  function close() {
    state.panelOpen = false;
    const dock = $("stCommunityDock");
    if (dock) dock.hidden = true;
    const top = $("stCommunity");
    if (top) { top.classList.remove("on"); top.setAttribute("aria-expanded", "false"); }
    setTimeout(() => window.dispatchEvent(new Event("resize")), 0);
  }
  function toggle() {
    if (state.panelOpen) close(); else open();
  }

  function render() {
    if (!state.panelOpen) return;
    if (state.detail) { renderDetail(); return; }
    if (state.tab === "installed") { renderInstalled(); return; }
    if (state.tab === "published") { renderPublished(); return; }
    renderBrowse();
  }

  function categoryChips(current, attr) {
    return '<div class="stCategories">' + ["All"].concat(CATEGORIES).map(c =>
      '<button type="button" class="stChip' + (c === current ? " on" : "") + '" data-' + attr + '="' + esc(c) + '">' + esc(c) + "</button>").join("") + "</div>";
  }

  function renderBrowse() {
    const body = $("stCommunityBody");
    if (!body) return;
    body.className = "stCommunityBody stBrowse";
    body.innerHTML =
      '<div class="stBrowseTop">'
      + '<div class="stBrowseSearch"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M16 16l4 4" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>'
      + '<input id="stCommunitySearch" type="text" placeholder="Search plugins" autocomplete="off" spellcheck="false" value="' + esc(state.query) + '"></div>'
      + '<div class="stBrowseFilters">'
      + '<select id="stCommunityCategory">' + ["All"].concat(CATEGORIES).map(c => '<option value="' + esc(c) + '"' + (c === state.category ? " selected" : "") + ">" + esc(c) + "</option>").join("") + "</select>"
      + '<select id="stCommunitySort"><option value="new"' + (state.sort === "new" ? " selected" : "") + '>Newest</option><option value="rated"' + (state.sort === "rated" ? " selected" : "") + '>Top rated</option><option value="downloads"' + (state.sort === "downloads" ? " selected" : "") + '>Most downloaded</option></select>'
      + "</div></div>"
      + '<div id="stBrowseList" class="stBrowseList"></div>';
    renderBrowseList();
  }

  function sortedCloud() {
    const list = state.cloud.slice();
    if (state.category !== "All") {
      for (let i = list.length - 1; i >= 0; i--) if (list[i].category !== state.category) list.splice(i, 1);
    }
    const q = state.query.trim().toLowerCase();
    if (q) {
      for (let i = list.length - 1; i >= 0; i--) {
        const p = list[i];
        if (!(p.name + " " + p.description + " " + p.owner_name + " " + p.category).toLowerCase().includes(q)) list.splice(i, 1);
      }
    }
    if (state.sort === "rated") list.sort((a, b) => (Number(b.rating_avg) || 0) - (Number(a.rating_avg) || 0) || (Number(b.rating_count) || 0) - (Number(a.rating_count) || 0));
    else if (state.sort === "downloads") list.sort((a, b) => (Number(b.downloads) || 0) - (Number(a.downloads) || 0));
    else list.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    return list;
  }

  function renderBrowseList() {
    const list = $("stBrowseList");
    if (!list) return;
    if (state.cloudLoading) { list.innerHTML = '<div class="stPluginsEmpty">Loading Community plugins…</div>'; return; }
    if (state.cloudError) { list.innerHTML = '<div class="stPluginsEmpty"><b>Could not load Community.</b><br>' + esc(state.cloudError) + '<br><button type="button" class="rsBtn" data-plugin-refresh>Try again</button></div>'; return; }
    const items = sortedCloud();
    if (!items.length) { list.innerHTML = '<div class="stPluginsEmpty">No plugins match this search.<br><br>To publish one, right-click a <b>Script</b> in the Explorer and choose <b>Make plugin</b>.</div>'; return; }
    list.innerHTML = '<div class="stPluginGrid">' + items.map(cardHtml).join("") + "</div>";
  }

  function cardHtml(p) {
    const local = installedFor(p.id);
    const installed = !!local;
    const update = installed && local.version && p.version && local.version !== p.version;
    return '<article class="stPluginCard" data-plugin-open="' + esc(p.id) + '">'
      + pluginIcon(p.category)
      + '<div class="stPluginCardTop"><div><h3>' + esc(p.name) + "</h3><div class=\"stPluginAuthor\">by " + esc(p.owner_name || "Player") + "</div></div>"
      + '<span class="stPluginCat">' + esc(p.category || "Utility") + "</span></div>"
      + '<p class="stPluginDesc">' + esc(p.description || "No description.") + "</p>"
      + '<div class="stPluginMeta">' + starsHtml(p.rating_avg, p.rating_count) + '<span>' + esc(ratingLabel(p.rating_avg, p.rating_count)) + "</span><span>" + formatNumber(p.downloads) + " installs</span></div>"
      + '<div class="stPluginActions"><button type="button" class="rsBtn' + (installed && !update ? "" : " rsBtnPrimary") + '" data-plugin-install="' + esc(p.id) + '"' + (installed && !update ? " disabled" : "") + ">" + (update ? "Update" : installed ? "Installed" : "Install") + '</button>'
      + '<button type="button" class="rsBtn" data-plugin-open="' + esc(p.id) + '">Details</button></div>'
      + "</article>";
  }

  function renderInstalled() {
    const body = $("stCommunityBody");
    if (!body) return;
    body.className = "stCommunityBody";
    if (!state.installed.length) {
      body.innerHTML = '<div class="stPluginsEmpty"><b>No installed plugins.</b><br>Browse Community or right-click a Script → <b>Make plugin</b> to publish one.</div>';
      return;
    }
    body.innerHTML = '<div class="stSectionHead"><div><h2>Installed</h2><p>Local plugins load when you open a game. Disable one to keep it without running it.</p></div></div>'
      + '<div class="stInstalledList">' + state.installed.map(p =>
        '<div class="stInstalledRow" data-installed-id="' + esc(p.id) + '">'
        + pluginIcon(p.category)
        + '<div class="stInstalledMain"><b>' + esc(p.name) + " <small>v" + esc(p.version || "1.0.0") + "</small></b>"
        + '<span>' + esc(p.builtin ? "Bundled" : (p.author || "Local")) + (p.cloudId ? " · Community" : p.builtin ? "" : " · Local") + "</span></div>"
        + '<label class="stSwitch" title="Enabled"><input type="checkbox" data-installed-toggle="' + esc(p.id) + '"' + (p.enabled !== false ? " checked" : "") + '><span></span></label>'
        + '<button type="button" class="rsBtn" data-installed-run="' + esc(p.id) + '">Run</button>'
        + '<button type="button" class="rsBtn rsBtnDanger" data-installed-remove="' + esc(p.id) + '">Remove</button>'
        + "</div>").join("") + "</div>";
  }

  function renderPublished() {
    const body = $("stCommunityBody");
    if (!body) return;
    body.className = "stCommunityBody";
    if (!state.user) {
      body.innerHTML = '<div class="stPluginsEmpty">Sign in to see the plugins you published.</div>';
      return;
    }
    if (state.publishedLoading) { body.innerHTML = '<div class="stPluginsEmpty">Loading your plugins…</div>'; return; }
    if (state.publishedError) { body.innerHTML = '<div class="stPluginsEmpty"><b>Could not load your plugins.</b><br>' + esc(state.publishedError) + '</div>'; return; }
    body.innerHTML = '<div class="stSectionHead"><div><h2>My plugins</h2><p>Update a plugin by right-clicking its Script and choosing <b>Publish plugin</b>.</p></div></div>'
      + (state.published.length
        ? '<div class="stPublishedList">' + state.published.map(p =>
          '<div class="stPublishedRow">' + pluginIcon(p.category)
          + '<div class="stPublishedMain"><b>' + esc(p.name) + " <small>v" + esc(p.version || "1.0.0") + "</small></b>"
          + '<span>' + esc(p.category) + " · " + formatNumber(p.downloads) + " installs · " + esc(ratingLabel(p.rating_avg, p.rating_count)) + "</span></div>"
          + '<button type="button" class="rsBtn rsBtnDanger" data-published-delete="' + esc(p.id) + '">Delete</button>'
          + "</div>").join("") + "</div>"
        : '<div class="stPluginsEmpty">You have not published a plugin yet.<br>Right-click a <b>Script</b> in the Explorer and choose <b>Make plugin</b>.</div>');
  }

  function renderDetail() {
    const body = $("stCommunityBody");
    if (!body) return;
    const p = state.detail;
    body.className = "stCommunityBody";
    body.innerHTML = '<button type="button" class="stBackBtn" data-detail-back>← Back to Community</button>'
      + '<div class="stDetailHead">' + pluginIcon(p.category)
      + '<div class="stDetailTitle"><h2>' + esc(p.name) + "</h2><p>by " + esc(p.owner_name || "Player") + " · v" + esc(p.version || "1.0.0") + " · " + esc(p.category || "Utility") + "</p>"
      + '<div class="stDetailMeta">' + starsHtml(p.rating_avg, p.rating_count) + "<span>" + esc(ratingLabel(p.rating_avg, p.rating_count)) + "</span><span>" + formatNumber(p.downloads) + " installs</span><span>Updated " + esc(formatDate(p.updated_at || p.created_at)) + "</span></div></div>"
      + '<div class="stDetailActions"><button type="button" class="rsBtn rsBtnPrimary" data-detail-install="' + esc(p.id) + '">' + (installedFor(p.id) ? (installedFor(p.id).version !== p.version ? "Update" : "Installed") : "Install") + "</button></div></div>"
      + '<div class="stDetailGrid"><div><h3>About</h3><p class="stDetailDesc">' + esc(p.description || "No description.").replace(/\n/g, "<br>") + "</p></div>"
      + '<div class="stDetailPanel"><h3>Rate this plugin</h3>'
      + (state.user
        ? '<div class="stReviewStars" id="stReviewStars">' + [1, 2, 3, 4, 5].map(n => '<button type="button" data-star="' + n + '" class="stReviewStar' + (n <= state.reviewStars ? " on" : "") + '" aria-label="' + n + ' stars">★</button>').join("") + "</div>"
          + '<textarea id="stReviewText" maxlength="1000" rows="3" placeholder="What did you think?">' + esc(state.reviewText) + "</textarea>"
          + '<button type="button" class="rsBtn rsBtnPrimary stReviewSubmit" data-review-submit>Submit review</button>'
        : '<p class="stMuted">Sign in to rate this plugin.</p>')
      + "</div></div>"
      + '<h3 class="stReviewsTitle">Reviews</h3>'
      + '<div class="stReviews">' + reviewListHtml() + "</div>";
  }

  function reviewListHtml() {
    if (state.detailLoading) return '<div class="stPluginsEmpty">Loading reviews…</div>';
    if (state.detailError) return '<div class="stPluginsEmpty">' + esc(state.detailError) + "</div>";
    if (!state.detailReviews.length) return '<div class="stPluginsEmpty">No reviews yet.</div>';
    return state.detailReviews.map(r =>
      '<div class="stReview"><div class="stReviewTop"><b>' + esc(r.user_name || "Player") + "</b>"
      + starsHtml(r.stars, 1)
      + '<span class="stReviewDate">' + esc(formatDate(r.created_at)) + "</span></div>"
      + (r.review ? '<p>' + esc(r.review).replace(/\n/g, "<br>") + "</p>" : '<p class="stMuted">No comment.</p>')
      + "</div>").join("");
  }

  /* ---------- data ---------- */
  async function loadCloud() {
    const sb = cloud();
    if (!sb) { state.cloudError = "Supabase is not configured."; renderBrowseList(); return; }
    state.cloudLoading = true; state.cloudError = "";
    if (state.panelOpen && !state.detail && state.tab === "browse") render();
    try {
      const { data, error } = await sb.from("studio_plugins")
        .select("id,owner_id,owner_name,name,description,category,version,downloads,rating_avg,rating_count,created_at,updated_at")
        .order("created_at", { ascending: false });
      if (error) throw error;
      state.cloud = Array.isArray(data) ? data : [];
    } catch (err) {
      const raw = String(err && err.message || err || "Could not load plugins.");
      state.cloudError = /studio_plugins|PGRST205/i.test(raw)
        ? "Community tables are missing. Run supabase_plugins.sql in Supabase."
        : raw;
    } finally {
      state.cloudLoading = false;
      if (state.panelOpen) {
        if (state.detail) renderDetail();
        else if (state.tab === "browse") render();
        else if (state.tab === "published") loadPublished();
      }
    }
  }

  async function loadPublished() {
    if (!state.user) { state.published = []; state.publishedLoading = false; if (state.panelOpen && state.tab === "published" && !state.detail) renderPublished(); return; }
    const sb = cloud();
    if (!sb) { state.publishedError = "Supabase is not configured."; state.publishedLoading = false; if (state.panelOpen && state.tab === "published" && !state.detail) renderPublished(); return; }
    state.publishedLoading = true; state.publishedError = "";
    if (state.panelOpen && state.tab === "published" && !state.detail) renderPublished();
    try {
      const { data, error } = await sb.from("studio_plugins")
        .select("id,name,description,category,version,downloads,rating_avg,rating_count,created_at,updated_at")
        .eq("owner_id", state.user.id)
        .order("updated_at", { ascending: false });
      if (error) throw error;
      state.published = Array.isArray(data) ? data : [];
    } catch (err) {
      state.publishedError = String(err && err.message || err || "Could not load your plugins.");
      state.published = [];
    } finally {
      state.publishedLoading = false;
      if (state.panelOpen && state.tab === "published" && !state.detail) renderPublished();
    }
  }

  async function loadReviews(pluginId) {
    const sb = cloud();
    if (!sb) { state.detailError = "Supabase is not configured."; state.detailLoading = false; renderDetail(); return; }
    state.detailLoading = true; state.detailError = ""; state.detailReviews = [];
    renderDetail();
    try {
      const { data, error } = await sb.from("studio_plugin_reviews")
        .select("id,user_id,user_name,stars,review,created_at,updated_at")
        .eq("plugin_id", pluginId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      state.detailReviews = Array.isArray(data) ? data : [];
      if (state.user && !state.reviewDirty) {
        const mine = state.detailReviews.find(r => r.user_id === state.user.id);
        if (mine) { state.reviewStars = Number(mine.stars) || 0; state.reviewText = mine.review || ""; }
      }
    } catch (err) {
      state.detailError = String(err && err.message || err || "Could not load reviews.");
    } finally {
      state.detailLoading = false;
      if (state.detail && state.detail.id === pluginId) renderDetail();
    }
  }

  function openDetail(id) {
    const plugin = state.cloud.find(p => p.id === id);
    if (!plugin) { toast("Plugin could not be found."); return; }
    state.detail = plugin;
    state.detailReviews = [];
    state.reviewStars = 0;
    state.reviewText = "";
    state.reviewDirty = false;
    setNav("browse");
    render();
    loadReviews(plugin.id);
  }

  async function installPlugin(id) {
    const p = state.cloud.find(x => x.id === id) || state.detail;
    if (!p) return;
    if (!state.user) { status("Sign in to install plugins.", "error"); return; }
    const sb = cloud();
    if (!sb) { status("Supabase is not configured.", "error"); return; }
    if (state.busy) return;
    state.busy = true; status("Installing " + p.name + "…");
    try {
      const { data, error } = await sb.from("studio_plugins").select("code").eq("id", p.id).maybeSingle();
      if (error) throw error;
      if (!data || !data.code) throw new Error("Plugin code is empty.");
      const existing = installedFor(p.id);
      const item = {
        id: p.id, cloudId: p.id,
        name: p.name, description: p.description, category: p.category, version: p.version,
        author: p.owner_name || "Player", code: data.code,
        enabled: true, installedAt: Date.now(),
      };
      if (existing) Object.assign(existing, item, { enabled: existing.enabled !== false });
      else state.installed.push(item);
      writeLS(LS_INSTALLED, state.installed);
      refreshInstalled();
      if (!existing) { try { await sb.rpc("increment_plugin_download", { p_plugin: p.id }); } catch (_) {} }
      status(existing ? "Updated " + p.name + "." : "Installed " + p.name + ".", "ok");
      if (editor()) {
        const plugin = state.installed.find(x => x.cloudId === p.id);
        if (plugin && plugin.enabled !== false) await runPlugin(plugin);
      } else {
        toast("Installed. Open a game to use it.");
      }
      if (state.detail) { state.detail = { ...state.detail, downloads: Number(state.detail.downloads || 0) + 1 }; renderDetail(); }
      else renderBrowse();
    } catch (err) {
      status(String(err && err.message || err || "Could not install plugin."), "error");
    } finally {
      state.busy = false;
    }
  }

  async function submitReview() {
    if (!state.user) { status("Sign in to review plugins.", "error"); return; }
    if (!state.detail) return;
    if (state.busy) return;
    const textEl = $("stReviewText");
    if (textEl) state.reviewText = textEl.value;
    if (state.reviewStars < 1) { status("Choose 1 to 5 stars first.", "error"); return; }
    const sb = cloud();
    if (!sb) { status("Supabase is not configured.", "error"); return; }
    state.busy = true; status("Saving review…");
    try {
      const { error } = await sb.rpc("rate_studio_plugin", {
        p_plugin: state.detail.id,
        p_stars: state.reviewStars,
        p_text: state.reviewText.slice(0, 1000),
      });
      if (error) throw error;
      status("Review saved.", "ok");
      await loadReviews(state.detail.id);
      await loadCloud();
    } catch (err) {
      status(String(err && err.message || err || "Could not save review."), "error");
    } finally {
      state.busy = false;
    }
  }

  function publishScript(node) {
    if (!node || (node.class !== "Script" && node.class !== "LocalScript")) return;
    refreshClient();
    if (!state.user) { toast("Sign in to publish a plugin."); return; }
    const meta = node.plugin || {};
    const code = String(node.code || "");
    const codeReady = node.mode === "code" && code.trim().length > 0;
    const category = CATEGORIES.includes(meta.category) ? meta.category : "Utility";
    const apiList = [
      "studio.addButton(label, fn)", "studio.removeButton(id)", "studio.notify(text)", "studio.dialog(title, text)",
      "studio.addPart(name, shape, x, y, z, sx, sy, sz, color)", "studio.setPart(name, prop, value)",
      "studio.getPart(name, prop)", "studio.deletePart(name)", "studio.renamePart(name, newName)",
      "studio.duplicatePart(name, dx, dy, dz)", "studio.rotatePart(name, x, y, z)", "studio.partCount()", "studio.partName(index)",
      "studio.selectedPart()", "studio.selectPart(name)", "studio.setSpawn(x, y, z)", "studio.getVar(name)",
      "studio.setVar(name, value)", "studio.storageGet(key)", "studio.storageSet(key, value)",
      "studio.addFolder(name, parent)", "studio.addObject(class, name, parent)", "studio.setParent(object, parent)", "studio.setPartParent(part, parent)", "studio.addLight(part, type, color, brightness, range, face, angle)",
      "studio.setLight(id, prop, value)", "studio.addPrompt(part, action, object, hold, distance, key)", "studio.setPrompt(id, prop, value)",
      "studio.addGui(class, name, parent)", "studio.setGui(name, prop, value)", "studio.getGui(name, prop)", "studio.deleteGui(name)",
      "studio.addScript(class, name, parent, code)", "studio.setScript(name, prop, value)", "studio.deleteScript(name)",
      "studio.onPlay(fn)", "studio.onStop(fn)", "studio.every(seconds, fn)", "studio.after(seconds, fn)",
      "studio.ui.window(title, width, height)", "studio.ui.label(parent, text)", "studio.ui.button(parent, text, fn)",
      "studio.ui.input(parent, placeholder, fn)", "studio.ui.checkbox(parent, text, checked, fn)",
      "studio.ui.slider(parent, min, max, value, fn)", "studio.ui.dropdown(parent, options, selected, fn)",
      "studio.ui.image(parent, src, width, height)", "studio.ui.set(id, prop, value)", "studio.ui.get(id)",
      "studio.ui.chooseImage(fn)",
    ];
    StudioUI.dialog({
      title: meta.id ? "Publish plugin update" : "Make plugin",
      body: '<div class="stPublishForm">'
        + '<label>Name<input id="stPubName" maxlength="60" value="' + esc(meta.name || node.name || "") + '"></label>'
        + '<label>Description<textarea id="stPubDesc" maxlength="600" rows="3">' + esc(meta.description || "") + "</textarea></label>"
        + '<div class="stPublishTwo"><label>Category<select id="stPubCat">' + CATEGORIES.map(c => '<option value="' + c + '"' + (c === category ? " selected" : "") + ">" + c + "</option>").join("") + "</select></label>"
        + '<label>Version<input id="stPubVer" maxlength="20" value="' + esc(meta.version || "1.0.0") + '"></label></div>'
        + '<div class="stPublishHint">' + (codeReady
          ? "Publishes the <b>Code</b> tab of <b>" + esc(node.name) + "</b> (" + code.length + " characters)."
          : "This script has no Code to publish. Switch the script to <b>Code</b>, write the plugin, then publish again.")
        + "</div>"
        + '<details class="stPluginApi"><summary>Plugin API used by published scripts</summary><div class="stPluginApiList">'
        + apiList.map(x => "<code>" + x + "</code>").join("") + "</div></details>"
        + '<div class="stPublishMsg" id="stPubMsg"></div>'
        + "</div>",
      buttons: [
        { label: "Cancel" },
        {
          label: meta.id ? "Update" : "Publish",
          primary: true,
          onClick: () => {
            const name = String(($("stPubName") || {}).value || "").trim();
            const description = String(($("stPubDesc") || {}).value || "").trim();
            const cat = String(($("stPubCat") || {}).value || "Utility");
            const version = String(($("stPubVer") || {}).value || "1.0.0").trim() || "1.0.0";
            const msg = $("stPubMsg");
            if (!codeReady) { if (msg) { msg.className = "stPublishMsg"; msg.textContent = "Switch this script to Code and add code first."; } return false; }
            if (name.length < 3) { if (msg) { msg.className = "stPublishMsg"; msg.textContent = "Name must be at least 3 characters."; } return false; }
            if (state.busy) return false;
            const sb = cloud();
            if (!sb) { if (msg) { msg.className = "stPublishMsg"; msg.textContent = "Supabase is not configured."; } return false; }
            state.busy = true;
            if (msg) { msg.className = "stPublishMsg ok"; msg.textContent = meta.id ? "Updating…" : "Publishing…"; }
            sb.rpc("publish_studio_plugin", {
              p_name: name,
              p_description: description,
              p_category: CATEGORIES.includes(cat) ? cat : "Utility",
              p_version: version,
              p_code: code,
              p_id: meta.id || null,
            }).then(async ({ data, error }) => {
              if (error) throw error;
              node.plugin = { id: data, name, description, category: cat, version };
              if (window.StudioEditor) {
                if (StudioEditor.pluginMarkDirty) StudioEditor.pluginMarkDirty();
                if (StudioEditor.save) StudioEditor.save(true);
              }
              StudioUI.close();
              toast("Published " + name + ".");
              await loadCloud();
              await loadPublished();
              setNav("published");
              state.detail = null;
              if (!state.panelOpen) open(); else render();
            }).catch(err => {
              if (msg) { msg.className = "stPublishMsg"; msg.textContent = String(err && err.message || err || "Could not publish plugin."); }
            }).finally(() => { state.busy = false; });
            return false;
          },
        },
      ],
    });
    setTimeout(() => { const input = $("stPubName"); if (input) { input.focus(); input.select(); } }, 30);
  }

  async function testScript(node) {
    if (!node || (node.class !== "Script" && node.class !== "LocalScript")) return;
    if (!editor()) { toast("Open a game to test a plugin."); return; }
    if (node.mode !== "code" || !String(node.code || "").trim()) { toast("Switch this script to Code and add plugin code first."); return; }
    const plugin = {
      id: "script-test:" + (node.id || node.name || Date.now()),
      name: node.name || "Plugin test",
      code: String(node.code),
      enabled: true,
    };
    const ok = await runPlugin(plugin, { force: true });
    if (ok) toast("Plugin loaded. Open the Plugins tab for its buttons.");
  }

  async function deletePublished(id) {
    const sb = cloud();
    if (!sb) return;
    const p = state.published.find(x => x.id === id);
    if (!p) return;
    if (window.StudioUI && StudioUI.dialog) {
      StudioUI.dialog({
        title: "Delete plugin",
        body: '<div class="rsAbout">Delete <b>' + esc(p.name) + "</b> and all its reviews? This cannot be undone.</div>",
        buttons: [
          { label: "Cancel" },
          { label: "Delete", danger: true, onClick: () => { deletePublishedConfirmed(id); } },
        ],
      });
    }
  }
  async function deletePublishedConfirmed(id) {
    const sb = cloud();
    if (!sb) return;
    try {
      const { error } = await sb.rpc("delete_studio_plugin", { p_id: id });
      if (error) throw error;
      status("Plugin deleted.", "ok");
      await loadPublished();
      await loadCloud();
    } catch (err) { status(String(err && err.message || err || "Could not delete plugin."), "error"); }
  }

  function removeInstalled(id) {
    const p = state.installed.find(x => x.id === id);
    if (!p) return;
    const remove = () => {
      unloadPlugin(id);
      state.installed = state.installed.filter(x => x.id !== id);
      writeLS(LS_INSTALLED, state.installed);
      refreshInstalled();
      render();
      toast("Removed " + p.name);
    };
    if (window.StudioUI && StudioUI.dialog) {
      StudioUI.dialog({
        title: "Remove plugin",
        body: '<div class="rsAbout">Remove <b>' + esc(p.name) + "</b> from this device?</div>",
        buttons: [{ label: "Cancel" }, { label: "Remove", danger: true, onClick: remove }],
      });
    } else remove();
  }

  /* ---------- events ---------- */
  function bind() {
    const closeBtn = $("stCommunityClose");
    if (closeBtn) closeBtn.addEventListener("click", close);
    const nav = $("stCommunityNav");
    if (nav) nav.addEventListener("click", e => {
      const b = e.target.closest("[data-ctab]");
      if (!b) return;
      state.detail = null;
      setNav(b.dataset.ctab);
      if (b.dataset.ctab === "published") loadPublished();
      render();
    });
    const tools = $("stPluginTools");
    if (tools) tools.addEventListener("click", e => {
      const b = e.target.closest("[data-plugin-button]");
      if (!b) return;
      const button = state.buttons.get(b.dataset.pluginButton);
      if (button) invoke(button.ctx, button.fn, button.label);
    });
    document.addEventListener("keydown", e => {
      if (e.key === "Escape" && state.panelOpen && (!window.StudioUI || !$("stDialog") || $("stDialog").hidden)) close();
    });
    const body = $("stCommunityBody");
    if (body) {
      body.addEventListener("input", e => {
        const t = e.target;
        if (!t) return;
        if (t.id === "stReviewText") { state.reviewText = t.value; state.reviewDirty = true; return; }
        if (t.id === "stCommunitySearch") { state.query = t.value; renderBrowseList(); }
      });
      body.addEventListener("change", e => {
        const t = e.target;
        if (!t) return;
        if (t.id === "stCommunitySort") { state.sort = t.value; renderBrowseList(); return; }
        if (t.id === "stCommunityCategory") { state.category = t.value; renderBrowseList(); return; }
        if (t.dataset && t.dataset.installedToggle) {
          const p = state.installed.find(x => x.id === t.dataset.installedToggle);
          if (!p) return;
          p.enabled = !!t.checked;
          writeLS(LS_INSTALLED, state.installed);
          if (!p.enabled) unloadPlugin(p.id);
          else if (editor()) runPlugin(p);
        }
      });
      body.addEventListener("click", e => {
        const t = e.target;
        const b = t.closest("[data-plugin-open], [data-plugin-install], [data-plugin-refresh], [data-detail-back], [data-detail-install], [data-review-submit], [data-star], [data-installed-toggle], [data-installed-run], [data-installed-remove], [data-published-delete], [data-category]");
        if (!b) return;
        if (b.dataset.category) { state.category = b.dataset.category; renderBrowse(); return; }
        if (b.dataset.star) { state.reviewStars = Number(b.dataset.star) || 0; state.reviewDirty = true; for (const s of document.querySelectorAll("#stReviewStars [data-star]")) s.classList.toggle("on", Number(s.dataset.star) <= state.reviewStars); return; }
        if (b.dataset.pluginOpen) { openDetail(b.dataset.pluginOpen); return; }
        if (b.dataset.pluginInstall) { installPlugin(b.dataset.pluginInstall); return; }
        if (b.dataset.detailInstall) { installPlugin(b.dataset.detailInstall); return; }
        if (b.hasAttribute("data-plugin-refresh")) { loadCloud(); return; }
        if (b.hasAttribute("data-detail-back")) { state.detail = null; renderBrowse(); return; }
        if (b.hasAttribute("data-review-submit")) { submitReview(); return; }
        if (b.dataset.installedRun) {
          const p = state.installed.find(x => x.id === b.dataset.installedRun);
          if (p) runInstalled(p);
          return;
        }
        if (b.dataset.installedRemove) { removeInstalled(b.dataset.installedRemove); return; }
        if (b.dataset.publishedDelete) { deletePublished(b.dataset.publishedDelete); return; }
      });
    }
  }

  /* ---------- lifecycle ---------- */
  function onSignedIn(user, name) {
    state.user = user || null;
    state.name = name || "";
    state.sb = window.StudioAuth ? StudioAuth.client() : null;
    refreshInstalled();
    if (state.panelOpen) {
      if (state.tab === "published") loadPublished(); else render();
    }
  }
  function onGameOpen(game) {
    state.gameOpen = true;
    refreshInstalled();
    unloadAll();
    const plugins = state.installed.filter(p => p.enabled !== false);
    (async () => {
      for (const p of plugins) await runPlugin(p);
    })();
  }
  function onGameClose() {
    state.gameOpen = false;
    unloadAll();
    close();
  }
  function onPlayStart() {
    for (const ctx of state.contexts.values()) {
      for (const fn of ctx.onPlay) invoke(ctx, fn);
    }
  }
  function onPlayStop() {
    for (const ctx of state.contexts.values()) {
      for (const fn of ctx.onStop) invoke(ctx, fn);
    }
  }

  function init() {
    seedBundled();
    refreshInstalled();
    bind();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  return {
    open, close, toggle,
    onSignedIn, onGameOpen, onGameClose, onPlayStart, onPlayStop,
    renderToolbar, publishScript, testScript,
    installed: () => state.installed.slice(),
    runPlugin, unloadPlugin,
  };
})();
window.StudioPlugins = StudioPlugins;
