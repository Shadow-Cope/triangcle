/* Triancle Studio docs: API index, block index, search and page interactions. */
(function () {
  "use strict";

  const GROUPS = {
    gamepasses: "Gamepasses",
    events: "Events",
    variables: "Variables & time",
    player: "Player",
    parts: "Parts",
    lights: "Lights",
    interface: "Interface",
    world: "World & effects",
  };

  const API = [
    { g: "gamepasses", n: "promptGamepass", a: "id", d: "Opens a purchase prompt for a gamepass in the current game. Copy its permanent ID from Create. Studio simulates purchases without spending Shapes. This opens asynchronously; use onGamepassPurchased for success.", c: 'game.onTouch("VIPPad", function()\n  game.promptGamepass("PASTE-PASS-ID")\nend)' },
    { g: "gamepasses", n: "ownsGamepass", a: "id", d: "Returns whether the current player owns this pass. Ownership loads before game scripts start and updates after purchases. Studio uses temporary test ownership that resets on Stop.", r: "boolean", c: 'if game.ownsGamepass("PASTE-PASS-ID") then\n  game.walkSpeed(24)\nend' },
    { g: "gamepasses", n: "onGamepassPurchased", a: "id, fn", d: "Runs after a successful purchase of this pass by the current player. Does not fire on cancellation or failure. Also fires after a simulated Studio purchase; the callback receives the pass ID.", c: 'game.onGamepassPurchased("PASTE-PASS-ID", function(id)\n  game.toast("Thanks for supporting the game!")\nend)' },
    /* Events */
    { g: "events", n: "onTouch", a: "part, fn", d: "Runs when the player enters the touch volume of a part. Fires once per entry. The callback receives the part name.", c: 'game.onTouch("Lava", function()\n  game.damage(100)\nend)' },
    { g: "events", n: "onClick", a: "uiName, fn", d: "Runs when a UI object is clicked. UI only: parts are not clickable through this event. The callback receives the object name.", c: 'game.onClick("StartButton", function()\n  game.text("Status", "Started")\nend)' },
    { g: "events", n: "onPrompt", a: "part, fn", d: "Runs when the ProximityPrompt attached to a part is triggered. The callback receives the part name.", c: 'game.onPrompt("Door", function()\n  game.toast("Door opened")\nend)' },
    { g: "events", n: "onKey", a: "key, fn", d: "Runs when a physical key goes down. Key names are lowercase: a–z, 0–9, enter, shift, arrowup, arrowdown, arrowleft, arrowright. \"space\" is accepted for the space bar.", c: 'game.onKey("e", function()\n  game.toast("E pressed")\nend)' },
    { g: "events", n: "onDeath", a: "fn", d: "Runs when the player dies. Health has already reached 0; respawn happens afterwards.", c: 'game.onDeath(function()\n  game.setVar("Deaths", (tonumber(game.getVar("Deaths")) or 0) + 1)\nend)' },
    { g: "events", n: "onRespawn", a: "fn", d: "Runs after the player has respawned at the current spawn point.", c: 'game.onRespawn(function()\n  game.text("Status", "Back in the game")\nend)' },
    { g: "events", n: "onVariable", a: "name, fn", d: "Runs every time the variable's stored value changes. This is a change event, not a condition. Compare inside the callback if you need a threshold.", c: 'game.onVariable("Score", function()\n  game.textVar("ScoreLabel", "Score")\nend)' },
    { g: "events", n: "onEvent", a: "kind, name, fn", d: "Low-level event registration. Kinds: touch, click, prompt, key, var, death, respawn. Use \"*\" as the name to match every value.", c: 'game.onEvent("touch", "Lava", function()\n  game.damage(25)\nend)' },
    { g: "events", n: "onStart", a: "fn", d: "Starts a thread immediately when the game starts. Equivalent to calling task.spawn with your function.", c: 'game.onStart(function()\n  print("Game started")\nend)' },
    { g: "events", n: "every", a: "seconds, fn", d: "Starts a repeating thread. The first call happens after the interval.", c: 'game.every(1, function()\n  local t = tonumber(game.getVar("Time")) or 0\n  game.setVar("Time", t + 1)\nend)' },
    { g: "events", n: "after", a: "seconds, fn", d: "Starts a thread once, after the given delay.", c: 'game.after(3, function()\n  game.toast("Three seconds passed")\nend)' },

    /* Variables and time */
    { g: "variables", n: "setVar", a: "name, value", d: "Writes a value into the shared variable table. Numbers and booleans are converted to strings.", r: "string", c: 'game.setVar("Score", 10)' },
    { g: "variables", n: "getVar", a: "name", d: "Reads a shared variable. A missing name returns an empty string.", r: "string", c: 'local score = tonumber(game.getVar("Score")) or 0' },
    { g: "variables", n: "changeVar", a: "name, amount", d: "Adds a number to the current variable value and stores the result. A non-numeric current value counts as 0.", r: "string", c: 'game.changeVar("Coins", 5)' },
    { g: "variables", n: "random", a: "min, max", d: "Returns a random decimal between min and max, inclusive of min.", r: "number", c: 'local roll = game.random(1, 10)' },
    { g: "variables", n: "time", a: "", d: "Returns seconds since the game started, including fractions.", r: "number", c: 'local now = game.time()' },

    /* Player */
    { g: "player", n: "teleport", a: "x, y, z", d: "Places the player at an absolute world position.", c: 'game.teleport(0, 20, 0)' },
    { g: "player", n: "damage", a: "amount", d: "Subtracts health. When health reaches 0 the player dies and the death event fires.", c: 'game.damage(25)' },
    { g: "player", n: "heal", a: "amount", d: "Adds health, capped at max health.", c: 'game.heal(50)' },
    { g: "player", n: "kill", a: "", d: "Sets health to 0 and starts the normal respawn timer.", c: 'game.kill()' },
    { g: "player", n: "respawn", a: "", d: "Returns the player to the current spawn point immediately and restores health.", c: 'game.respawn()' },
    { g: "player", n: "walkSpeed", a: "speed", d: "Sets walking speed. Clamped to 1–200.", c: 'game.walkSpeed(32)' },
    { g: "player", n: "jumpPower", a: "power", d: "Sets jump strength. Clamped to 0–500.", c: 'game.jumpPower(70)' },
    { g: "player", n: "gravity", a: "value", d: "Sets world gravity. Clamped to 0–1000. The default is 196.2.", c: 'game.gravity(100)' },
    { g: "player", n: "launch", a: "x, y, z", d: "Sets player velocity in studs per second. Replaces the current velocity.", c: 'game.launch(0, 60, 0)' },
    { g: "player", n: "freeze", a: "seconds", d: "Sets walking speed to 0 for a duration, then restores the speed that was active when freeze was called.", c: 'game.freeze(2)' },
    { g: "player", n: "invisible", a: "on", d: "Hides or shows the player's avatar geometry.", c: 'game.invisible(true)' },
    { g: "player", n: "fov", a: "degrees", d: "Sets camera field of view. Clamped to 20–140.", c: 'game.fov(90)' },
    { g: "player", n: "playerPos", a: "", d: "Returns the player position as a table {x, y, z}, indexed 1, 2, 3.", r: "{x, y, z}", c: 'local p = game.playerPos()\nprint(p[1], p[2], p[3])' },
    { g: "player", n: "isTouching", a: "part", d: "Returns true while the player's collision box overlaps the part.", r: "boolean", c: 'if game.isTouching("Lava") then game.damage(1) end' },
    { g: "player", n: "distanceToPlayer", a: "part", d: "Distance in studs from the part origin to the player. Returns 0 if the part does not exist.", r: "number", c: 'local d = game.distanceToPlayer("Button")' },

    /* Parts */
    { g: "parts", n: "partColor", a: "part, color", d: "Sets the colour of every face of a part. Accepts a hex colour.", c: 'game.partColor("Door", "#e5534b")' },
    { g: "parts", n: "partTransparency", a: "part, alpha", d: "Sets transparency from 0 (solid) to 1 (invisible).", c: 'game.partTransparency("Glass", 0.5)' },
    { g: "parts", n: "partVisible", a: "part, on", d: "Shows or hides the part without deleting it.", c: 'game.partVisible("Coin", false)' },
    { g: "parts", n: "partMaterial", a: "part, material", d: "Sets the material: Plastic, Smooth Plastic, Metal, Neon or Glass.", c: 'game.partMaterial("Sign", "Neon")' },
    { g: "parts", n: "partPos", a: "part", d: "Returns the part centre as a table {x, y, z}, or nil if the part does not exist.", r: "{x, y, z} or nil", c: 'local p = game.partPos("Platform")' },
    { g: "parts", n: "setPartPos", a: "part, x, y, z", d: "Moves the part to an absolute position. y is the centre height.", c: 'game.setPartPos("Platform", 0, 12, 0)' },
    { g: "parts", n: "movePart", a: "part, dx, dy, dz", d: "Moves the part by an offset and carries the player if they are standing on it.", c: 'game.movePart("Platform", 4, 0, 0)' },
    { g: "parts", n: "partSize", a: "part, x, y, z", d: "Resizes the part. Each axis is clamped to 0.05–512 studs. Collision is rebuilt.", c: 'game.partSize("Platform", 12, 1, 12)' },
    { g: "parts", n: "rotatePart", a: "part, x, y, z", d: "Rotates the part by the given X, Y and Z degrees, relative to its current orientation.", c: 'game.rotatePart("Fan", 0, 45, 0)' },
    { g: "parts", n: "tweenPart", a: "part, x, y, z, seconds", d: "Eases the part to an absolute position over the duration. Cancels falling physics for that part.", c: 'game.tweenPart("Door", 0, 12, 0, 1.5)' },
    { g: "parts", n: "spawnPart", a: "shape, x, y, z, sx, sy, sz, color", d: "Creates a part at runtime and returns its generated name. Shapes: 0 Ball, 1 Block, 2 Cylinder, 3 Wedge, 4 Corner wedge.", r: "string", c: 'local rock = game.spawnPart(1, 0, 20, 0, 3, 3, 3, "#888888")' },
    { g: "parts", n: "clonePart", a: "part, dx, dy, dz", d: "Copies an existing part at an offset and returns the new name.", r: "string", c: 'local copy = game.clonePart("Coin", 4, 0, 0)' },
    { g: "parts", n: "destroyPart", a: "part", d: "Removes the part, its collision and its lights.", c: 'game.destroyPart("Debris")' },
    { g: "parts", n: "partGlow", a: "part, on", d: "Turns an orange emissive glow on or off for the part's materials.", c: 'game.partGlow("Lamp", true)' },
    { g: "parts", n: "pushPart", a: "part, x, y, z, seconds", d: "Moves the part by x, y, z over the duration. This is a visual push, not a physics impulse.", c: 'game.pushPart("Crate", 0, 8, 0, 0.8)' },
    { g: "parts", n: "partExists", a: "part", d: "Returns true if a part with that name exists at runtime.", r: "boolean", c: 'if game.partExists("Boss") then game.damage(10) end' },
    { g: "parts", n: "partCount", a: "", d: "Returns the number of runtime parts.", r: "number", c: 'local total = game.partCount()' },
    { g: "parts", n: "partName", a: "index", d: "Returns the name of a runtime part by 1-based index. Use it with partCount to inspect the scene.", r: "string", c: 'for i = 1, game.partCount() do\n  print(i, game.partName(i))\nend' },
    { g: "parts", n: "partNames", a: "separator", d: "Returns every runtime part name joined by a separator.", r: "string", c: 'print(game.partNames(", "))' },

    /* Lights */
    { g: "lights", n: "addLight", a: "part, type, color, brightness, range, face, angle", d: "Adds a light to a part. Type: PointLight, SpotLight or SurfaceLight. Face: Front, Back, Left, Right, Top, Bottom. Angle is used by SpotLight (5–175). Returns the light id.", r: "string", c: 'game.addLight("Lamp", "SpotLight", "#ffcc66", 4, 30, "Top", 110)' },
    { g: "lights", n: "setLight", a: "part, property, value", d: "Changes every stored light on the part. Properties: Brightness, Range, Color, Enabled, Shadows, Angle, Face.", c: 'game.setLight("Lamp", "Enabled", false)\ngame.setLight("Lamp", "Brightness", 6)' },
    { g: "lights", n: "removeLight", a: "part", d: "Removes every stored light from the part and deletes it from the map data.", c: 'game.removeLight("Lamp")' },

    /* Interface */
    { g: "interface", n: "text", a: "target, text", d: "Sets the Text property of a TextLabel or TextButton.", c: 'game.text("Status", "Round started")' },
    { g: "interface", n: "textVar", a: "target, variable", d: "Sets the Text property to the current value of a shared variable.", c: 'game.textVar("ScoreLabel", "Score")' },
    { g: "interface", n: "guiProp", a: "target, property, value", d: "Sets any UI property by name. Image accepts a copied Create image ID or URL. Position, Size, CanvasSize and CanvasPosition accept UDim2 text such as \"0.5, 0, 0.5, 0\".", c: 'game.guiProp("Logo", "Image", "PASTE-IMAGE-ID")\ngame.guiProp("Panel", "Size", "0, 420, 0, 180")' },
    { g: "interface", n: "guiVisible", a: "target, on", d: "Sets the Visible property of a UI object.", c: 'game.guiVisible("Menu", false)' },
    { g: "interface", n: "guiColor", a: "target, color", d: "Sets BackgroundColor3.", c: 'game.guiColor("Button", "#2ea84f")' },
    { g: "interface", n: "guiTextColor", a: "target, color", d: "Sets TextColor3.", c: 'game.guiTextColor("Label", "#ffd23f")' },
    { g: "interface", n: "guiSize", a: "target, scaleX, scaleY", d: "Sets Size from two scale fractions of the parent. 0.5, 0.25 is half width and a quarter height. This is not pixels.", c: 'game.guiSize("Panel", 0.5, 0.25)' },
    { g: "interface", n: "guiPos", a: "target, scaleX, scaleY", d: "Sets Position from two scale fractions of the parent. 0.5, 0.5 is the centre. AnchorPoint still applies.", c: 'game.guiPos("Panel", 0.5, 0.5)' },
    { g: "interface", n: "tweenGui", a: "target, scaleX, scaleY, seconds", d: "Eases the UI object's Position to the given scale fractions.", c: 'game.tweenGui("Toast", 0.5, 0.15, 0.6)' },
    { g: "interface", n: "scroll", a: "target, x, y", d: "Sets the scroll offset of a ScrollingFrame in pixels.", c: 'game.scroll("ShopList", 0, 160)' },
    { g: "interface", n: "toast", a: "text", d: "Shows a short centred message over the game for a moment.", c: 'game.toast("Checkpoint reached")' },

    /* World & effects */
    { g: "world", n: "explodeAt", a: "x, y, z, radius, force", d: "Creates an explosion, shakes the camera, damages the player inside the radius and pushes them away.", c: 'game.explodeAt(0, 2, 0, 14, 40)' },
    { g: "world", n: "explodePart", a: "part, radius, force", d: "Explosion centred on a part.", c: 'game.explodePart("Barrel", 16, 45)' },
    { g: "world", n: "damageNear", a: "x, y, z, radius, amount", d: "Damages the player if their position is inside the radius.", c: 'game.damageNear(0, 1, 0, 12, 20)' },
    { g: "world", n: "particleBurst", a: "x, y, z, color, count, speed, size, life, gravity", d: "Spawns a short particle burst. Count is clamped to 1–400.", c: 'game.particleBurst(0, 4, 0, "#ff9a3c", 30, 12, 0.3, 1.2, 8)' },
    { g: "world", n: "fallingPart", a: "x, y, z, size, color, vx, vy, vz, damage", d: "Spawns a cube that falls, rotates and explodes on impact. Returns its generated part name.", r: "string", c: 'game.fallingPart(0, 40, 0, 3, "#888888", 0, 0, 0, 20)' },
    { g: "world", n: "beam", a: "x1, y1, z1, x2, y2, z2, color, seconds", d: "Draws a glowing line between two points and fades it out.", c: 'game.beam(0, 20, 0, 0, 0, 0, "#dff2ff", 0.4)' },
    { g: "world", n: "water", a: "x, y, z, sx, sy, sz", d: "Creates a translucent blue water part with collisions off. Returns its generated name.", r: "string", c: 'local flood = game.water(0, 1, 0, 60, 1, 60)' },
    { g: "world", n: "lava", a: "x, y, z, sx, sy, sz", d: "Creates a glowing orange lava part with collisions off. Returns its generated name.", r: "string", c: 'local lava = game.lava(0, 1, 0, 40, 1, 40)' },
    { g: "world", n: "shake", a: "strength, seconds", d: "Shakes the camera.", c: 'game.shake(12, 0.8)' },
    { g: "world", n: "flash", a: "color, seconds", d: "Fades a full-screen colour flash over the camera.", c: 'game.flash("#ffffff", 0.25)' },
    { g: "world", n: "fog", a: "color, near, far", d: "Replaces the scene fog. Near and far are distances in studs.", c: 'game.fog("#7f8b96", 40, 260)' },
    { g: "world", n: "sky", a: "color", d: "Replaces the scene background colour.", c: 'game.sky("#8fb8f0")' },
  ];

  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const span = (cls, text) => '<span class="tok-' + cls + '">' + esc(text) + "</span>";

  /* ---------- Lua highlighting ---------- */
  const KEYWORDS = new Set(["and", "break", "do", "else", "elseif", "end", "for", "function", "goto", "if", "in", "local", "repeat", "return", "then", "until", "while"]);
  const BUILTINS = new Set(["assert", "error", "ipairs", "next", "pairs", "pcall", "print", "require", "select", "tonumber", "tostring", "type", "unpack", "xpcall", "coroutine", "math", "string", "table", "os"]);

  function luaHtml(src) {
    let out = "", i = 0;
    while (i < src.length) {
      const c = src[i];
      if (c === "-" && src[i + 1] === "-") {
        let j = src.indexOf("\n", i);
        if (j < 0) j = src.length;
        out += span("com", src.slice(i, j));
        i = j;
        continue;
      }
      if (c === '"' || c === "'") {
        let j = i + 1;
        while (j < src.length) {
          if (src[j] === "\\") { j += 2; continue; }
          if (src[j] === c) { j++; break; }
          j++;
        }
        out += span("str", src.slice(i, j));
        i = j;
        continue;
      }
      if (c >= "0" && c <= "9") {
        const m = src.slice(i).match(/^\d+(?:\.\d+)?/);
        out += span("num", m[0]);
        i += m[0].length;
        continue;
      }
      if (/[A-Za-z_]/.test(c)) {
        const m = src.slice(i).match(/^[A-Za-z_]\w*/);
        const w = m[0];
        let cls = "";
        if (w === "true" || w === "false" || w === "nil") cls = "bool";
        else if (KEYWORDS.has(w)) cls = "kw2";
        else if (BUILTINS.has(w)) cls = "fn";
        else if (w === "game" || w === "task") cls = "global";
        if (cls) out += span(cls, w);
        else out += esc(w);
        i += w.length;
        continue;
      }
      out += esc(c);
      i++;
    }
    return out;
  }

  function highlightAll(root) {
    for (const el of (root || document).querySelectorAll("code.lua")) {
      if (el.dataset.hl) continue;
      el.dataset.hl = "1";
      el.innerHTML = luaHtml(el.textContent);
    }
  }

  /* ---------- code block chrome ---------- */
  function enhanceCode(root) {
    for (const box of (root || document).querySelectorAll(".dcCode")) {
      if (box.dataset.ready) continue;
      box.dataset.ready = "1";
      const label = box.dataset.label || "Code";
      const bar = document.createElement("div");
      bar.className = "dcCodeBar";
      bar.innerHTML = "<span>" + esc(label) + '</span><button type="button" data-copy>Copy</button>';
      box.insertBefore(bar, box.firstChild);
    }
    highlightAll(root);
  }

  document.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-copy]");
    if (!btn) return;
    const box = btn.closest(".dcCode") || btn.closest(".dcApiCode");
    const code = box && box.querySelector("code");
    if (!code) return;
    const text = code.textContent;
    const done = () => {
      const old = btn.textContent;
      btn.textContent = "Copied";
      setTimeout(() => { btn.textContent = old; }, 1200);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, () => {});
    } else {
      const ta = document.createElement("textarea");
      ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); done(); } catch (_) {}
      ta.remove();
    }
  });

  /* ---------- API reference ---------- */
  let apiGroup = "all";
  let apiQuery = "";

  function apiCard(item) {
    const sig = "game." + item.n + "(" + item.a + ")";
    const example = item.c ? '<div class="dcApiCode"><pre><code class="lua">' + esc(item.c) + "</code></pre></div>" : "";
    const ret = item.r ? '<span class="dcTag ret">returns ' + esc(item.r) + "</span>" : "";
    return '<article class="dcApi" id="api-' + item.n + '" data-name="' + item.n.toLowerCase() + '">'
      + '<div class="dcApiHead"><div class="dcApiSig">' + esc(sig) + "</div>"
      + '<button type="button" class="dcChip" data-copy-sig="' + esc(sig) + '">Copy</button></div>'
      + '<p class="dcApiDesc">' + item.d + "</p>"
      + '<div class="dcApiMeta"><span class="dcTag">' + GROUPS[item.g] + "</span>" + ret + "</div>"
      + example + "</article>";
  }

  function renderApi() {
    const list = $("dcApiList");
    if (!list) return;
    const q = apiQuery.trim().toLowerCase();
    const groups = Object.keys(GROUPS);
    let html = "", shown = 0;
    for (const g of groups) {
      if (apiGroup !== "all" && apiGroup !== g) continue;
      const items = API.filter((x) => x.g === g && (!q || (x.n + " " + x.d + " " + x.a + " " + GROUPS[g]).toLowerCase().includes(q)));
      if (!items.length) continue;
      html += '<div class="dcApiGroup" data-group="' + g + '">' + GROUPS[g] + " · " + items.length + "</div>";
      html += items.map(apiCard).join("");
      shown += items.length;
    }
    list.innerHTML = html || '<p class="dcMuted">No function matches that filter.</p>';
    $("dcApiCount").textContent = shown + " of " + API.length + " functions";
    highlightAll(list);
    enhanceCode(list);
  }

  function buildApiChips() {
    const box = $("dcApiChips");
    if (!box) return;
    box.innerHTML = '<button type="button" class="dcChip on" data-ag="all">All</button>'
      + Object.keys(GROUPS).map((g) => '<button type="button" class="dcChip" data-ag="' + g + '">' + GROUPS[g] + "</button>").join("");
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-ag]");
      if (!b) return;
      apiGroup = b.dataset.ag;
      for (const c of box.querySelectorAll("[data-ag]")) c.classList.toggle("on", c === b);
      renderApi();
    });
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-copy-sig]");
    if (!b) return;
    const text = b.dataset.copySig;
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text);
    const old = b.textContent;
    b.textContent = "Copied";
    setTimeout(() => { b.textContent = old; }, 1200);
  });

  /* ---------- block index ---------- */
  const DATA = window.STUDIO_DOCS_DATA || { cats: {}, blocks: [] };
  let blockCat = "all";
  let blockQuery = "";

  function renderBlocks() {
    const body = $("dcBlockBody");
    if (!body) return;
    const q = blockQuery.trim().toLowerCase();
    const rows = DATA.blocks.filter((b) => (blockCat === "all" || b.cat === blockCat)
      && (!q || (b.label + " " + b.key + " " + b.cat).toLowerCase().includes(q)));
    body.innerHTML = rows.length
      ? rows.map((b) => {
          const label = esc(b.label).replace(/\{([^}]+)\}/g, '<span class="ph">{$1}</span>');
          return "<tr><td><span class=\"dcBlockLabel\">" + label + "</span>"
            + '<span class="dcBlockKey">' + esc(b.key) + "</span>"
            + (b.hat ? '<span class="dcHat">event</span>' : "") + "</td>"
            + '<td><span class="dcCat dcCat-' + b.cat + '">' + esc((DATA.cats[b.cat] || {}).name || b.cat) + "</span></td></tr>";
        }).join("")
      : '<tr><td colspan="2" class="dcBlockEmpty">No block matches that filter.</td></tr>';
    $("dcBlockCount").textContent = rows.length + " of " + DATA.blocks.length + " blocks";
  }

  function buildBlockChips() {
    const box = $("dcBlockChips");
    if (!box) return;
    const cats = Object.keys(DATA.cats);
    box.innerHTML = '<button type="button" class="dcChip on" data-bc="all">All</button>'
      + cats.map((c) => '<button type="button" class="dcChip" data-bc="' + c + '">' + esc(DATA.cats[c].name) + "</button>").join("");
    box.addEventListener("click", (e) => {
      const b = e.target.closest("[data-bc]");
      if (!b) return;
      blockCat = b.dataset.bc;
      for (const c of box.querySelectorAll("[data-bc]")) c.classList.toggle("on", c === b);
      renderBlocks();
    });
  }

  /* ---------- global search ---------- */
  const sections = [];
  const searchInput = $("dcSearch");
  const results = $("dcResults");
  let searchItems = [];
  let searchIndex = -1;

  function buildSearchIndex() {
    for (const s of document.querySelectorAll("main section[id]")) {
      const h = s.querySelector("h1, h2, h3");
      if (!h) continue;
      sections.push({ type: "Section", title: h.textContent.trim(), sub: "Documentation", id: s.id });
    }
    for (const f of API) {
      sections.push({ type: "API", title: "game." + f.n + "(" + f.a + ")", sub: GROUPS[f.g] + " · " + f.n, id: "api-" + f.n, api: f });
    }
    for (const b of DATA.blocks) {
      sections.push({ type: "Block", title: b.label, sub: (DATA.cats[b.cat] || {}).name || b.cat, block: b });
    }
  }

  function closeResults() {
    if (!results) return;
    results.hidden = true;
    searchItems = [];
    searchIndex = -1;
  }

  function openResult(item) {
    if (!item) return;
    closeResults();
    if (searchInput) searchInput.blur();
    if (item.api) {
      apiGroup = "all";
      apiQuery = "";
      if ($("dcApiSearch")) $("dcApiSearch").value = "";
      const chips = $("dcApiChips");
      if (chips) for (const c of chips.querySelectorAll("[data-ag]")) c.classList.toggle("on", c.dataset.ag === "all");
      renderApi();
      location.hash = "api-" + item.api.n;
      const card = $("api-" + item.api.n);
      if (card) {
        card.scrollIntoView({ behavior: "smooth", block: "center" });
        card.classList.add("flash");
        setTimeout(() => card.classList.remove("flash"), 1600);
      }
      return;
    }
    if (item.block) {
      blockCat = "all";
      blockQuery = item.block.key;
      if ($("dcBlockSearch")) $("dcBlockSearch").value = item.block.key;
      const chips = $("dcBlockChips");
      if (chips) for (const c of chips.querySelectorAll("[data-bc]")) c.classList.toggle("on", c.dataset.bc === "all");
      renderBlocks();
      document.getElementById("blocks").scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }
    if (item.id) {
      location.hash = item.id;
      const el = document.getElementById(item.id);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }

  function runSearch(value) {
    const q = String(value || "").trim().toLowerCase();
    if (!q) { closeResults(); return; }
    const scored = [];
    for (const item of sections) {
      const hay = (item.title + " " + item.sub + (item.api ? " " + item.api.d : "")).toLowerCase();
      const idx = hay.indexOf(q);
      if (idx < 0) continue;
      const start = item.title.toLowerCase().startsWith(q) ? 0 : item.title.toLowerCase().includes(q) ? 1 : 2;
      scored.push({ item, start, idx });
    }
    scored.sort((a, b) => a.start - b.start || a.idx - b.idx);
    searchItems = scored.slice(0, 14).map((x) => x.item);
    searchIndex = searchItems.length ? 0 : -1;
    if (!searchItems.length) {
      results.innerHTML = '<div class="dcResultsEmpty">No results for “' + esc(value) + '”.</div>';
      results.hidden = false;
      return;
    }
    results.innerHTML = searchItems.map((item, i) =>
      '<button type="button" class="dcResult' + (i === 0 ? " on" : "") + '" data-i="' + i + '">'
      + '<span class="rType">' + item.type + "</span>"
      + '<span class="rMain">' + esc(item.title) + "<small>" + esc(item.sub) + "</small></span>"
      + '<span class="rGo">↵</span></button>').join("");
    results.hidden = false;
  }

  function moveSearch(delta) {
    if (!searchItems.length) return;
    searchIndex = (searchIndex + delta + searchItems.length) % searchItems.length;
    for (const el of results.querySelectorAll(".dcResult")) {
      el.classList.toggle("on", Number(el.dataset.i) === searchIndex);
    }
    const active = results.querySelector(".dcResult.on");
    if (active) active.scrollIntoView({ block: "nearest" });
  }

  if (searchInput) {
    searchInput.addEventListener("input", () => runSearch(searchInput.value));
    searchInput.addEventListener("focus", () => { if (searchInput.value.trim()) runSearch(searchInput.value); });
    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); moveSearch(1); }
      else if (e.key === "ArrowUp") { e.preventDefault(); moveSearch(-1); }
      else if (e.key === "Enter") { e.preventDefault(); if (searchItems[searchIndex]) openResult(searchItems[searchIndex]); }
      else if (e.key === "Escape") { searchInput.value = ""; closeResults(); searchInput.blur(); }
    });
  }
  if (results) {
    results.addEventListener("mousedown", (e) => {
      const b = e.target.closest("[data-i]");
      if (!b) return;
      e.preventDefault();
      openResult(searchItems[Number(b.dataset.i)]);
    });
  }
  document.addEventListener("keydown", (e) => {
    if (e.key === "/" && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName)) {
      e.preventDefault();
      if (searchInput) searchInput.focus();
    }
    if (e.key === "Escape") closeResults();
  });
  document.addEventListener("pointerdown", (e) => {
    if (results && !results.hidden && !e.target.closest(".dcSearchBox")) closeResults();
  });

  /* ---------- sidebar + scrollspy ---------- */
  const side = $("dcSide");
  const sideToggle = $("dcSideToggle");
  if (sideToggle && side) {
    sideToggle.addEventListener("click", () => side.classList.toggle("open"));
    side.addEventListener("click", (e) => { if (e.target.closest("a")) side.classList.remove("open"); });
  }

  function setupSpy() {
    const links = Array.from(document.querySelectorAll("#dcToc a[href^='#']"));
    const map = new Map();
    for (const link of links) {
      const id = link.getAttribute("href").slice(1);
      const el = document.getElementById(id);
      if (el) map.set(el, link);
    }
    if (!("IntersectionObserver" in window)) return;
    const obs = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const link = map.get(entry.target);
        if (!link) continue;
        for (const l of links) l.classList.toggle("on", l === link);
      }
    }, { rootMargin: "-20% 0px -70% 0px", threshold: 0 });
    for (const el of map.keys()) obs.observe(el);
  }

  /* ---------- init ---------- */
  buildApiChips();
  renderApi();
  buildBlockChips();
  renderBlocks();
  enhanceCode(document);
  buildSearchIndex();
  setupSpy();

  const apiSearch = $("dcApiSearch");
  if (apiSearch) apiSearch.addEventListener("input", () => { apiQuery = apiSearch.value; renderApi(); });
  const blockSearch = $("dcBlockSearch");
  if (blockSearch) blockSearch.addEventListener("input", () => { blockQuery = blockSearch.value; renderBlocks(); });

  if (location.hash && location.hash.indexOf("#api-") === 0) {
    const card = document.getElementById(location.hash.slice(1));
    if (card) setTimeout(() => { card.scrollIntoView({ block: "center" }); card.classList.add("flash"); }, 80);
  } else if (location.hash) {
    const target = document.getElementById(location.hash.slice(1));
    if (target) setTimeout(() => target.scrollIntoView({ block: "start" }), 120);
  }
})();
