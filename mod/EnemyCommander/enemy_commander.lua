-- Companion bridge for Mud and Blood's standalone classic mode.
-- Commands are appended by the local companion server to %APPDATA%/mnb/EnemyCommander/commands.txt.
local M = { enabled = false, elapsed = 0, lastId = 0, funds = 180, cooldown = 0 }
local function cue(s)
  print("[EnemyCommander] " .. s)
  if player and player.textCue then
    player.textCue[#player.textCue + 1] = { name = s, x = (player.screenx or 0) + 600, y = 300, alpha = 255 }
  end
end
local function commandPath()
  local base = os.getenv("APPDATA")
  if not base then return nil end
  return base .. "\\mnb\\EnemyCommander\\commands.txt"
end
local function setModeFile(value)
  local path = commandPath()
  if not path then return end
  local f = io.open(path:gsub("commands%.txt$", "mode.txt"), "w")
  if f then f:write(value and "on" or "off"); f:close() end
end
local function readCommands()
  local path = commandPath()
  if not path then return end
  local f = io.open(path, "r")
  if not f then return end
  for line in f:lines() do
    local id, lane, payload = line:match("^(%d+)|(%d+)|(.+)$")
    id = tonumber(id)
    if id and id > M.lastId then
      M.lastId = id
      M.deploy(tonumber(lane) or 2, payload)
    end
  end
  f:close()
end
function M.deploy(lane, payload)
  if not M.enabled or not player or player.gameState ~= 0 then return end
  local x = ({ 3500, 5200, 6800, 8500, 10300 })[math.max(1, math.min(5, lane + 1))]
  local y = 100
  for token in (payload .. ","):gmatch("(.-),") do
    local kind, amount = token:match("^([%w_]+)=(%d+)$")
    amount = tonumber(amount) or 0
    for _ = 1, math.min(amount, 4) do
      if kind == "tank" and QM and QM.Vehicles and QM.Vehicles.spawn then
        QM.Vehicles.spawn("panzer4", x, y)
      elseif kind == "halftrack" and QM and QM.Vehicles and QM.Vehicles.spawn then
        QM.Vehicles.spawn("opel", x, y)
      elseif kind == "smoke" then
        smokeBlast(x, y)
      elseif kind == "elite" or kind == "storm" then
        spawnAxisTroops(x, y, "")
        local d = player.deployedTroops[#player.deployedTroops]
        if d then jagerify(d); d.game = true; d.skill = 25 end
      elseif kind == "sniper" then
        spawnAxisTroops(x, y, "")
        local d = player.deployedTroops[#player.deployedTroops]
        if d then officify(d); d.game = true; d.skill = 35; d.detectRange = 1800 end
      elseif kind == "mg" then
        spawnAxisTroops(x, y, "")
        local d = player.deployedTroops[#player.deployedTroops]
        if d then d.spec = "gunner"; weaponCreator(d.weapon, "mg42"); d.game = true end
      elseif kind == "mortar" then
        spawnAxisTroops(x, y, "")
        local d = player.deployedTroops[#player.deployedTroops]
        if d then d.spec = "mortarMan"; d.mortar = 3; d.game = true end
      elseif kind == "sapper" then
        spawnAxisTroops(x, y, "")
        local d = player.deployedTroops[#player.deployedTroops]
        if d then grenify(d); d.game = true end
      elseif kind == "feint" then
        spawnAxisTroops(x, y, "")
        local d = player.deployedTroops[#player.deployedTroops]
        if d then d.health = 30; d.maxHealth = 30; d.skill = 2; d.game = true end
      else
        spawnAxisTroops(x, y, "")
        local d = player.deployedTroops[#player.deployedTroops]
        if d then d.game = true end
      end
      y = y + 34
    end
  end
  cue("Enemy force deployed · lane " .. tostring(lane + 1))
end
function M.onWave()
  if player then player.currentWave = (player.currentWave or 0) + 1 end
end
function M.update(dt)
  if not M.enabled then return end
  M.elapsed = M.elapsed + dt
  M.cooldown = math.max(0, M.cooldown - dt)
  if M.elapsed >= 1 then M.elapsed = 0; M.funds = math.min(650, M.funds + 1.1) end
  -- Small queue files are safe to poll; only the host game process can spawn units.
  M.poll = (M.poll or 0) + dt
  if M.poll >= 0.5 then M.poll = 0; readCommands() end
end
function M.toggle()
  M.enabled = not M.enabled
  if M.enabled and player and (player.gameType == 0 or player.mnb2SubGame == 8) then
    M.enabled = false
    cue("Use a fresh Classic survival run for Enemy Commander")
  end
  if M.enabled then
    local p = commandPath()
    if p then local f = io.open(p, "w"); if f then f:close() end end
    M.lastId = 0
  end
  setModeFile(M.enabled)
  cue(M.enabled and "Remote command mode ON · use a fresh Classic run" or "Remote command mode OFF")
end
function M.report()
  cue("Enemy Commander: " .. (M.enabled and "ON" or "OFF") .. " · " .. math.floor(M.funds) .. " enemy points")
end
return M
