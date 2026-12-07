
local threads = {}
local handlers = {}
task = task or {}
function task.spawn(fn, ...)
  local co = coroutine.create(fn)
  local args = table.pack(...)
  threads[co] = { co = co, wait = 0, args = args, user = __contextUser or "", payload = __eventPayload }
  return co
end
function task.delay(sec, fn, ...)
  local co = coroutine.create(fn)
  local args = table.pack(...)
  threads[co] = { co = co, wait = tonumber(sec) or 0, args = args, user = __contextUser or "", payload = __eventPayload }
  return co
end
function task.wait(sec) coroutine.yield(tonumber(sec) or 0) end
function task.cancel(co) threads[co] = nil end
function task.defer(fn, ...) return task.spawn(fn, ...) end
wait = task.wait
function __tick(dt)
  for co, t in pairs(threads) do
    t.wait = t.wait - (tonumber(dt) or 0)
    if t.wait <= 0 then
      __contextUser = t.user
      __eventPayload = t.payload
      __setContext(t.user)
      local a = t.args
      local ok, res = coroutine.resume(co, table.unpack(a, 1, a.n))
      t.args = table.pack()
      if not ok then
        print("[Luau] " .. tostring(res))
        threads[co] = nil
      elseif coroutine.status(co) == "dead" then
        threads[co] = nil
      else
        t.wait = tonumber(res) or 0
      end
    end
  end
end
local function add(kind, name, fn)
  __registerInput(kind, tostring(name))
  handlers[kind] = handlers[kind] or {}
  table.insert(handlers[kind], { name = name, fn = fn })
