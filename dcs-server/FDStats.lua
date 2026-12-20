--[[ ==========================================================
  FLYING DONKEYS — STATISTICHE DI VOLO (hook del server DCS)

  Da copiare in:
    <Saved Games>\<cartella del server DCS>\Scripts\Hooks\FDStats.lua
  (vedi dcs-server/ISTRUZIONI-STATISTICHE.md)

  Cosa fa:
    registra, per ogni pilota collegato al server (riconosciuto
    dall'UCID dell'account DCS, non dal nome), ore di volo per
    velivolo, sortite, decolli, atterraggi, appontaggi, kill per
    categoria, morti, eiezioni, schianti, fuoco amico e
    rifornimenti in volo (rifornimenti, contatti e tempo al tanker).

  Dove scrive:
    <Saved Games>\<cartella del server>\Logs\FD-Stats\
    un file .json per ogni missione giocata, da caricare nel
    portale admin del sito (scheda "Statistiche volo").

  Non installa nulla, non apre connessioni di rete e non
  modifica le missioni: legge solo gli eventi di gioco. Ogni
  funzione è protetta da pcall, quindi un errore dello script
  non può bloccare il server. Sui PC dei giocatori (client) non
  fa nulla.
  ========================================================== ]]

local FDStats = {
  VERSION = 2,
  AAR_POLL_INTERVAL = 30, -- secondi reali tra una lettura e l'altra dei rifornimenti
  AAR_NEW_REFUEL_GAP = 300, -- sganciato per più di 5 minuti = nuovo rifornimento
  SAVE_INTERVAL = 300,   -- secondi reali tra un salvataggio e l'altro
  FOLDER = 'Logs\\FD-Stats\\'
}

local lfs = lfs or require('lfs')

local session = nil      -- missione in corso
local live = {}          -- stato per playerID: velivolo, slot, decollo
local typeCache = {}     -- typeName -> categoria
local shipCache = {}     -- nome base -> true/false (portaerei/nave)
local lastSave = 0
local aarInstalled = false
local aarLastPoll = 0
local aarAttempts = 0
local dirty = false


--[[ ----------------------------------------------------------
  UTILITY
  ---------------------------------------------------------- ]]

local function logInfo(message)
  pcall(log.write, 'FDSTATS', log.INFO, tostring(message))
end

local function logError(message)
  pcall(log.write, 'FDSTATS', log.ERROR, tostring(message))
end

local function isServer()
  local ok, result = pcall(DCS.isServer)
  return ok and result
end

local function modelTime()
  local ok, t = pcall(DCS.getModelTime)
  return ok and t or 0
end

local function playerInfo(id, field)
  if type(id) ~= 'number' or id < 0 then return nil end
  local ok, value = pcall(net.get_player_info, id, field)
  if ok then return value end
  return nil
end

-- Esegue codice nell'ambiente della missione e restituisce il
-- risultato come stringa (o nil se non disponibile)
local function serverEval(code)
  local ok, result = pcall(net.dostring_in, 'server', code)
  if ok and type(result) == 'string' then return result end
  return nil
end


--[[ ----------------------------------------------------------
  CATEGORIE: aereo, elicottero, terra, nave, struttura
  ---------------------------------------------------------- ]]

local CATEGORY = { [0] = 'air', [1] = 'heli', [2] = 'ground', [3] = 'ship', [4] = 'structure' }

local function classifyType(typeName)
  if type(typeName) ~= 'string' or typeName == '' then return 'other' end
  if typeCache[typeName] then return typeCache[typeName] end

  local result = serverEval(string.format([[
    local d = Unit.getDescByName(%q)
    if d and d.category then return tostring(d.category) end
    if StaticObject and StaticObject.getDescByName then
      local s = StaticObject.getDescByName(%q)
      if s then return "4" end
    end
    return ""
  ]], typeName, typeName))

  local category = CATEGORY[tonumber(result or '')] or 'other'
  typeCache[typeName] = category
  return category
