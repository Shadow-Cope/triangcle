-- The same visual language as Studio, executed inside the server Luau sandbox.
local function number(v) return tonumber(v) or 0 end
local function variable(n) return game.getVar(n) or "" end
local function numeric(n) return number(variable(n)) end
local function compare(a, op, b)
  if op == "=" or op == "==" then return tostring(a) == tostring(b) or (tonumber(a) ~= nil and tonumber(a) == tonumber(b)) end
  if op == "!=" or op == "~=" then return not compare(a,"=",b) end
  if op == ">" then return number(a)>number(b) end
  if op == ">=" then return number(a)>=number(b) end
  if op == "<" then return number(a)<number(b) end
  if op == "<=" then return number(a)<=number(b) end
  if op == "contains" then return string.find(tostring(a),tostring(b),1,true) ~= nil end
  if op == "≠" then return not compare(a,"=",b) end
  if op == "≥" then return compare(a,">=",b) end
  if op == "≤" then return compare(a,"<=",b) end
  return false
end
local direct = {
  promptGamepass={"promptGamepass","passId"},setVar={"setVar","var","value"},changeVar={"changeVar","var","n"},
  setText={"text","target","text"},setTextVar={"textVar","target","var"},setProp={"guiProp","target","prop","value"},
  setVisible={"guiVisible","target","on"},setGuiColor={"guiColor","target","color"},setTextColor={"guiTextColor","target","color"},
  setGuiSize={"guiSize","target","x","y"},setGuiPos={"guiPos","target","x","y"},tweenGui={"tweenGui","target","x","y","n"},
  scrollTo={"scroll","target","x","y"},setTextSize={"guiTextSize","target","n"},setGuiRotation={"guiRotation","target","n"},
  setPartColor={"partColor","part","color"},setPartTransparency={"partTransparency","part","n"},setPartVisible={"partVisible","part","on"},
  setPartPos={"setPartPos","part","x","y","z"},movePart={"movePart","part","x","y","z"},setPartSize={"partSize","part","x","y","z"},
  rotatePart={"rotatePart","part","x","y","z"},rotatePartTo={"rotatePartTo","part","x","y","z"},destroyPart={"destroyPart","part"},
  tweenPart={"tweenPart","part","x","y","z","n"},setPartMaterial={"partMaterial","part","material"},setPartProp={"partProp","part","partProp","value"},
  setPromptProp={"promptProp","part","promptProp","value"},setPartGlow={"partGlow","part","on"},
  teleport={"teleport","x","y","z"},teleportToPart={"teleportPart","part"},damage={"damage","n"},heal={"heal","n"},kill={"kill"},respawn={"respawn"},
  setWalkSpeed={"walkSpeed","n"},setJumpPower={"jumpPower","n"},setGravity={"gravity","n"},forcefield={"forcefield","n"},
  setHealth={"setHealth","n"},setMaxHealth={"maxHealth","n"},pushPlayer={"launch","x","y","z"},
  pushPart={"pushPart","part","x","y","z"},setPartVelocity={"pushPart","part","x","y","z"},
  toast={"toast","text"},shakeCamera={"shake","n","strength"},flashScreen={"flash","color","n"},
  setFog={"fog","color","near","far"},setSky={"sky","color"},
  explodeAt={"explodeAt","x","y","z","radius","force"},explodePart={"explodePart","part","radius","force"},
  spawnParticleBurst={"particleBurst","x","y","z","color","count","speed","size","life","gravity"},
  spawnBeam={"beam","x","y","z","x2","y2","z2","color","seconds"},
  attachLight={"addLight","part","PointLight","color","n","radius"},
  addLight={"addLight","part","lightType","color","n","radius","face","angle"},setLight={"setLight","light","lightProp","value"},removeLight={"removeLight","light"},
  print={"print","text"},
}
local aliases={partColor="setPartColor",partTrans="setPartTransparency",setGuiBg="setGuiColor",setGuiTextColor="setTextColor",setGuiTextSize="setTextSize",teleportPart="teleportToPart",walkSpeed="setWalkSpeed",jumpPower="setJumpPower",shakeScreen="shakeCamera",launchPlayer="pushPlayer",setInvisible="invisible",setFov="fov"}
direct.setGuiBgTransparency={"guiBgTransparency","target","n"};direct.setGuiTextTransparency={"guiTextTransparency","target","n"}
direct.addLight={"addLight","part","type","color","brightness","range"};direct.setLight={"setLight","part","prop","value"};direct.removeLight={"removeLight","part"}
direct.damageNear={"damageNear","x","y","z","radius","damage"};direct.pushPartsNear={"pushPartsNear","x","y","z","radius","force"}
direct.freezePlayer={"freeze","seconds"};direct.invisible={"invisible","on"};direct.fov={"fov","n"}
direct.shakeCamera={"shake","n","seconds"};direct.shakeScreen=direct.shakeCamera;direct.flashScreen={"flash","color","seconds"}
direct.setInvisible=direct.invisible;direct.setFov=direct.fov
for name,target in pairs(aliases) do direct[name]=direct[target] end
local function action(spec,a,vars)
  local args={spec[1]}
  for i=2,#spec do local k=spec[i];local value=a[k];if value==nil then value=k end;if vars and vars[k] then value=variable(a[k]) end;args[#args+1]=value end
  return __action(table.unpack(args))
