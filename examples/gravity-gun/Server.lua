-- Put this in a Script under Workspace. Put movable props in a Folder named
-- Grabbable under Workspace. Every connected part must belong to that folder.
local folder = assert(workspace:WaitForChild("Grabbable", 10), "Create Workspace > Grabbable first")
local REMOTE, REPLY = "GravityGun", "GravityGunState"
local PICKUP_RANGE, HOLD_RANGE, MAX_SPEED = 18, 18, 40
local TIMEOUT, MAX_ACTIVE = 1, 8
local held, owners, lastRequest = {}, {}, {}

local function finite(n) return type(n) == "number" and n == n and math.abs(n) < 100000 end
local function distance(a, b) return math.sqrt((a.X-b.X)^2 + (a.Y-b.Y)^2 + (a.Z-b.Z)^2) end
local function point(a, b, t) return Vector3.new(a.X+(b.X-a.X)*t, a.Y+(b.Y-a.Y)*t, a.Z+(b.Z-a.Z)*t) end
local function head(user)
  local character = game.character(user)
  if character and character.Humanoid.Health > 0 then return character.Head.Position end
end
local function allowed(part)
  if not part or part.ClassName ~= "Part" then return false end
  local parent = part.Parent
  for _ = 1, 64 do
    if parent == folder then return true end
    if not parent then return false end
    parent = parent.Parent
  end
  return false
end
local function reply(user, state, requestId)
  game.fireClient(user, REPLY, { held = state ~= nil, requestId = requestId })
end
local function release(user, requestId)
  local state = held[user]
  held[user] = nil
  if state then
    for _, saved in ipairs(state.saved) do
      owners[saved.part.Id] = nil
      if saved.part.ClassName == "Part" then
        saved.part.Anchored = saved.anchored
        saved.part.CanCollide = saved.collide
      end
    end
  end
  reply(user, nil, requestId)
end

game.onServerEvent(REMOTE, function(data, user)
  if type(data) ~= "table" then return end
  if data.action == "move" then
    local state, eye = held[user], head(user)
    if not state or data.requestId ~= state.requestId or not eye then return end
    if not (finite(data.x) and finite(data.y) and finite(data.z)) then return end
    local target = Vector3.new(data.x, data.y, data.z)
    if distance(eye, target) > HOLD_RANGE then return end
    state.target, state.lastSeen = target, game.time()
    return
  end
  if data.action ~= "grab" and data.action ~= "drop" then return end
  if not finite(data.requestId) or data.requestId % 1 ~= 0 or data.requestId <= (lastRequest[user] or 0) then return end
  lastRequest[user] = data.requestId
  if data.action == "drop" then release(user, data.requestId); return end
  if held[user] then reply(user, held[user], data.requestId); return end
  local part, eye = game.getObject(data.partId), head(user)
  if not eye or not allowed(part) or distance(eye, part.Position) > PICKUP_RANGE then reply(user, nil, data.requestId); return end
  local active = 0
  for _ in pairs(held) do active += 1 end
  if active >= MAX_ACTIVE then reply(user, nil, data.requestId); return end

  local parts = game.getAssemblyParts(part)
  local root, saved = parts[1], {}
  local ex, ey, ez = 0, 0, 0
  if not root or #parts > 12 then reply(user, nil, data.requestId); return end
  local center = root.Position
  for _, member in ipairs(parts) do
    if not allowed(member) or member.Anchored or owners[member.Id] then reply(user, nil, data.requestId); return end
    local size, cf, pos = member.Size, member.CFrame, member.Position
    local hx = (math.abs(cf[4])*size.X + math.abs(cf[5])*size.Y + math.abs(cf[6])*size.Z)/2
    local hy = (math.abs(cf[7])*size.X + math.abs(cf[8])*size.Y + math.abs(cf[9])*size.Z)/2
    local hz = (math.abs(cf[10])*size.X + math.abs(cf[11])*size.Y + math.abs(cf[12])*size.Z)/2
    ex, ey, ez = math.max(ex, math.abs(pos.X-center.X)+hx), math.max(ey, math.abs(pos.Y-center.Y)+hy), math.max(ez, math.abs(pos.Z-center.Z)+hz)
    saved[#saved+1] = { part = member, anchored = member.Anchored, collide = member.CanCollide }
  end
  if math.max(ex, ey, ez) > 4 then reply(user, nil, data.requestId); return end
  local delta = Vector3.new(part.Position.X-eye.X, part.Position.Y-eye.Y, part.Position.Z-eye.Z)
  if game.raycast(eye, delta, distance(eye, part.Position)-.05, parts) then reply(user, nil, data.requestId); return end

  for _, item in ipairs(saved) do owners[item.part.Id] = user; item.part.CanCollide = false end
  root.Anchored = true
  held[user] = { root = root, parts = parts, saved = saved, clearance = Vector3.new(ex,ey,ez), target = center, lastSeen = game.time(), requestId = data.requestId }
  reply(user, held[user], data.requestId)
end)

local lastStep = game.time()
game.every(1/30, function()
  local now = game.time()
  local step = math.min(.1, now-lastStep)
  lastStep = now
  for user, state in pairs(held) do
    local eye = head(user)
    if not eye or state.root.ClassName ~= "Part" or now-state.lastSeen > TIMEOUT then release(user)
    elseif not allowed(state.root) or distance(eye, state.root.Position) > HOLD_RANGE+4 then release(user)
    else
      local from, target = state.root.Position, state.target
      local ray = Vector3.new(target.X-eye.X, target.Y-eye.Y, target.Z-eye.Z)
      local length = distance(eye, target)
      local hit = game.raycast(eye, ray, length, state.parts, state.clearance)
      if hit and length > .01 then target = point(eye, target, math.max(0, hit.Distance-.15)/length) end
      local travel = distance(from, target)
      if travel > .01 then
        local nextPoint = point(from, target, math.min(1, MAX_SPEED*step/travel))
        local path = Vector3.new(nextPoint.X-from.X, nextPoint.Y-from.Y, nextPoint.Z-from.Z)
        local pathLength = distance(from, nextPoint)
        local obstacle = game.raycast(from, path, pathLength, state.parts, state.clearance)
        if obstacle then nextPoint = point(from, nextPoint, math.max(0, obstacle.Distance-.05)/math.max(.001,pathLength)) end
        local cf = state.root.CFrame
        cf[1], cf[2], cf[3] = nextPoint.X, nextPoint.Y, nextPoint.Z
        state.root.CFrame = cf
      end
    end
  end
end)
game.onPlayerLeft(function(user) release(user); lastRequest[user] = nil end)
game.onDeath(function() release(game.userId()) end)
game.onCharacterAdded(function(_, user) release(user) end)