end

local function isFlyingType(typeName)
  local category = classifyType(typeName)
  -- se la categoria non è nota consideriamo il velivolo un aereo
  return category == 'air' or category == 'heli' or category == 'other'
end

-- Riconosce le basi "nave": portaerei, LHA, fregate con ponte
local SHIP_NAME_PATTERNS = {
  'cvn', 'lha', 'stennis', 'lincoln', 'roosevelt', 'washington',
  'truman', 'forrestal', 'tarawa', 'kuznetsov', 'invincible',
  'hermes', 'carrier', 'portaerei', 'kuznecow', 'vinson'
}

local function isShipBase(name)
  if type(name) ~= 'string' or name == '' then return false end
  if shipCache[name] ~= nil then return shipCache[name] end

  local result = serverEval(string.format([[
    local ab = Airbase.getByName(%q)
    if ab then
      local d = ab:getDesc()
      if d and d.category == Airbase.Category.SHIP then return "1" end
      return "0"
    end
    local u = Unit.getByName(%q)
    if u and u:getDesc().category == Unit.Category.SHIP then return "1" end
    return "0"
  ]], name, name))

  local ship = result == '1'

  if not ship then
    local lower = string.lower(name)
    for _, pattern in ipairs(SHIP_NAME_PATTERNS) do
      if string.find(lower, pattern, 1, true) then
        ship = true
        break
      end
    end
  end

  shipCache[name] = ship
  return ship
end


--[[ ----------------------------------------------------------
  DATI DELLA MISSIONE
  ---------------------------------------------------------- ]]

local function newSession()
  local missionName = ''
  pcall(function() missionName = DCS.getMissionName() or '' end)

  local theatre = ''
  pcall(function() theatre = DCS.getCurrentMission().mission.theatre or '' end)

  local safeName = string.gsub(missionName, '[^%w%-_]+', '_')
  local id = os.date('%Y-%m-%d_%H-%M-%S') .. '_' .. string.sub(safeName, 1, 60)

  session = {
    id = id,
    mission = missionName,
    theatre = theatre,
    start = os.date('%Y-%m-%d %H:%M:%S'),
    players = {},
    nameToUcid = {}
  }
  live = {}
  aarInstalled = false
  aarAttempts = 0
  aarLastPoll = 0
  dirty = false
  lastSave = os.time()

  logInfo('Nuova missione: ' .. id)
end

local function getRecord(id)
  if not session then return nil end

  local ucid = playerInfo(id, 'ucid')
  if not ucid or ucid == '' then return nil end

  local rec = session.players[ucid]

  if not rec then
    rec = {
      ucid = ucid,
      name = '',
      aircraft = {},       -- typeName -> secondi in volo
      sorties = 0,
      takeoffs = 0,
      landings = 0,
      traps = 0,           -- appontaggi
      kills = { air = 0, heli = 0, ground = 0, ship = 0, structure = 0, other = 0 },
      pvp = 0,
      deaths = 0,
      ejections = 0,
      crashes = 0,
      friendlyFire = 0,
      teamKills = 0,
      refuels = 0,         -- rifornimenti in volo
      refuelContacts = 0,  -- agganci (sonda/boom)
      refuelSeconds = 0    -- tempo agganciato al tanker
    }
    session.players[ucid] = rec
  end

  rec.name = playerInfo(id, 'name') or rec.name
  if rec.name ~= '' then session.nameToUcid[rec.name] = ucid end
  dirty = true
  return rec
end

local function slotState(id, slotID)
  local unitType = nil
  if slotID and slotID ~= '' then
    pcall(function() unitType = DCS.getUnitType(slotID) end)
  end

  return {
    type = unitType,
    flying = unitType ~= nil and unitType ~= '' and isFlyingType(unitType),
    slotTime = modelTime(),
    flewInSlot = false
  }
end

