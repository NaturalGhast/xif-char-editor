# XI Forever Character Editor, in the game (early preview)

The character editor as a window inside the game, for **XI: Forever Offline only, on your own world on this PC**. It is in **phase 0**: it connects and shows the character (jobs, levels, gil, level cap) read-only. Editing comes in the next phases.

## Only your own world, on this PC

The in-game editor never works over a network connection. It checks that twice, and both checks must pass:

- **The add-on** reads the address the game was started for (`--server` in the launcher's boot settings). Unless that address is this PC (`127.0.0.1`, `localhost`), the add-on sends the server nothing at all, and its window only says it isn't available there.
- **The server module** answers nothing but a refusal when:
  - the server is **not an XI: Forever Offline world started by its launcher**. The launcher writes `coop_config.lua` every time it starts the world, and the world loads its co-op script. Any other server has neither, so it is refused;
  - the character is a **co-op visitor** from another world;
  - the world is **hosting co-op**, open to other PCs. With hosting off, the launcher points the whole world at `127.0.0.1`, so only a game on this PC can play in it.

## Install

1. Stop the world in the XI: Forever Offline launcher.
2. Server half: copy `server/xifedit.lua` to `<XI Forever Offline>\server\modules\custom\lua\xifedit.lua`. Then add this line at the end of `<XI Forever Offline>\server\modules\init.txt`:
   ```
   custom/lua/xifedit.lua
   ```
3. Add-on: copy the `addon/xifedit` folder to `<XI Forever Offline>\Ashita\addons\xifedit`.
4. Start the world. In the game, type `/addon load xifedit`, then `/xifedit` to open the window.

A launcher update may replace `init.txt`. If `/xifedit` stops answering after an update, add the line again.
