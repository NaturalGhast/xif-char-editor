--[[
XI Forever Character Editor, in-game (Ashita v4 add-on), by NaturalGhast. Phase 2: gil, levels, the cap, and items, laid out like the desktop app.

ONLY FOR YOUR OWN XI: FOREVER OFFLINE WORLD, PLAYED ON THIS PC. The add-on reads the address the game was started
for (xiloader's --server) and does nothing at all, not even a hello to the server, unless it is this PC
(127.x.x.x, localhost or ::1). The server half (server/modules/custom/late/xifedit.lua) refuses on its own too: on a
server that isn't an XI: Forever Offline world started by its launcher, for a co-op visitor, and while the world is
hosting co-op, it answers nothing but a refusal.

/xifedit opens and closes the window.
]]
addon.name    = 'xifedit';
addon.author  = 'NaturalGhast';
addon.version = '0.5';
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
    status = 'Not asked yet',
    server = nil,         -- the server's hello: { version = '0.5' }
    refused = nil,        -- the server's refusal text
    char = nil,           -- { name, main, mlvl, sub, slvl, gil, cap }
    jobs = {},            -- { WAR = 37, ... }
    rules = nil,          -- { maxLevel, caps = { 50, 55, ... }, gilMax }
    tab = 'jobs',
    edit = { gil = { 0 }, level = { 1 } },
    find = { '' },        -- the item search box
    qty = { 1 },
    queue = {},           -- the pending changes: { key, action, title, auto = { lines }, note, ok, answer }
    applying = false,     -- Apply is sending the queue
    current = nil,        -- the change the server is answering
    applied = nil,        -- what the last Apply did: { { ok, text }, ... }
    result = nil,         -- an answer that belongs to no change
    busy = false,         -- a question is out
    continues = nil,      -- what a "more|" line adds to: 'answer' or 'refused' (the server splits long answers)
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
    S.busy = true;
end

local function comma(n)
    local s = tostring(n or 0);
    while true do
        local t, k = s:gsub('^(%d+)(%d%d%d)', '%1,%2');
        s = t;
        if k == 0 then return s; end
    end
end

-------------------------------------------------------------------------------- the pending changes
-- As in the desktop app: edits queue up on the right, and Apply sends them one at a time, top to bottom. The server
-- checks each again and answers done or error, then sends the character anew; an error stops the rest.
local function findOp(key)
    for i, op in ipairs(S.queue) do
        if op.key == key then return i; end
    end
    return nil;
end

local function enqueue(op)
    if S.applying then return; end
    local at = findOp(op.key);
    if at then S.queue[at] = op; else S.queue[#S.queue + 1] = op; end
end

local function unqueue(key)
    if S.applying then return; end
    local at = findOp(key);
    if at then table.remove(S.queue, at); end
end

local function queued(key)
    local at = findOp(key);
    return at and S.queue[at] or nil;
end

local function sendNext()
    local op = S.queue[1];
    if op == nil then
        S.applying = false;
        return;
    end
    S.current = op;
    ask(op.action);
end

local function apply()
    if S.applying or #S.queue == 0 or S.busy then return; end
    S.applying, S.applied = true, {};
    sendNext();
end

-- the server's answer to the change being applied
local function opAnswered(ok, text)
    local op = S.current;
    if op == nil then
        S.result = { ok = ok, text = text };
        return;
    end
    op.ok, op.answer = ok, text;
end

-- the character arrived after an answer: the next change, or stop
local function opFinished()
    local op = S.current;
    S.current = nil;
    if op == nil then return; end
    if op.ok then
        table.remove(S.queue, 1);
        S.applied[#S.applied + 1] = { ok = true, text = op.answer or op.title };
        if S.applying then sendNext(); end
    else
        S.applied[#S.applied + 1] = { ok = false, text = op.title .. ': ' .. (op.answer or 'no answer') };
        S.applying = false;             -- the rest waits: fix it or take it off, then Apply again
    end
end

local function onLine(payload)
    S.typedFallback = nil;
    local kind, rest = payload:match('^(%a+)|?(.*)$');
    if kind == 'more' then
        if S.continues == 'answer' and S.current then S.current.answer = (S.current.answer or '') .. ' ' .. rest;
        elseif S.continues == 'answer' and S.result then S.result.text = S.result.text .. ' ' .. rest;
        elseif S.continues == 'refused' and S.refused then S.refused = S.refused .. ' ' .. rest; end
        return;
    end
    S.continues = nil;
    if kind == 'hello' then
        local version, private = rest:match('^([^|]*)|(%a+)$');
        S.server, S.refused = { version = version }, nil;
        S.status = 'Connected';
        if private == 'private' then ask('state'); end
    elseif kind == 'refused' then
        local _, why = rest:match('^([^|]*)|(.*)$');
        S.refused, S.server, S.char = why or rest, nil, nil;
        S.continues = 'refused';
        S.status, S.busy, S.applying, S.current = 'Refused', false, false, nil;
    elseif kind == 'char' then
        local name, main, mlvl, sub, slvl, gil, cap = rest:match('^([^|]+)|([^|]+)|(%d+)|([^|]+)|(%d+)|(%d+)|(%d+)$');
        if name then
            S.char = { name = name, main = main, mlvl = tonumber(mlvl), sub = sub, slvl = tonumber(slvl), gil = tonumber(gil), cap = tonumber(cap) };
        end
    elseif kind == 'jobs' then
        S.jobs = {};
        for abbr, level in rest:gmatch('(%u+)=(%d+)') do S.jobs[abbr] = tonumber(level); end
    elseif kind == 'rules' then
        local maxLevel, caps, gilMax = rest:match('^(%d+)|([%d,]+)|(%d+)$');
        if maxLevel then
            local list = {};
            for c in caps:gmatch('%d+') do list[#list + 1] = tonumber(c); end
            S.rules = { maxLevel = tonumber(maxLevel), caps = list, gilMax = tonumber(gilMax) };
        end
    elseif kind == 'done' or kind == 'error' then
        opAnswered(kind == 'done', rest);
        S.continues = 'answer';
    elseif kind == 'end' then
        S.status, S.busy = 'Connected', false;
        -- the boxes show what the server has, or the change waiting for it
        if S.char then
            local g, l = queued('gil'), queued('level');
            S.edit.gil[1] = g and g.value or S.char.gil;
            S.edit.level[1] = l and l.value or S.char.mlvl;
        end
        opFinished();
    elseif kind == 'unknown' then
        S.status, S.busy, S.applying, S.current = 'Server module too old', false, false, nil;
        S.refused = 'The server module in your world is older than this add-on. Copy the new server/xifedit.lua into ' ..
            'server/modules/custom/late, then stop the world and PLAY again.';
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
                local flags = tonumber(it.Flags) or 0;
                index.list[#index.list + 1] = { id = id, name = name, lower = name:lower(),
                    stack = math.max(1, tonumber(it.StackSize) or 1),
                    rare = bit.band(flags, FLAG_RARE) ~= 0, ex = bit.band(flags, FLAG_EX) ~= 0 };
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

-------------------------------------------------------------------------------- the look: the desktop app's
local function hex(h, a)
    return { tonumber(h:sub(2, 3), 16) / 255, tonumber(h:sub(4, 5), 16) / 255, tonumber(h:sub(6, 7), 16) / 255, a or 1.0 };
end

local C = {
    bg = hex('#12151c'), panel = hex('#1a1f29'), panel2 = hex('#222836'), line = hex('#2e3547'), text = hex('#e6e8ee'),
    muted = hex('#8d95a8'), accent = hex('#d6b45c'), accent2 = hex('#6fa8dc'), ok = hex('#6cc08b'), warn = hex('#e2a74e'),
    bad = hex('#e06666'), auto = hex('#9b8cf0'), hover = hex('#2b3346'), none = { 0, 0, 0, 0 },
    primary = hex('#5a4a1e'), primaryText = hex('#fff3cf'), dangerText = hex('#ffb3b3'), dangerLine = hex('#6b3036'),
    okLine = hex('#2f6b47'), badLine = hex('#7a3434'), tagBg = hex('#2b3346'), mainBg = hex('#4a3d16'),
    subBg = hex('#1f3550'), pendBg = hex('#3a2f5c'), pendText = hex('#cfc4ff'), rowPend = hex('#241f36'),
};

local WINDOW_COLORS = {
    { 'ImGuiCol_WindowBg', C.bg }, { 'ImGuiCol_ChildBg', C.none }, { 'ImGuiCol_PopupBg', C.panel },
    { 'ImGuiCol_Border', C.line }, { 'ImGuiCol_Text', C.text }, { 'ImGuiCol_TextDisabled', C.muted },
    { 'ImGuiCol_TitleBg', C.panel }, { 'ImGuiCol_TitleBgActive', C.panel }, { 'ImGuiCol_TitleBgCollapsed', C.panel },
    { 'ImGuiCol_FrameBg', C.panel2 }, { 'ImGuiCol_FrameBgHovered', C.hover }, { 'ImGuiCol_FrameBgActive', C.hover },
    { 'ImGuiCol_Button', C.panel2 }, { 'ImGuiCol_ButtonHovered', C.hover }, { 'ImGuiCol_ButtonActive', C.line },
    { 'ImGuiCol_Header', C.panel2 }, { 'ImGuiCol_HeaderHovered', C.hover }, { 'ImGuiCol_HeaderActive', C.line },
    { 'ImGuiCol_Separator', C.line }, { 'ImGuiCol_CheckMark', C.accent }, { 'ImGuiCol_SliderGrab', C.accent },
    { 'ImGuiCol_ScrollbarBg', C.none }, { 'ImGuiCol_ScrollbarGrab', C.line }, { 'ImGuiCol_ScrollbarGrabHovered', C.muted },
    { 'ImGuiCol_ResizeGrip', C.line }, { 'ImGuiCol_ResizeGripHovered', C.accent2 }, { 'ImGuiCol_ResizeGripActive', C.accent2 },
    { 'ImGuiCol_TableHeaderBg', C.none }, { 'ImGuiCol_TableBorderStrong', C.line }, { 'ImGuiCol_TableBorderLight', C.line },
    { 'ImGuiCol_TableRowBg', C.none }, { 'ImGuiCol_TableRowBgAlt', C.none },
};
local WINDOW_VARS = {
    { 'ImGuiStyleVar_WindowRounding', 10 }, { 'ImGuiStyleVar_ChildRounding', 10 }, { 'ImGuiStyleVar_FrameRounding', 6 },
    { 'ImGuiStyleVar_WindowPadding', { 14, 12 } }, { 'ImGuiStyleVar_FramePadding', { 9, 5 } },
    { 'ImGuiStyleVar_ItemSpacing', { 8, 7 } }, { 'ImGuiStyleVar_FrameBorderSize', 1 }, { 'ImGuiStyleVar_ChildBorderSize', 1 },
    { 'ImGuiStyleVar_WindowBorderSize', 1 }, { 'ImGuiStyleVar_CellPadding', { 8, 6 } },
    { 'ImGuiStyleVar_ScrollbarRounding', 6 }, { 'ImGuiStyleVar_GrabRounding', 6 },
};

-- Pushes what this ImGui has (a constant it lacks is skipped) and returns what to pop.
local function push(colors, vars)
    local n = { c = 0, v = 0 };
    for _, item in ipairs(colors or {}) do
        local id = rawget(_G, item[1]);
        if id ~= nil and pcall(imgui.PushStyleColor, id, item[2]) then n.c = n.c + 1; end
    end
    for _, item in ipairs(vars or {}) do
        local id = rawget(_G, item[1]);
        if id ~= nil and pcall(imgui.PushStyleVar, id, item[2]) then n.v = n.v + 1; end
    end
    return n;
end

local function pop(n)
    if n.v > 0 then imgui.PopStyleVar(n.v); end
    if n.c > 0 then imgui.PopStyleColor(n.c); end
end

-- Runs fn with colours and spacing pushed; they are popped again even if fn fails (ImGui's stacks must stay
-- balanced, or Ashita unloads the add-on), and the error goes on up.
local function styled(colors, vars, fn, ...)
    local n = push(colors, vars);
    local ok, err = pcall(fn, ...);
    pop(n);
    if not ok then error(err, 0); end
    return err;
end

-- Text that is shown as it is (Ashita reads the text of Text as a format: a % would be one)
local function txt(s, color)
    s = tostring(s or ''):gsub('%%', '%%%%');
    if color then imgui.TextColored(color, s); else imgui.Text(s); end
end

local function wrapped(s, color)
    s = tostring(s or ''):gsub('%%', '%%%%');
    styled(color and { { 'ImGuiCol_Text', color } } or {}, {}, function() imgui.TextWrapped(s); end);
end

local function same(x)
    if x == 0 then imgui.SameLine(0, 0); elseif x then imgui.SameLine(x); else imgui.SameLine(); end
end

local function fontScale(f)
    pcall(imgui.SetWindowFontScale, f);
end

local function avail()
    local a, b = imgui.GetContentRegionAvail();
    if type(a) == 'table' then return tonumber(a[1] or a.x) or 400, tonumber(a[2] or a.y) or 300; end
    return tonumber(a) or 400, tonumber(b) or 300;
end

local CHILD_BORDERS = rawget(_G, 'ImGuiChildFlags_Borders') or rawget(_G, 'ImGuiChildFlags_Border') or 1;

-- a child region; EndChild always runs
local function region(id, w, h, border, fn)
    local shown = imgui.BeginChild(id, { w, h }, border and CHILD_BORDERS or 0);
    local ok, err = true, nil;
    if shown then ok, err = pcall(fn); end
    imgui.EndChild();
    if not ok then error(err, 0); end
end

local uid = 0;
local function nextId()
    uid = uid + 1;
    return uid;
end

-- a pill or tag: a little framed label (a button that does nothing)
local function chip(label, bg, fg, border, round)
    styled({ { 'ImGuiCol_Button', bg }, { 'ImGuiCol_ButtonHovered', bg }, { 'ImGuiCol_ButtonActive', bg },
             { 'ImGuiCol_Text', fg }, { 'ImGuiCol_Border', border or bg } },
           { { 'ImGuiStyleVar_FrameRounding', round or 4 }, { 'ImGuiStyleVar_FramePadding', { 7, 2 } } }, function()
        imgui.SmallButton(label .. '##chip' .. nextId());
    end);
end

local function pill(label, kind)
    local fg = ({ ok = C.ok, bad = C.bad, warn = C.warn })[kind] or C.text;
    local line = ({ ok = C.okLine, bad = C.badLine, warn = hex('#7a5a2a') })[kind] or C.line;
    chip(label, C.panel2, fg, line, 10);
end

local function tag(label, kind)
    local bg, fg = C.tagBg, C.muted;
    if kind == 'main' then bg, fg = C.mainBg, C.accent;
    elseif kind == 'sub' then bg, fg = C.subBg, C.accent2;
    elseif kind == 'pend' then bg, fg = C.pendBg, C.pendText; end
    chip(label, bg, fg, bg, 4);
end

local function button(label, kind, size)
    local colors = {};
    if kind == 'primary' then
        colors = { { 'ImGuiCol_Button', C.primary }, { 'ImGuiCol_ButtonHovered', hex('#6b5a26') },
                   { 'ImGuiCol_ButtonActive', hex('#7a6830') }, { 'ImGuiCol_Border', C.accent }, { 'ImGuiCol_Text', C.primaryText } };
    elseif kind == 'danger' then
        colors = { { 'ImGuiCol_Border', C.dangerLine }, { 'ImGuiCol_Text', C.dangerText } };
    elseif kind == 'ghost' then
        colors = { { 'ImGuiCol_Button', C.none } };
    elseif kind == 'on' then
        colors = { { 'ImGuiCol_Button', C.mainBg }, { 'ImGuiCol_Border', C.accent }, { 'ImGuiCol_Text', C.accent } };
    elseif kind == 'pend' then
        colors = { { 'ImGuiCol_Button', C.pendBg }, { 'ImGuiCol_Border', C.auto }, { 'ImGuiCol_Text', C.pendText } };
    end
    return styled(colors, {}, function()
        if size then return imgui.Button(label, size); end
        return imgui.Button(label);
    end);
end

local function disabledButton(label, size)
    styled({ { 'ImGuiCol_Button', C.panel2 }, { 'ImGuiCol_ButtonHovered', C.panel2 }, { 'ImGuiCol_ButtonActive', C.panel2 },
             { 'ImGuiCol_Text', C.muted } }, {}, function()
        if size then imgui.Button(label, size); else imgui.Button(label); end
    end);
end

local function heading(s)        -- the app's h2
    fontScale(1.15);
    txt(s);
    fontScale(1.0);
end

local function subheading(s)     -- the app's h3: small capitals, muted
    txt(s:upper(), C.muted);
end

-- a card: the app's .card, a framed box a shade lighter than the panel
local function card(id, h, fn)
    styled({ { 'ImGuiCol_ChildBg', C.panel2 } }, {}, function()
        region(id, 0, h, true, fn);
    end);
end

-------------------------------------------------------------------------------- the tabs
local JOB_NAMES = {
    { 'WAR', 'Warrior' }, { 'MNK', 'Monk' }, { 'WHM', 'White Mage' }, { 'BLM', 'Black Mage' }, { 'RDM', 'Red Mage' },
    { 'THF', 'Thief' }, { 'PLD', 'Paladin' }, { 'DRK', 'Dark Knight' }, { 'BST', 'Beastmaster' }, { 'BRD', 'Bard' },
    { 'RNG', 'Ranger' }, { 'SAM', 'Samurai' }, { 'NIN', 'Ninja' }, { 'DRG', 'Dragoon' }, { 'SMN', 'Summoner' },
    { 'BLU', 'Blue Mage' }, { 'COR', 'Corsair' }, { 'PUP', 'Puppetmaster' }, { 'DNC', 'Dancer' }, { 'SCH', 'Scholar' },
    { 'GEO', 'Geomancer' }, { 'RUN', 'Rune Fencer' },
};

local function capFor(level)
    for _, step in ipairs(S.rules.caps) do
        if step >= level then return step; end
    end
    return S.rules.maxLevel;
end

local function jobsTab()
    local c, r = S.char, S.rules;
    heading('Jobs');
    local capOp = queued('cap');
    card('##xifedit_capcard', 112, function()
        txt('Level cap');
        same();
        txt(tostring(c.cap), C.accent);
        same(); txt('   ');
        for _, step in ipairs(r.caps) do
            same();
            local kind = (capOp and capOp.value == step) and 'pend' or (step == c.cap and 'on' or nil);
            if button(tostring(step) .. '##xifedit_cap' .. step, kind) then
                if step == c.cap then
                    unqueue('cap');
                else
                    local lines = {};
                    if step > c.cap then
                        lines[1] = 'Limit Break quests up to ' .. step .. ' flagged complete.';
                    else
                        lines[1] = 'Limit Break quests above ' .. step .. ' taken back.';
                        if c.mlvl > step then lines[2] = c.main .. ' lowered ' .. c.mlvl .. ' -> ' .. step .. '.'; end
                    end
                    enqueue({ key = 'cap', value = step, action = 'cap ' .. step,
                              title = 'Level cap ' .. c.cap .. ' -> ' .. step, auto = lines });
                end
            end
        end
        wrapped('Raising a level past the cap does the Limit Break quests for you. Raising the cap itself needs a job ' ..
            'at the old cap first, as in the game. Experience inside the level resets to 0 when a level changes. Only ' ..
            'the job you are on can change level here: change jobs in the game to edit another.', C.muted);
    end);

    local flags = bit.bor(rawget(_G, 'ImGuiTableFlags_RowBg') or 0, rawget(_G, 'ImGuiTableFlags_BordersInnerH') or 0,
                          rawget(_G, 'ImGuiTableFlags_SizingStretchProp') or 0);
    if imgui.BeginTable('##xifedit_jobs', 2, flags) then
        local ok, err = pcall(function()
            imgui.TableSetupColumn('JOB', rawget(_G, 'ImGuiTableColumnFlags_WidthStretch') or 0);
            imgui.TableSetupColumn('LEVEL', rawget(_G, 'ImGuiTableColumnFlags_WidthFixed') or 0, 190);
            imgui.TableNextRow();
            imgui.TableNextColumn(); subheading('Job');
            imgui.TableNextColumn(); subheading('Level');
            local levelOp = queued('level');
            for _, j in ipairs(JOB_NAMES) do
                local abbr, name = j[1], j[2];
                local level = S.jobs[abbr] or 0;
                local isMain, isSub = abbr == c.main, abbr == c.sub;
                imgui.TableNextRow();
                imgui.TableNextColumn();
                local dim = level == 0 and not isMain;
                txt(abbr, dim and C.muted or C.text); same(); txt(name, C.muted);
                if isMain then same(); tag('main', 'main'); end
                if isSub then same(); tag('support', 'sub'); end
                if isMain and levelOp then same(); tag('pending', 'pend'); end
                imgui.TableNextColumn();
                if isMain then
                    imgui.PushItemWidth(150);
                    if imgui.InputInt('##xifedit_level', S.edit.level, 1, 5) then
                        local l = math.max(1, math.min(r.maxLevel, S.edit.level[1]));
                        S.edit.level[1] = l;
                        if l == c.mlvl then
                            unqueue('level');
                        else
                            local lines = {};
                            if l > c.cap then
                                lines[1] = 'Limit Break quests flagged complete (level cap ' .. c.cap .. ' -> ' .. capFor(l) .. ').';
                            end
                            enqueue({ key = 'level', value = l, action = 'level ' .. l,
                                      title = c.main .. ' -> level ' .. l, auto = lines,
                                      note = 'Experience in the level resets to 0.' });
                        end
                    end
                    imgui.PopItemWidth();
                else
                    txt(level > 0 and tostring(level) or '-', C.muted);
                end
            end
        end);
        imgui.EndTable();
        if not ok then error(err, 0); end
    end
end

local function itemsTab()
    local c, r = S.char, S.rules;
    heading('Items & Gil');
    card('##xifedit_gilcard', 50, function()
        txt('Gil'); same();
        imgui.PushItemWidth(190);
        if imgui.InputInt('##xifedit_gil', S.edit.gil, 1000, 100000) then
            local g = math.max(0, math.min(r.gilMax, S.edit.gil[1]));
            S.edit.gil[1] = g;
            if g == c.gil then unqueue('gil');
            else enqueue({ key = 'gil', value = g, action = 'gil ' .. g, title = 'Gil -> ' .. comma(g) }); end
        end
        imgui.PopItemWidth();
        same(); txt('0 - ' .. comma(r.gilMax), C.muted);
    end);

    imgui.Spacing();
    subheading('Give items');
    imgui.PushItemWidth(260);
    imgui.InputText('##xifedit_find', S.find, 48);
    imgui.PopItemWidth();
    same(); txt('Qty'); same();
    imgui.PushItemWidth(110);
    imgui.InputInt('##xifedit_qty', S.qty, 1, 12);
    imgui.PopItemWidth();
    if S.qty[1] < 1 then S.qty[1] = 1; end
    same(); txt('to Inventory', C.muted);
    wrapped('Stacks fill up to the item\'s stack size; Rare items only once per character; gear above level ' ..
        r.maxLevel .. ', currencies and linkshells can\'t be given.', C.muted);

    if #S.find[1] < 2 then
        txt('Type 2+ letters of an item name.', C.muted);
        return;
    end
    if not index.done then
        indexSome(4000);
        txt(string.format('Reading the item list... %d%%', math.floor(index.next * 100 / 65534)), C.muted);
    end
    local found = search(S.find[1], 60);
    local _, h = avail();
    region('##xifedit_found', 0, math.max(120, h - 4), true, function()
        if #found == 0 and index.done then txt('No item by that name.', C.muted); end
        for _, it in ipairs(found) do
            local w = avail();
            txt(it.name);
            if it.rare then same(); tag('Rare'); end
            if it.ex then same(); tag('Ex'); end
            if it.stack > 1 then same(); txt('stack ' .. it.stack, C.muted); end
            same(math.max(200, w - 60));
            if button('Add##xifedit_add' .. it.id) then
                local q = it.rare and 1 or S.qty[1];
                local op = { key = 'give:' .. it.id .. ':' .. nextId(), action = string.format('give %d %d', it.id, q),
                             title = string.format('Give %d x %s -> Inventory', q, it.name) };
                if it.rare and S.qty[1] > 1 then op.note = 'Rare: one at most, so 1.'; end
                if it.ex then op.note = 'Ex: it can\'t be traded away again.'; end
                enqueue(op);
            end
            imgui.Separator();
        end
    end);
end

local TABS = { { 'jobs', 'Jobs', jobsTab }, { 'items', 'Items & Gil', itemsTab } };

-------------------------------------------------------------------------------- the window
local function header()
    fontScale(1.2);
    txt('XI Forever', C.accent); same(0); txt(' Character Editor');
    fontScale(1.0);
    same(); txt('v' .. addon.version .. ' - by NaturalGhast', C.muted);
    if S.isLocal then
        same(); pill(S.refused and 'Refused' or (S.server and 'Your world on this PC' or (S.status or 'Not asked yet')),
                     S.refused and 'bad' or (S.server and 'ok' or 'warn'));
        if S.char then
            same(); pill(string.format('%s  %s%d/%s%d  -  cap %d', S.char.name, S.char.main, S.char.mlvl,
                S.char.sub ~= '-' and S.char.sub or '', S.char.slvl, S.char.cap));
        end
        if S.busy then same(); pill('Asking the server...', 'warn');
        elseif S.server then same(); if button('Refresh') then S.result = nil; ask('hello'); end end
    else
        same(); pill('Not available here', 'bad');
    end
end

local function nav()
    for _, t in ipairs(TABS) do
        local on = S.tab == t[1];
        styled({ { 'ImGuiCol_Button', on and C.panel2 or C.none }, { 'ImGuiCol_ButtonHovered', C.panel },
                 { 'ImGuiCol_Border', on and C.line or C.none }, { 'ImGuiCol_Text', on and C.text or C.muted } },
               { { 'ImGuiStyleVar_ButtonTextAlign', { 0, 0.5 } }, { 'ImGuiStyleVar_FramePadding', { 10, 8 } } }, function()
            if imgui.Button(t[2] .. '##xifedit_tab' .. t[1], { -1, 0 }) then S.tab = t[1]; end
        end);
    end
end

local function pending()
    heading('Pending changes');
    if #S.queue == 0 then
        txt('Nothing yet. Changes you make wait here', C.muted);
        txt('until you Apply them.', C.muted);
    end
    for i, op in ipairs(S.queue) do
        local w = avail();
        txt(i .. '.', C.muted); same(); txt(op.title);
        if not S.applying then
            same(math.max(60, w - 26));
            if button('x##xifedit_unq' .. i, 'ghost') then table.remove(S.queue, i); break; end
        end
        for _, line in ipairs(op.auto or {}) do
            txt('   auto', C.auto); same(); wrapped('- ' .. line);
        end
        if op.note then txt('   ', C.muted); same(); wrapped(op.note, C.muted); end
        if op.ok == false and op.answer then txt('   ', C.muted); same(); wrapped(op.answer, C.bad); end
    end
    imgui.Spacing();
    wrapped('Each change is sent top to bottom when you Apply. The server checks each one again; an error stops the ' ..
        'rest, so you can fix it or take it off.', C.muted);
    imgui.Spacing();
    if S.applying or #S.queue == 0 then disabledButton('Clear'); else if button('Clear', 'ghost') then S.queue = {}; end end
    local w = avail();
    same(math.max(80, w - 60));
    if S.applying then disabledButton('Applying...');
    elseif #S.queue == 0 or S.busy then disabledButton('Apply');
    elseif button('Apply', 'primary') then apply(); end

    if S.applied and #S.applied > 0 then
        imgui.Spacing();
        subheading('Last applied');
        for _, a in ipairs(S.applied) do
            wrapped(a.text, a.ok and C.ok or C.bad);
        end
    end
    if S.result then wrapped(S.result.text, S.result.ok and C.ok or C.bad); end
end

local function body()
    local _, h = avail();
    region('##xifedit_nav', 150, h, false, nav);
    same();
    local w = avail();
    styled({ { 'ImGuiCol_ChildBg', C.panel } }, { { 'ImGuiStyleVar_WindowPadding', { 18, 16 } } }, function()
        region('##xifedit_panel', math.max(300, w - 360), h, true, function()
            if not S.isLocal then
                heading('Not available here');
                wrapped(S.why, C.bad);
            elseif S.refused then
                heading('The server refused');
                wrapped(S.refused, C.bad);
                if button('Ask again') then S.refused = nil; ask('hello'); end
            elseif S.char == nil or S.rules == nil then
                heading('Connecting');
                txt(S.busy and 'Asking your world\'s server...' or 'No answer yet.', C.muted);
                if not S.busy and button('Ask again') then ask('hello'); end
            else
                for _, t in ipairs(TABS) do
                    if S.tab == t[1] then t[3](); end
                end
            end
        end);
        same();
        region('##xifedit_pending', 0, h, true, pending);
    end);
end

local function draw()
    if not S.open[1] then return; end
    uid = 0;
    imgui.SetNextWindowSize({ 1060, 640 }, ImGuiCond_FirstUseEver);
    local n = push(WINDOW_COLORS, WINDOW_VARS);
    local shown = imgui.Begin('XI Forever Character Editor##xifedit', S.open, rawget(_G, 'ImGuiWindowFlags_NoCollapse') or 0);
    local ok, err = true, nil;
    if shown then
        ok, err = pcall(function()
            if S.drawError then wrapped('Window error: ' .. S.drawError, C.bad); end
            header();
            imgui.Separator();
            body();
        end);
    end
    imgui.End();
    pop(n);
    if not ok then
        -- shown in the window instead of unloading the add-on; printed once to the log
        if S.drawError ~= tostring(err) then
            S.drawError = tostring(err);
            print('[xifedit] window error: ' .. S.drawError);
        end
    else
        S.drawError = nil;
    end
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
    if S.open[1] and S.isLocal and S.server == nil and not S.busy then ask('hello'); end
end);

ashita.events.register('d3d_present', 'xifedit_present', function ()
    if S.typedFallback and os.clock() >= S.typedFallback and S.isLocal then
        S.typedFallback = nil;
        pcall(function() AshitaCore:GetChatManager():QueueCommand(1, '/say !xifedit ' .. (S.lastAction or 'hello')); end);
    end
    -- a question that never got an answer frees the window after a while
    if S.busy and S.sentAt and os.clock() - S.sentAt > 12 then
        S.busy, S.applying, S.status = false, false, 'No answer';
        if S.current then S.current.ok, S.current.answer = false, 'The server did not answer.'; opFinished(); end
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