-- Stato del giocatore; se manca (es. script caricato a missione
-- già iniziata) lo ricostruisce dallo slot attuale
local function liveOf(id)
  if not live[id] then
    live[id] = slotState(id, playerInfo(id, 'slot'))
  end
  return live[id]
end


--[[ ----------------------------------------------------------
  VOLO: dal decollo all'atterraggio (o schianto/eiezione/morte)
  Se il pilota parte già in volo (air start) non c'è decollo:
  il volo si considera iniziato all'ingresso nello slot.
  ---------------------------------------------------------- ]]

local function startFlight(id, since)
  local l = liveOf(id)
  if l.airborneSince or not l.flying then return end

  local rec = getRecord(id)
  if not rec then return end

  l.airborneSince = since or modelTime()
  l.flewInSlot = true
  rec.sorties = rec.sorties + 1
end

-- Air start: evento di volo senza un decollo registrato
local function ensureAirborne(id)
  local l = liveOf(id)
  if not l.flying or l.airborneSince or l.flewInSlot then return end
  startFlight(id, l.slotTime)
end

local function endFlight(id)
  local l = live[id]
  if not l or not l.airborneSince then return end

  local seconds = modelTime() - l.airborneSince
  l.airborneSince = nil

  local rec = getRecord(id)
  if not rec or seconds <= 0 or seconds > 86400 then return end

  local aircraft = l.type or 'Sconosciuto'
  rec.aircraft[aircraft] = (rec.aircraft[aircraft] or 0) + seconds
end

local function endAllFlights()
  for id in pairs(live) do
    endFlight(id)
  end
end


--[[ ----------------------------------------------------------
  RIFORNIMENTI IN VOLO
  Gli eventi di rifornimento esistono solo nell'ambiente della
  missione: lì viene registrato un piccolo gestore che conta,
  per nome del giocatore, agganci e tempo agganciato. Lo script
  li legge ogni 30 secondi e li riporta sull'UCID del pilota.
  Più agganci a meno di 5 minuti l'uno dall'altro = un solo
  rifornimento.
  ---------------------------------------------------------- ]]

local AAR_INSTALL = string.format([[
  if not FDStatsAAR then
    FDStatsAAR = { players = {} }
    local handler = {}
    function handler:onEvent(e)
      if not e then return end
      local started = e.id == world.event.S_EVENT_REFUELING
      local stopped = e.id == world.event.S_EVENT_REFUELING_STOP
      if not started and not stopped then return end
      local unit = e.initiator
      if not unit or not unit.getPlayerName then return end
      local ok, name = pcall(unit.getPlayerName, unit)
      if not ok or not name then return end
      local p = FDStatsAAR.players[name]
      if not p then
        p = { contacts = 0, refuels = 0, seconds = 0 }
        FDStatsAAR.players[name] = p
      end
      local now = timer.getTime()
      if started then
        if p.connectedAt and now - p.connectedAt < 600 then return end
        p.contacts = p.contacts + 1
        if not p.lastStop or now - p.lastStop > %d then p.refuels = p.refuels + 1 end
        p.connectedAt = now
      else
        if p.connectedAt then p.seconds = p.seconds + (now - p.connectedAt) end
        p.connectedAt = nil
        p.lastStop = now
      end
    end
    world.addEventHandler(handler)
  end
  return "ok"
]], FDStats.AAR_NEW_REFUEL_GAP)

