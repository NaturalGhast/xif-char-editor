-----------------------------------
-- XI Forever Character Editor, in-game (server half), by NaturalGhast. Phase 2: gil, levels, the cap, and items.
--
-- The add-on (ingame/addon/xifedit) sends "!xifedit <action>" over the add-on channel (or as a typed line) and reads
-- the "xifedit:" lines this module answers with; it keeps them out of the chat log.
--
-- ONLY FOR YOUR OWN WORLD, PLAYED ON THIS PC. The command answers nothing but a refusal when:
--   * the server is not an XI: Forever Offline world started by its launcher: the launcher writes coop_config.lua at
--     every start and the world loads its co-op script (custom/late/coop.lua); a server without both is refused;
--   * the character is a co-op visitor (it came from another world over the network);
--   * the world is hosting co-op (the launcher then points the game at a network address, so other PCs can play in it).
-- With hosting off, the launcher points every zone at 127.0.0.1: only a game on this PC can be in the world at all.
-- The add-on also refuses to run unless the game was started for a server on this PC (--server 127.0.0.1).
--
-- Install: copy this file to server/modules/custom/late/xifedit.lua and restart the world. Every file in custom/late
-- loads (the launcher keeps that folder in modules/init.txt, as its last entry), so no init.txt line is needed, and a
-- launcher update that replaces init.txt leaves it alone.
-----------------------------------
require('modules/module_utils')

local m = {} -- (a plain table: this file overrides nothing)

local VERSION = '0.6'
local PREFIX = 'xifedit:'
local COOP_CONFIG = 'modules/custom/lua/coop_config.lua'     -- written by the launcher at every PLAY

local JOBS = { 'WAR', 'MNK', 'WHM', 'BLM', 'RDM', 'THF', 'PLD', 'DRK', 'BST', 'BRD', 'RNG', 'SAM', 'NIN', 'DRG',
               'SMN', 'BLU', 'COR', 'PUP', 'DNC', 'SCH', 'GEO', 'RUN' }

-- The game shows only the first 150 characters of a chat line: a longer answer goes on in "more|" lines, split
-- between words, and the add-on joins them up again.
local LINE_MAX = 140
local function line(player, text)
    local lead = ''
    repeat
        local room = LINE_MAX - #PREFIX - #lead
        local part, rest = text, ''
        if #text > room then
            local cut = text:sub(1, room + 1):match('^.*() ')   -- the last space that fits
            if cut == nil or cut <= 1 then
                cut = room + 1
            end

            part, rest = text:sub(1, cut - 1), (text:sub(cut):gsub('^ ', ''))
        end

        player:printToPlayer(PREFIX .. lead .. part, xi.msg.channel.SYSTEM_3)
        text, lead = rest, 'more|'
    until text == ''
end

-- The launcher's word on this world, read again at every command (it rewrites the file at every PLAY):
-- 'private', 'hosting', or nil when there is no such file, or one that can't be read (then this is no world the
-- XI: Forever Offline launcher started, or not one it can vouch for).
local function worldState(load)
    local chunk = (load or loadfile)(COOP_CONFIG)
    if not chunk then
        return nil
    end

    local ok, cfg = pcall(chunk)
    if not ok or type(cfg) ~= 'table' or type(cfg.hosting) ~= 'boolean' then
        return nil
    end

    return cfg.hosting and 'hosting' or 'private'
end

local function worldIsPrivate(load)
    return worldState(load) == 'private'
end

local function hasCoopScript()
    return type(xi.coop) == 'table' and type(xi.coop.isGuest) == 'function'
end

local function isVisitor(player)
    return xi.coop.isGuest(player) or player:getCharVar('COOP_GUEST') == 1
end

-- why this player may not use the editor (nil = may)
local function refusal(player, load)
    if player:getObjType() ~= xi.objType.PC then
        return 'notpc', 'Only a player character can use the character editor.'
    end

    local state = worldState(load)
    if state == nil or not hasCoopScript() then
        return 'notxifo', 'The character editor works only in an XI: Forever Offline world started from its launcher, ' ..
            'on this PC.'
    end

    if isVisitor(player) then
        return 'visitor', 'Visitors from another world cannot use the character editor here.'
    end

    if state ~= 'private' then
        return 'hosting', 'This world is open to co-op visitors: the character editor works only while it is private ' ..
            '(turn hosting off on the launcher\'s CO-OP page, then PLAY again).'
    end

    return nil