end
local function mathop(a,op,b)
  if op=="+" then return a+b elseif op=="-" then return a-b elseif op=="*" or op=="×" then return a*b elseif op=="/" or op=="÷" then return b~=0 and a/b or 0 elseif op=="%" then return b~=0 and a%b or 0 elseif op=="^" then return a^b end return 0
end
local run
run=function(blocks)
 for _,b in ipairs(blocks or {}) do
  local t,a=b.type,b.args or {}
  if t=="ifServer" then run(b.body)
  elseif t=="setLighting" then game.setLighting(a.lightingProp,a.value)
  elseif t=="setPrivateVar" then game.setPrivateVar(a.privateVar,a.value)
  elseif t=="getPrivateVar" then game.setVar(a.var,game.getPrivateVar(a.privateVar))
  elseif t=="setRemoteField" then game.setVar(a.var,game.remoteField(a.field))
  elseif t=="fireClient" then game.fireClient(a.userId or "",a.event,a.value)
  elseif t=="jointTransform" then game.jointTransform(a.joint,number(a.x),number(a.y),number(a.z),number(a.rx),number(a.ry),number(a.rz))
  elseif t=="jointEnabled" then game.jointEnabled(a.joint,a.on)
  elseif t=="characterPartColor" then game.characterPartColor(a.bodyPart,a.color)
  elseif t=="createCharacterJoint" then game.createJoint(a.jointClass,a.joint,a.bodyPart0,a.bodyPart1)
  else
  if t=="stop" then return end
  if direct[t] then action(direct[t],a)
  elseif t=="setCollide" or t=="setAnchored" then game.partProp(a.part,t=="setCollide" and "CanCollide" or "Anchored",a.on)
  elseif t=="show" or t=="hide" then game.guiVisible(a.target,t=="show")
  elseif t=="partShow" or t=="partHide" then game.partVisible(a.part,t=="partShow")
  elseif t=="flashGui" then game.guiVisible(a.target,true);task.delay(number(a.n),function()game.guiVisible(a.target,false)end)
  elseif t=="setPropVar" then game.guiProp(a.target,a.prop,variable(a.var))
  elseif t=="setGuiVisibleVar" then game.guiVisible(a.target,numeric(a.var)~=0 and tostring(variable(a.var))~="false")
  elseif t=="setGuiColorVar" then game.guiColor(a.target,variable(a.var))
  elseif t=="setGuiTextColorVar" then game.guiTextColor(a.target,variable(a.var))
  elseif t=="setGuiSizeVar" then game.guiSize(a.target,numeric(a.x),numeric(a.y))
  elseif t=="setGuiPosVar" then game.guiPos(a.target,numeric(a.x),numeric(a.y))
  elseif t=="tweenGuiVar" then game.tweenGui(a.target,numeric(a.x),numeric(a.y),number(a.n))
  elseif t=="setGuiRotationVar" then __action("guiRotation",a.target,numeric(a.var))
  elseif t=="setGuiTextSizeVar" then __action("guiTextSize",a.target,numeric(a.var))
  elseif t=="setGravityVar" or t=="walkSpeedVar" or t=="jumpPowerVar" or t=="damageVar" or t=="healVar" then __action(({setGravityVar="gravity",walkSpeedVar="walkSpeed",jumpPowerVar="jumpPower",damageVar="damage",healVar="heal"})[t],numeric(a.var))
  elseif t=="movePartVar" or t=="setPartPosVar" or t=="setPartSizeVar" or t=="rotatePartVar" or t=="tweenPartVar" or t=="destroyPartVar" or t=="partColorVar" or t=="partTransVar" then
    local name=variable(a.partVar);if t=="partColorVar" then game.partColor(name,a.color) elseif t=="partTransVar" then game.partTransparency(name,number(a.n)) else action(direct[aliases[string.sub(t,1,-4)] or string.sub(t,1,-4)],setmetatable({part=name},{__index=a})) end
  elseif t=="multiplyVar" or t=="divideVar" or t=="percentVar" then game.setVar(a.var,mathop(numeric(a.var2),t=="divideVar" and "/" or "*",t=="percentVar" and number(a.n)/100 or number(a.n)))
  elseif t=="roundVar" then local factor=10^math.clamp(number(a.n),0,6);game.setVar(a.var,math.round(numeric(a.var)*factor)/factor)
  elseif t=="floorVar" or t=="ceilVar" or t=="absVar" then game.setVar(a.var,({floorVar=math.floor,ceilVar=math.ceil,absVar=math.abs})[t](numeric(a.var)))
  elseif t=="toggleVar" then game.setVar(a.var,numeric(a.var)==0 and 1 or 0)
  elseif t=="randomDecimalVar" then game.setVar(a.var,game.random(number(a.min),number(a.max)))
  elseif t=="printVar" then print(variable(a.var))
  elseif t=="waitRandom" then task.wait(game.random(number(a.min),number(a.max)))
  elseif t=="repeatUntil" then while not compare(variable(a.var),a.op,a.value) do run(b.body);task.wait(.03) end
  elseif t=="ifVarBetween" then local n=numeric(a.var);run(n>=math.min(number(a.min),number(a.max)) and n<=math.max(number(a.min),number(a.max)) and b.body or b.elseBody)
  elseif t=="damageOverTime" or t=="healOverTime" then for i=1,math.clamp(number(a.seconds),1,60) do __action(t=="damageOverTime" and "damage" or "heal",number(a.n));task.wait(1) end
  elseif t=="wait" then task.wait(math.clamp(number(a.n),0,60))
  elseif t=="repeat" or t=="repeatVar" then for i=1,math.clamp(t=="repeat" and number(a.n) or numeric(a.var),0,1000) do run(b.body);task.wait(0) end
  elseif t=="repeatForever" then while true do run(b.body);task.wait(.03) end
  elseif t=="after" then task.delay(number(a.n),function()run(b.body)end)
  elseif t=="waitUntil" then while not compare(variable(a.var),a.op,a.value) do task.wait(.03) end
  elseif t=="ifUserId" or t=="ifNotUserId" or t=="ifUserInList" then
    local yes=game.isUser(a.userId)
    if t=="ifNotUserId" then yes=game.userId()~="" and not yes end
    if t=="ifUserInList" then yes=false;for id in string.gmatch(a.userIds or "","[^%s,;]+") do if game.isUser(id) then yes=true end end end
    run(yes and b.body or b.elseBody)
  elseif t=="ifOwnsGamepass" then run(game.ownsGamepass(a.passId) and b.body or b.elseBody)
  elseif t=="ifVar" or t=="ifVarVar" then run(compare(variable(a.var),a.op,t=="ifVarVar" and variable(a.var2) or a.value) and b.body or b.elseBody)
  elseif t=="if" then run(compare(__action("getProp",a.target,a.prop),a.op,a.value) and b.body or b.elseBody)
  elseif t=="ifTouching" then run(game.isTouching(a.part) and b.body or b.elseBody)
  elseif t=="ifPlayerNear" then run(game.distanceToPlayer(a.part)<=number(a.n) and b.body or b.elseBody)
  elseif t=="setVarUserId" then game.setVar(a.var,game.userId())
  elseif t=="setVarUserName" then game.setVar(a.var,game.userName())
  elseif t=="setVarToVar" then game.setVar(a.var,variable(a.var2))
  elseif t=="changeVarByVar" then game.changeVar(a.var,numeric(a.var2))
  elseif t=="setVarRandom" or t=="changeVarRandom" then local value=game.random(number(a.min),number(a.max));if t=="changeVarRandom" then game.changeVar(a.var,value) else game.setVar(a.var,value) end
  elseif t=="setVarRandomInt" then game.setVar(a.var,math.floor(game.random(number(a.min),number(a.max)+1)))
  elseif t=="setVarOp" or t=="setVarVarOp" then game.setVar(a.var,mathop(numeric(a.var2),a.mop,t=="setVarOp" and number(a.n) or numeric(a.var3)))
  elseif t=="clampVar" then game.setVar(a.var,math.clamp(numeric(a.var),number(a.min),number(a.max)))
  elseif t=="setVarMax" or t=="setVarMin" then game.setVar(a.var,(t=="setVarMax" and math.max or math.min)(numeric(a.var2),number(a.n)))
  elseif t=="setVarSin" or t=="setVarCos" or t=="setVarSqrt" or t=="setVarAbs" or t=="setVarFloor" or t=="setVarCeil" or t=="setVarRound" or t=="setVarSign" then
    local fn=({setVarSin=math.sin,setVarCos=math.cos,setVarSqrt=math.sqrt,setVarAbs=math.abs,setVarFloor=math.floor,setVarCeil=math.ceil,setVarRound=math.round,setVarSign=math.sign})[t];game.setVar(a.var,fn(numeric(a.var2)))
  elseif t=="setVarPow" or t=="setVarMod" then game.setVar(a.var,mathop(numeric(a.var2),t=="setVarPow" and "^" or "%",number(a.n)))
  elseif t=="setVarRoundTo" then local n=number(a.n);game.setVar(a.var,n~=0 and math.round(numeric(a.var2)/n)*n or numeric(a.var2))
  elseif t=="setVarString" then game.setVar(a.var,tostring(variable(a.var2))..tostring(a.text or ""))
  elseif t=="setVarLength" then game.setVar(a.var,#tostring(variable(a.var2)))
  elseif t=="setVarTime" then game.setVar(a.var,game.time())
  elseif t=="setVarPlayerX" or t=="setVarPlayerY" or t=="setVarPlayerZ" then game.setVar(a.var,(game.playerPos() or {})[({setVarPlayerX=1,setVarPlayerY=2,setVarPlayerZ=3})[t]] or 0)
  elseif t=="setVarPartX" or t=="setVarPartY" or t=="setVarPartZ" then game.setVar(a.var,(game.partPos(a.part) or {})[({setVarPartX=1,setVarPartY=2,setVarPartZ=3})[t]] or 0)
  elseif t=="setVarDistancePlayer" then game.setVar(a.var,game.distanceToPlayer(a.part))
  elseif t=="setVarDistanceParts" then local x,y=game.partPos(a.part),game.partPos(a.part2);local d=0;if x and y then for i=1,3 do d=d+(x[i]-y[i])^2 end end;game.setVar(a.var,math.sqrt(d))
  elseif t=="clonePart" then game.setVar(a.var,game.clonePart(a.part,number(a.x),number(a.y),number(a.z)))
  elseif t=="spawnPart" then game.setVar(a.var,game.spawnPart(number(a.shape),number(a.x),number(a.y),number(a.z),number(a.sx),number(a.sy),number(a.sz),a.color))
  elseif t=="spawnRock" then game.setVar(a.var,game.spawnPart(0,number(a.x),number(a.y),number(a.z),number(a.size),number(a.size),number(a.size),a.color))
  elseif t=="spawnFallingPart" then game.setVar(a.var,game.fallingPart(number(a.x),number(a.y),number(a.z),number(a.size),a.color,number(a.vx),number(a.vy),number(a.vz),number(a.damage)))
  elseif t=="spawnWater" or t=="spawnLava" then game.setVar(a.var,(t=="spawnWater" and game.water or game.lava)(number(a.x),number(a.y),number(a.z),number(a.sx),number(a.sy),number(a.sz)))
  elseif t=="spawnDebris" then for i=1,math.clamp(number(a.count),0,100) do local name=game.fallingPart(number(a.x),number(a.y),number(a.z),number(a.size),a.color,game.random(-12,12),game.random(5,20),game.random(-12,12));game.setVar(a.var,name) end
  elseif t=="renamePart" then __action("renamePart",a.part,a.text)
  elseif t=="deletePartsNear" then __action("deletePartsNear",number(a.x),number(a.y),number(a.z),number(a.radius))
  elseif t=="pulseGui" then for i=1,math.clamp(number(a.times),1,30) do game.guiVisible(a.target,false);task.wait(.12);game.guiVisible(a.target,true);task.wait(.12) end
  elseif string.sub(t,-3)=="Var" then
    local base=string.sub(t,1,-4);local spec=direct[base];if spec then local fields={};for _,k in ipairs({"x","y","z","n","var","value","color"}) do fields[k]=true end;action(spec,a,fields) else error("Unsupported variable block: "..t) end
  else error("Unsupported server block: "..t) end
  end
 end
end
local first=__blocks and __blocks[1]
if first then
 local kind,a=first.type,first.args or {};local body={};for i=2,#__blocks do body[#body+1]=__blocks[i] end
 local fire=function()run(body)end
 if kind=="onCharacterAdded" then game.onCharacterAdded(fire)
 elseif kind=="onServerEvent" then game.onServerEvent(a.event,fire)
 elseif kind=="onStart" then task.spawn(fire)
 elseif kind=="every" then game.every(number(a.n),fire)
 elseif kind=="onClick" then game.onClick(a.target,fire)
 elseif kind=="onTouch" or kind=="onTouchSelf" then game.onTouch(kind=="onTouchSelf" and __parentPart or a.part,fire)
 elseif kind=="onKey" then game.onKey(a.key,fire)
 elseif kind=="onPrompt" then game.onPrompt(a.part,fire)
 elseif kind=="onGamepassPurchased" then game.onGamepassPurchased(a.passId,fire)
 elseif kind=="onVariable" then local yes=false;game.every(.05,function()local next=compare(variable(a.var),a.op,a.value);if next and not yes then fire() end;yes=next end)
 elseif kind=="onVarChanged" then game.onVariable(a.var,fire)
 elseif kind=="onDeath" then game.onDeath(fire)
 elseif kind=="onRespawn" then game.onRespawn(fire)
 elseif kind=="onPlayerJoined" then game.onPlayerJoined(fire)
 elseif kind=="onHover" or kind=="onScroll" then game.onEvent(kind=="onHover" and "hover" or "scroll",a.target,fire)
 else task.spawn(function()run(__blocks)end) end
end
