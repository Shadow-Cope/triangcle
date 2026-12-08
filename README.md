# Triancle

Roblox-style 3D game site. Plain HTML/CSS/JavaScript + Three.js, a Rust/WebAssembly game core, and
Supabase for accounts, saving and multiplayer. The frontend has no bundling step - the repo root is the site.

## Layout

```
index.html            page markup + the <script> list (load order lives here)
studio.html           Triancle Studio home + editor (own small page, plain scripts)
studio-docs.html      Studio documentation, API reference and block index
css/                  base, popups, theme, menu, chat, social, shop, studio, docs
js/
  data/               generated data (player model, Sharknado map)
  core/               config, renderer, network, input, camera, main loop, start-up (main.js)
  game/               world, character, names/tags, physics, reset, animation, build tools
  studio/             Studio saved games, editor viewport (baseplate + fly camera), home screen
  ui/                 colours, account/login, home + games, custom games (.rbxl), owner games, tabs,
                      avatar preview, menu, chat window, faces, players page
  social/             profiles, friends, badges, owner page
  items/              UGC upload, wallet, item models, inventory, shop, item page, selling
assets/               logo, game images, face/badge images, stud textures, crosshair
rust/
  triancle-core/      browser game logic compiled to WebAssembly
  triancle-server/    static files + authoritative Luau game simulation
server.js             legacy Node server fallback
render.yaml           Render blueprint (static site by default)
```

## How the JS files fit together

They are plain scripts, not ES modules: all files share one global scope, exactly like the old single
`<script>`. That keeps every Supabase / Three.js call working as before.

- **Order matters.** Files load in the order listed in `index.html`. A file may use things from earlier
  files immediately, and from later files only inside functions that run later (clicks, timers, etc.).
- **Anything that starts async work at load goes in `js/core/main.js`** (login check, game list, graphics
  level, first frame). It loads last so every other file already exists.
- New file? Create it under `js/...` and add a `<script src>` line to `index.html` in the right place.

## Pages and links

Every page has its own URL hash: `#/home`, `#/games`, `#/shop`, `#/avatar`, `#/friends`, `#/players`,
`#/settings`, `#/transactions`, `#/ugc`, `#/owner`, plus `#/profile/<id>`, `#/item/<id>` and
`#/game/<id>`. Clicking a tab updates the link and pushes a history entry, so a refresh keeps you on the
same page and Back / Forward work. The routing lives in the tabs section of `js/game.bundle.js`
(`showTab` calls `routeSet`; `routeStart` applies the link after login).

## Config

`js/core/config.js` holds `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `ROOM`, physics numbers, etc. The anon key is
public by design; keep access rules in Supabase RLS. The SQL setup files (`supabase*.sql`) are separate from
this folder - keep them in the repo as before.

## Run locally

Install Rust, then start the supported static-file and WebSocket server:

```
npm start               # release build, http://localhost:3000
# or, while developing:
npm run dev
```

`PORT` and `HOST` are supported. `TRIANCLE_ROOT` can point at the site directory when the binary is
started from somewhere other than the repository root. `npm run start:node` keeps the old Node server
available as a temporary fallback; it is no longer the default.

## Deploy

Deploy the Rust web service in `render.yaml` for published games and Studio playtests.
Keep the Supabase URL and public anon key configured. Set `SUPABASE_SERVICE_ROLE_KEY`
as a private server environment variable; it must never go in frontend config or Git.
In Render, select the Rust **Web Service**, open **Environment**, and add that
variable with your Supabase project's secret key (`sb_secret_...`) or legacy
`service_role` key. Choose **Save, rebuild, and deploy**. An unset or blank value
causes the "private Supabase service key" message when joining a published game.
The public publishable/anon key cannot replace it. The static frontend needs
only its public key. See [Render environment variables](https://render.com/docs/configure-environment-variables)
and [Supabase API keys](https://supabase.com/docs/guides/getting-started/api-keys).
Run `supabase_server_runtime.sql` after the drafts and Team Create migrations.

The migration moves published executable Script sources into a private schema and
replaces player map downloads with sanitized maps. LocalScript source remains in
player downloads. Existing maps are migrated and republishing updates the private
source transactionally. Creators retain their private Studio drafts and can fetch
published originals using `studio_runtime_source(p_game)`.

`Script` (Code and Blocks) runs once per room in the native Rust/Luau sandbox.
`LocalScript` runs on each client. Solo Studio previews use an authenticated private
server room; team previews use the existing invitation-protected shared room.
Published joins load the private source on the server and ignore client map/code.
Static hosting can serve the site frontend with `TEAM_SERVER_URL` pointing to the
Rust service. The legacy Node server does not execute server scripts.

The frontend currently connects to `wss://triangcle-server.onrender.com` through
`TEAM_SERVER_URL` in `js/core/config.js`. This handles solo previews, Team Test and
published game rooms. For a local simulation, set it to `ws://localhost:3000`.

If the existing Render deployment is a **Static Site**, pushing `render.yaml`
does not start a simulation server there. Create a separate **Web Service** from
this repository with runtime **Rust**, leaving Root Directory empty:

- Build Command: `cargo build --release --manifest-path rust/triancle-server/Cargo.toml`
- Start Command: `./rust/triancle-server/target/release/triancle-server`
- Health Check Path: `/healthz`

After deploying, visit the new service's `/game-runtime` endpoint. It must return
`{"available":true,"protocol":1}`. In `js/core/config.js`, set `TEAM_SERVER_URL` to
that service's public WebSocket URL, for example `wss://YOUR-SERVICE.onrender.com`,
then redeploy the frontend. A 404 from `/game-runtime` means that address is not
serving this simulation backend. Published games also need the private service
key and SQL migration described above; Studio preview admission does not need
that service key. Render setup reference: https://render.com/docs/web-services