end

-- ---------------------------------------------------------------------------------------------- the world's rules
local GIL_MAX = 999999999
local GENKAI_STEPS = { 50, 55, 60, 65, 70, 75, 80, 85, 90, 95, 99 }
-- Limit Break quests (quest log, quest name) per cap; Blue Mage, Corsair and Puppetmaster break the 70 cap with one of
-- their own (scripts/quests/jeuno/LB*.lua and the jobs' quests)
local LIMIT_BREAK = {
    [55] = { 3, 'IN_DEFIANT_CHALLENGE' },  [60] = { 3, 'ATOP_THE_HIGHEST_MOUNTAINS' },
    [65] = { 3, 'WHENCE_BLOWS_THE_WIND' }, [70] = { 3, 'RIDING_ON_THE_CLOUDS' }, [75] = { 3, 'SHATTERING_STARS' },
    [80] = { 3, 'NEW_WORLDS_AWAIT' },      [85] = { 3, 'EXPANDING_HORIZONS' },   [90] = { 3, 'BEYOND_THE_STARS' },
    [95] = { 3, 'DORMANT_POWERS_DISLODGED' }, [99] = { 3, 'BEYOND_INFINITY' },
}
local LIMIT_BREAK_75_JOB = { [16] = { 6, 'THE_BEAST_WITHIN' }, [17] = { 6, 'BREAKING_THE_BONDS_OF_FATE' },
                             [18] = { 1, 'ACHIEVING_TRUE_POWER' } }
local QUEST_LOG_NAME = { [1] = 'bastok', [3] = 'jeuno', [6] = 'ahtUrhgan' }

local function setting(name, default)
    local main = xi.settings and xi.settings.main
    local v = main and tonumber(main[name])
    return v or default
end

local function maxLevel()
    return math.min(99, setting('MAX_LEVEL', 75))
end

local function capSteps()
    local first, last, steps = setting('INITIAL_LEVEL_CAP', 50), maxLevel(), {}
    for _, step in ipairs(GENKAI_STEPS) do
        if step >= first and step <= last then
            steps[#steps + 1] = step
        end
    end

    if #steps == 0 then
        steps[1] = last
    end

    return steps
end

local function comma(n)
    local s = tostring(n)
    while true do
        local t, k = s:gsub('^(%d+)(%d%d%d)', '%1,%2')
        s = t
        if k == 0 then
            return s
        end
    end
end

local function questId(entry)
    local ids = xi.quest and xi.quest.id and xi.quest.id[QUEST_LOG_NAME[entry[1]]]
    return ids and ids[entry[2]]
end

local function highestJobLevel(player)
    local top = 0
    for id = 1, #JOBS do
        top = math.max(top, player:getJobLevel(id) or 0)
    end

    return top
end

-- ---------------------------------------------------------------------------------------------- the state

-- ---------------------------------------------------------------------------------------------- the edits
-- Each returns what it did (a sentence for the window), or nil and why not. Like the desktop editor, they keep the
-- character one the game itself could have made: a cap above 50 comes with its Limit Break quests done, and a level
-- above the cap raises the cap with it.
local function levelsAreSynced(player)
    local fx = xi.effect or {}
    return (fx.LEVEL_SYNC and player:hasStatusEffect(fx.LEVEL_SYNC))
        or (fx.LEVEL_RESTRICTION and player:hasStatusEffect(fx.LEVEL_RESTRICTION))
end

local function raiseCap(player, target)
    local job, flagged = player:getMainJob(), {}
    for _, step in ipairs(capSteps()) do
        if step > player:getLevelCap() and step <= target then
            local entry = (step == 75 and LIMIT_BREAK_75_JOB[job]) or LIMIT_BREAK[step]
            local id = entry and questId(entry)
            if id then
                player:completeQuest(entry[1], id)
                flagged[#flagged + 1] = entry[2]
            end
        end
    end

    player:setLevelCap(target)
    return #flagged > 0 and (' (Limit Break quests done: ' .. #flagged .. ')') or ''
end

local function lowerCap(player, target)
    for _, step in ipairs(capSteps()) do
        if step > target and step <= player:getLevelCap() then
            local entries = { LIMIT_BREAK[step] }
            if step == 75 then
                for _, e in pairs(LIMIT_BREAK_75_JOB) do
                    entries[#entries + 1] = e
                end
            end

            for _, entry in ipairs(entries) do
                local id = questId(entry)
                if id and player:hasCompletedQuest(entry[1], id) then
                    player:delQuest(entry[1], id)
                end
            end
        end
    end

    player:setLevelCap(target)
end

local edits = {}

-- A requirement the game itself checks (a job at the old cap before a Limit Break, a job at 30 before an advanced
-- job, one of a Rare item): refused with "need|..." unless the change came with "force", the Bypass button.
local bypassing = false
local NEED = {}                       -- the marker an edit returns as its third value for such a refusal

local function need(text)
    return nil, text .. ' Bypass the requirement to do it anyway.', NEED
end

-- ---------------------------------------------------------------------------------------------- jobs
-- The quest that unlocks each advanced job, with the gesture key item and title it gives (and SMN's Carbuncle), as
-- the desktop editor flags them. Log names as xi.quest.id has them.
local JOB_UNLOCK = {
    [7] = { 'sandoria', 'A_KNIGHTS_TEST', 'JOB_GESTURE_PALADIN', 'TRIED_AND_TESTED_KNIGHT' },
    [8] = { 'bastok', 'BLADE_OF_DARKNESS', 'JOB_GESTURE_DARK_KNIGHT', 'DARK_SIDER' },
    [9] = { 'jeuno', 'PATH_OF_THE_BEASTMASTER', 'JOB_GESTURE_BEASTMASTER', 'ANIMAL_TRAINER' },
    [10] = { 'jeuno', 'PATH_OF_THE_BARD', 'JOB_GESTURE_BARD', 'WANDERING_MINSTREL' },
    [11] = { 'windurst', 'THE_FANGED_ONE', 'JOB_GESTURE_RANGER', 'THE_FANGED_ONE' },
    [12] = { 'outlands', 'FORGE_YOUR_DESTINY', 'JOB_GESTURE_SAMURAI', 'BUSHIDO_BLADE' },
    [13] = { 'bastok', 'AYAME_AND_KAEDE', 'JOB_GESTURE_NINJA', 'SHADOW_WALKER' },
    [14] = { 'sandoria', 'THE_HOLY_CREST', 'JOB_GESTURE_DRAGOON', 'HEIR_TO_THE_HOLY_CREST' },
    [15] = { 'windurst', 'I_CAN_HEAR_A_RAINBOW', 'JOB_GESTURE_SUMMONER', 'RAINBOW_WEAVER', 'CARBUNCLE' },
    [16] = { 'ahtUrhgan', 'AN_EMPTY_VESSEL', 'JOB_GESTURE_BLUE_MAGE', 'BEARER_OF_THE_MARK_OF_ZAHAK' },
    [17] = { 'ahtUrhgan', 'LUCK_OF_THE_DRAW', 'JOB_GESTURE_CORSAIR', 'SEAGULL_PHRATRIE_CREW_MEMBER' },
    [18] = { 'ahtUrhgan', 'NO_STRINGS_ATTACHED', 'JOB_GESTURE_PUPPETMASTER', 'PROUD_AUTOMATON_OWNER' },
}
local LOG_ID = { sandoria = 0, bastok = 1, windurst = 2, jeuno = 3, otherAreas = 4, outlands = 5, ahtUrhgan = 6,
                 crystalWar = 7, abyssea = 8, adoulin = 9, coalition = 10 }
local JOB_ERA = { [16] = 'TOAU', [17] = 'TOAU', [18] = 'TOAU', [19] = 'WOTG', [20] = 'WOTG', [21] = 'SOA', [22] = 'SOA' }
local SUBJOB_QUESTS = { { 'otherAreas', 'ELDER_MEMORIES' }, { 'otherAreas', 'THE_OLD_LADY' } }

local function jobId(word)
    local n = tonumber(word)
    if n then
        return JOBS[n] and n or nil
    end

    word = string.upper(tostring(word or ''))
    for id, abbr in ipairs(JOBS) do
        if abbr == word then
            return id
        end
    end

    return nil
end

local function jobInEra(job)
    local era = JOB_ERA[job]
    if era == nil then
        return true
    end

    local on = setting('ENABLE_' .. era, 0)
    return on ~= 0
end

local function hasJob(player, job)
    if job >= 1 and job <= 6 then
        return true
    end

    local ok, has = pcall(function() return player:hasJob(job) end)
    if ok and type(has) == 'boolean' then
        return has
    end

    return (player:getJobLevel(job) or 0) > 0
end

local function subjobUnlocked(player)
    local ok, has = pcall(function() return player:hasJob(0) end)
    if ok and type(has) == 'boolean' then
        return has
    end

    return player:getSubJob() ~= 0
end

local function flagQuest(player, logName, quest)
    local log = LOG_ID[logName]
    local ids = xi.quest and xi.quest.id and xi.quest.id[logName]
    local id = ids and ids[quest]
    if log and id and not player:hasCompletedQuest(log, id) then
        player:completeQuest(log, id)
        return true
    end

    return false
end

local function topLevelExcept(player, except)
    local top = 0
    for id = 1, #JOBS do
        if id ~= except then
            top = math.max(top, player:getJobLevel(id) or 0)
        end
    end

    return top
end

-- unlocks a job as its quest would; returns what it did (a list), or nil and why not
local function unlockJob(player, job, why)
    if hasJob(player, job) then
        return {}
    end

    local need = setting('ADVANCED_JOB_LEVEL', 30)
    if topLevelExcept(player, job) < need and not bypassing then
        return nil, 'Unlocking ' .. JOBS[job] .. ' needs another job at level ' .. need .. ' first (its quest can\'t ' ..
            'be started before then).', NEED
    end

    player:unlockJob(job)
    local did = { JOBS[job] .. ' unlocked' .. (why or '') .. '.' }
    local u = JOB_UNLOCK[job]
    if u then
        if flagQuest(player, u[1], u[2]) then
            did[#did + 1] = 'Its quest flagged complete.'
        end

        local ki = xi.keyItem and xi.keyItem[u[3]]
        if ki and not player:hasKeyItem(ki) then
            player:addKeyItem(ki)
            did[#did + 1] = 'Its gesture key item given.'
        end

        local title = xi.title and xi.title[u[4]]
        if title then
            pcall(function() player:addTitle(title) end)
        end

        local spell = u[5] and xi.magic and xi.magic.spell and xi.magic.spell[u[5]]
        if spell and not player:hasSpell(spell) then
            player:addSpell(spell, true, true)
            did[#did + 1] = 'Carbuncle learned.'
        end
    end

    return did
end

local function unlockSubjob(player)
    if subjobUnlocked(player) then
        return {}
    end

    local need = setting('SUBJOB_QUEST_LEVEL', 18)
    if highestJobLevel(player) < need and not bypassing then
        return nil, 'The support job quest needs a job at level ' .. need .. ' first.', NEED
    end

    player:unlockJob(0)
    local quest = player:getNation() == 2 and SUBJOB_QUESTS[2] or SUBJOB_QUESTS[1]
    flagQuest(player, quest[1], quest[2])
    return { 'Support jobs unlocked.' }
end

local function checkJob(word)
    local job = jobId(word)
    if job == nil then
        return nil, 'Unknown job ' .. tostring(word) .. '.'
    end

    if not jobInEra(job) then
        return nil, JOBS[job] .. " is not in this world's era."
    end

    return job
end

local function notBusy(player)
    if player:isEngaged() then
        return 'Not in the middle of a fight.'
    end

    if levelsAreSynced(player) then
        return 'Not while your level is synced or restricted.'
    end

    return nil
end

local function finish(did)
    return table.concat(did, ' ')
end

function edits.unlock(player, word)
    local job, err = checkJob(word)
    if not job then
        return nil, err
    end

    if job <= 6 then
        return JOBS[job] .. ' is a starting job: every character has it.'
    end

    if hasJob(player, job) then
        return JOBS[job] .. ' is already unlocked.'
    end

    local did, why, mark = unlockJob(player, job)
    if not did then
        return nil, why .. (mark and ' Bypass the requirement to do it anyway.' or ''), mark
    end

    return finish(did)
end

function edits.subjob(player)
    if subjobUnlocked(player) then
        return 'Support jobs are already unlocked.'
    end

    local did, why, mark = unlockSubjob(player)
    if not did then
        return nil, why .. ' Bypass the requirement to do it anyway.', mark
    end

    return finish(did)
end

function edits.main(player, word)
    local job, err = checkJob(word)
    if not job then
        return nil, err
    end

    local busy = notBusy(player)
    if busy then
        return nil, busy
    end

    if job == player:getMainJob() then
        return JOBS[job] .. ' is already the main job.'
    end

    local did, why, mark = unlockJob(player, job, ' (to make it the main job)')
    if not did then
        return nil, why .. (mark and ' Bypass the requirement to do it anyway.' or ''), mark
    end

    local old = JOBS[player:getMainJob()] or '-'
    if player:getSubJob() == job then
        player:changesJob(0)
        did[#did + 1] = 'Support job cleared (it was the new main job).'
    end

    if job == 18 and xi.petType and xi.petName and player:getAutomatonName() == '' then
        player:setPetName(xi.petType.AUTOMATON, xi.petName.MK_IV)
    end

    if player:getPet() then
        player:despawnPet()
    end

    player:changeJob(job)
    if (player:getMainLvl() or 0) < 1 then
        player:setLevel(1)
    end

    table.insert(did, 1, 'Main job ' .. old .. ' -> ' .. JOBS[job] .. '.')
    return finish(did)
end

function edits.sub(player, word)
    local busy = notBusy(player)
    if busy then
        return nil, busy
    end

    local w = string.lower(tostring(word or ''))
    if w == '' or w == 'none' or w == '-' or w == '0' then
        if player:getSubJob() == 0 then
            return 'There is no support job.'
        end

        local old = JOBS[player:getSubJob()]
        player:changesJob(0)
        return 'Support job ' .. tostring(old) .. ' removed.'
    end

    local job, err = checkJob(word)
    if not job then
        return nil, err
    end

    if job == player:getMainJob() then
        return nil, "The support job can't be the main job."
    end

    if job == player:getSubJob() then
        return JOBS[job] .. ' is already the support job.'
    end

    local did, why, mark = unlockSubjob(player)
    if not did then
        return nil, why .. ' Bypass the requirement to do it anyway.', mark
    end

    local more, why2, mark2 = unlockJob(player, job, ' (to use it as support job)')
    if not more then
        return nil, why2 .. (mark2 and ' Bypass the requirement to do it anyway.' or ''), mark2
    end

    for _, d in ipairs(more) do
        did[#did + 1] = d
    end

    local old = JOBS[player:getSubJob()] or '-'
    player:changesJob(job)
    table.insert(did, 1, 'Support job ' .. old .. ' -> ' .. JOBS[job] .. '.')
    return finish(did)
end

-- ---------------------------------------------------------------------------------------------- items
-- The server's Lua can't see an item's stack size, so it comes from the world's own item table (sql/item_basic.sql,
-- read once): id -> { name, type, stack, flags } (type and flags as the file writes them: '@USABLE_TYPE', '@FLAG_EX | ...').
local paths = { items = 'sql/item_basic.sql' }
local itemTable = nil

local function loadItems()
    if itemTable then
        return itemTable
    end

    local f = io.open(paths.items, 'r')
    if not f then
        return nil
    end

    local t = {}
    for row in f:lines() do
        local id, name, typ, stack, flags = row:match("^INSERT INTO `item_basic` VALUES %((%d+),%d+,'([^']*)','[^']*','[^']*',([@%w_]+),(%d+),([^,]*),")
        if id then
            t[tonumber(id)] = { name = name:gsub('_', ' '), type = typ, stack = tonumber(stack), flags = flags }
        end
    end

    f:close()
    itemTable = t
    return t
end

local function hasFlag(item, flag)
    return (item.flags .. ' '):find('@' .. flag .. '[^%w_]') ~= nil
end

local function itemLevel(id)
    local ok, level = pcall(function()
        local item = GetItemByID(id)
        return item and item:getReqLvl() or 0
    end)
    return ok and tonumber(level) or 0
end


-- The bags (xi.inv). The server's Lua can only add an item to the inventory: for another bag the add-on then moves it
-- there the way the game's own menu does (the client's item-move request), so the game's rules for that bag apply.
local BAGS = {
    [0] = { name = 'inventory' }, [1] = { name = 'Mog Safe', home = true },
    [2] = { name = 'Storage', home = true, furniture = true }, [4] = { name = 'Mog Locker', home = true },
    [5] = { name = 'Mog Satchel' }, [6] = { name = 'Mog Sack' }, [7] = { name = 'Mog Case' },
    [8] = { name = 'Mog Wardrobe', gear = true }, [9] = { name = 'Mog Safe 2', home = true },
}
for n = 2, 8 do
    BAGS[8 + n] = { name = 'Mog Wardrobe ' .. n, gear = true }
end

local function bagSize(player, bag)
    local ok, size = pcall(function() return player:getContainerSize(bag) end)
    return ok and tonumber(size) or 0
end

local function bagFree(player, bag)
    local ok, free = pcall(function() return player:getFreeSlotsCount(bag) end)
    return ok and tonumber(free) or nil
end

local function inMogHouse(player)
    local ok, inside = pcall(function() return player:inMogHouse() end)
    return ok and inside == true
end

-- why an item can't go into a bag (nil = it can)
local function bagRefusal(player, bag, item)
    local b = BAGS[bag]
    if b == nil then
        return 'Pick one of your bags.'
    end

    if bag ~= 0 and bagSize(player, bag) <= 0 then
        return 'You have no ' .. b.name .. ' (it is not open for this character).'
    end

    if b.home and not inMogHouse(player) then
        return 'The ' .. b.name .. ' can only be reached in your Mog House.'
    end

    if b.gear and item and item.type ~= '@WEAPON_TYPE' and item.type ~= '@EQUIPMENT_TYPE' then
        return 'The ' .. b.name .. ' holds only equipment.'
    end

    if b.furniture and item and item.type ~= '@FURNISHING_TYPE' and item.type ~= '@FLOWERPOT_TYPE' then
        return 'The ' .. b.name .. ' holds only furnishings.'
    end

    return nil
end

-- "give <id> <quantity> [bag]": a stack at a time. As the desktop editor: no gil or other currency (gil has its own
-- box), no linkshells (made in the game), no gear above the world's level cap, one of a Rare item.
function edits.give(player, id, qty, bag)
    id, qty, bag = tonumber(id), tonumber(qty or 1), tonumber(bag or 0)
    if id == nil or id ~= math.floor(id) or id < 1 or id > 65535 then
        return nil, 'Pick an item first.'
    end

    if qty == nil or qty ~= math.floor(qty) or qty < 1 then
        return nil, 'Give at least one.'
    end

    local items = loadItems()
    if items == nil then
        return nil, 'The server could not read its item list (' .. paths.items .. ').'
    end

    local item = items[id]
    if item == nil then
        return nil, 'Item ' .. id .. " is not in this world's item list."
    end

    local name = item.name
    if id == 65535 or item.type == '@CURRENCY_TYPE' then
        return nil, name .. ' is currency: use the gil box.'
    end

    if item.type == '@LINKSHELL_TYPE' or hasFlag(item, 'FLAG_LINKSHELL') or (id >= 513 and id <= 515) then
        return nil, 'Linkshells are made in the game.'
    end

    local level = itemLevel(id)
    if level > maxLevel() then
        return nil, name .. ' is level ' .. level .. " gear, above this world's level cap (" .. maxLevel() .. ').'
    end

    if hasFlag(item, 'FLAG_RARE') and (qty > 1 or player:hasItem(id)) and not bypassing then
        return need(name .. ' is Rare: a character can hold only one' ..
            (player:hasItem(id) and ', and you already have one.' or '.'))
    end

    local why = bagRefusal(player, bag, item)
    if why then
        return nil, why
    end

    local stack = math.max(1, item.stack or 1)
    local stacks, free = math.ceil(qty / stack), player:getFreeSlotsCount()
    if stacks > free then
        return nil, string.format('Not enough room in the inventory: %d %s needed, %d free.%s', stacks,
            stacks == 1 and 'slot' or 'slots', free, bag ~= 0 and ' (Items pass through it on the way to a bag.)' or '')
    end

    if bag ~= 0 then
        local bagRoom = bagFree(player, bag)
        if bagRoom and stacks > bagRoom then
            return nil, string.format('Not enough room in the %s: %d %s needed, %d free.', BAGS[bag].name, stacks,
                stacks == 1 and 'slot' or 'slots', bagRoom)
        end
    end

    local given, left, slots = 0, qty, {}
    while left > 0 do
        local put = math.min(stack, left)
        local added = player:addItem({ id = id, quantity = put })
        if not added then
            break
        end

        if bag ~= 0 then
            local ok, slot = pcall(function() return added:getSlotID() end)
            if ok and tonumber(slot) then
                slots[#slots + 1] = slot .. ':' .. put
            end
        end

        given, left = given + put, left - put
    end

    if given == 0 then
        return nil, 'The server would not add ' .. name .. ' to the inventory.'
    end

    local extra = nil
    local said = string.format('%d x %s put in the inventory.', given, name)
    if bag ~= 0 then
        said = string.format('%d x %s put in the inventory, on its way to the %s.', given, name, BAGS[bag].name)
        extra = { 'move|' .. bag .. '|' .. id .. '|' .. table.concat(slots, ',') }
    end
    if given < qty then
        said = said .. ' The server stopped at ' .. given .. ' of ' .. qty .. '.'
    end

    if hasFlag(item, 'FLAG_EX') then
        said = said .. " It is Ex: it can't be traded away again."
    end

    return said, nil, extra
end

-- "remove <bag> <slot> <id>": the item in that slot of that bag, if it is still the one the window showed
function edits.remove(player, bag, slot, id)
    bag, slot, id = tonumber(bag), tonumber(slot), tonumber(id)
    if bag == nil or BAGS[bag] == nil or slot == nil or id == nil then
        return nil, 'Pick an item in one of your bags.'
    end

    local item = nil
    for _, args in ipairs({ { bag, slot, 0 }, { bag, slot } }) do
        local ok, found = pcall(function() return player:getStorageItem((table.unpack or unpack)(args)) end)
        if ok and found then
            item = found
            break
        end
    end

    local okId, itemId = pcall(function() return item and item:getID() end)
    if not okId or itemId ~= id then
        return nil, 'That item is no longer in that slot (it moved). Refresh and try again.'
    end

    for equipSlot = 0, 15 do
        local okE, same = pcall(function()
            local e = player:getEquippedItem(equipSlot)
            return e ~= nil and e:getLocationID() == bag and e:getSlotID() == slot
        end)
        if okE and same then
            return nil, 'It is equipped: take it off first.'
        end
    end

    local qty = item:getQuantity()
    local items = loadItems()
    local name = items and items[id] and items[id].name or ('item ' .. id)
    if not player:delItem(id, qty, bag) then
        return nil, 'The server would not remove ' .. name .. '.'
    end

    return string.format('%d x %s removed from the %s.', qty, name, BAGS[bag].name)
end


function edits.gil(player, amount)
    amount = tonumber(amount)
    if amount == nil or amount ~= math.floor(amount) or amount < 0 or amount > GIL_MAX then
        return nil, 'Gil goes from 0 to ' .. comma(GIL_MAX) .. '.'
    end

    local old = player:getGil()
    if amount == old then
        return 'Gil is already ' .. comma(amount) .. '.'
    end

    player:setGil(amount)
    return 'Gil ' .. comma(old) .. ' -> ' .. comma(amount) .. '.'
end

function edits.level(player, level)
    level = tonumber(level)
    local top = maxLevel()
    if level == nil or level ~= math.floor(level) or level < 1 or level > top then
        return nil, 'Levels go from 1 to ' .. top .. ' in this world.'
    end

    if levelsAreSynced(player) then
        return nil, 'Not while your level is synced or restricted.'
    end

    if player:isEngaged() then
        return nil, 'Not in the middle of a fight.'
    end

    local job, old = JOBS[player:getMainJob()] or '?', player:getMainLvl()
    if level == old then
        return job .. ' is already level ' .. level .. '.'
    end

    local note = ''
    if level > player:getLevelCap() then
        local cap = top
        for _, step in ipairs(capSteps()) do
            if step >= level then
                cap = step
                break
            end
        end

        local from = player:getLevelCap()
        note = ' Level cap ' .. from .. ' -> ' .. cap .. raiseCap(player, cap) .. '.'
    end

    player:setLevel(level)
    return job .. ' level ' .. old .. ' -> ' .. level .. ' (experience in the level reset to 0).' .. note
end

function edits.cap(player, cap)
    cap = tonumber(cap)
    local steps, ok = capSteps(), false
    for _, step in ipairs(steps) do
        ok = ok or step == cap
    end

    if not ok then
        return nil, 'The level cap can be ' .. table.concat(steps, ', ') .. ' in this world.'
    end

    local old = player:getLevelCap()
    if cap == old then
        return 'The level cap is already ' .. cap .. '.'
    end

    if cap > old then
        local prev = steps[1]
        for _, step in ipairs(steps) do
            if step < cap then
                prev = step
            end
        end

        if highestJobLevel(player) < prev and not bypassing then
            return need('Breaking the limit to ' .. cap .. ' needs a job at level ' .. prev .. ' first (each Limit ' ..
                'Break quest is done at the old cap). Raise this job\'s level instead: the cap follows it.')
        end

        return 'Level cap ' .. old .. ' -> ' .. cap .. raiseCap(player, cap) .. '.'
    end

    -- lower: only the current job's level can change here, so every other job must already fit under the new cap
    for id, abbr in ipairs(JOBS) do
        if id ~= player:getMainJob() and (player:getJobLevel(id) or 0) > cap then
            return nil, abbr .. ' is level ' .. player:getJobLevel(id) .. ', above ' .. cap .. '. Only the job you ' ..
                'are on can be changed here: lower it in the desktop editor, or change to it and lower it first.'
        end
    end

    local note = ''
    if player:getMainLvl() > cap then
        if levelsAreSynced(player) or player:isEngaged() then
            return nil, 'Not while your level is synced or restricted, or in a fight.'
        end

        note = ' ' .. (JOBS[player:getMainJob()] or '?') .. ' lowered ' .. player:getMainLvl() .. ' -> ' .. cap .. '.'
        player:setLevel(cap)
    end

    lowerCap(player, cap)
    return 'Level cap ' .. old .. ' -> ' .. cap .. '.' .. note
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
    local unlocked = {}
    for id, abbr in ipairs(JOBS) do
        if hasJob(player, id) and jobInEra(id) then
            unlocked[#unlocked + 1] = abbr
        end
    end

    local era = {}
    for id, abbr in ipairs(JOBS) do
        if jobInEra(id) then
            era[#era + 1] = abbr
        end
    end

    line(player, 'unlocked|' .. table.concat(unlocked, ',') .. '|' .. (subjobUnlocked(player) and 1 or 0) .. '|' ..
        table.concat(era, ','))
    line(player, 'rules|' .. maxLevel() .. '|' .. table.concat(capSteps(), ',') .. '|' .. GIL_MAX)
    line(player, 'end|state')
end

local command = {}
command.cmdprops = { permission = 0, parameters = 'ssssssss' } -- every player, on their own character only

command.onTrigger = function(player, ...)
    local words = {}
    for _, part in ipairs({ ... }) do
        for w in tostring(part or ''):gmatch('%S+') do
            words[#words + 1] = w
        end
    end

    local action = string.lower(words[1] or 'hello')
    local code, why = refusal(player)
    if code then
        line(player, 'refused|' .. code .. '|' .. why)
        return
    end

    if action == 'hello' then
        line(player, 'hello|' .. VERSION .. '|private')
    elseif action == 'state' then
        sendState(player)
    elseif edits[action] then
        bypassing = words[#words] == 'force'
        if bypassing then
            table.remove(words)
        end

        local ok, did, err, extra = pcall(edits[action], player, (table.unpack or unpack)(words, 2))
        bypassing = false
        if not ok then
            line(player, 'error|Something went wrong on the server; nothing more was changed.')
            print('[xifedit] ' .. tostring(did))
        elseif did then
            for _, more in ipairs(extra or {}) do
                line(player, more)          -- for the add-on (a "move" for items on their way to a bag), before done
            end

            line(player, 'done|' .. did)
        elseif extra == NEED then
            line(player, 'need|' .. err)
        else
            line(player, 'error|' .. err)
        end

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
m.edits = edits
m.paths = paths

return m
