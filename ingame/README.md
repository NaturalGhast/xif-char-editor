# XI Forever Character Editor, in the game (early preview)

The character editor as a window inside the game, for **XI: Forever Offline only, on your own world on this PC**. It is in **phase 2**: it shows the character (jobs, levels, gil, level cap) and edits:

- **Gil**, from 0 to 999,999,999.
- **The level of the job you are on.** The server can only change that job's level while you play, so change jobs in the game first to edit another one. Experience in the level resets to 0. A level above the cap raises the cap with it.
- **The level cap**, in the world's steps (50, 55, ... up to its `MAX_LEVEL`). Raising it counts its Limit Break quests as done, and needs a job at the old cap first, as in the game. Lowering it takes those quests back and brings the job you are on down to the new cap; it is refused while another job is above it.
- **Items into the inventory**, from an item browser:
  - **Categories** as the auction house has them (Weapons, Armor, Scrolls, Medicines, Furnishing, Materials, Food, Crystals, Others, and their sub-menus), from the world's `server\sql\item_basic.sql`. Gear the auction house doesn't sell is filed by its slot or weapon skill.
  - **Filters:** a name search, a job (gear only), a highest level, My job & level, hide Rare, hide Ex, and only what can be given. Sort by name or level. Hover an item for its in-game description.
  - The server checks every item again from the world's item list: no gil or other currency, no linkshells, no gear above the world's level cap, one of a Rare item at most, and enough free inventory slots, a stack per slot.

The window is laid out like the desktop app: tabs on the left, the tab in the middle, and **Pending changes** on the right. Edits wait there until you press Apply; then they go to the server one at a time, top to bottom. The server checks each one again before it changes anything, and an error stops the rest so you can fix it or take it off. Level edits are refused in a fight and while your level is synced or restricted.

## Only your own world, on this PC

The in-game editor never works over a network connection. It checks that twice, and both checks must pass:

- **The add-on** reads the address the game was started for (`--server` in the launcher's boot settings). Unless that address is this PC (`127.0.0.1`, `localhost`), the add-on sends the server nothing at all, and its window only says it isn't available there.
- **The server module** answers nothing but a refusal when:
  - the server is **not an XI: Forever Offline world started by its launcher**. The launcher writes `coop_config.lua` every time it starts the world, and the world loads its co-op script. Any other server has neither, so it is refused;
  - the character is a **co-op visitor** from another world;
  - the world is **hosting co-op**, open to other PCs. With hosting off, the launcher points the whole world at `127.0.0.1`, so only a game on this PC can play in it.

## Install

1. Stop the world in the XI: Forever Offline launcher.
2. Server half: copy `server/xifedit.lua` to `<XI Forever Offline>\server\modules\custom\late\xifedit.lua`. Every file in that folder loads, so `init.txt` needs no change.
3. Add-on: copy the `addon/xifedit` folder to `<XI Forever Offline>\Ashita\addons\xifedit`.
4. Start the world. In the game, type `/addon load xifedit`, then `/xifedit` to open the window.

A launcher update replaces `init.txt` but keeps the `custom/late` folder in it, so the module survives updates. If `/xifedit` ever stops answering after an update, check that `xifedit.lua` is still in that folder.