Native movement uses numbered fixed-tick inputs, server acknowledgements, and
client prediction with replay of inputs the server has not processed yet. Late
snapshots do not reset a live jump or drag the player back to an old position.
Collision, movement speed, health, freezes and teleports remain server controlled;
the client never supplies authoritative positions or simulation durations.
Deploy both the Rust service and frontend for this protocol. Older clients retain
the previous movement protocol during a rolling deployment. Regression coverage:
`node tests/playtest-movement.cjs` uses real Studio iframes and the Rust server with
160–320 ms simulated round-trip latency and jitter, with and without Script objects.

## Scene joints and selection

Studio's hierarchy includes **ServerScriptService** and **Lighting**. Insert Script
objects and folders into ServerScriptService; existing Workspace scripts continue
to work. The server runs those Scripts and omits the service contents from player
snapshots. LocalScripts placed there do not run on clients.

Select Lighting to edit ClockTime, Brightness, Ambient, OutdoorAmbient, shadows,
exposure, sky and fog. Controls preview immediately, save with the map, support
undo/redo and merge by property in Team Create. The sun and sky respond to time of
day. Colors use hex strings in the scripting API:

```lua
local Lighting = game:GetService("Lighting")
Lighting.ClockTime = 18
Lighting.Ambient = "#504860"
Lighting.Brightness = 2
```

Server changes replicate. LocalScript changes affect that player's view. Blocks
include **set Lighting [property] to [value]**; `game.setLighting(property,value)`
provides the same operation in Code. This is a Three.js implementation of the
common controls, rather than Roblox's full rendering pipeline.

Run **`supabase_studio_services.sql`** once after `supabase_server_runtime.sql`
before publishing projects with ServerScriptService. It removes the complete
service subtree from public map downloads while preserving creator/server
originals. The publish flow verifies that protection before uploading such a map.
Re-running the migration preserves private originals. Redeploy both the frontend
and Rust service for these additions. `npm run test:services:browser` checks the
editor controls; the server runtime/browser and database suites check replication
and privacy.

`npm run test:presentation:browser` checks solo playtests with and without scripts
against an isolated simulation server. It compares materials before/after joining,
checks editor/playtest lighting, verifies walk/jump/fall and first-person rendering,
and checks short jump inputs, late avatar colors and independent textured clones.

If the SQL editor reports that `runtime_secure_publish` does not exist, run the
complete **`supabase_server_runtime.sql`** first, then the complete
**`supabase_studio_services.sql`**. The services migration checks this dependency
before changing data and repairs a missing publishing trigger when the base
runtime functions and private source table already exist.

Studio's Insert Object menu includes **WeldConstraint**, **Weld** and **Motor6D**.
They are ordinary saved Explorer instances and can be parented, renamed, copied,
duplicated, reparented and deleted. Properties provides Part0/Part1 pickers,
Enabled/Active, and position/rotation controls for C0, C1 and Motor6D.Transform.
Connections use permanent part IDs. Group copies remap connections to copied
parts; deleting a referenced part clears its connection.

A WeldConstraint captures the parts' relative pose. Weld and Motor6D use
`Part0.CFrame * C0 * Transform * inverse(C1)` (Transform applies to Motor6D).
Keep one root anchored for a fixed assembly, or unanchor all members to let the
assembly fall. Two independently anchored endpoints remain fixed. The native
server moves and collides connected parts as one assembly and replicates the
result. Disabling/deleting a joint releases the connection. Studio previews
connections while editing, and they survive saves and team synchronization.

```lua
local base = workspace:WaitForChild("Base")
local door = workspace:WaitForChild("Door")
door.Anchored = false
local motor = Instance.new("Motor6D", base)
motor.Name = "DoorMotor"
motor.Part0 = base
motor.Part1 = door
motor.C0 = CFrame.new(0, 0, 3)
motor.C1 = CFrame.new(0, 0, -2)
game.every(.05, function()
  motor.Transform = CFrame.Angles(0, math.sin(game.time()) * .7, 0)
end)
```

`workspace` / `game.world()` exposes the saved scene. `Instance.new(class,parent)`
supports Part, Folder, Model, WeldConstraint, Weld and Motor6D, including character
parents. It defaults to Workspace when no parent is supplied. Find/child methods,
Parent, Name, Destroy and joint properties work on these instances. Server
changes are authoritative; LocalScript changes remain local.

The [gravity gun example](examples/gravity-gun/README.md) includes ready-to-paste
server and client scripts. `game.onPointerDown(fn)` and `game.pointerRay()` read
viewport clicks and aiming in LocalScripts. `part.Id` and `game.getObject(id)`
provide stable scene references; server scripts can query connected parts with
`game.getAssemblyParts(part)` and collision boxes with
`game.raycast(origin,direction,distance,ignore,clearance)`.

In the Explorer, **Ctrl/Cmd-click** toggles any object type, **Shift-click** selects
a visible range, and **Ctrl/Cmd+A** selects visible objects. Mixed selections work
with copy/cut/paste, duplication, deletion and drag-and-drop. Selected 3D parts
share the transform gizmo. Right-clicking an already-selected row retains the
selection.

## Server scripting and character rigs

The existing avatar meshes, proportions, clothing and walk animation are retained.
Characters expose a Model, Humanoid, HumanoidRootPart, six body parts, and RootJoint,
Neck, LeftShoulder, RightShoulder, LeftHip and RightHip Motor6Ds. Code can access
`game.character(userId)`, `FindFirstChild`, `GetChildren`, `GetDescendants`, `IsA`,
`Parent`, `Part0`, `Part1`, `C0`, `C1`, `Transform`, `Enabled`, part colour/size and
Humanoid health/speed. Spaced limb/joint aliases are accepted. CFrame angles are
radians; `game.jointTransform` and its Blocks equivalent use degrees.

