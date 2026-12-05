# XI Forever Character Editor

By **NaturalGhast**

A character editor for **XI Forever Offline**, the single-player world you run on your own PC. Change job levels, unlock jobs and features, learn spells, raise skills and crafts, hand out items and gil, set fame and quests, rename your character and change their looks. Each change follows the game's own rules, so the character still loads and plays normally.

It edits **your own offline world only**. It never connects to the retail game or to Square Enix's servers.

![The editor: jobs on the left, pending changes and what each one does on the right](docs/screenshot.png)

## Download

Get `XIForeverCharEditor-<version>.zip` from the [Releases page](../../releases/latest). Unzip it anywhere, then run `XIForeverCharEditor.exe` from the unzipped folder. Keep the folder together: the exe needs the files next to it.

**You need:**
- Windows 10 or 11. The window uses Microsoft Edge WebView2, which Windows 11 and current Windows 10 already have.
- XI Forever Offline set up with its launcher. The editor reads that folder and comes with nothing of the game itself.

Windows SmartScreen may warn the first time, since the exe isn't code-signed: click **More info › Run anyway**.

## Using it

1. In the XI Forever launcher, **STOP** the world if it's running. The editor won't write while the game server runs: the server keeps characters in memory and would overwrite the edit.
2. Start `XIForeverCharEditor.exe`. It finds your XI Forever Offline folder by itself, or asks for it once.
3. If the database isn't running, press **Start database**. The editor starts it the way the launcher does, and stops it again when you close the window.
4. Pick a character. Make your changes in the tabs: they line up under **Pending changes**, each one showing what it will do. Nothing is written yet.
5. Press **Apply**. The editor first saves a backup of the character, then writes everything in one go.

To undo, restore a backup from the **Backups** tab, or from the launcher's Co-op page › Restore. Backups go to the `backups` folder of your XI Forever Offline folder, in the launcher's own format.

## What you can change

| Tab | What |
|---|---|
| Identity | Name, race and gender, face (picked from the character creation portraits), size. |
| Jobs | Level of every job, unlocking and locking jobs, main and support job. |
| Feature Unlocks | Level cap and Limit Breaks, support jobs, Gobbiebag, Mog Locker, Mog Sack, Mog House exits, outpost warps, runic portals. |
| Spells | Single spells, or every spell the levels allow, for all jobs or for one job. |
| Skills | Combat and magic skills up to what the character's jobs allow, one by one or all at once. Craft levels and guild ranks. |
| Items & Gil | Give items to any bag, remove items, set gil. |
| Fame | San d'Oria, Bastok, Windurst and Norg fame levels. |
| Quests | Any quest of the world's era: not started, in progress or complete. |
| Key Items, Titles | Give or take key items. Earn titles and choose the one shown. |

**Never edited:** stats (HP, MP, STR…), merits and missions. The server works stats out from race, jobs, levels and gear.

## How it keeps characters valid

**It adds the steps a change needs, shown as "auto" lines.** For example, unlocking Paladin also:
- flags A Knight's Test complete;
- gives the gesture key item and the title.

And raising a job past the level cap does the Limit Break quests on the way.

**Changes put themselves in order.** Changes are written top to bottom, and one that needs another first moves below it by itself. Queue "Unlock PLD" and then "WAR → 30": the list reorders to WAR first, with a note saying why.

**Requirements can be bypassed, one by one.** Some checks are the game's own requirements, things it wants before you may do something. The server stores only the result and never checks them again, so each one can be bypassed. A change that hits one shows a **Bypass this requirement** button; a bypassed one shows **Undo**. The requirements are:
- an advanced job needs another job at 30;
- support jobs need a job at 18;
- each Limit Break needs a job at the old cap;
- a single spell needs a job at its learn level;
- a Rare item can be held only once;
- each Gobbiebag part needs a Jeuno fame level;
- the Mog Sack grows only up to the inventory's size.

**Hard limits are never bypassed:**
- the world's era (only its expansions, jobs and quests) and its level cap;
- skill caps: a skill goes no higher than the best cap among the character's jobs at their levels; crafts stop at 100 (Veteran);
- bag room, and bags never shrink below an item they hold;
- currencies, linkshells, and gear above the level cap can't be given;
- name rules: 3–15 letters, unique in the world;
- the main job and the starting jobs can't be locked.

**It refuses to edit:**
- while the world runs;
- a character away visiting another world (co-op), or a visitor from one;
- bot players' characters, which aren't even listed.

A hardcore character can be edited, with a warning.

<details>
<summary>The rules in detail</summary>

