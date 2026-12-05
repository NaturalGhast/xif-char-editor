-----------------------------------
-- XI Forever Character Editor, in-game (server half), by NaturalGhast. Phase 0: hello and a read-only look.
--
-- The add-on (ingame/addon/xifedit) sends "!xifedit <action>" over the add-on channel (or as a typed line) and reads
-- the "xifedit:" lines this module answers with; it keeps them out of the chat log.
--
-- ONLY FOR YOUR OWN WORLD, PLAYED ON THIS PC. The command answers nothing but a refusal when:
--   * the character is a co-op visitor (it came from another world over the network);
--   * the world is hosting co-op (the launcher then points the game at a network address, so other PCs can play in it).
-- With hosting off, the launcher points every zone at 127.0.0.1: only a game on this PC can be in the world at all.
-- The add-on also refuses to run unless the game was started for a server on this PC (--server 127.0.0.1).
--
-- Install: copy this file to server/modules/custom/lua/xifedit.lua, add the line custom/lua/xifedit.lua to
-- server/modules/init.txt, and restart the world.
-----------------------------------
require('modules/module_utils')

local m = {} -- (a plain table: this file overrides nothing)

local VERSION = '0.1'
local PREFIX = 'xifedit:'
local COOP_CONFIG = 'modules/custom/lua/coop_config.lua'     -- written by the launcher at every PLAY

local JOBS = { 'WAR', 'MNK', 'WHM', 'BLM', 'RDM', 'THF', 'PLD', 'DRK', 'BST', 'BRD', 'RNG', 'SAM', 'NIN', 'DRG',
               'SMN', 'BLU', 'COR', 'PUP', 'DNC', 'SCH', 'GEO', 'RUN' }

local function line(player, text)
    player:printToPlayer(PREFIX .. text, xi.msg.channel.SYSTEM_3)
end

-- The world is private (not hosting co-op)? Read again at every command: the launcher rewrites it at every PLAY.
-- No file: the launcher never set co-op up, so every zone points at this PC. A file that can't be read: not private.
local function worldIsPrivate(load)
    local chunk = (load or loadfile)(COOP_CONFIG)
    if not chunk then
        return true
    end

    local ok, cfg = pcall(chunk)
    if not ok or type(cfg) ~= 'table' then
        return false
    end

    return cfg.hosting ~= true
end

local function isVisitor(player)
    if xi.coop and xi.coop.isGuest then
        return xi.coop.isGuest(player)
    end

    return player:getCharVar('COOP_GUEST') == 1
end

-- why this player may not use the editor (nil = may)
local function refusal(player, load)
    if player:getObjType() ~= xi.objType.PC then
        return 'notpc', 'Only a player character can use the character editor.'
    end

    if isVisitor(player) then
        return 'visitor', 'Visitors from another world cannot use the character editor here.'
    end

    if not worldIsPrivate(load) then
        return 'hosting', 'This world is open to co-op visitors: the character editor works only while it is private ' ..
            '(turn hosting off on the launcher\'s CO-OP page, then PLAY again).'
    end

    return nil
end

local function sendState(player)
    line(player, string.format('char|%s|%s|%d|%s|%d|%d|%d', player:getName(),
        JOBS[player:getMainJob()] or '?', player:getMainLvl(), JOBS[player:getSubJob()] or '-', player:getSubLvl(),
        player:getGil(), player:getLevelCap()))
    local parts = {}
    for id, abbr in ipairs(JOBS) do
        local level = player:getJobLevel(id) or 0
        if level > 0 then
            parts[#parts + 1] = abbr .. '=' .. level
        end
    end

    line(player, 'jobs|' .. table.concat(parts, ','))
    line(player, 'end|state')
end

local command = {}
command.cmdprops = { permission = 0, parameters = 's' } -- every player, on their own character only

command.onTrigger = function(player, action)
    action = string.lower(tostring(action or 'hello'))
    local code, why = refusal(player)
    if code then
        line(player, 'refused|' .. code .. '|' .. why)
        return
    end

    if action == 'hello' then
        line(player, 'hello|' .. VERSION .. '|private')
    elseif action == 'state' then
        sendState(player)
    else
        line(player, 'unknown|' .. action)
    end
end

xi.module.registerCommand('xifedit', command)

-- for the tests (tests/test_ingame.py): the guard on its own
m.refusal = refusal
m.worldIsPrivate = worldIsPrivate
m.command = command

return m