local AAR_READ = [[
  if not FDStatsAAR then return "" end
  local out = {}
  local now = timer.getTime()
  for name, p in pairs(FDStatsAAR.players) do
    local seconds = p.seconds + (p.connectedAt and (now - p.connectedAt) or 0)
    out[#out + 1] = name .. "\t" .. p.contacts .. "\t" .. p.refuels .. "\t" .. math.floor(seconds)
  end
  return table.concat(out, "\n")
]]

local function installAAR()
  if aarInstalled or aarAttempts >= 10 then return end
  aarAttempts = aarAttempts + 1

  if serverEval(AAR_INSTALL) == 'ok' then
    aarInstalled = true
    logInfo('Conteggio rifornimenti in volo attivo')
  elseif aarAttempts >= 10 then
    logError('Impossibile attivare il conteggio dei rifornimenti in volo')
  end
end

local function pollAAR()
  if not session or not aarInstalled then return end

  local text = serverEval(AAR_READ)
  if not text or text == '' then return end

  -- nomi dei giocatori collegati in questo momento -> UCID
  local ok, ids = pcall(net.get_player_list)
  if ok and ids then
    for _, id in ipairs(ids) do
      local name = playerInfo(id, 'name')
      local ucid = playerInfo(id, 'ucid')
      if name and ucid then session.nameToUcid[name] = ucid end
    end
  end

  for line in string.gmatch(text, '[^\n]+') do
    local name, contacts, refuels, seconds = string.match(line, '^(.-)\t(%d+)\t(%d+)\t(%d+)$')
    local ucid = name and session.nameToUcid[name]
    local rec = ucid and session.players[ucid]

    if not rec and ucid and ok and ids then
      for _, id in ipairs(ids) do
        if playerInfo(id, 'ucid') == ucid then rec = getRecord(id) end
      end
    end

    if rec then
      local c, r, s = tonumber(contacts), tonumber(refuels), tonumber(seconds)
      if c ~= rec.refuelContacts or r ~= rec.refuels then dirty = true end
      rec.refuelContacts, rec.refuels, rec.refuelSeconds = c, r, s
    end
  end
end


--[[ ----------------------------------------------------------
  SALVATAGGIO JSON
  ---------------------------------------------------------- ]]

local ARRAY = {}

local function asArray(t)
  return setmetatable(t, ARRAY)
end

local function jsonString(s)
  local map = { ['"'] = '\\"', ['\\'] = '\\\\', ['\n'] = '\\n', ['\r'] = '\\r', ['\t'] = '\\t' }
  return '"' .. string.gsub(s, '[%c"\\]', function(c)
    return map[c] or string.format('\\u%04x', string.byte(c))
  end) .. '"'
end

local function encode(value)
  local t = type(value)

  if t == 'string' then return jsonString(value) end
  if t == 'number' then
    if value ~= value or value == math.huge or value == -math.huge then return '0' end
    return string.format('%.14g', value)
  end
  if t == 'boolean' then return value and 'true' or 'false' end

  if t == 'table' then
    local parts = {}

    if getmetatable(value) == ARRAY then
      for _, item in ipairs(value) do
        parts[#parts + 1] = encode(item)
      end
      return '[' .. table.concat(parts, ',') .. ']'
    end

    local keys = {}
    for k in pairs(value) do keys[#keys + 1] = tostring(k) end
    table.sort(keys)

    for _, k in ipairs(keys) do
      parts[#parts + 1] = jsonString(k) .. ':' .. encode(value[k])
    end
    return '{' .. table.concat(parts, ',') .. '}'
  end

  return 'null'
end

local function hasActivity(rec)
  if rec.sorties > 0 or rec.takeoffs > 0 or rec.landings > 0 then return true end
  if rec.deaths > 0 or rec.ejections > 0 or rec.crashes > 0 then return true end
  if rec.refuelContacts > 0 then return true end
  for _, n in pairs(rec.kills) do
    if n > 0 then return true end
  end
  return next(rec.aircraft) ~= nil
end

local function saveSession(final)
  if not session then return end

  pcall(pollAAR)

  local players = asArray({})

  for _, rec in pairs(session.players) do
    if hasActivity(rec) then
      players[#players + 1] = rec
    end
  end

  local data = {
    format = 'fd-stats',
    version = FDStats.VERSION,
    missionId = session.id,
    mission = session.mission,
    theatre = session.theatre,
    start = session.start,
    ['end'] = os.date('%Y-%m-%d %H:%M:%S'),
    complete = final and true or false,
    players = players
  }

  local folder = lfs.writedir() .. FDStats.FOLDER
  if not lfs.attributes(folder) then lfs.mkdir(folder) end

  local file, err = io.open(folder .. session.id .. '.json', 'w')
  if not file then
    logError('Impossibile scrivere il file: ' .. tostring(err))
    return
  end

  file:write(encode(data))
  file:close()

  dirty = false
  lastSave = os.time()
end


--[[ ----------------------------------------------------------
  EVENTI DI GIOCO
  ---------------------------------------------------------- ]]

local events = {}

events.change_slot = function(id, slotID)
  endFlight(id)
  live[id] = slotState(id, slotID)
end

events.disconnect = function(id)
  endFlight(id)
  live[id] = nil
end

events.takeoff = function(id)
  local rec = getRecord(id)
  if not rec then return end

  rec.takeoffs = rec.takeoffs + 1
  startFlight(id)
end

events.landing = function(id, unitMissionID, airdromeName)
  local rec = getRecord(id)
  if not rec then return end

  ensureAirborne(id)

  rec.landings = rec.landings + 1
  if isShipBase(airdromeName) then
    rec.traps = rec.traps + 1
  end

  endFlight(id)
end

events.crash = function(id)
  local rec = getRecord(id)
  if not rec then return end

  ensureAirborne(id)
  rec.crashes = rec.crashes + 1
  endFlight(id)
end

events.eject = function(id)
  local rec = getRecord(id)
  if not rec then return end

  ensureAirborne(id)
  rec.ejections = rec.ejections + 1
  endFlight(id)
end

events.pilot_death = function(id)
  local rec = getRecord(id)
  if not rec then return end

  ensureAirborne(id)
  rec.deaths = rec.deaths + 1
  endFlight(id)
end

events.kill = function(killerID, killerType, killerSide, victimID, victimType, victimSide)
  if killerID == victimID then return end

  local rec = getRecord(killerID)
  if not rec then return end

  ensureAirborne(killerID)

  if killerSide ~= nil and killerSide == victimSide then
    rec.teamKills = rec.teamKills + 1
    return
  end

  local category = classifyType(victimType)
  rec.kills[category] = (rec.kills[category] or 0) + 1

  if playerInfo(victimID, 'ucid') then
    rec.pvp = rec.pvp + 1
  end
end

events.friendly_fire = function(id)
  local rec = getRecord(id)
  if not rec then return end
  rec.friendlyFire = rec.friendlyFire + 1
end

events.mission_end = function()
  endAllFlights()
  saveSession(true)
end


--[[ ----------------------------------------------------------
  CALLBACK DCS
  ---------------------------------------------------------- ]]

local callbacks = {}

function callbacks.onSimulationStart()
  if not isServer() then return end
  local ok, err = pcall(newSession)
  if not ok then logError(err) end
end

function callbacks.onSimulationStop()
  if not isServer() or not session then return end
  local ok, err = pcall(function()
    endAllFlights()
    saveSession(true)
    session = nil
    live = {}
  end)
  if not ok then logError(err) end
end

function callbacks.onGameEvent(eventName, ...)
  if not session or not isServer() then return end

  local handler = events[eventName]
  if not handler then return end

  local ok, err = pcall(handler, ...)
  if not ok then logError(eventName .. ': ' .. tostring(err)) end
end

function callbacks.onSimulationFrame()
  if not session then return end

  -- Rifornimenti: attivazione (ritentata se la missione non è pronta)
  -- e lettura periodica dei contatori
  if os.time() - aarLastPoll >= FDStats.AAR_POLL_INTERVAL then
    aarLastPoll = os.time()
    pcall(installAAR)
    pcall(pollAAR)
  end

  if not dirty then return end
  if os.time() - lastSave < FDStats.SAVE_INTERVAL then return end

  local ok, err = pcall(saveSession, false)
  if not ok then
    lastSave = os.time()
    logError(err)
  end
end

DCS.setUserCallbacks(callbacks)
logInfo('FDStats v' .. FDStats.VERSION .. ' caricato')
