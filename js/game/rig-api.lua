-- Shared by native server VMs and browser LocalScripts. Bridge values as JSON,
-- so CFrames and remote payloads behave identically in both Luau runtimes.
local function quote(s)
  return '"'..string.gsub(s,'[%z\1-\31\\"]',function(c)
    local escapes={['"']='\\"',['\\']='\\\\',['\n']='\\n',['\r']='\\r',['\t']='\\t'}
    return escapes[c] or string.format('\\u%04x',string.byte(c))
  end)..'"'
end
function game.jsonEncode(value)
  local seen={}
  local function encode(v,depth)
    if depth>32 then error('JSON nesting limit exceeded') end
    local t=type(v)
    if t=='nil' then return 'null' elseif t=='boolean' then return tostring(v)
    elseif t=='number' then assert(v==v and math.abs(v)<math.huge,'Invalid JSON number');return tostring(v)
    elseif t=='string' then return quote(v) elseif t~='table' then error('Expected JSON-compatible data') end
    assert(not seen[v],'Cyclic JSON data');seen[v]=true
    local count=0;local array=true
    for k in pairs(v) do count+=1;if type(k)~='number' or k%1~=0 or k<1 then array=false end end
    if count~=#v then array=false end
    local out={}
    if array then for i=1,#v do out[#out+1]=encode(v[i],depth+1) end
    else for k,item in pairs(v) do assert(type(k)=='string','JSON object keys must be strings');out[#out+1]=quote(k)..':'..encode(item,depth+1) end end
    seen[v]=nil;return (array and '[' or '{')..table.concat(out,',')..(array and ']' or '}')
  end
  return encode(value,0)
end
function game.jsonDecode(s)
  if type(s)~='string' then return s end
  local i=1
  local function skip() local _,e=string.find(s,'^%s*',i);i=(e or i-1)+1 end
  local parse
  local function str()
    assert(string.sub(s,i,i)=='"','Expected JSON string');i+=1;local out={}
    while i<=#s do local c=string.sub(s,i,i);i+=1
      if c=='"' then return table.concat(out) elseif c=='\\' then
        local e=string.sub(s,i,i);i+=1;local escapes={['"']='"',['\\']='\\',['/']='/',b='\b',f='\f',n='\n',r='\r',t='\t'}
        if e=='u' then local cp=tonumber(string.sub(s,i,i+3),16);assert(cp,'Invalid JSON escape');i+=4
          if cp>=0xd800 and cp<=0xdbff and string.sub(s,i,i+1)=='\\u' then local low=tonumber(string.sub(s,i+2,i+5),16);if low and low>=0xdc00 and low<=0xdfff then cp=0x10000+(cp-0xd800)*0x400+low-0xdc00;i+=6 end end
          out[#out+1]=utf8.char(cp)
        else assert(escapes[e],'Invalid JSON escape');out[#out+1]=escapes[e] end
      else out[#out+1]=c end
    end error('Unterminated JSON string')
  end
  parse=function(depth)
    assert(depth<=32,'JSON nesting limit exceeded');skip();local c=string.sub(s,i,i)
    if c=='"' then return str() elseif c=='{' or c=='[' then
      local object=c=='{';local close=object and '}' or ']';local out={};i+=1;skip();if string.sub(s,i,i)==close then i+=1;return out end
      while true do skip();local key=object and str() or #out+1;if object then skip();assert(string.sub(s,i,i)==':','Expected colon');i+=1 end
        out[key]=parse(depth+1);skip();local sep=string.sub(s,i,i);i+=1;if sep==close then return out end;assert(sep==',','Expected comma')
      end
    elseif string.sub(s,i,i+3)=='true' then i+=4;return true elseif string.sub(s,i,i+4)=='false' then i+=5;return false elseif string.sub(s,i,i+3)=='null' then i+=4;return nil
    else local token=string.match(string.sub(s,i),'^%-?%d+%.?%d*[eE]?[+-]?%d*');assert(token,'Invalid JSON');i+=#token;return assert(tonumber(token),'Invalid number') end
  end
  local value=parse(0);skip();assert(i>#s,'Trailing JSON data');return value
end
Vector3={new=function(x,y,z)return {X=tonumber(x) or 0,Y=tonumber(y) or 0,Z=tonumber(z) or 0}end}
local cf={};cf.__index=function(f,k)if k=='Position' or k=='p' then return Vector3.new(f[1],f[2],f[3]) end;return cf[k]end
function CFrameNew(x,y,z)
 if type(x)=='table' then if x.X then return CFrameNew(x.X,x.Y,x.Z) end;return setmetatable(table.clone(x),cf) end
 return setmetatable({x or 0,y or 0,z or 0,1,0,0,0,1,0,0,0,1},cf)
end
CFrame={new=CFrameNew}
cf.__mul=function(a,b)
 local c=CFrameNew();for i=1,3 do c[i]=a[i];for k=1,3 do c[i]+=a[3+(i-1)*3+k]*b[k] end;for j=1,3 do c[3+(i-1)*3+j]=0;for k=1,3 do c[3+(i-1)*3+j]+=a[3+(i-1)*3+k]*b[3+(k-1)*3+j] end end end;return c
end
function cf:Inverse() local b=CFrameNew();for i=1,3 do for j=1,3 do b[3+(i-1)*3+j]=self[3+(j-1)*3+i] end;b[i]=0;for j=1,3 do b[i]-=b[3+(i-1)*3+j]*self[j] end end;return b end
function CFrame.Angles(x,y,z)
 local sx,cx,sy,cy,sz,cz=math.sin(x),math.cos(x),math.sin(y),math.cos(y),math.sin(z),math.cos(z)
 return CFrameNew({0,0,0,cy*cz,-cy*sz,sy,cx*sz+sx*sy*cz,cx*cz-sx*sy*sz,-sx*cy,sx*sz-cx*sy*cz,sx*cz+cx*sy*sz,cx*cy})
end
CFrame.identity=CFrameNew()
local proxy
local cache={}
local function get(user,id,key,generation)
 if generation and game.jsonDecode(__action('rigGet',user,'Character','Generation'))~=generation then return nil end
 return game.jsonDecode(__action('rigGet',user,id,key))
end
local methods={}
function methods:GetChildren()local out={};for _,id in ipairs(get(self._user,self._id,'Children',self._generation) or {}) do out[#out+1]=proxy(self._user,id) end;return out end
function methods:GetDescendants()local out={};for _,id in ipairs(get(self._user,self._id,'Descendants',self._generation) or {}) do out[#out+1]=proxy(self._user,id) end;return out end
local function normalized(s)return string.lower(string.gsub(s,' ',''))end
function methods:FindFirstChild(name,recursive) if get(self._user,'Character','Generation')~=self._generation then return nil end;local id=__action('findInstance',self._user,self._id,name,recursive==true,false);if id and id~=''then return proxy(self._user,id)end end
function methods:WaitForChild(name,timeout)local deadline=game.time()+(timeout or 10);repeat local found=self:FindFirstChild(name);if found then return found end;task.wait(.05)until game.time()>deadline end
function methods:FindFirstChildOfClass(class)local id=__action('findInstance',self._user,self._id,class,false,true);if id and id~=''then return proxy(self._user,id)end end
function methods:IsA(class)return self.ClassName==class or class=='Instance' or class=='BasePart' and self.ClassName=='Part' or class=='JointInstance' and (self.ClassName=='Motor6D' or self.ClassName=='Weld')end
function methods:Destroy()if get(self._user,'Character','Generation')~=self._generation then return false end;return __action('rigDestroy',self._user,self._id)end
local mt={__index=function(self,key)
 if key=='Id' then return self._id end
 if methods[key]then return methods[key]end
 local value=get(self._user,self._id,key,self._generation)
 if key=='CFrame' or key=='C0' or key=='C1' or key=='Transform' then return value and CFrameNew(value) end
 if key=='Position' then local f=get(self._user,self._id,'CFrame',self._generation);return f and Vector3.new(f[1],f[2],f[3])end
 if key=='Size' then return value and Vector3.new(value[1],value[2],value[3])end
 if key=='Part0' or key=='Part1' or key=='Parent' or key=='PrimaryPart' then return value and value~='' and proxy(self._user,value) or nil end
 if value~=nil then return value end;return methods.FindFirstChild(self,key)
end,__newindex=function(self,key,value)
 assert(get(self._user,'Character','Generation')==self._generation,'Character was respawned')
 if key=='Part0' or key=='Part1' or key=='Parent' or key=='PrimaryPart' then if type(value)=='table' then assert(value._user==self._user and value._generation==self._generation,'Cannot connect different characters');value=value._id end end
 if key=='Size' then value={value.X,value.Y,value.Z}end
 if key=='Position' then local f=get(self._user,self._id,'CFrame',self._generation);f[1],f[2],f[3]=value.X,value.Y,value.Z;value=f;key='CFrame'end
 assert(__action('rigSet',self._user,self._id,key,game.jsonEncode(value)),'Invalid or read-only rig property: '..key)
end}
proxy=function(user,id)
 local generation=get(user,'Character','Generation');local key=user..':'..tostring(generation)..':'..id
 if not cache[key]then cache[key]=setmetatable({_user=user,_id=id,_generation=generation},mt)end
 return cache[key]
end
function game.character(user)local id=user or game.userId();if get(id,'Character','ClassName')then return proxy(id,'Character')end end
function game.players()local out={};for _,user in ipairs(game.jsonDecode(__action('playersJson'))or{})do out[#out+1]={UserId=user,Character=game.character(user)}end;return out end
function game.createJoint(class,name,part0,part1,user)
 local id=user or type(part0)=='table' and part0._user or game.userId()
 if type(part0)=='table' then assert(part0.ClassName=='Part','Invalid Part0')end
 if type(part1)=='table' then assert(part1.ClassName=='Part' and part1._user==id,'Invalid Part1')end
 local a=type(part0)=='table' and part0._id or part0;local b=type(part1)=='table' and part1._id or part1
 local created=__action('rigCreate',id,class,name,a,b);assert(created,'Cannot create joint');return proxy(id,type(created)=='string' and created or name)
end
function game.createCharacterPart(name,size,pose,user)
 local id=user or game.userId();size=size or Vector3.new(1,1,1);pose=pose or CFrame.new()
 assert(__action('rigPart',id,name,game.jsonEncode({size.X,size.Y,size.Z}),game.jsonEncode(pose)),'Cannot create character part');return proxy(id,name)
end
function game.jointTransform(name,x,y,z,rx,ry,rz,user)local character=game.character(user);local joint=character and character:FindFirstChild(name,true);if joint then joint.Transform=CFrame.new(x,y,z)*CFrame.Angles(math.rad(rx or 0),math.rad(ry or 0),math.rad(rz or 0))end end
function game.jointEnabled(name,on,user)local character=game.character(user);local joint=character and character:FindFirstChild(name,true);if joint then joint.Enabled=on==true or on=='true'end end

function game.remoteField(key) if type(__eventPayload)=='table' then return __eventPayload[key] end;return __eventPayload end
function game.characterPartColor(name,color,user)local c=game.character(user);local part=c and c:FindFirstChild(name,true);if part then part.Color=color end end

function game.world() return proxy('@world','workspace') end
workspace=game.world()
function game.GetService(_,name)
 local services={Workspace='workspace',StarterGui='starterGui',ReplicatedStorage='replicatedStorage',ServerScriptService='serverScriptService',Lighting='lighting'}
 local id=assert(services[name],'Unknown service: '..tostring(name))
 if id=='serverScriptService' then assert(game.isServer(),'ServerScriptService is only available to server scripts') end
 return proxy('@world',id)
end
game.Lighting=game:GetService('Lighting')
function game.setLighting(key,value)
 local old=game.Lighting[key]
 assert(old~=nil,'Unknown Lighting property')
 if type(old)=='number' then value=assert(tonumber(value),'Expected a number')
 elseif type(old)=='boolean' then assert(type(value)=='boolean' or value=='true' or value=='false','Expected true or false');value=value==true or value=='true' end
 game.Lighting[key]=value
end
Instance={new=function(class,parent)
 local owner=parent and parent._user or '@world'
 local id=__action('instanceCreate',owner,class,parent and parent._id or 'workspace')
 assert(id and id~='','Unsupported instance class or parent')
 return proxy(owner,id)
end}

function game.getObject(id)if type(id)=='string' and get('@world',id,'ClassName')then return proxy('@world',id)end end
function game.getAssemblyParts(part)
 assert(game.isServer(),'getAssemblyParts is a server query')
 if part._user~='@world' then return {part} end
 local out={};for _,id in ipairs(game.jsonDecode(__action('assemblyParts',part._id)) or {})do out[#out+1]=proxy('@world',id)end;return out
end
function game.pointerRay()
 assert(not game.isServer(),'pointerRay is only available in a LocalScript')
 local ray=game.jsonDecode(__action('pointerRay'));return Vector3.new(ray.origin[1],ray.origin[2],ray.origin[3]),Vector3.new(ray.direction[1],ray.direction[2],ray.direction[3])
end
function game.raycast(origin,direction,distance,ignore,clearance)
 assert(game.isServer(),'raycast is a server query; use pointerRay for client aiming')
 local pad=type(clearance)=='number' and {clearance,clearance,clearance} or clearance and {clearance.X,clearance.Y,clearance.Z} or {0,0,0}
 local ignored={};if ignore then if ignore._id then ignored[1]=ignore.Id else for _,part in ipairs(ignore)do ignored[#ignored+1]=part.Id end end end
 local data=game.jsonDecode(__action('raycast',game.jsonEncode({origin.X,origin.Y,origin.Z}),game.jsonEncode({direction.X,direction.Y,direction.Z}),distance or 100,game.jsonEncode(ignored),game.jsonEncode(pad)))
 if data then return {Part=game.getObject(data.id),Position=Vector3.new(data.point[1],data.point[2],data.point[3]),Distance=data.distance}end
end
