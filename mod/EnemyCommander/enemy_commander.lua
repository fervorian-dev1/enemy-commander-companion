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
local function resultPath()
  local path = commandPath()
  return path and path:gsub("commands%.txt$", "results.txt") or nil
end
local function battlePath()
  local path = commandPath()
  return path and path:gsub("commands%.txt$", "battle.txt") or nil
end
local function writeBattleState(ready)
  local path = battlePath()
  if not path then return end
  local f = io.open(path, "w")
  if f then f:write(ready and "ready" or "waiting"); f:close() end
end
local function reportResult(id, ok, summary)
  local path = resultPath()
  if not path then return end
  local f = io.open(path, "a")
  if f then
    summary = tostring(summary or ""):gsub("[\r\n|]", " ")
    f:write(tostring(id) .. "|" .. (ok and "ok" or "fail") .. "|" .. summary .. "\n")
    f:close()
  end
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
      local ok, summary = pcall(M.deploy, tonumber(lane) or 2, payload)
      if not ok then
        local reason = "Game error: " .. tostring(summary)
        cue("ENEMY ORDER FAILED · " .. reason)
        reportResult(id, false, reason)
      else
        reportResult(id, summary.ok, summary.text)
      end
    end
  end
  f:close()
end
function M.deploy(lane, payload)
  if not M.enabled then return {ok=false, text="Enemy Commander is disabled in the game"} end
  if not M.shouldTakeOver() or player.gameState ~= 0 then return {ok=false, text="Not in an active Classic survival battle"} end
  local x = ({ 3500, 5200, 6800, 8500, 10300 })[math.max(1, math.min(5, lane + 1))]
  local y = 100
  local deployed, failed = {}, {}
  local labels = {rifle="Rifle squad", elite="Stormtroopers", storm="Stormtroopers", sniper="Sniper team", mg="Machine-gun team", mortar="Mortar crew", sapper="Sappers", halftrack="Half-track", tank="Light tank", smoke="Smoke barrage", feint="Diversion"}
  for token in (payload .. ","):gmatch("(.-),") do
    local kind, amount = token:match("^([%w_]+)=(%d+)$")
    amount = tonumber(amount) or 0
    for _ = 1, math.min(amount, 4) do
      local ok, err = pcall(function()
        if kind == "tank" or kind == "halftrack" then
          if not (QM and QM.Vehicles and QM.Vehicles.spawn) then error("QuarterMaster vehicle spawning is unavailable") end
          local vehicle = QM.Vehicles.spawn(kind == "tank" and "panzer4" or "opel", x, y)
          if not vehicle then error("the game did not create the vehicle") end
        elseif kind == "smoke" then
          if type(smokeBlast) ~= "function" then error("the game's smoke function is unavailable") end
          smokeBlast(x, y)
        else
          local before = #(player.deployedTroops or {})
          spawnAxisTroops(x, y, "")
          local d = player.deployedTroops[#player.deployedTroops]
          if not d or #player.deployedTroops <= before then error("the game did not create the soldier") end
          if kind == "elite" or kind == "storm" then jagerify(d); d.game = true; d.skill = 25
          elseif kind == "sniper" then officify(d); d.game = true; d.skill = 35; d.detectRange = 1800
          elseif kind == "mg" then d.spec = "gunner"; weaponCreator(d.weapon, "mg42"); d.game = true
          elseif kind == "mortar" then d.spec = "mortarMan"; d.mortar = 3; d.game = true
          elseif kind == "sapper" then grenify(d); d.game = true
          elseif kind == "feint" then d.health = 30; d.maxHealth = 30; d.skill = 2; d.game = true
          else d.game = true end
        end
      end)
      if ok then deployed[#deployed + 1] = labels[kind] or kind
      else failed[#failed + 1] = (labels[kind] or kind) .. ": " .. tostring(err) end
      y = y + 34
    end
  end
  if #failed > 0 then
    local summary = #deployed > 0 and (table.concat(deployed, ", ") .. " deployed; " .. table.concat(failed, "; ") .. " failed") or table.concat(failed, "; ")
    cue((#deployed > 0 and "PARTIAL ENEMY ORDER · " or "ENEMY ORDER FAILED · ") .. summary)
    return {ok=#deployed > 0, text=summary}
  end
  local summary = table.concat(deployed, ", ")
  cue("ENEMY FORCE DEPLOYED · " .. summary .. " · LANE " .. tostring(lane + 1))
  return {ok=#deployed > 0, text=summary ~= "" and summary or "No units were created"}
end
function M.onWave()
  if player then player.currentWave = (player.currentWave or 0) + 1 end
end
function M.shouldTakeOver()
  return M.enabled and player and player.gameType == 1 and player.mnb2SubGame ~= 8
end
function M.update(dt)
  if not M.enabled then return end
  M.battlePoll = (M.battlePoll or 0) + dt
  if M.battlePoll >= 1 then
    M.battlePoll = 0
    writeBattleState(M.shouldTakeOver() and player.gameState == 0)
  end
  if not (M.shouldTakeOver() and player.gameState == 0) then return end
  M.elapsed = M.elapsed + dt
  M.cooldown = math.max(0, M.cooldown - dt)
  if M.elapsed >= 1 then M.elapsed = 0; M.funds = math.min(650, M.funds + 1.1) end
  -- Small queue files are safe to poll; only the host game process can spawn units.
  M.poll = (M.poll or 0) + dt
  if M.poll >= 0.5 then M.poll = 0; readCommands() end
end
function M.toggle()
  M.enabled = not M.enabled
  if M.enabled then
    local p = commandPath()
    if p then local f = io.open(p, "w"); if f then f:close() end end
    local results = resultPath()
    if results then local f = io.open(results, "w"); if f then f:close() end end
    M.lastId = 0
    writeBattleState(false)
  else
    writeBattleState(false)
  end
  setModeFile(M.enabled)
  cue(M.enabled and "Enemy Commander ARMED · start a fresh Classic survival run" or "Enemy Commander DISARMED")
end
function M.report()
  cue("Enemy Commander: " .. (M.enabled and (M.shouldTakeOver() and "CLASSIC READY" or "ARMED · start Classic") or "OFF") .. " · " .. math.floor(M.funds) .. " enemy points")
end
return M