end
local function __vec3(s)
  if type(s) == "table" then return s end
  if type(s) ~= "string" or s == "" then return nil end
  local out = {}
  for n in string.gmatch(s, "[^,]+") do out[#out + 1] = tonumber(n) or 0 end
  return out
end
game = {}
game.partProp = function(p, prop, value) return __action("partProp", p, prop, value) end
function game.onPlayerJoined(fn) add("playerJoined", "*", fn) end
function game.onPlayerLeft(fn) add("playerLeft", "*", fn) end
game.userId = function() return __action("userId") end
game.userName = function() return __action("userName") end
game.isUser = function(id) return __action("isUser", tostring(id)) end
game.promptGamepass = function(id) return __action("promptGamepass", tostring(id)) end
game.ownsGamepass = function(id) return __action("ownsGamepass", tostring(id)) end
function game.onGamepassPurchased(id, fn) add("gamepass", tostring(id), fn) end
function game.onTouch(name, fn) add("touch", name, fn) end
function game.onClick(name, fn) add("click", name, fn); __registerClick(name) end
function game.onPrompt(name, fn) add("prompt", name, fn) end
function game.onKey(name, fn)
  local key = string.lower(tostring(name))
  if key == "space" then key = " " end
  add("key", key, fn)
end
function game.onDeath(fn) add("death", "*", fn) end
function game.onRespawn(fn) add("respawn", "*", fn) end
function game.onVariable(name, fn) add("var", name, fn) end
function game.onEvent(kind, name, fn) add(kind, name or "*", fn) end
function game.onStart(fn) task.spawn(fn) end
function game.every(sec, fn) task.spawn(function() while true do task.wait(sec); fn() end end) end
function game.after(sec, fn) task.delay(sec, fn) end
game.setVar = function(n, v) return __action("setVar", n, v) end
game.getVar = function(n) return __action("getVar", n) end
game.changeVar = function(n, v) return __action("changeVar", n, v) end
game.random = function(a, b) return __action("random", a, b) end
game.time = function() return __action("time") end
game.teleport = function(x, y, z) return __action("teleport", x, y, z) end
game.damage = function(n) return __action("damage", n) end
game.heal = function(n) return __action("heal", n) end
game.kill = function() return __action("kill") end
game.respawn = function() return __action("respawn") end
game.walkSpeed = function(n) return __action("walkSpeed", n) end
game.jumpPower = function(n) return __action("jumpPower", n) end
game.gravity = function(n) return __action("gravity", n) end
game.launch = function(x, y, z) return __action("launch", x, y, z) end
game.freeze = function(n) return __action("freeze", n) end
game.invisible = function(on) return __action("invisible", on) end
game.fov = function(n) return __action("fov", n) end
game.partColor = function(p, c) return __action("partColor", p, c) end
game.partTransparency = function(p, n) return __action("partTransparency", p, n) end
game.partVisible = function(p, on) return __action("partVisible", p, on) end
game.partCount = function() return __action("partCount") end
game.partName = function(i) return __action("partName", i) end
game.partNames = function(sep) return __action("partNames", sep or ",") end
game.partMaterial = function(p, m) return __action("partMaterial", p, m) end
game.partPos = function(p) return __vec3(__action("partPos", p)) end
game.setPartPos = function(p, x, y, z) return __action("setPartPos", p, x, y, z) end
game.movePart = function(p, x, y, z) return __action("movePart", p, x, y, z) end
game.partSize = function(p, x, y, z) return __action("partSize", p, x, y, z) end
game.rotatePart = function(p, x, y, z) return __action("rotatePart", p, x, y, z) end
game.tweenPart = function(p, x, y, z, n) return __action("tweenPart", p, x, y, z, n) end
game.spawnPart = function(shape, x, y, z, sx, sy, sz, color) return __action("spawnPart", shape, x, y, z, sx, sy, sz, color) end
game.clonePart = function(p, x, y, z) return __action("clonePart", p, x, y, z) end
game.destroyPart = function(p) return __action("destroyPart", p) end
game.partGlow = function(p, on) return __action("partGlow", p, on) end
game.pushPart = function(p, x, y, z, n) return __action("pushPart", p, x, y, z, n) end
game.explodeAt = function(x, y, z, r, f) return __action("explodeAt", x, y, z, r, f) end
game.explodePart = function(p, r, f) return __action("explodePart", p, r, f) end
game.damageNear = function(x, y, z, r, n) return __action("damageNear", x, y, z, r, n) end
game.particleBurst = function(x, y, z, c, count, speed, size, life, gravity) return __action("particleBurst", x, y, z, c, count, speed, size, life, gravity) end
game.fallingPart = function(x, y, z, size, c, vx, vy, vz, damage) return __action("fallingPart", x, y, z, size, c, vx, vy, vz, damage) end
game.beam = function(x1, y1, z1, x2, y2, z2, c, sec) return __action("beam", x1, y1, z1, x2, y2, z2, c, sec) end
game.water = function(x, y, z, sx, sy, sz) return __action("water", x, y, z, sx, sy, sz) end
game.lava = function(x, y, z, sx, sy, sz) return __action("lava", x, y, z, sx, sy, sz) end
game.text = function(t, v) return __action("text", t, v) end
game.textVar = function(t, v) return __action("textVar", t, v) end
game.guiProp = function(t, p, v) return __action("guiProp", t, p, v) end
game.guiVisible = function(t, on) return __action("guiVisible", t, on) end
game.guiColor = function(t, c) return __action("guiColor", t, c) end
game.guiTextColor = function(t, c) return __action("guiTextColor", t, c) end
game.guiSize = function(t, x, y) return __action("guiSize", t, x, y) end
game.guiPos = function(t, x, y) return __action("guiPos", t, x, y) end
game.tweenGui = function(t, x, y, n) return __action("tweenGui", t, x, y, n) end
game.scroll = function(t, x, y) return __action("scroll", t, x, y) end
game.toast = function(t) return __action("toast", t) end
game.addLight = function(p, t, c, b, r, f, a) return __action("addLight", p, t, c, b, r, f, a) end
game.setLight = function(p, prop, v) return __action("setLight", p, prop, v) end
game.removeLight = function(p) return __action("removeLight", p) end
game.shake = function(n, s) return __action("shake", n, s) end
game.flash = function(c, s) return __action("flash", c, s) end
game.fog = function(c, near, far) return __action("fog", c, near, far) end
game.sky = function(c) return __action("sky", c) end
game.isTouching = function(p) return __action("isTouching", p) end
game.distanceToPlayer = function(p) return __action("distancePlayer", p) end
game.playerPos = function() return __vec3(__action("playerPos")) end
game.partExists = function(p) return __action("partExists", p) end
task.spawn(function()
  while true do
    local ev = __nextCodeEvent()
    while type(ev) == "table" do
      __contextUser = ev.user or ""
      __eventPayload = ev.data
      __setContext(__contextUser)
      for _, h in ipairs(handlers[ev.kind] or {}) do
        if h.name == "*" or string.lower(tostring(h.name)) == string.lower(ev.name) then
          task.spawn(h.fn, ev.name, __contextUser, ev.data)
        end
      end
      ev = __nextCodeEvent()
    end
    task.wait(0.05)
  end
end)

function game.isServer() return true end
function game.getPrivateVar(name) return __action("getPrivateVar",name) end
function game.setPrivateVar(name,value) return __action("setPrivateVar",name,value) end
function game.onServerEvent(name,fn)
  __action("registerRemote",name)
  add("remoteServer",name,function(_,user,data) fn(data,user) end)
end
function game.fireClient(user,name,data) return __action("fireClient",user=="" and game.userId() or user,name,game.jsonEncode(data)) end
function game.fireAllClients(name,data) return __action("fireAllClients",name,game.jsonEncode(data)) end
function game.onCharacterAdded(fn) add("characterAdded","*",function(_,user) fn(game.character(user),user) end) end
