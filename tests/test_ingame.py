"""Tests of the in-game editor (ingame/): the real Lua files run in LuaJIT (the lupa package), with the game and the
server stood in for. Above all: nothing works anywhere but on the player's own world on this PC.

    .venv\\Scripts\\python.exe -m pip install lupa
    .venv\\Scripts\\python.exe -m unittest tests.test_ingame
"""
import os
import unittest

try:
    from lupa import luajit21 as lupa
except ImportError:                       # the tests need lupa; skip without it
    lupa = None

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SERVER = os.path.join(ROOT, "ingame", "server", "xifedit.lua")
ADDON = os.path.join(ROOT, "ingame", "addon", "xifedit", "xifedit.lua")


def _read(path):
    with open(path, encoding="utf-8") as handle:
        return handle.read()


@unittest.skipIf(lupa is None, "lupa is not installed")
class ServerModuleTests(unittest.TestCase):
    """The server half: who gets an answer, and what it says."""

    def setUp(self):
        self.lua = lupa.LuaRuntime(unpack_returned_tuples=True)
        self.lua.execute("""
            package.loaded['modules/module_utils'] = true
            xi = { msg = { channel = { SYSTEM_3 = 3 } }, objType = { PC = 1 }, module = {} }
            commands = {}
            xi.module.registerCommand = function(name, cmd) commands[name] = cmd end
            coop_file = "return { hosting = false, world = 'w' }"   -- modules/custom/lua/coop_config.lua (nil: no file)
            xi.coop = { isGuest = function(p) return false end }     -- XI: Forever Offline's co-op script (coop.lua)
            loadfile = function(path)
                if path ~= 'modules/custom/lua/coop_config.lua' or coop_file == nil then return nil end
                return load(coop_file)
            end
            function make_player(guest)
                local p = { said = {}, guest = guest }
                function p:printToPlayer(text) self.said[#self.said + 1] = text end
                function p:getObjType() return 1 end
                function p:getCharVar(name) if name == 'COOP_GUEST' and self.guest then return 1 end return 0 end
                function p:getName() return 'Adventurer' end
                function p:getMainJob() return 4 end
                function p:getMainLvl() return 37 end
                function p:getSubJob() return 5 end
                function p:getSubLvl() return 18 end
                function p:getGil() return 12345 end
                function p:getLevelCap() return 50 end
                function p:getJobLevel(id) if id == 4 then return 37 elseif id == 5 then return 18 end return 0 end
                return p
            end
        """)
        self.lua.execute(_read(SERVER))

    PRIVATE = "return { hosting = false, world = 'w' }"

    def run_cmd(self, action, guest=False, coop=PRIVATE):
        self.lua.globals().coop_file = coop
        player = self.lua.eval(f"make_player({'true' if guest else 'false'})")
        self.lua.globals().commands.xifedit.onTrigger(player, action)
        return list(player.said.values())

    def test_owner_on_a_private_world(self):
        self.assertEqual(self.run_cmd("hello"), ["xifedit:hello|0.2|private"])
        said = self.run_cmd("state", coop="return { hosting = false, world = 'w' }")
        self.assertEqual(said, ["xifedit:char|Adventurer|BLM|37|RDM|18|12345|50", "xifedit:jobs|BLM=37,RDM=18", "xifedit:end|state"])

    def test_hosting_world_refuses(self):
        said = self.run_cmd("state", coop="return { hosting = true, world = 'w' }")
        self.assertEqual(len(said), 1)
        self.assertTrue(said[0].startswith("xifedit:refused|hosting|"))

    def test_not_an_xifo_world_refuses(self):
        """No co-op file from the launcher (another server), a broken one, or no co-op script: refused, for everyone."""
        for coop in (None, "error('broken')", "return 'x'", "return { world = 'w' }"):
            said = self.run_cmd("hello", coop=coop)
            self.assertEqual(len(said), 1, coop)
            self.assertTrue(said[0].startswith("xifedit:refused|notxifo|"), coop)
        self.lua.execute("xi.coop = nil")
        self.assertTrue(self.run_cmd("state")[0].startswith("xifedit:refused|notxifo|"))

    def test_visitor_refused(self):
        said = self.run_cmd("state", guest=True)              # the character variable alone is enough
        self.assertEqual(len(said), 1)
        self.assertTrue(said[0].startswith("xifedit:refused|visitor|"))

    def test_visitor_refused_through_coop_lua_too(self):
        self.lua.execute("xi.coop = { isGuest = function(p) return true end }")
        self.assertTrue(self.run_cmd("hello")[0].startswith("xifedit:refused|visitor|"))


