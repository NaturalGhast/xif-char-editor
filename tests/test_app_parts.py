"""Parts of the desktop app that need no database: the item browser's filing, and the in-game add-on's installer
(run against a made-up XI Forever Offline folder in a temp directory, never the real one).

    .venv\\Scripts\\python.exe -m unittest tests.test_app_parts -v
"""
import os
import shutil
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))

from xifedit import gamedata as G  # noqa: E402
from xifedit.character import OTHER_CAT, item_category, item_tree, jobs_text  # noqa: E402
from xifedit.db import EditorError  # noqa: E402
from xifedit.ingame import Install, bundled_dir  # noqa: E402

NAMES = {1: "Weapons->H2h", 3: "Weapons->Sword", 16: "Armor->Shield", 62: "Weapons->Ammo&Misc->Grips",
         18: "Armor->Body", 33: "Medicines"}


class ItemBrowserTests(unittest.TestCase):
    def test_auction_menu_wins(self):
        self.assertEqual(item_category(NAMES, 33, 0, 0, 0), "Medicines")

    def test_unsold_gear_is_filed_by_skill_slot_or_shield(self):
        self.assertEqual(item_category(NAMES, 0, 0x0001, 3, 0), "Weapons->Sword")         # main hand, sword skill
        self.assertEqual(item_category(NAMES, 0, 0x0002, 0, 2), "Armor->Shield")          # sub slot with a shield size
        self.assertEqual(item_category(NAMES, 0, 0x0002, 0, 0), "Weapons->Ammo&Misc->Grips")
        self.assertEqual(item_category(NAMES, 0, 0x0020, 0, 0), "Armor->Body")
        self.assertEqual(item_category(NAMES, 0, 0, 0, 0), OTHER_CAT)

    def test_tree_counts_and_order(self):
        items = [{"cat": "Medicines"}, {"cat": "Weapons->Sword"}, {"cat": "Weapons->Sword"}, {"cat": "Weapons->Ammo&Misc->Grips"}]
        tree = item_tree(items)
        self.assertEqual([g["name"] for g in tree], ["Weapons", "Medicines"])
        self.assertEqual(tree[0]["count"], 3)
        self.assertEqual([(c["label"], c["count"]) for c in tree[0]["cats"]], [("Ammo & Misc: Grips", 1), ("Sword", 2)])
        self.assertEqual(tree[1]["cats"], [])

    def test_jobs_text(self):
        era = list(range(1, 23))
        self.assertEqual(jobs_text(0, era), "")
        self.assertEqual(jobs_text((1 << 22) - 1, era), "All jobs")
        self.assertEqual(jobs_text(0b101, era), "WAR WHM")
        self.assertEqual(jobs_text(0b1111111, era), "7 jobs")

    def test_menu_names_from_the_servers_sql(self):
        tmp = tempfile.mkdtemp(prefix="xifedit-sql-")
        self.addCleanup(shutil.rmtree, tmp)
        os.makedirs(os.path.join(tmp, "sql"))
        with open(os.path.join(tmp, "sql", "item_basic.sql"), "w", encoding="utf-8") as handle:
            handle.write("SET @H2H = 1; -- Weapons->H2h\nSET @UNUSED = 2; -- (Unused)\nSET @SWORD = 3; -- Weapons->Sword\n"
                         "SET @GENERAL_TYPE = 4; -- not a menu\nSET @LATE = 5; -- Too late\n")
        self.assertEqual(G.ah_categories(tmp), {1: "Weapons->H2h", 3: "Weapons->Sword"})


class KitFolderTests(unittest.TestCase):
    """The world folder the desktop app accepts (made-up folders in a temp directory)."""

    def make(self, server_dir=None, bom=False, passport=True):
        import json
        tmp = tempfile.mkdtemp(prefix="xifedit-kit-")
        self.addCleanup(shutil.rmtree, tmp)
        kit = os.path.join(tmp, "XI Forever Offline")
        os.makedirs(kit)
        cfg = {"db_user": "u", "db_pass": "p", "db_name": "xiforever"}
        if server_dir:
            cfg["server_dir"] = server_dir
        with open(os.path.join(kit, "config.json"), "w", encoding="utf-8-sig" if bom else "utf-8") as handle:
            json.dump(cfg, handle)
        if passport:
            open(os.path.join(kit, "launcher_passport.py"), "w").close()
        return tmp, kit

    def test_server_in_the_world_folder(self):
        from xifedit.desktop import is_kit
        _, kit = self.make()
        self.assertFalse(is_kit(kit))
        os.makedirs(os.path.join(kit, "server", "scripts"))
        self.assertTrue(is_kit(kit))

    def test_server_where_config_json_puts_it(self):
        from xifedit.desktop import is_kit, kit_problem
        tmp = tempfile.mkdtemp(prefix="xifedit-srv-")
        self.addCleanup(shutil.rmtree, tmp)
        _, kit = self.make(server_dir=tmp)
        self.assertIn(tmp, kit_problem(kit))
        os.makedirs(os.path.join(tmp, "scripts"))
        self.assertTrue(is_kit(kit))

    def test_config_json_saved_with_a_bom(self):
        from xifedit.desktop import is_kit
        _, kit = self.make(bom=True)
        os.makedirs(os.path.join(kit, "server", "scripts"))
        self.assertTrue(is_kit(kit))

    def test_the_folder_around_the_world_folder(self):
        from xifedit.desktop import kit_in
        outer, kit = self.make()
        os.makedirs(os.path.join(kit, "server", "scripts"))
        self.assertEqual(kit_in(outer), kit)
        self.assertEqual(kit_in(kit), kit)
        self.assertIsNone(kit_in(os.path.join(kit, "server")))

    def test_says_what_is_missing(self):
        from xifedit.desktop import kit_problem
        outer, kit = self.make(passport=False)
        self.assertIn("config.json", kit_problem(outer))
        self.assertIn("launcher_passport.py", kit_problem(kit))
        self.assertIn("isn't there", kit_problem(os.path.join(outer, "nope")))


