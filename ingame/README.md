# XI Forever Character Editor, in the game (preview)

The character editor as a window inside the game, for **XI: Forever Offline only, on your own world on this PC**. Version 1.0 has the desktop app's editing, tab for tab, as far as the server can change it while you play:

- **Jobs:** the level of the job you are on, the level cap in the world's steps (with its Limit Break quests), unlocking jobs and support jobs, and changing main and support job.
- **Items & Gil:** gil, and an item browser with the auction house's categories, filters (name, job, level, Rare, Ex) and sorting. Items go into the inventory or any open bag, or to your **delivery box** as mail from a sender you name.
- **Bags:** what each bag holds, removing items, and **Collect all** for the delivery box.
- **Spells:** learn or forget spells of the world's era, one at a time or all a job can learn.
- **Skills:** combat and magic skills up to the cap of your job and level, crafts with their ranks and the world's specialization rule, and the weapon skills quests teach.
- **Quests:** every quest log of the era, set to not started, active or complete (a quest that unlocks a job, support jobs or a level cap does that too).
- **Nation & missions:** allegiance, the missions done in each log (with their titles and nation rank), and fame.
- **Key items & titles:** give or take key items; earn titles and pick the one shown.
- **Points & unlocks:** conquest points and the other point balances, unspent merit points, the Gobbiebag, Mog Sack and Mog Locker, and warps (outposts, runic portals, Home Points, Survival Guides) and automaton attachments.
- **Desktop app only:** what the server can't change while you play, and so only the desktop app does: name, race, face and size; other jobs' levels and locking a job again; single merit upgrades; one delivery at a time and mailing gil; closing warps and locking attachments; taking back a quest that unlocked a job; backups.

The window is laid out like the desktop app: tabs on the left, the tab in the middle, and **Pending changes** on the right. Edits wait there until you press Apply; then they go to the server one at a time, top to bottom. The server checks each one again before it changes anything, with the desktop app's rules, and an error stops the rest so you can fix it or take it off. When a change breaks a game rule that the desktop app lets you bypass (a second Rare item, a job unlocked without its quest...), it waits with a **Bypass** button. Level edits are refused in a fight and while your level is synced or restricted.

The window reads the world's own lists from the `server` folder next to Ashita (items, spells, quests, key items, titles), so names match the world you play.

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