@unittest.skipIf(lupa is None, "lupa is not installed")
class AddonTests(unittest.TestCase):
    """The add-on: it sends nothing at all unless the game was started for a server on this PC."""

    def load_addon(self, command_line):
        lua = lupa.LuaRuntime(unpack_returned_tuples=True)
        lua.globals().CMDLINE = command_line
        lua.execute("""
            addon = {}
            sent, typed, handlers = {}, {}, {}
            package.loaded['common'] = true
            package.loaded['imgui'] = setmetatable({}, { __index = function() return function() return false end end })
            package.loaded['ffi'] = {
                cdef = function() end,
                C = { GetCommandLineW = function() return 'w' end,
                      WideCharToMultiByte = function() return #(CMDLINE or '') + 1 end },
                new = function() return {} end,
                string = function() return CMDLINE end,
            }
            AshitaCore = {
                GetPacketManager = function() return { AddOutgoingPacket = function(self, id, bytes)
                    local s = {}
                    for i = 9, #bytes do if bytes[i] == 0 then break end s[#s + 1] = string.char(bytes[i]) end
                    sent[#sent + 1] = table.concat(s)
                end } end,
                GetChatManager = function() return { QueueCommand = function(self, mode, text) typed[#typed + 1] = text end } end,
            }
            ashita = { events = { register = function(event, name, fn) handlers[event] = fn end } }
            string.args = function(s) local t = {} for w in s:gmatch('%S+') do t[#t + 1] = w end return t end
            function fire(event, e) return handlers[event](e) end
        """)
        lua.execute(_read(ADDON))
        lua.execute("fire('load')")
        return lua

    def open_window(self, lua):
        lua.execute("e = { command = '/xifedit', blocked = false }; fire('command', e)")
        lua.execute("os.clock = function() return 1e9 end; fire('d3d_present')")   # long after: the typed fallback is due
        return list(lua.globals().sent.values()), list(lua.globals().typed.values())

    def test_local_game_says_hello(self):
        for cmd in ('xiloader.exe --server 127.0.0.1 --user a --pass b', 'xiloader.exe --server=localhost',
                    'xiloader.exe --user a --server "127.0.0.2"'):
            sent, typed = self.open_window(self.load_addon(cmd))
            self.assertEqual(sent, ["!xifedit hello"], cmd)

    def test_remote_game_sends_nothing(self):
        for cmd in ('xiloader.exe --server 192.168.1.20 --user a --pass b', 'xiloader.exe --server play.example.com',
                    'xiloader.exe --server 127.0.0.1.example.com', 'xiloader.exe --user a --pass b', 'pol.exe', None):
            sent, typed = self.open_window(self.load_addon(cmd))
            self.assertEqual((sent, typed), ([], []), cmd)

    def test_answers_from_a_remote_game_are_ignored_but_hidden(self):
        lua = self.load_addon('xiloader.exe --server 10.0.0.5')
        lua.execute("e = { message = 'xifedit:hello|0.1|private', blocked = false }; fire('text_in', e)")
        self.assertTrue(lua.eval("e.blocked"))
        sent, typed = self.open_window(lua)
        self.assertEqual((sent, typed), ([], []))


if __name__ == "__main__":
    unittest.main()
