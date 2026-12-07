-- Put this in a LocalScript under Workspace or StarterGui.
-- Left click: grab/drop. Q: drop. Move the cursor or camera to aim.
local requestId, holdingRequest = 0, 0
local holding, pending, requestedAt = false, false, 0
local HOLD_DISTANCE = 8

local function request(action, part)
  requestId += 1
  pending, requestedAt = true, game.time()
  if action == "drop" then holding = false end
  game.fireServer("GravityGun", { action = action, partId = part and part.Id, requestId = requestId })
end
game.onClientEvent("GravityGunState", function(data)
  if type(data) ~= "table" or data.requestId and data.requestId < requestId then return end
  holding, pending = data.held == true, false
  if holding then holdingRequest = data.requestId or requestId end
end)
game.onPointerDown(function(part)
  if holding or pending then request("drop")
  elseif part then request("grab", part) end
end)
game.onKey("q", function() if holding or pending then request("drop") end end)
game.every(.1, function()
  if pending and game.time()-requestedAt > 2 then pending = false end
  if not holding then return end
  local character = game.character()
  if not character or character.Humanoid.Health <= 0 then request("drop"); return end
  local eye = character.Head.Position
  local origin, direction = game.pointerRay()
  local depth = math.max(0, (eye.X-origin.X)*direction.X + (eye.Y-origin.Y)*direction.Y + (eye.Z-origin.Z)*direction.Z + HOLD_DISTANCE)
  local x, y, z = origin.X+direction.X*depth, origin.Y+direction.Y*depth, origin.Z+direction.Z*depth
  local dx, dy, dz = x-eye.X, y-eye.Y, z-eye.Z
  local length = math.sqrt(dx*dx+dy*dy+dz*dz)
  if length > 16 then x, y, z = eye.X+dx*16/length, eye.Y+dy*16/length, eye.Z+dz*16/length end
  game.fireServer("GravityGun", { action = "move", requestId = holdingRequest, x = x, y = y, z = z })
end)