class InstallTests(unittest.TestCase):
    """The one-click install, into a fake kit: <kit>\\Ashita and <kit>\\server, with a launcher-style script."""

    SCRIPT = "# Managed by the XI: Forever Offline launcher (Addons tab).\n/load addons\n/addon load distance\n/wait 3\n"

    def setUp(self):
        self.kit = tempfile.mkdtemp(prefix="xifedit-kit-")
        self.addCleanup(shutil.rmtree, self.kit)
        for d in (r"Ashita\scripts", r"Ashita\config\boot", r"Ashita\addons", r"server\modules\custom"):
            os.makedirs(os.path.join(self.kit, d))
        self.script = os.path.join(self.kit, r"Ashita\scripts\xiforever.txt")
        with open(self.script, "w", encoding="utf-8") as handle:
            handle.write(self.SCRIPT)
        with open(os.path.join(self.kit, r"Ashita\config\boot\xiforever.ini"), "w", encoding="utf-8") as handle:
            handle.write("[ashita.boot]\nscript      = xiforever.txt\n")
        self.inst = Install(self.kit)

    def read(self, path):
        with open(path, encoding="utf-8") as handle:
            return handle.read()

    def test_bundled_files_and_versions(self):
        st = self.inst.status()
        self.assertTrue(os.path.isdir(bundled_dir()))
        self.assertTrue(st["kit_ok"])
        self.assertEqual(st["bundled"]["server"], st["bundled"]["addon"])     # the two halves ship as one version
        self.assertEqual(st["installed"], {"server": None, "addon": None})
        self.assertFalse(st["current"])
        self.assertEqual(st["script"], "xiforever.txt")
        self.assertFalse(st["autoload"])

    def test_install_update_and_remove(self):
        self.inst.install()
        st = self.inst.status(map_running=True)
        self.assertTrue(st["current"])
        self.assertTrue(st["autoload"])
        self.assertTrue(st["map_running"])
        self.assertTrue(os.path.isfile(os.path.join(self.kit, r"server\modules\custom\late\xifedit.lua")))
        self.assertTrue(os.path.isfile(os.path.join(self.kit, r"Ashita\addons\xifedit\xifedit.lua")))
        lines = self.read(self.script).splitlines()
        self.assertEqual(lines[:4], self.SCRIPT.splitlines())                 # the launcher's lines are kept as they were
        self.assertEqual(lines[4:], ["/addon load xifedit"])

        self.inst.install()                                                   # again: still one line
        self.assertEqual(self.read(self.script).count("/addon load xifedit"), 1)

        keep = os.path.join(self.kit, r"Ashita\addons\xifedit\notes.txt")      # something of the player's own
        with open(keep, "w") as handle:
            handle.write("mine")
        self.inst.uninstall()
        st = self.inst.status()
        self.assertEqual(st["installed"], {"server": None, "addon": None})
        self.assertFalse(st["autoload"])
        self.assertEqual(self.read(self.script), self.SCRIPT)
        self.assertTrue(os.path.isfile(keep))                                 # only the add-on's own files go

    def test_install_without_autoload_and_toggle(self):
        self.inst.install(autoload=False)
        self.assertFalse(self.inst.status()["autoload"])
        self.inst.set_autoload(True)
        self.assertTrue(self.inst.status()["autoload"])
        self.inst.set_autoload(False)
        self.assertEqual(self.read(self.script), self.SCRIPT)

    def test_commented_line_is_left_alone(self):
        with open(self.script, "a", encoding="utf-8") as handle:
            handle.write("# /addon load xifedit\n")
        self.assertFalse(self.inst.status()["autoload"])
        self.inst.set_autoload(True)
        text = self.read(self.script)
        self.assertIn("# /addon load xifedit\n", text)
        self.assertTrue(text.rstrip().endswith("\n/addon load xifedit"))

    def test_addons_plugin_added_when_missing(self):
        with open(self.script, "w", encoding="utf-8") as handle:
            handle.write("/wait 3\n")
        self.inst.set_autoload(True)
        self.assertEqual(self.read(self.script).splitlines(), ["/wait 3", "/load addons", "/addon load xifedit"])

    def test_no_script_found(self):
        os.remove(self.script)
        st = self.inst.status()
        self.assertIsNone(st["script"])
        self.assertIsNone(st["autoload"])
        self.inst.install()                                                   # the files still go in
        self.assertIsNone(self.inst.status()["autoload"])
        self.assertTrue(self.inst.status()["current"])
        self.assertFalse(self.inst.set_autoload(True))

    def test_script_key_cannot_point_outside_the_scripts_folder(self):
        with open(os.path.join(self.kit, r"Ashita\config\boot\xiforever.ini"), "w", encoding="utf-8") as handle:
            handle.write("[ashita.boot]\nscript = ..\\..\\elsewhere.txt\n")
        self.assertEqual(self.inst.status()["script"], "xiforever.txt")       # falls back to the launcher's script

    def test_refuses_a_folder_that_isnt_a_kit(self):
        other = tempfile.mkdtemp(prefix="xifedit-notkit-")
        self.addCleanup(shutil.rmtree, other)
        inst = Install(other)
        self.assertFalse(inst.status()["kit_ok"])
        with self.assertRaises(EditorError):
            inst.install()
        self.assertEqual(os.listdir(other), [])

    def test_folders_from_the_launchers_config(self):
        """Ashita and the server where the launcher's config.json puts them, with its own boot file."""
        ashita = os.path.join(self.kit, "Games", "Ashita4")
        server = os.path.join(self.kit, "srv", "topaz")
        for d in (("scripts",), ("config", "boot")):
            os.makedirs(os.path.join(ashita, *d))
        os.makedirs(server)
        with open(os.path.join(ashita, "config", "boot", "mine.ini"), "w", encoding="utf-8") as handle:
            handle.write("[ashita.boot]\nscript = mine.txt\n")
        mine = os.path.join(ashita, "scripts", "mine.txt")
        with open(mine, "w", encoding="utf-8") as handle:
            handle.write("/load addons\n")
        inst = Install(self.kit, server, ashita, "mine.ini")
        inst.install()
        self.assertTrue(os.path.isfile(os.path.join(server, "modules", "custom", "late", "xifedit.lua")))
        self.assertTrue(os.path.isfile(os.path.join(ashita, "addons", "xifedit", "xifedit.lua")))
        self.assertEqual(inst.status()["script"], "mine.txt")
        self.assertIn("/addon load xifedit", self.read(mine))
        self.assertEqual(self.read(self.script), self.SCRIPT)                 # the default place is left alone
        self.assertFalse(os.path.exists(os.path.join(self.kit, "Ashita", "addons", "xifedit")))