| Area | Rules |
|---|---|
| Era | Only the world's era, from its `server\settings\main.lua` (for example RotZ, CoP, ToAU: jobs WAR–PUP, level cap `MAX_LEVEL` 75). |
| Job levels | 1 to the cap. Raising a level past the character's level cap does the Limit Break quests for it: In Defiant Challenge → … → Shattering Stars, or the BLU/COR/PUP quest. Lowering the cap lowers jobs above it and unflags those quests. Experience inside the level resets to 0. |
| Unlocking jobs | Flags the job's unlock quest complete and gives its gesture key item and title (SMN also gets Carbuncle). An advanced job needs another job at `ADVANCED_JOB_LEVEL` (30). Locking does the reverse. |
| Support jobs | Unlocking flags Elder Memories (The Old Lady for Windurst) and needs a job at `SUBJOB_QUEST_LEVEL` (18). The support level follows `SUBJOB_RATIO`. |
| Gear | After any change, gear the main job or level can no longer wear is taken off, as the server would do. |
| Spells | A single spell needs a job at the level that learns it. "Learn all" adds every era spell the levels allow, for every job, the main job, main and support, or one chosen job. Avatars (quest and fight spells) are left out unless ticked. Trusts only in eras that have them. |
| Items | Stacks fill up to the item's stack size. A Rare item can be held only once. Rechargeable items start with full charges. Gil (0–999,999,999) lives in the inventory only. |
| Fame | Set by fame level 1–9, using the server's own table (`scripts\data\fame.lua`). Jeuno and Selbina/Rabao follow from the three nations, as the server works them out. |
| Quests | Quests that unlock something stay in step with it: job unlocks, Limit Breaks, support jobs, Mog House exits. A quest's progress is cleared when its flag changes. Other quest rewards (items, gil, fame) are not given. |
| Key items, titles | Key items are given as already seen. |
| Skills | Each job's rank in a skill (A+ … G) and the cap per rank and level come from the world's `server\data\skills.yaml`, with the era module's changes (`server\modules\era\data\skills.yaml`: the ranks from before the 2014–2015 updates). A skill goes up to the highest cap among the character's jobs at their current levels, as skill gained on one job stays. "Every skill to its cap" runs after the level changes in the same batch and only raises. The automaton's skills are left out. |
| Crafts | Fishing and the eight crafts, 0–100. The guild rank goes with the level (Amateur up to 10 … Veteran 91–100), as the guild tests would have given it. Crafts above `CRAFT_COMMON_CAP` share `CRAFT_SPECIALIZATION_POINTS` (`server\settings\map.lua`). Expert (110) needs a later mini-quest and is left out. |
| Name, race, looks | Race decides gender. Faces 1A–8B, size S/M/L. A backup only restores under the name it was made with: to undo a rename with a backup, rename back first. |
| Gobbiebag | Parts I–X: the quests are flagged and the inventory and satchel grow 5 slots per part, never below the world's `START_INVENTORY`. |
| Mog Locker | Never opened, lease run out, or leased for a number of days or for good, Al Zahbi only or all areas. Opening it gives 30 slots. (ToAU) |
| Mog Sack | Not bought, or 30–80 slots. The 9,980 gil it costs in the game isn't charged. |
| Warps | Outpost warps of the character's nation; the six runic portals (ToAU). Using them still needs what the game asks: the region in allied hands, assault orders or a permit. |

</details>

## Options

The app finds the XI Forever Offline folder itself, trying in this order:
- `--kit <folder>`;
- the folder chosen last time;
- the folder the app sits in, or one above it;
- `XIForeverOffline` at the top of any drive.

If none fits, it asks for the folder once.

Other options: `--db-port <port>` and `--backup-dir <folder>`.

The app keeps its settings and a log in `%LOCALAPPDATA%\XIForeverCharEditor`.

## For developers

The editor is Python. A small server bound to 127.0.0.1 serves a page and a JSON API, and the desktop app shows that page in its own window (pywebview).

**Running from source** (Python 3.13):

```powershell
python -m venv .venv
.venv\Scripts\python.exe -m pip install pymysql pywebview pyinstaller
.venv\Scripts\pythonw.exe run_app.py
```

`run_editor.py` (or `run_editor.bat`) runs it as a page in your browser instead, at http://127.0.0.1:8770/. Its options are `--kit`, `--port`, `--db-port`, `--backup-dir` and `--no-browser`.

**Building the app.** This writes `build\dist\XIForeverCharEditor\` and the zip to share, `build\XIForeverCharEditor-<version>.zip`:

```powershell
powershell -File packaging\build.ps1
```

The version is `__version__` in `xifedit\__init__.py`, and also in `packaging\version_info.txt`.

**Testing.** The tests run against a **throwaway copy** of the world's database on port 3317, never the real one:

```powershell
powershell -File tests\start_test_db.ps1          # -Fresh re-copies the database files (world stopped)
.venv\Scripts\python.exe -m unittest tests.test_editor -v
```

Before each test, they restore the copy's first character to `_testdb\baseline-<Name>.zip` (when there is one).

**Files**
- `xifedit\rules.py`: game rules read from the world's `server\settings` and `server\scripts` (quest, key item and title enums, fame table, era switches).
- `xifedit\character.py`: loads a character, applies changes with their prerequisites, writes only what changed.
- `xifedit\db.py`: the database login (from the launcher's `config.json`), safety checks, starting and stopping the database, backups (with the launcher's own code).
- `xifedit\service.py`, `xifedit\server.py`, `xifedit\static\`: the page and its JSON API. Requests that change things need the page's own token.
- `xifedit\desktop.py`, `run_app.py`: the desktop window, on a free port whose token only that window knows.
- `packaging\`: the PyInstaller recipe and build script.
- `tests\`: the tests.

## License

MIT: see [LICENSE](LICENSE).
