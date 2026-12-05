--[[
XI Forever Character Editor, in-game (Ashita v4 add-on), by NaturalGhast. Phase 2: gil, levels, the cap, and items.

ONLY FOR YOUR OWN XI: FOREVER OFFLINE WORLD, PLAYED ON THIS PC. The add-on reads the address the game was started
for (xiloader's --server) and does nothing at all, not even a hello to the server, unless it is this PC
(127.x.x.x, localhost or ::1). The server half (server/modules/custom/late/xifedit.lua) refuses on its own too: on a
server that isn't an XI: Forever Offline world started by its launcher, for a co-op visitor, and while the world is
hosting co-op, it answers nothing but a refusal.

/xifedit opens and closes the window.
]]
addon.name    = 'xifedit';
addon.author  = 'NaturalGhast';
addon.version = '0.4';
addon.desc    = 'XI Forever Character Editor in the game: for your own offline world on this PC only.';
addon.link    = 'https://github.com/NaturalGhast/xif-char-editor';

require('common');
local imgui = require('imgui');
local ffi = require('ffi');

ffi.cdef[[
    const wchar_t* GetCommandLineW(void);
    int WideCharToMultiByte(unsigned int cp, unsigned long flags, const wchar_t* w, int wn, char* s, int sn, const char* d, int* u);
]];

local S = {
    open = { false },
    isLocal = false,      -- the game was started for a server on this PC
    why = '',             -- why not
    status = 'Not asked yet.',
    server = nil,         -- the server's hello: { version = '0.1' }
    refused = nil,        -- the server's refusal text
    char = nil,           -- { name, main, mlvl, sub, slvl, gil, cap }
    jobs = {},            -- { { abbr, level }, ... }
    rules = nil,          -- { maxLevel, caps = { 50, 55, ... }, gilMax }
    result = nil,         -- the answer to the last edit: { ok = bool, text = '...' }
    edit = { gil = { 0 }, level = { 1 } },
    confirm = nil,        -- an edit waiting for "Yes": { action = 'gil 5000', text = 'Set gil to 5,000?' }
    busy = false,         -- a question is out
    find = { '' },        -- the item search box
    picked = nil,         -- the item picked from the results: { id, name, stack, rare, ex }
    qty = { 1 },
    continues = nil,      -- what a "more|" line adds to: 'result' or 'refused' (the server splits long answers)
    sentAt = nil,         -- when the last question went out (its answer lines are hidden from the chat log)
    typedFallback = nil,  -- when to type the question instead, if the add-on channel gave no answer
};

-------------------------------------------------------------------------------- this PC only
-- The address the game was started for: xiloader's "--server <address>" (or --server=<address>) on the game's own
-- command line. Only that word is read; the rest of the line (the login) is never kept.
local function startedForServer()
    local ok, text = pcall(function()
        local w = ffi.C.GetCommandLineW();
        local n = ffi.C.WideCharToMultiByte(65001, 0, w, -1, nil, 0, nil, nil);
        if n <= 0 then return nil; end
        local buf = ffi.new('char[?]', n);
        ffi.C.WideCharToMultiByte(65001, 0, w, -1, buf, n, nil, nil);
        return ffi.string(buf);
    end);
    if not ok or type(text) ~= 'string' then return nil; end
    local host = text:match('%-%-server[=%s]+"([^"]+)"') or text:match('%-%-server[=%s]+(%S+)');
    return host;
end

local function isLoopback(host)
    if type(host) ~= 'string' then return false; end
    host = host:lower():gsub('^%[', ''):gsub('%]$', '');
    if host == 'localhost' or host == '::1' then return true; end
    local a, b, c, d = host:match('^(%d+)%.(%d+)%.(%d+)%.(%d+)$');
    return a == '127' and tonumber(b) <= 255 and tonumber(c) <= 255 and tonumber(d) <= 255;
end

local function checkLocal()
    local host = startedForServer();
    if host == nil then
        S.isLocal, S.why = false, 'The game was not started with a --server address, so the add-on cannot tell where it plays. ' ..
            'Start the game from the XI: Forever Offline launcher.';
    elseif not isLoopback(host) then
        S.isLocal, S.why = false, 'This game plays on another computer. The character editor works only on your own ' ..
            'XI: Forever Offline world on this PC, never on a server over the network.';
    else
        S.isLocal, S.why = true, '';
    end
end

-------------------------------------------------------------------------------- talking to the server
-- The add-on channel packet (0x1F0), as XI: Forever Offline's servermenu sends it: [id][size][sync 2][version 1]
-- [reserved 3][text ... NUL][pad to 4]; the server runs a "!" line in it like a typed command.
local CHANNEL_ID, CHANNEL_MAX = 0x1F0, 120;
local function channelSend(text)
    text = tostring(text or ''):gsub('%c', ' ');
    if #text > CHANNEL_MAX then text = text:sub(1, CHANNEL_MAX); end
    local size = math.ceil((8 + #text + 1) / 4) * 4;
    local b = {};
    for i = 1, size do b[i] = 0; end
    b[1], b[2] = CHANNEL_ID % 256, (math.floor(CHANNEL_ID / 256) % 2) + (size / 4) * 2;
    b[5] = 1;
    for i = 1, #text do b[8 + i] = text:byte(i); end
    local okM, pm = pcall(function() return AshitaCore:GetPacketManager(); end);
    if not okM or pm == nil then return false; end
    if pcall(pm.AddOutgoingPacket, pm, CHANNEL_ID, b) then return true; end
    return pcall(pm.AddOutgoingPacket, pm, CHANNEL_ID, #b, b) == true;
end

local function ask(action)
    if not S.isLocal then return; end              -- never a word to a server that is not on this PC
    S.sentAt = os.clock();
    S.lastAction = action;
    if channelSend('!xifedit ' .. action) then
        S.typedFallback = os.clock() + 3;          -- a server without the channel: type it after 3 s
    else
        S.typedFallback = os.clock();
    end
    S.status = 'Asking the server...';
    S.busy = true;
end

local function onLine(payload)
    S.typedFallback = nil;
    local kind, rest = payload:match('^(%a+)|?(.*)$');
    if kind == 'more' then
        if S.continues == 'result' and S.result then S.result.text = S.result.text .. ' ' .. rest;
        elseif S.continues == 'refused' and S.refused then S.refused = S.refused .. ' ' .. rest; end
        return;
    end
    S.continues = nil;
    if kind == 'hello' then
        local version, private = rest:match('^([^|]*)|(%a+)$');
        S.server, S.refused = { version = version }, nil;
        S.status = 'Connected to your world (server module ' .. tostring(version) .. ').';
        if private == 'private' then ask('state'); end
    elseif kind == 'refused' then
        local _, why = rest:match('^([^|]*)|(.*)$');
        S.refused, S.server, S.char = why or rest, nil, nil;
        S.continues = 'refused';
        S.status, S.busy = 'The server refused.', false;
    elseif kind == 'char' then
        local name, main, mlvl, sub, slvl, gil, cap = rest:match('^([^|]+)|([^|]+)|(%d+)|([^|]+)|(%d+)|(%d+)|(%d+)$');
        if name then
            S.char = { name = name, main = main, mlvl = tonumber(mlvl), sub = sub, slvl = tonumber(slvl), gil = tonumber(gil), cap = tonumber(cap) };
            S.edit.gil[1], S.edit.level[1] = S.char.gil, S.char.mlvl;   -- the boxes start from what the server has
        end
    elseif kind == 'jobs' then
        S.jobs = {};
        for abbr, level in rest:gmatch('(%u+)=(%d+)') do S.jobs[#S.jobs + 1] = { abbr, tonumber(level) }; end
    elseif kind == 'rules' then
        local maxLevel, caps, gilMax = rest:match('^(%d+)|([%d,]+)|(%d+)$');
        if maxLevel then
            local list = {};
            for c in caps:gmatch('%d+') do list[#list + 1] = tonumber(c); end
            S.rules = { maxLevel = tonumber(maxLevel), caps = list, gilMax = tonumber(gilMax) };
        end
    elseif kind == 'done' or kind == 'error' then
        S.result = { ok = kind == 'done', text = rest };
        S.continues = 'result';
    elseif kind == 'end' then
        S.status, S.busy = 'Up to date.', false;
    elseif kind == 'unknown' then
        S.status, S.busy = 'The server module is older than this add-on: copy the new one into the world and PLAY again.', false;
    end
end

-------------------------------------------------------------------------------- the window
local function comma(n)
    local s = tostring(n or 0);
    while true do
        local t, k = s:gsub('^(%d+)(%d%d%d)', '%1,%2');
        s = t;
        if k == 0 then return s; end
    end
end

-------------------------------------------------------------------------------- items
-- Names, stack sizes and Rare / Ex come from the game's own item data on this PC (Ashita's resource manager), read
-- once, a slice per frame. The server checks again from its own item list before it gives anything.
local FLAG_EX, FLAG_RARE = 0x4000, 0x8000;
local index = { list = {}, next = 1, done = false };

local function indexSome(n)
    if index.done then return; end
    local okR, rm = pcall(function() return AshitaCore:GetResourceManager(); end);
    if not okR or rm == nil then index.done = true; return; end
    local last = math.min(index.next + n - 1, 65534);
    for id = index.next, last do
        local ok, it = pcall(rm.GetItemById, rm, id);
        if ok and it ~= nil then
            local name = it.Name and it.Name[1];
            if type(name) == 'string' and #name > 1 and name ~= '.' then
                index.list[#index.list + 1] = { id = id, name = name, lower = name:lower(),
                    stack = math.max(1, tonumber(it.StackSize) or 1), flags = tonumber(it.Flags) or 0 };
            end
        end
    end
    index.next = last + 1;
    index.done = index.next > 65534;
end

local function search(text, most)
    local found, words = {}, {};
    for w in text:lower():gmatch('%S+') do words[#words + 1] = w; end
    if #words == 0 then return found; end
    for _, it in ipairs(index.list) do
        local all = true;
        for _, w in ipairs(words) do
            if not it.lower:find(w, 1, true) then all = false; break; end
        end
        if all then
            found[#found + 1] = it;
            if #found >= most then break; end
        end
    end
    return found;
end

-- the edits: each asks "Yes / No" first, then goes to the server, which checks it again and answers done or error
local function propose(action, text)
    S.confirm = { action = action, text = text };
end

local function drawEdits()
    local c, r = S.char, S.rules;
    if r == nil then return; end
    imgui.Separator();
    if S.confirm then
        imgui.PushTextWrapPos(420);
        imgui.TextColored({ 1.0, 0.85, 0.4, 1.0 }, S.confirm.text);
        imgui.PopTextWrapPos();
        if imgui.Button('Yes##xifedit_yes') and (not S.busy or os.clock() - (S.sentAt or 0) > 8) then
            S.result = nil;
            ask(S.confirm.action);
            S.confirm = nil;
        end
        imgui.SameLine();
        if imgui.Button('No##xifedit_no') then S.confirm = nil; end
        return;
    end

    imgui.PushItemWidth(140);
    imgui.InputInt('##xifedit_gil', S.edit.gil, 1000, 100000);
    imgui.PopItemWidth();
    imgui.SameLine();
    if imgui.Button('Set gil') then
        local g = math.max(0, math.min(r.gilMax, S.edit.gil[1]));
        S.edit.gil[1] = g;
        if g ~= c.gil then propose('gil ' .. g, string.format('Set gil %s -> %s?', comma(c.gil), comma(g))); end
    end

    imgui.PushItemWidth(140);
    imgui.InputInt('##xifedit_level', S.edit.level, 1, 5);
    imgui.PopItemWidth();
    imgui.SameLine();
    if imgui.Button('Set ' .. c.main .. ' level') then
        local l = math.max(1, math.min(r.maxLevel, S.edit.level[1]));
        S.edit.level[1] = l;
        if l ~= c.mlvl then
            local more = '';
            if l > c.cap then more = ' The level cap rises with it, and its Limit Break quests count as done.'; end
            propose('level ' .. l, string.format('Set %s level %d -> %d? Experience in the level resets to 0.%s',
                c.main, c.mlvl, l, more));
        end
    end

    imgui.Text('Level cap');
    for _, cap in ipairs(r.caps) do
        imgui.SameLine();
        if imgui.RadioButton(tostring(cap) .. '##xifedit_cap' .. cap, c.cap == cap) and cap ~= c.cap then
            local more = cap > c.cap and ' Its Limit Break quests count as done.'
                or ' Limit Break quests above it are taken back' .. (c.mlvl > cap and (', and ' .. c.main .. ' drops to ' .. cap) or '') .. '.';
            propose('cap ' .. cap, string.format('Set the level cap %d -> %d?%s', c.cap, cap, more));
        end
    end
    imgui.TextDisabled('Only the job you are on can change level here.');

    -- items
    imgui.Separator();
    imgui.Text('Give an item');
    imgui.PushItemWidth(300);
    imgui.InputText('##xifedit_find', S.find, 48);
    imgui.PopItemWidth();
    if #S.find[1] >= 2 then
        if not index.done then
            indexSome(4000);
            imgui.TextDisabled(string.format('Reading the item list... %d%%', math.floor(index.next * 100 / 65534)));
        end
        local found = search(S.find[1], 40);
        if imgui.BeginChild('##xifedit_found', { 420, 150 }, true) then
            for _, it in ipairs(found) do
                local tags = (bit.band(it.flags, FLAG_RARE) ~= 0 and '  Rare' or '') .. (bit.band(it.flags, FLAG_EX) ~= 0 and '  Ex' or '');
                local label = string.format('%s  (x%d)%s##xifedit_it%d', it.name, it.stack, tags, it.id);
                if imgui.Selectable(label, S.picked ~= nil and S.picked.id == it.id) then
                    S.picked = { id = it.id, name = it.name, stack = it.stack,
                                 rare = bit.band(it.flags, FLAG_RARE) ~= 0, ex = bit.band(it.flags, FLAG_EX) ~= 0 };
                    S.qty[1] = 1;
                end
            end
            if #found == 0 and index.done then imgui.TextDisabled('No item by that name.'); end
        end
        imgui.EndChild();
    end
    if S.picked then
        local it = S.picked;
        imgui.Text(it.name .. (it.rare and '  (Rare: one at most)' or '') .. (it.ex and '  (Ex)' or ''));
        imgui.PushItemWidth(120);
        imgui.InputInt('##xifedit_qty', S.qty, 1, it.stack);
        imgui.PopItemWidth();
        if S.qty[1] < 1 then S.qty[1] = 1; end
        if it.rare then S.qty[1] = 1; end
        if not it.rare and it.stack > 1 then
            imgui.SameLine();
            if imgui.Button('A stack (' .. it.stack .. ')') then S.qty[1] = it.stack; end
        end
        imgui.SameLine();
        if imgui.Button('Give') then
            local q = S.qty[1];
            local stacks = math.ceil(q / it.stack);
            propose(string.format('give %d %d', it.id, q), string.format('Put %d x %s in the inventory%s?%s', q, it.name,
                stacks > 1 and string.format(' (%d slots)', stacks) or '',
                it.ex and " It is Ex: it can't be traded away again." or ''));
        end
    end
end

local function draw()
    if not S.open[1] then return; end
    imgui.SetNextWindowSize({ 440, 0 }, ImGuiCond_FirstUseEver);
    if imgui.Begin('XI Forever Character Editor##xifedit', S.open, ImGuiWindowFlags_AlwaysAutoResize) then
        if not S.isLocal then
            imgui.TextColored({ 1.0, 0.55, 0.55, 1.0 }, 'Not available here');
            imgui.PushTextWrapPos(420);
            imgui.TextWrapped(S.why);
            imgui.PopTextWrapPos();
        else
            imgui.TextDisabled(S.status);
            if S.refused then
                imgui.PushTextWrapPos(420);
                imgui.TextColored({ 1.0, 0.55, 0.55, 1.0 }, S.refused);
                imgui.PopTextWrapPos();
            end
            if S.char then
                imgui.Separator();
                imgui.Text(S.char.name);
                imgui.Text(string.format('%s %d / %s %d   ·   cap %d   ·   %s gil', S.char.main, S.char.mlvl, S.char.sub,
                    S.char.slvl, S.char.cap, comma(S.char.gil)));
                local row = {};
                for i, j in ipairs(S.jobs) do
                    row[#row + 1] = string.format('%-3s %2d', j[1], j[2]);
                    if #row == 6 or i == #S.jobs then
                        imgui.Text(table.concat(row, '   '));
                        row = {};
                    end
                end
                drawEdits();
            end
            if S.result then
                imgui.Separator();
                imgui.PushTextWrapPos(420);
                if S.result.ok then imgui.TextColored({ 0.55, 0.9, 0.55, 1.0 }, S.result.text);
                else imgui.TextColored({ 1.0, 0.55, 0.55, 1.0 }, S.result.text); end
                imgui.PopTextWrapPos();
            end
            imgui.Separator();
            if imgui.Button('Refresh') then S.result = nil; ask('hello'); end
        end
    end
    imgui.End();
end

-------------------------------------------------------------------------------- events
ashita.events.register('load', 'xifedit_load', function ()
    checkLocal();
end);

ashita.events.register('command', 'xifedit_command', function (e)
    local args = e.command:args();
    if #args == 0 or args[1]:lower() ~= '/xifedit' then return; end
    e.blocked = true;
    S.open[1] = not S.open[1];
    if S.open[1] and S.isLocal and S.server == nil then ask('hello'); end
end);

ashita.events.register('d3d_present', 'xifedit_present', function ()
    if S.typedFallback and os.clock() >= S.typedFallback and S.isLocal then
        S.typedFallback = nil;
        pcall(function() AshitaCore:GetChatManager():QueueCommand(1, '/say !xifedit ' .. (S.lastAction or 'hello')); end);
    end
    draw();
end);

ashita.events.register('text_in', 'xifedit_text_in', function (e)
    local text = e.message_modified or e.message or '';
    local at = text:find('xifedit:', 1, true);
    if at then
        e.blocked = true;                          -- data for the window, not for the chat log
        if S.isLocal then onLine((text:sub(at + 8):gsub('[%c]', ''))); end
        return;
    end
    -- the echo of a typed question and the client's generic line after it
    if S.sentAt and os.clock() - S.sentAt < 6 and (text:find('!xifedit', 1, true) or text:match('A command error occurred')) then
        e.blocked = true;
    end
end);