class LevelFilterTests(unittest.TestCase):
    """The Item Browser's Up-to-level filter goes to 99 whatever the world's level cap (2.0.9's cap was taken back:
    players browse gear above the cap too; giving it is still refused)."""

    def test_desktop_app_filter_goes_to_99(self):
        with open(os.path.join(HERE, "..", "xifedit", "static", "app.js"), encoding="utf-8") as handle:
            js = handle.read()
        self.assertIn('id="ibLvl" type="number" min="0" max="99"', js)
        self.assertIn("Math.min(99, parseInt(e.target.value, 10) || 0)", js)

    def test_ingame_addon_filter_goes_to_99(self):
        with open(os.path.join(HERE, "..", "ingame", "addon", "xifedit", "xifedit.lua"), encoding="utf-8") as handle:
            lua = handle.read()
        self.assertIn("math.min(99, f.maxLvl[1])", lua)

    def test_level_range_in_both_filters(self):
        """A lowest level as well as a highest one (players hide the level 1 gear)."""
        with open(os.path.join(HERE, "..", "ingame", "addon", "xifedit", "xifedit.lua"), encoding="utf-8") as handle:
            lua = handle.read()
        self.assertIn("if ok and f.minLvl > 0 and it.level < f.minLvl then ok = false; end", lua)
        self.assertIn("minLvl = f.minLvl[1], maxLvl = f.maxLvl[1]", lua)
        with open(os.path.join(HERE, "..", "xifedit", "static", "app.js"), encoding="utf-8") as handle:
            js = handle.read()
        self.assertIn('id="ibLvlMin"', js)
        self.assertIn("min_level: f.min_level", js)


if __name__ == "__main__":
    unittest.main()