```lua
-- Script: runs on Triancle's server for each spawned character.
game.onCharacterAdded(function(character, userId)
  local shoulder = character:FindFirstChild("Right Shoulder", true)
  shoulder.Transform = CFrame.Angles(0, 0, math.rad(30))
  local hat = game.createCharacterPart("MyHat", Vector3.new(1, .4, 1),
    CFrame.new(0, 5.5, 0), userId)
  game.createJoint("WeldConstraint", "HatWeld", character.Head, hat, userId)
end)
```

`game.createJoint` supports Motor6D, Weld and WeldConstraint. A WeldConstraint
captures the current relative pose. Server poses replicate to all players;
LocalScript poses affect the local character only. Respawning rebuilds the rig.
These are kinematic joints, with the current character collider preserved;
force-based ragdolls, R15 retargeting and an animation timeline are future work.
The reference is Roblox's [JointInstance](https://create.roblox.com/docs/reference/engine/classes/JointInstance)
and [WeldConstraint](https://create.roblox.com/docs/reference/engine/classes/WeldConstraint) model.

Use `game.onServerEvent(name, function(data, userId) ... end)` and client
`game.fireServer(name, data)` for explicit requests. The server supplies the
account ID, accepts only registered names, limits payloads to 8 KB, and rate-limits
requests. Creator scripts must validate permissions, types, values and gameplay
conditions before granting anything. `game.fireClient(userId,name,data)` sends a
private reply; `game.fireAllClients(name,data)` broadcasts. Clients subscribe with
`game.onClientEvent`. JSON-compatible payloads and `game.jsonEncode/jsonDecode`
work in Code; Blocks provide text messages and event-field reads.

`game.setPrivateVar/getPrivateVar` keeps values inside the room's server memory;
`setVar/getVar` is replicated game state. Private variables are not durable storage.
Client packets cannot set server health, world parts or rig properties. Server
purchase events verify real database ownership; Studio purchases stay simulated.
A player controls their own browser's rendering, so sensitive checks belong in
server scripts. Do not put secrets in LocalScripts or replicated variables.

## Clothing UGC (Shirts / Pants)

UGC creators can make clothes as well as 3D accessories. In the UGC tab pick **Type: Shirt or Pants**, download a template
(**Template** = the branded canvas with the cell table; the shirt one is the newer high-resolution art, **Transparent** = a
clear 512 × 512 canvas, **Labeled guide** = the cell guide), paint in the cells, and upload the PNG (any square from 256 to
2048; max 2 MB). Transparent pixels show the body colour.

- Templates live in `assets/templates/` (`shirt-*.png`, `pants-*.png`). The cell rectangles used by the game are `CLOTH_CELLS`
  in `js/game/character.js` (and the bundled `js/game.bundle.js`) - if you redraw the templates, update those numbers to match.
  `assets/templates/make-templates.ps1` redraws the pants guide from the current cell table and the blank pants template; the
  shirt template is supplied art and already has its cells drawn.
- The layout matches the actual rig proportions: the torso front/back are square, its sides are half as wide and its top/bottom
  half as tall; arm and leg cells follow the 0.95 x 2.1 x 1 / 1 x 2 x 1 limbs. The torso cells are contiguous and the
  top/bottom line up with the front.
- Layout: the torso is the cross at the top; the bottom-left cross is the avatar's **right** arm / leg (R F L B) and the bottom-right
  cross is the **left** arm / leg (B R F L). F = front, B = back, R / L = the avatar's own right / left side, U = top, D = bottom.
- Shirt = torso + both arms. Pants = both legs + the bottom strip of the torso.
  Shirt draws over pants.
- You can wear one shirt and one pants at a time (wearing a new one takes the old one off); accessories still stack up to 6.
- Stored like any item: `ugc_items.attach` is `Shirt` / `Pants` and `file_path` is a `.png` in the `ugc` bucket, so buying, selling,
  the Shop, inventory and the item page all work unchanged. Run `supabase_clothing.sql` once.
- Code: `js/game/character.js` (UVs, shader, `setAvatarCloth`), `js/items/item-models.js` (loading / thumbnails), `js/items/ugc.js` (editor).

## Triancle Studio (first version)

Studio is a second desktop app for making games. `studio.html` is its own page, so it also opens in a browser
while you're building. The documentation lives at `studio-docs.html`; Studio links to it from the top bar,
the Home sidebar and **Help > Studio documentation**.

**Access:** sign in with a normal Triancle account (accounts are still created on the main website).
Every account can open Studio, build and save games privately. Uploading a game to Triancle requires the
**Alpha Publisher** badge:

- The badge is a built-in badge (`alpha`, `assets/badges/alpha.png`), so it appears in the Owners' badge buttons,
  the Players filter and profiles. The Owner grants it from **Owner tab > player row > Alpha Publisher**.
- The badge gates publishing in the editor and in Supabase (`public.can_publish()`), so a non-publisher cannot
  upload a game by bypassing the Studio UI.

The first version has:

- **Your games** - create a game (name + Baseplate template), then see every saved game as a card with a viewport
  thumbnail. Click a card to edit, or the ⋮ menu to delete an unpublished draft. Games have an account-scoped
  local cache (`triangle_studio_games:<user-id>`) and sync privately through `studio_games`. They appear in
  **Create** before publishing. Run `supabase_studio_drafts.sql` after the gamepass migration.
- **Editor** - a Studio-style shell with a File/Edit/View/Test/Help menu, Home ribbon, Explorer + Properties dock
  and status bar. The viewport holds a 512 × 512 gray baseplate using the project's `stud.png` top / `inlet.png`
  bottom textures, a sky and sun, plus a 3D orientation gizmo.
  - **Tools**: Select, Move, Scale and Rotate work on the selected part with coloured 3D handles. **Part** inserts a
    new part in front of the camera; the **Shape** picker beside it chooses what the Part tool inserts, and Properties
    has a **Shape** row to change an existing part: Part (block), Ball, Cylinder, Wedge and Corner wedge.
    `Delete` removes the selected part.
  - **Properties**: name, shape, position, size, orientation, colour, material (plastic, smooth plastic, metal, neon,
    glass), texture (studs, inlet, smooth, **brick, cracked glass, dirt, grass, wood, sand, marble, metal**),
    transparency, anchored and can-collide are editable. Surface textures are procedural and tint with the part
    colour, so they work in the Studio preview and in the published game with no downloads. Changes sync with the
    gizmos and are saved into the game map.
  - **Panels**: drag the bar on the left of the dock to resize Explorer/Properties, drag the bar between them to
    change their heights, drag the Properties header into the viewport to float it (drag it back over the dock to
    re-dock, or use the dock button). View > Reset panel layout restores the defaults. Sizes and float position
    are remembered on the device.
  - **Block scripting**: insert a **Script** (server) or **LocalScript** (client) under Workspace, ReplicatedStorage,
    StarterGUI **or directly on a part** (hover the part in the Explorer and press **+**, or right-click &gt; Insert
    Object) and double-click it (or use Properties &gt; Open block editor). Start with a hat: **when game starts**,
    **when &lt;object&gt; is clicked**, **when &lt;object&gt; is hovered**, **when the player touches &lt;part&gt;**,
    **when this part is touched** (for a script attached to a part) or **every N seconds**. The Scratch-style editor
    has a palette on the left and a stack on the right; drag blocks to insert, reorder or nest them, drop on the
    canvas to append, and drop on **Delete** to remove. `repeat`, `if` and `if variable` have nested bodies, and
    `stop this script` ends a run. **Variables** are made from the palette, have a starting value and are **shared by
    every script in the game**. UI blocks find objects by name and set text, colours, position, size, visibility, image
    and z-index; **Parts &amp; Player** blocks recolour, hide/show or **move** parts (collision moves too, and standing
    players ride along), teleport the player, change walk speed / jump power, and set **health** (max health, set,
    damage, heal, kill, respawn) - a part with **when this part is touched &rarr; kill player** is a working killbrick.
    Parts can also toggle **CanCollide**, be **unanchored** (they fall under gravity), **resize/rotate/destroy**, and
    **tween** smoothly to a new position over time. More complex games get **when key is pressed**, **when a variable
    crosses a value**, **repeat forever**, **wait until**, random/maths/clamp variable blocks, gravity and forcefield
    controls, teleport-to-part, and **tween a UI element** to a new screen position.
    The variable palette now includes copy-between-variables, multiply, divide, percentages, min/max, rounding,
    absolute values, toggles, random decimals and **if a variable is between two values**; hats include **when a
    variable changes**, **when the player dies** and **when the player respawns**. Parts &amp; Player adds **spawn**
    (make a new part at a position/size/colour and store its name in a variable), **clone**, material changes,
    absolute rotation and variable-driven walk speed / jump power / gravity / damage / heal. UI blocks add size,
    position, background/text colour, text size, rotation, transparency, flashing and show/hide from a variable.
    There is also a generic **set part property** block (colour, transparency, anchored, collide, material).
  - **Explorer groups and multi-select**: Workspace can hold **Folder** and **Model** objects (insert them from the
    Workspace **+** menu); parts, folders and models can be dragged into each other and back onto Workspace.
    **Ctrl-click** parts to select several (or **Shift-click** for a range); the move/scale/rotate gizmo then works on
    the whole selection, and Delete / Ctrl+C / Ctrl+V act on all of them.
    In the Explorer you can **drag scripts and UI objects** between Workspace, ReplicatedStorage, StarterGUI, folders
    and parts. Scripts run in the native simulation; LocalScripts run on each client.
    **Home &gt; Open a Template &gt; Relay Ascent** is a finished showcase using all of it (obby, sequence puzzle,
    moving platform, pads, charge pips, timer, lifting door, help/reset buttons, trophy).
  - **UI objects**: insert Frame, **ScrollingFrame**, TextLabel, TextButton, **TextBox**, ImageLabel, ImageButton and Folder from a
    ScreenGui or Frame. TextBox is an editable input with PlaceholderText, Text, TextSize, **TextScaled**, TextColor3, alignment and ClearTextOnFocus. Any visual object can also hold **UICorner**, **UIStroke**, **UIGradient**, **UIPadding**,
    **UIListLayout**, **UIGridLayout**, **UIAspectRatioConstraint** and **UIScale** (use the row's **+** or
    right-click > Insert Object). ScrollingFrames have **CanvasSize**, **CanvasPosition**, **ScrollBarThickness** and
    **ScrollingDirection**; scripts can listen with **when &lt;object&gt; is scrolled** and jump with **scroll to x/y**.
  - **Proximity prompts**: press **+** on a part to insert a **ProximityPrompt**, then edit its **ActionText**,
    **ObjectText**, **HoldDuration**, **MaxActivationDistance**, **Enabled** and **Key** in Properties. In play it
    floats above the part and fires the **when prompt on &lt;part&gt; is triggered** hat; runtime blocks can change its
    action/object text, hold duration, distance, key and enabled state.
  - **Community plugins**: the **Community** button opens a left dock beside the viewport. Browse published plugins, install or remove them, enable/disable installed plugins, and read or write 1–5 star reviews. To publish, write a normal **Script** in Code mode against the `studio.*` API, then right-click it in the Explorer and choose **Test plugin** / **Make plugin**. After the first publish, the menu item becomes **Publish plugin** and updates the store entry. Plugins can build their own draggable windows with labels, buttons, inputs, checkboxes, sliders, dropdowns and images; create, edit, rename, duplicate and delete parts, folders, lights, prompts, UI objects and scripts; and import images through the image picker. Plugin Scripts are skipped by the game runtime. Run `supabase_plugins.sql` once in Supabase to create the store tables and publish/rate/download functions.
  - **Quick UI**: Studio includes a bundled **Quick UI** plugin, installed once on first run and opened from the **Plugins** ribbon tab. It lists every UI object, creates new ones, edits Position/Size/AnchorPoint/rotation/colours/text/image/visibility, applies anchor presets, adds UI modifiers, imports images and deletes objects.
  - **Team Create**: **Team > Enable Team Create** saves a durable shared project. Access requires an owner invitation
    or invite link; there is no public directory. Collaborators can reopen **Shared games** with the owner offline.
    Server-ordered patches merge individual properties on stable object IDs; independent changes survive, and undo
    only reverses the user's own unchanged properties. A local recovery queue retries edits after disconnects/reloads,
    using idempotent batch IDs. Script editing leases cover both Code and Blocks. The owner manages collaborators
    and publishing; removing a collaborator rotates the link. **Start/Join team test** uses a frozen snapshot and
    private multiplayer room, with the original project ID for private gamepasses and simulated purchases.
    Stopping/leaving one client does not disconnect others. Team tests use the Rust server's independent authenticated
    simulation: sandboxed Luau and Blocks execute Script objects once; world parts, shared variables, player movement
    and health are authoritative. LocalScripts and presentation stay client-side. Connections verify Supabase accounts,
    team membership and the current test snapshot; event identities come from verified accounts. The simulation uses
    bounding-box collisions, up to 2,000 parts / 64 scripts per room, and expires empty rooms after two minutes.
    Run `npm start`; static hosting / the Node fallback alone cannot host team tests. Set `CFG.TEAM_SERVER_URL`
    when the website and Rust service run on different hosts. Server Supabase settings default to the website config
    and can be overridden with `SUPABASE_URL` / `SUPABASE_ANON_KEY` environment variables (no service key needed).
    Run `supabase_team_create.sql` after drafts/gamepasses. Validate with `npm run test:team:db` and
    `npm run test:team:browser` (two Edge contexts, actual PostgreSQL RPCs and Rust simulation, test Supabase HTTP
    endpoints and an isolated Realtime relay for editor presence). Rust unit tests also cover server controls,
    collisions, script execution limits and player identity across interleaved waiting coroutines.
  - **Team projects and presence**: the separate **Team Create** tab contains owned and invited team projects;
    normal game lists exclude them. Editor cameras appear to collaborators as smiling colored balls with axis
    arrows and name tags. Presence markers never enter map data or edit history.
  - **Scripting identity**: `game.userId()`, `game.userName()` and `game.isUser(id)` use permanent account UUIDs.
    Copy IDs from the Studio account menu or collaborator rows. Blocks include user-ID conditions, ID lists and
    assignment to variables. Server `game.onPlayerJoined` / its event block supplies authenticated actor context,
    preserved across waits. Use LocalScripts for personal admin UI and server checks for privileged actions.
  - **Block search & building blocks**: the block palette has a search box. 64 new blocks cover maths and
    positions, UI values from variables, spawning rocks, debris, particles, falling parts and beams, explosions,
    water/lava parts, screen shake, flashes, fog/sky, pushing parts, damage zones and light objects. Combine them
    with loops, variables and waits to build your own tornadoes, floods, meteor showers and storms instead of using
    one-click disaster blocks.
  - **Light objects**: press **+** on any part to insert a **PointLight**, **SpotLight** or **SurfaceLight**, then set
    its colour, brightness, range, face, angle, shadows and enabled state in Properties. Lights are part children,
    so they move with the part, work in Studio and in play, and can be changed at runtime with the light blocks or
    `game.addLight` / `game.setLight` / `game.removeLight`. Studio also has a **Desktop / Tablet / Phone** preview
    above the viewport for checking UI.
  - **Luau code scripts**: every Script/LocalScript has a **Blocks / Code** switch in the editor. Code mode uses a
    CodeMirror Luau editor with Roblox-style syntax colours, bracket matching, line numbers, `<b>task.wait</b>`,
    <b>task.spawn</b>, <b>task.delay</b>, and a <b>game.*</b> API for variables, parts, UI, player, effects, lights
    and events (`game.onTouch`, `onClick`, `onPrompt`, `onKey`, `onDeath`, `onRespawn`, `onVariable`).
  - **UI AutoScale**: every ScreenGui has an **AutoScale** property (`Fit`, `Fill` or `Off`). `Fit` keeps the design
    at a 1920x1080 reference and scales it to the screen so buttons, text and spacing keep their proportions on
    desktop, tablet and phone. Use the preview buttons above the viewport to compare devices.
  - **UI editing controls**: bounded properties (including UI and part transparency) have live sliders with exact
    numeric fields. UI dragging shows guides and snaps to parent/sibling edges and centers; resizing preserves
    anchors and UDim2 scale components and respects aspect ratios. **Snap** in the preview toolbar toggles the
    feature; hold **Alt** to bypass it. **Center X / Center Y** center an object responsively in its parent.
    Arrow keys nudge by 1 offset pixel, Shift+Arrow by 10, and Escape cancels a drag. List/grid-managed positions
    are not changed by free dragging. `npm run test:studio-ui:browser` checks these controls against the real
    Studio UI in Edge, including scaled previews, resize geometry, undo and saved preferences.
  - **Child UI scaling**: resizing a frame scales child positions, sizes, text, images and nested containers together.
    **ScaleChildren** defaults to enabled; **ChildScaleMode** defaults to **Fit** (preserves proportions and centers
    content), with **Stretch** available for independent axis scaling. Disable ScaleChildren for fixed pixel offsets.
    Each container saves its design canvas in the game data, so Studio, playtests and published games use the same
    layout, including resizing from Code or Blocks. `npm run test:ui-child-scaling:browser` checks resizing, nested
    content, old overflowing frames, scrolling, undo, save/reload and both runtime paths in Edge.
  - **Unrestricted parenting**: every supported Explorer object has the same insert catalog and can own children,
    including ScreenGuis, Scripts, controls, Folders, Models, parts, lights, prompts and modifiers. Drag/drop,
    mixed subtree copying/deleting, undo and private/team saves use stable parent IDs. `js/core/instance-tree.js`
    bridges the existing map arrays without requiring a database migration. UI rendering and script discovery
    follow the logical hierarchy. Plugins expose `studio.addObject(class,name,parent)` and
    `studio.setParent(object,parent)`; existing object APIs accept arbitrary parents. Validate with
    `npm run test:parenting:browser`.
  - **Block editor**: select a block and **Copy / Cut / Paste / Duplicate** from the new toolbar, right-click or
    `Ctrl+C` / `Ctrl+X` / `Ctrl+V` / `Ctrl+D`. Use the **↑ / ↓** buttons or `Alt+Up` / `Alt+Down` to move a block
    without dragging; dragging also auto-scrolls the stack when you reach the edge.
  - **Camera**: `WASD` move, right-drag look, middle-drag pan, `Q`/`E` down/up, wheel zoom, `Shift` faster.
    `Ctrl+S` / File > Save stores the game and refreshes its card thumbnail; Help > Camera controls lists them all.
  - **Play testing**: **Play** (Home ribbon, Test > Play game, or `F5`) runs the real game on the map you built:
    the Studio viewport shows `index.html?playtest=1`, the same bundle the website ships, so the avatar, skin,
    physics (240 Hz), camera, shift lock, climbing, reset (`R`) and name tags are exactly the live game.
    **Play here** (`Shift+F5` / Test > Play here) starts you where the Studio camera is instead of at the spawn.
    **Stop** (next to Play in the Home ribbon, or `Esc`) goes back to editing with the camera where you left it.
    The editor keeps its normal layout while you play; only the viewport is replaced by the game.
    The playtest reuses the Supabase session you signed in to Studio with, so it wears your real profile:
    body colours, face and the shirt/pants/accessories you have equipped (`player_profiles.body_colors`
    plus `ugc_inventory`). Solo playtests and Team Test connect to the configured simulation server;
    Script objects run there and LocalScript objects run in the playtest. With both server URL settings
    empty, solo playtests run locally instead.
    The map is handed to the game through `sessionStorage` (`triangle_studio_playtest`), and the two pages
    talk with `postMessage`.

Code: `css/studio.css`, `js/studio/auth.js` (sign-in + Alpha Publisher publishing check), `js/studio/team.js` (Team Create),
`js/studio/store.js` (saved games), `js/studio/ui.js` (Studio dialogs), `js/studio/editor.js` (Three.js viewport/camera/tools/panels),
`js/studio/play.js` (embeds the real game for play tests), `js/studio/menu.js` (home screen),
`js/core/playtest.js` (the `?playtest=1` boot that skips accounts/home/multiplayer). The game part rows match the
normal map format (with extra Studio-only values at the end for material/texture/name), so a later Studio version
can publish straight into `custom_games`.

`js/core/ui-scaling.js` shares child canvas sizing and transforms between the Studio and game UI renderers.
`js/studio/team-model.js` normalizes parts, UI and scripts to stable entities and creates property patches;
`supabase_team_create.sql` owns membership, merging, durable snapshots, retry receipts, script leases and test rooms.

## Database (Supabase) setup

The repo can build a brand-new Supabase project from scratch: run, in this order, in the
**SQL editor** of the new project:

1. `supabase_schema.sql` - every table, RPC, policy, storage bucket and the built-in badges.
2. `supabase_publish.sql` - publishing fields (`description`, `max_players`, …). This file ends with
   `delete from custom_games;`; run it once, then delete that line so re-running the file doesn't wipe games.
3. `supabase_clothing.sql` - clothing values for `ugc_items.attach` and PNG uploads.
4. `supabase_recovery.sql` - `owner_reset_password()` and the `owner_actions` audit table. The Owner can then
   set a temporary password for any account from the Owner tab.
5. `supabase_favorites.sql` - the `game_favorites` table used by the star button and the Favorites shelf.
6. `supabase_groups.sql` - player groups, the 100-Shapes `create_group()` charge, joining and group pages.
7. `supabase_plugins.sql` - the Studio Community plugin store and the publish/rate/download functions.
8. `supabase_gamepasses.sql` - permanent gamepasses, account ownership and atomic Shapes purchases.
9. `supabase_studio_drafts.sql` - private account drafts, Studio/Create sync and gamepasses before publishing.
10. `supabase_images.sql` - reusable uploaded images, permanent asset IDs and the `creator-images` storage bucket.
11. `supabase_platform_fees.sql` - routes platform fees and sale taxes to the **Triancle** account. For an existing installation, run this before rerunning the updated image migration.
12. `supabase_team_create.sql` - persistent invitation-only collaboration, property patches, script leases and shared test sessions.

Then in **Authentication**: turn **Confirm email** off (the site signs up as
`<username>@players.bounded.app`, so no confirmation mail can ever arrive), turn **Secure email change** off
(so a real recovery email only needs confirming from the new address), and set the **Site URL** plus a redirect
URL for the site (for example `https://your-site.example/`). Put the project URL and publishable/anon key in
`js/core/config.js`. Sign up on the site, then give yourself the badges in the SQL editor:

```sql
insert into badges (user_id, badge)
select id, 'alpha' from player_profiles where username = 'YOUR_NAME';
-- plus 'owner' and 'admin' for the Owner tab and the game/badge tools
```

Players can add an optional **recovery email** in **Settings → Recovery email**. That lets them use
**Forgot password?** on the login screen, and it also lets them sign in with their email instead of their
username. Accounts that never add one keep working exactly as before; only the Owner can reset those.
Password-reset mail is sent by **Supabase Auth**, so configure **Authentication → SMTP Settings** (Resend,
SendGrid, your own SMTP) for reliable delivery; the built-in mailer is heavily rate-limited.

## Publishing to Triancle (Studio > File > Publish to Triancle)

Studio saves games privately to your account, with a local cache for offline work. Creating or saving a game
makes it available in **Create** without publishing. Publishing explicitly updates its public playable map.

1. Run `supabase_publish.sql` once in the Supabase SQL editor. It adds `description`, `max_players`,
   `updated_at` and `created_by` to `custom_games`, adds policies so only Alpha Publishers can publish and
   update their own games, and (one time) deletes every game published so far. Remove the last `delete from
   custom_games;` line after running it, or re-running the file would wipe the new games too. On an existing
   database, run `supabase_publish_gate.sql` instead to update the policies without touching the games.
2. In Studio, sign in, open a game and use **File > Publish to Triancle…** (the **Alpha Publisher** badge is
   required for this step). You get a name, a description and **max players per server** (1-100). Publishing
   again from the same Studio game updates the same row instead of making a duplicate.
3. The website lists it with the other games; the game page shows the description and "1 – N" players.
   When a server is already at the cap, a joining player is sent back with "This server is full".
4. **Create** in the navigation and account menu lists everything you published. Pick a card to edit the
   name, byline, description, game icon and max players without opening Studio, or manage its gamepasses. Old
   `#/mygames` links still work; `#/create/<game-id>` opens a game directly. Private drafts appear alongside published games. **Favorite** stars a game; favorited games
   get their own shelf on the Games page and sync through `game_favorites`.
5. **Groups** is a new tab. Creating one costs 100 Shapes (charged in Supabase); groups have a name, description
   and members. Open a group page and use **Copy invite link** — anyone who opens `#/group/<id>` can join.

Until the SQL is run, publishing still works but only the basics are saved (name, owner, map, thumbnail);
Studio tells you when that happened. Nothing is deleted from the website by publishing - it only adds or
updates the one game you are publishing.

Every part property now carries into the game: colour, shape (ball, block, cylinder, wedge, corner wedge),
material (plastic, smooth plastic, metal, neon, glass), texture (studs, inlet, smooth, brick, cracked glass,
dirt, grass, wood, sand, marble, metal), transparency and can-collide. Wedges get a stepped collider that follows
the slope, so ramps can be walked up.

## Create and gamepasses

Run `supabase_gamepasses.sql` after the base schema, then `supabase_studio_drafts.sql`. The former adds `gamepasses`,
`gamepass_inventory`, ownership policies, `owns_gamepass()` and `buy_gamepass()`.
It is safe to rerun and does not reset games. The new page lives at `#/create`;
its controller and shared purchase runtime are `js/ui/create.js` and
`js/game/gamepasses.js`, loaded before the live game bundle in `index.html`.

Choose a private draft or published game, add a pass with a name, description, icon and whole-number
Shapes price (0–1,000,000), then copy its UUID. IDs survive edits and taking a pass
off sale; existing buyers keep ownership. Each pass belongs to one game.

```lua
local passId = "PASTE-PASS-ID"
game.onClick("BuyVIP", function()
  game.promptGamepass(passId)
end)
game.onGamepassPurchased(passId, function()
  game.toast("Thank you!")
end)
```

`game.ownsGamepass(passId)` checks the current player's loaded ownership. Visual
coding has matching **prompt player to buy gamepass**, **if player owns gamepass**
and **when gamepass is purchased** blocks under **Gamepasses**. Full examples,
including touch pads and restoring perks on respawn, are in
`studio-docs.html#gamepasses`. These APIs target the local player, like the existing
runtime events; server-owned rewards must verify the database inventory themselves.

Studio passes its permanent project ID into the playtest iframe, including before publishing. Test purchases use
memory-only ownership that resets on Stop, without calling the payment RPC.
Live purchases use the account wallet and preserve the existing 80% creator / 20%
tax split. Supabase validates the game, sale state, expected price, balance and
prior ownership; payment, receipts and the entitlement commit in one transaction.

The focused checks use optional development dependencies (no production build step):

```sh
npm install --no-save --package-lock=false @electric-sql/pglite@0.6.1 playwright@1.65.2
npm run test:gamepasses:db
# Start npm run dev in another terminal. Browser checks use installed Microsoft Edge.
npm run test:gamepasses:browser
```

`TRIANCLE_TEST_NODE_MODULES` can point to an isolated dependency directory.
`TRIANCLE_TEST_BASE_URL` changes the test server URL; `TRIANCLE_TEST_SCREENSHOTS`
saves review screenshots. Database checks run in an isolated PostgreSQL WASM
instance. Browser checks block the live Supabase project and use a fake account
and wallet, while executing the real UI, game runtime, blocks and Luau interpreter.

`npm run test:drafts:browser` checks unpublished games across separate website and Studio storage,
private cloud restore, account switching, metadata edits, and offline legacy drafts.

Private cloud drafts use `studio_games`, separate from publicly readable `custom_games`. Studio creates
and updates the private map on Save/autosave; **Create** edits its metadata without publishing. For an
already-published game, metadata updates apply to both entries in one RPC, while the public map changes
only on Publish. Gamepasses reference the private project ID, which is the same ID used after publishing.
Other users cannot read an unpublished draft or its passes, and live purchases require a published game.

Existing unscoped local drafts are moved to the first signed-in account on that device once. New local
caches are account-specific. If cloud sync is unavailable, the website can still edit drafts in that
browser's cache; syncing to the separate Studio app or another device needs the drafts migration.

## Uploaded images

**Create → Images** (`#/create/images`) is separate from the games area. Each completed upload costs **10 Shapes**, paid to **Triancle**. Users upload a named PNG,
JPEG or WebP up to 5 MB, then copy its UUID into an ImageLabel or ImageButton's **Image** property.
The same value works in `game.guiProp(target, "Image", id)`, visual property blocks and Quick UI.
Studio preview, playtests and published games use the shared resolver in `js/core/image-assets.js`.
Existing URLs and inline images continue to work.

On an existing project, run `supabase_platform_fees.sql`, then rerun the updated `supabase_images.sql`.
The account named **Triancle** must exist. Uploads first reserve 10 Shapes and a pending `creator_images`
row, normalize the file into a PNG with its proportions/transparency preserved (maximum 2048 pixels),
write `<image-id>.png` in `creator-images`, then finalize the row. The library only lists completed
uploads belonging to the signed-in user. Public game rendering resolves the ID directly to the
immutable public storage URL, without a metadata request or account session. Pending upload
failures are cleaned up where possible, returning the reserved Shapes. Interrupted uploads older than an
hour are cleaned up and refunded when the owner next opens Images. The fee reaches Triancle and gets
matching transaction receipts only on completion. Existing images are not charged retroactively.
Finalized bytes cannot be overwritten by clients.

Using the optional test dependencies described above:

```sh
npm run test:images:db
npm run test:images:browser
```

The checks cover upload ownership, immutable content, failed-upload cleanup, PNG transparency and
proportions, separate account libraries, mobile layout, Studio preview, anonymous runtime rendering,
Code/Blocks and the actual playtest iframe. Full usage examples are in `studio-docs.html#images`.

## Desktop app (Windows + macOS)

Games now start only in the Triancle desktop app. In a browser, **Play** tries to open the app (`triancle://join/<game>`) and shows a
download prompt if nothing opens; `download.html` is the download page. The app itself lives in `desktop/` (Tauri + Rust) and is built for
Windows and macOS by `.github/workflows/build-desktop.yml`. Setup steps: `desktop/README.md`.

- `js/core/app-config.js` - installer links and the `REQUIRE_APP` switch.  `js/core/app.js` - app detection, Play gate, prompt, `?join=` links.
- Share links like `https://yoursite/?join=baseplate` open the app (or the download prompt) for that game.


## Catalog faces, owner tools, badges (supabase_catalog.sql)

Run `supabase_catalog.sql` once in the Supabase SQL editor, then log in as the Owner:

1. **Owner tab > Catalog faces > "Add faces to the Catalog"** puts every face from `FACE_BUILTIN` (js/game/character.js)
   in the Catalog and lets players who already wore an old face keep it. Press it again after adding a face there.
   To add a new face: drop a 256x256 transparent PNG in `assets/faces/`, add a line to `FACE_BUILTIN`, press the button.
2. **Any Catalog item page** shows *Owner tools* to an Owner (the Owen account or anyone with the **Owner** badge),
   and *Staff tools* to a **chosen staff** badge with "Can edit and delete Catalog items" enabled:
   name, description, price, on/off sale, delete. The **Admin** badge no longer gets this automatically.
3. **Owner tab > Badges** makes new badges (picture + name + what they allow). Give them out from the player list above.
   "Can upload and sell UGC" works like the Official UGC Creator badge; "Can edit and delete Catalog items" is the
   **chosen staff** permission for the Catalog item editor.
4. Run **`supabase_owner_only.sql`** once in Supabase (after `supabase_schema.sql`) so the server enforces the same
   rule: only Owners (Owen or the Owner badge) can use the Owner panel/staff tables, while chosen staff can edit items.
   Remove the **Owner** badge from any test account that should not be an Owner.

Faces are Catalog items (`ugc_items.attach = 'Face'`) with a number in `face_meta`; the number is what `body_colors.face` stores.

## Account settings, username changes, building tools (supabase_account.sql)

Run `supabase_account.sql` once in the Supabase SQL editor (check the wallet table names at the top first).

- **Settings tab**: change your display name (free), your username (150 Shapes each time, charged inside Supabase by `change_username()`), your **password** (enter the current password, then the new one twice; the app re-authenticates with Supabase first) or an optional **recovery email** (used by **Forgot password?** and for signing in with your email). Old usernames are kept in `username_history` and shown on the player's profile. Nobody can take an old username, and you log in with your current one (`login_email_for()`). The **Owner** can set a temporary password for any account from **Owner tab > player row > Password > Reset** (run `supabase_recovery.sql` once).
- **Building tools per game**: Owner tab > each game > *Building tools*: Everyone / Admins & Owner only / Off. Stored in `game_settings.btools`; checked in `js/game/btools.js` (`canBuild()`).


## Owner tools (update)
- Anyone with the **Owner** badge can use the Owner tab, not just the Owen account (Owen still works). Run `supabase_owner_tools.sql` once in Supabase so the database agrees.
- **Upload a new face** (Owner tab): pick a picture, name, price and description. It becomes a Catalog face automatically.
- **Edit Catalog items** (Owner tab): search any item, clothing or face and change its name, description, price and on-sale status.
- **Games** now have an editable description (shown on the game's About tab).

## Shapes, one-at-a-time and auto-update (update)
- The currency is now called **Shapes** with the new icon (`assets/img/shapes.png`).
- Only one Triancle tab/window can be open per browser, and one signed-in account can only play in one place at a time (run `supabase_owner_tools.sql` once for the account part). The desktop app also only runs one copy.
- The update check in `js/game.bundle.js` runs every 45 seconds. The website refreshes itself; the desktop app shows a "Restart Triancle for the new update" box with only a Close button.

## Taxes, fees and notifications

Run `supabase_platform_fees.sql` after the base schema and installed feature migrations. The account named
**Triancle** receives all new platform fees and sale taxes: UGC upload fees, listing/price-change fees,
image uploads, username changes, group creation, and the 20% share of UGC/gamepass sales. Creators keep
their existing 80% share. Existing fee amounts and exemptions remain unchanged; images cost 10 Shapes.

Fee receipts debit the payer and credit Triancle inside the same database transaction. A missing Triancle
account rolls back the operation rather than destroying the fee. Historical balances and receipts are
preserved; this migration does not move earlier revenue from other accounts. After this migration, rerun
`supabase_images.sql` to enable the image upload charge. Both migrations are safe to rerun.

`npm run test:platform-fees:db` checks all fee sources, recipient balances, receipts, failed-operation
rollback, restricted helper functions and migration reruns. Image tests also cover holds/refunds and
insufficient funds before any bytes are uploaded.
