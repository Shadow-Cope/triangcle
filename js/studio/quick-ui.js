/* Bundled Quick UI plugin. The code is loaded as a Studio plugin. */
window.QUICK_UI_PLUGIN_CODE = String.raw`
local currentWindow = nil

local function openQuickUI()
  if currentWindow and studio.ui.get(currentWindow) ~= "" then
    studio.ui.show(currentWindow, true)
    return
  end
  local win = studio.ui.window("Quick UI", 440, 650)
  currentWindow = win
  studio.ui.onClose(win, function()
    currentWindow = nil
  end)
local status = studio.ui.label(win, "Choose a UI object to edit, or create one below.")
studio.ui.set(status, "FontSize", 11)
studio.ui.set(status, "TextColor", "#8fb7d9")

local selected = ""
local refreshList, loadSelected, applyEdit

local top = studio.ui.row(win)
local picker = studio.ui.dropdown(top, "", "")
studio.ui.set(picker, "Width", "210px")
studio.ui.button(top, "Refresh", function()
  refreshList(selected)
end)
studio.ui.button(top, "Delete", function()
  if selected == "" then
    studio.ui.set(status, "Text", "Select a UI object first.")
    return
  end
  local name = selected
  if studio.deleteGui(name) then
    selected = ""
    refreshList()
    studio.ui.set(status, "Text", "Deleted " .. name)
  else
    studio.ui.set(status, "Text", "Could not delete " .. name)
  end
end)

local count = studio.ui.label(win, "0 UI objects")
studio.ui.set(count, "FontSize", 10)
studio.ui.set(count, "TextColor", "#7f8b96")

local create = studio.ui.frame(win)
local createTitle = studio.ui.label(create, "Create object")
studio.ui.set(createTitle, "Bold", true)
local classPick = studio.ui.dropdown(create, "ScreenGui,Frame,TextLabel,TextButton,TextBox,ImageLabel,ImageButton,ScrollingFrame,Folder,UICorner,UIStroke,UIGradient,UIPadding,UIListLayout,UIGridLayout,UIAspectRatioConstraint,UIScale", "Frame")
local nameInput = studio.ui.input(create, "Name")
local parentPick = studio.ui.dropdown(create, "StarterGUI", "StarterGUI")

local createButton = studio.ui.button(create, "Create", function()
  local cls = studio.ui.get(classPick)
  local name = studio.ui.get(nameInput)
  local parent = studio.ui.get(parentPick)
  if cls == "" then cls = "Frame" end
  if cls ~= "ScreenGui" then
    if parent == "" or parent == "StarterGUI" then
      local existing = ""
      for i = 1, studio.guiCount() do
        local n = studio.guiName(i)
        if studio.guiClass(n) == "ScreenGui" then existing = n; break end
      end
      if existing ~= "" then
        parent = existing
      else
        parent = studio.addGui("ScreenGui", "QuickUI", "")
      end
      if parent == "" then
        studio.ui.set(status, "Text", "Could not create a ScreenGui.")
        return
      end
    end
  else
    parent = ""
  end
  local made = studio.addGui(cls, name, parent)
  if made == "" then
    studio.ui.set(status, "Text", "Could not create " .. cls .. ". Check the parent.")
    return
  end
  selected = made
  refreshList(made)
  loadSelected(made)
  studio.ui.set(status, "Text", "Created " .. made)
end)

local edit = studio.ui.frame(win)
local editTitle = studio.ui.label(edit, "Selected object")
studio.ui.set(editTitle, "Bold", true)
local classLabel = studio.ui.label(edit, "No object selected")
studio.ui.set(classLabel, "FontSize", 10)
studio.ui.set(classLabel, "TextColor", "#8f9aa5")

local position = studio.ui.input(edit, "Position")
local size = studio.ui.input(edit, "Size")
local anchor = studio.ui.input(edit, "AnchorPoint")
local rotation = studio.ui.input(edit, "Rotation")
local bgColor = studio.ui.input(edit, "BackgroundColor3")
local bgTransparency = studio.ui.input(edit, "BackgroundTransparency")
local textValue = studio.ui.input(edit, "Text")
local placeholderText = studio.ui.input(edit, "PlaceholderText")
local textColor = studio.ui.input(edit, "TextColor3")
local textSize = studio.ui.input(edit, "TextSize")
local textScaled = studio.ui.checkbox(edit, "TextScaled", false)
local imageValue = studio.ui.input(edit, "Image ID or URL")
local visible = studio.ui.checkbox(edit, "Visible", true)

local anchorRow = studio.ui.row(edit)
studio.ui.button(anchorRow, "Center", function()
  if selected == "" then return end
  studio.ui.set(anchor, "Value", "0.5, 0.5")
  studio.setGui(selected, "AnchorPoint", "0.5, 0.5")
  studio.ui.set(status, "Text", "AnchorPoint: 0.5, 0.5")
end)
studio.ui.button(anchorRow, "Top left", function()
  if selected == "" then return end
  studio.ui.set(anchor, "Value", "0, 0")
  studio.setGui(selected, "AnchorPoint", "0, 0")
  studio.ui.set(status, "Text", "AnchorPoint: 0, 0")
end)
studio.ui.button(anchorRow, "Top right", function()
  if selected == "" then return end
  studio.ui.set(anchor, "Value", "1, 0")
  studio.setGui(selected, "AnchorPoint", "1, 0")
  studio.ui.set(status, "Text", "AnchorPoint: 1, 0")
end)
studio.ui.button(anchorRow, "Bottom", function()
  if selected == "" then return end
  studio.ui.set(anchor, "Value", "0.5, 1")
  studio.setGui(selected, "AnchorPoint", "0.5, 1")
  studio.ui.set(status, "Text", "AnchorPoint: 0.5, 1")
end)

studio.ui.button(edit, "Apply changes", function()
  applyEdit()
end)

local mods = studio.ui.frame(win)
local modsTitle = studio.ui.label(mods, "Add modifier")
studio.ui.set(modsTitle, "Bold", true)
local modRow = studio.ui.row(mods)
local modClasses = {"UICorner", "UIStroke", "UIGradient", "UIPadding", "UIListLayout", "UIGridLayout", "UIAspectRatioConstraint", "UIScale"}
for _, cls in ipairs(modClasses) do
  studio.ui.button(modRow, cls, function()
    if selected == "" then
      studio.ui.set(status, "Text", "Select a parent object first.")
      return
    end
    local made = studio.addGui(cls, cls, selected)
    if made == "" then
      studio.ui.set(status, "Text", "Could not add " .. cls .. ".")
    else
      refreshList(selected)
      studio.ui.set(status, "Text", "Added " .. cls .. " to " .. selected)
    end
  end)
end

local imageRow = studio.ui.row(win)
studio.ui.button(imageRow, "Choose image", function()
  if selected == "" then
    studio.ui.set(status, "Text", "Select an ImageLabel or ImageButton first.")
    return
  end
  studio.ui.chooseImage(function(src, fileName)
    if studio.setGui(selected, "Image", src) then
      studio.ui.set(imageValue, "Value", src)
      studio.ui.set(status, "Text", "Imported " .. fileName)
    else
      studio.ui.set(status, "Text", "Image was not applied.")
    end
  end)
end)

local function buildOptions()
  local names = {}
  for i = 1, studio.guiCount() do
    local name = studio.guiName(i)
    if name ~= "" then names[#names + 1] = name end
  end
  return names
end

function refreshList(selectName)
  local names = buildOptions()
  studio.ui.set(picker, "Options", table.concat(names, "\n"))
  if selectName and selectName ~= "" then studio.ui.set(picker, "Value", selectName) end
  studio.ui.set(count, "Text", #names .. " UI objects")
  local parents = {"StarterGUI"}
  for _, name in ipairs(names) do
    local cls = studio.guiClass(name)
    if cls == "ScreenGui" or cls == "Frame" or cls == "ScrollingFrame" or cls == "Folder" then
      parents[#parents + 1] = name
    end
  end
  studio.ui.set(parentPick, "Options", table.concat(parents, "\n"))
  local firstScreen = ""
  for _, name in ipairs(names) do
    if studio.guiClass(name) == "ScreenGui" then firstScreen = name; break end
  end
  studio.ui.set(parentPick, "Value", firstScreen ~= "" and firstScreen or "StarterGUI")
end

function loadSelected(name)
  if name == "" or not studio.guiExists(name) then
    selected = ""
    studio.ui.set(classLabel, "Text", "No object selected")
    studio.ui.set(status, "Text", "Select a UI object.")
    return
  end
  selected = name
  local cls = studio.guiClass(name)
  studio.ui.set(picker, "Value", name)
  studio.ui.set(classLabel, "Text", name .. " · " .. cls .. " · parent " .. studio.guiParent(name))
  studio.ui.set(position, "Value", studio.getGui(name, "Position"))
  studio.ui.set(size, "Value", studio.getGui(name, "Size"))
  studio.ui.set(anchor, "Value", studio.getGui(name, "AnchorPoint"))
  studio.ui.set(rotation, "Value", tostring(studio.getGui(name, "Rotation")))
  studio.ui.set(bgColor, "Value", studio.getGui(name, "BackgroundColor3"))
  studio.ui.set(bgTransparency, "Value", tostring(studio.getGui(name, "BackgroundTransparency")))
  studio.ui.set(textValue, "Value", studio.getGui(name, "Text"))
  studio.ui.set(placeholderText, "Value", studio.getGui(name, "PlaceholderText"))
  studio.ui.set(textColor, "Value", studio.getGui(name, "TextColor3"))
  studio.ui.set(textSize, "Value", tostring(studio.getGui(name, "TextSize")))
  studio.ui.set(textScaled, "Checked", studio.getGui(name, "TextScaled"))
  studio.ui.set(imageValue, "Value", studio.getGui(name, "Image"))
  studio.ui.set(visible, "Checked", studio.getGui(name, "Visible"))
  studio.selectGui(name)
  studio.ui.set(status, "Text", "Editing " .. name)
end

function applyEdit()
  if selected == "" or not studio.guiExists(selected) then
    studio.ui.set(status, "Text", "Select a UI object first.")
    return
  end
  local ok = true
  local posValue = studio.ui.get(position)
  if posValue ~= "" then ok = studio.setGui(selected, "Position", posValue) and ok end
  local sizeValue = studio.ui.get(size)
  if sizeValue ~= "" then ok = studio.setGui(selected, "Size", sizeValue) and ok end
  local anchorValue = studio.ui.get(anchor)
  if anchorValue ~= "" then ok = studio.setGui(selected, "AnchorPoint", anchorValue) and ok end
  if studio.ui.get(rotation) ~= "" then studio.setGui(selected, "Rotation", studio.ui.get(rotation)) end
  if studio.ui.get(bgColor) ~= "" then studio.setGui(selected, "BackgroundColor3", studio.ui.get(bgColor)) end
  if studio.ui.get(bgTransparency) ~= "" then studio.setGui(selected, "BackgroundTransparency", studio.ui.get(bgTransparency)) end
  if studio.ui.get(textValue) ~= "" then studio.setGui(selected, "Text", studio.ui.get(textValue)) end
  if studio.ui.get(placeholderText) ~= "" then studio.setGui(selected, "PlaceholderText", studio.ui.get(placeholderText)) end
  if studio.ui.get(textColor) ~= "" then studio.setGui(selected, "TextColor3", studio.ui.get(textColor)) end
  if studio.ui.get(textSize) ~= "" then studio.setGui(selected, "TextSize", studio.ui.get(textSize)) end
  studio.setGui(selected, "TextScaled", studio.ui.get(textScaled))
  if studio.ui.get(imageValue) ~= "" then studio.setGui(selected, "Image", studio.ui.get(imageValue)) end
  studio.setGui(selected, "Visible", studio.ui.get(visible))
  if ok then
    studio.ui.set(status, "Text", "Updated " .. selected)
  else
    studio.ui.set(status, "Text", "Some values could not be applied.")
  end
  studio.selectGui(selected)
end

studio.ui.onChange(picker, function(name)
  loadSelected(name)
end)

refreshList()
studio.ui.set(status, "Text", "Quick UI ready. Choose an object or create one.")
end

studio.addButton("Quick UI", openQuickUI)
if studio.storageGet("quickui_opened") ~= "1" then
  studio.storageSet("quickui_opened", "1")
  openQuickUI()
end
`;
