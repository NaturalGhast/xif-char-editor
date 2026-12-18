"""What the web page asks for: lists, a character's state, previews and writes."""
import threading

from . import ingame
from . import rules as R
from .character import Catalog, Character, Editor, EditError, face_label, locker_text, mission_steps, vana_now, write
from .db import BOT_ACCOUNT_BASE, Database, EditorError, map_server_running, write_blockers


class Service:
    def __init__(self, kit, port=None, backup_dir=None):
        self.db = Database(kit, port=port, backup_dir=backup_dir)
        self.rules = R.Rules(self.db.cfg.get("server_dir") or kit + r"\server")
        self._catalog = None
        cfg = self.db.cfg                     # the launcher's config.json: where it keeps the server and Ashita
        self.addon = ingame.Install(kit, cfg.get("server_dir"), cfg.get("ashita_dir"), cfg.get("ashita_boot"))
        self.lock = threading.Lock()          # one write at a time

    # -- plumbing --
    def _conn(self):
        return self.db.connect()

    def catalog_data(self, conn):
        if self._catalog is None:
            self._catalog = Catalog(conn, self.rules)
        return self._catalog

    # -- status --
    def status(self):
        up = self.db.reachable()
        return {"db_up": up, "db_port": self.db.port, "map_running": map_server_running(), "kit": self.db.kit,
                "started_db": self.db.started_db, "backup_dir": self.db.backup_dir,
                "era": [e for e, on in self.rules.eras.items() if on and e != "BASE"],
                "max_level": self.rules.max_level}

    def start_db(self):
        self.db.start()
        return self.status()

    def stop_db(self):
        self.db.stop_if_started()
        return self.status()

    # -- the in-game add-on --
    def ingame(self):
        return self.addon.status(map_server_running())

    def ingame_action(self, action, autoload=True):
        if action == "install":
            self.addon.install(autoload=autoload)
        elif action == "uninstall":
            self.addon.uninstall()
        elif action == "autoload":
            self.addon.set_autoload(bool(autoload))
        else:
            raise EditorError(f"Unknown action: {action}")
        return self.ingame()

    # -- lists --
    def characters(self):
        conn = self._conn()
        try:
            cur = conn.cursor()
            cur.execute("SELECT c.charid, c.charname, s.mjob, s.mlvl, s.sjob, s.slvl, l.race, "
                        "(SELECT MAX(value) FROM char_vars v WHERE v.charid = c.charid AND v.varname = '[HC]Mode') "
                        "FROM chars c JOIN char_stats s ON s.charid = c.charid JOIN char_look l ON l.charid = c.charid "
                        "WHERE c.accid > 0 AND c.accid < ? ORDER BY c.charname", (BOT_ACCOUNT_BASE,))
            out = []
            for cid, name, mjob, mlvl, sjob, slvl, race, hc in cur.fetchall():
                job = f"{R.JOBS[mjob - 1]}{mlvl}" if mjob else "?"
                if sjob:
                    job += f"/{R.JOBS[sjob - 1]}{slvl}"
                out.append({"charid": int(cid), "name": str(name), "job": job, "race": R.RACES.get(int(race), ("?", "?")),
                            "hardcore": bool(hc and int(hc) > 0)})
            return out
        finally:
            conn.close()

    def catalog(self):
        conn = self._conn()
        try:
            cat = self.catalog_data(conn)
            rules = self.rules
            quests = {}
            for log in range(R.QUEST_LOGS):
                if rules.quest_log_in_era(log):
                    quests[log] = [{"id": i, "name": R.pretty(n), "implemented": impl} for i, n, impl in rules.quests.get(log, [])]
            return {
                "jobs": [{"id": j, "abbr": R.JOBS[j - 1], "name": R.JOB_NAMES[j - 1], "base": j in R.BASE_JOBS}
                         for j in rules.era_jobs()],
                "max_level": rules.max_level, "genkai_steps": rules.genkai_steps(),
                "advanced_job_level": rules.advanced_job_level, "subjob_quest_level": rules.subjob_quest_level,
                "quest_logs": [{"id": log, "name": R.QUEST_LOG_NAMES[log]} for log in quests], "quests": quests,
                "key_items": sorted(({"id": v, "name": R.pretty(k), "cat": rules.ki_categories.get(v, ("Other", None))[0],
                                      "era": rules.eras.get(rules.ki_categories.get(v, ("Other", "BASE"))[1] or "BASE", False)}
                                     for k, v in rules.key_items.items()), key=lambda x: x["id"]),
                "titles": sorted(({"id": v, "name": R.pretty(k)} for k, v in rules.titles.items() if v), key=lambda x: x["id"]),
                "spells": [{"id": s["id"], "name": R.pretty(s["name"]),
                            "levels": {R.JOBS[j - 1]: lvl for j, lvl in sorted(s["levels"].items())},
                            "quest": s["name"] in R.QUEST_SPELLS} for s in sorted(cat.spells.values(), key=lambda s: s["id"])],
                "races": [{"id": k, "race": v[0], "gender": v[1], "face_prefix": R.FACE_FILES[k]} for k, v in R.RACES.items()],
                "faces": [{"id": f, "label": face_label(f)} for f in range(R.FACES)],
                "sizes": list(R.SIZES),
                "containers": [{"id": k, "name": v[0]} for k, v in R.CONTAINERS.items()],
                "fame_areas": [{"key": k, "name": n} for k, n, _c in R.FAME_AREAS],
                "fame_points": list(rules.fame_points),
                "features": {
                    "limit_breaks": [{"cap": s, "quest": R.pretty(R.LIMIT_BREAK[s][1]),
                                      "needs": max([p for p in rules.genkai_steps() if p < s] + [rules.initial_cap])}
                                     for s in rules.genkai_steps() if s in R.LIMIT_BREAK],
                    "initial_cap": rules.initial_cap,
                    "gobbiebag": [{"part": i + 1, "name": R.pretty(n), "fame": f, "size": max(rules.start_inventory, s + 5)}
                                  for i, (s, n, f) in enumerate(R.GOBBIEBAG)],
                    "start_inventory": rules.start_inventory,
                    "toau": bool(rules.eras.get("TOAU")),
                    "locker_access": [{"id": k, "name": v} for k, v in R.LOCKER_ACCESS.items()],
                    "outposts": [{"id": r, "name": n} for r, n in R.OUTPOST_REGIONS
                                 if rules.eras.get(R.OUTPOST_ERA.get(r, "BASE"), False)],
                    "unlock_outpost_warps": rules.unlock_outpost_warps,
                    "runic_portals": [{"id": p, "name": n} for p, n in R.RUNIC_PORTALS],
                },
                "skills": [{"id": sid, "key": key, "name": name,
                            "jobs": {R.JOBS[j - 1]: rank.replace("_plus", "+").replace("_minus", "-").upper()
                                     for j, rank in sorted(rules.skill_ranks.get(key, {}).items()) if rules.job_in_era(j)}}
                           for sid, key, name in rules.era_skills()],
                "crafts": [{"id": sid, "name": n} for sid, n in R.CRAFTS],
                "craft_ranks": list(R.CRAFT_RANKS[:R.CRAFT_MAX // 10]),
                "craft_max": R.CRAFT_MAX,
                "craft_common_cap": rules.craft_common_cap // 10,
                "craft_specialization": rules.craft_specialization_points // 10,
                "weaponskills": [{"id": ws, "name": R.pretty(n), "quest": {"log": log, "id": qid,
                                  "name": Editor._quest_name_static(rules, log, qid), "log_name": R.QUEST_LOG_NAMES[log]}}
                                 for ws, n, (log, qid) in rules.ws_quests],
                "home_points": [{"id": i, "name": n} for i, n in rules.home_points],
                "survival_guides": [{"id": f"{s_}:{b}", "name": n} for s_, b, n in rules.survival_guides],
                "attachments": sorted(({"id": i, "name": R.pretty(n)} for i, n in rules.attachments.items()), key=lambda a: a["id"]),
                "assaults": [{"id": i, "name": n, "area": a} for i, n, a in rules.assaults],
                "points": [{"column": col, "name": label, "group": group} for col, label, era, group in R.POINTS
                           if rules.eras.get(era, False)],
                "points_max": R.POINTS_MAX,
                "nations": list(R.NATIONS),
                "mission_logs": [{"id": log, "name": name, "nation": log <= 2,
                                  "missions": [{"id": m["id"], "number": m["number"], "name": m["name"], "rank": m["rank"],
                                                "title": R.pretty(m["title"]) if m["title"] else None}
                                               for m in mission_steps(rules, log)]}
                                 for log, name in rules.mission_logs.items()],
                "merit_categories": [{"key": c["key"], "name": R.merit_category_name(c), "max": c["max"], "job": c["job"],
                                      "merits": [{"id": m["id"], "name": R.merit_name(m["key"]), "max": m["max"]} for m in c["merits"]]}
                                     for c in rules.merit_categories],
                "max_merit_points": rules.max_merit_points,
                "ki_categories": sorted({cat for cat, _e in rules.ki_categories.values()}),
            }
        finally:
            conn.close()

    def search_items(self, text):
        if len(str(text).strip()) < 2:
            return []
        conn = self._conn()
        try:
            return self.catalog_data(conn).search_items(conn, text)
        finally:
            conn.close()

    def browse_items(self, f):
        conn = self._conn()
        try:
            return self.catalog_data(conn).browse_items(conn, f)
        finally:
            conn.close()

    # -- one character --
    def state(self, charid):
        conn = self._conn()
        try:
            c = Character.load(conn, charid)
            cat = self.catalog_data(conn)
            names = {}
            ids = sorted({r["item"] for r in c.items.values()} | {d["item"] for d in c.delivery})
            if ids:
                cur = conn.cursor()
                cur.execute(f"SELECT itemid, name FROM item_basic WHERE itemid IN ({','.join('?' * len(ids))})", ids)
                names = {int(i): R.pretty(n) for i, n in cur.fetchall()}
                conn.rollback()
            equipped = {where for where in c.equip.values()}
            incoming = sorted(d["slot"] for d in c.delivery if d["box"] == R.DELIVERY_IN)   # the box shows the first 8
            quests = {}
            for log in range(R.QUEST_LOGS):
                if self.rules.quest_log_in_era(log):
                    quests[log] = {i: c.quest_status(log, i) for i, _n, _impl in self.rules.quests.get(log, [])
                                   if c.quest_status(log, i) != "none"}
            return {
                "charid": c.charid, "name": c.name, "nation": c.nation, "hardcore": c.hardcore, "gmlevel": c.gmlevel,
                "race": c.race, "face": c.face, "size": c.size,
                "unlocked": [j for j in range(1, len(R.JOBS) + 1) if c.job_unlocked(j) or j in R.BASE_JOBS],
                "subjob_unlocked": c.subjob_unlocked(), "genkai": c.genkai,
                "levels": {R.JOBS[j - 1]: lvl for j, lvl in c.levels.items()},
                "mjob": c.mjob, "sjob": c.sjob, "mlvl": c.mlvl, "slvl": c.slvl, "title": c.title,
                "fame": {k: {"points": c.fame[col], "level": self.rules.fame_level(c.fame[col])} for k, _n, col in R.FAME_AREAS},
                "fame_derived": {"Jeuno": self.rules.jeuno_fame_level(c.fame),
                                 "Selbina/Rabao": self.rules.fame_level((c.fame["fame_sandoria"] + c.fame["fame_bastok"]) * 2 // 3)},
                "spells": sorted(s for s in c.spells if s in cat.spells),
                "gil": c.gil,
                "bags": [{"id": loc, "name": R.CONTAINERS[loc][0], "size": c.bag_sizes.get(loc, 0),
                          "used": sum(1 for (l, s) in c.items if l == loc) + (1 if loc == 0 else 0),
                          "items": [{"slot": s, "item": r["item"], "name": names.get(r["item"], str(r["item"])), "qty": r["qty"],
                                     "equipped": (l, s) in equipped}
                                    for (l, s), r in sorted(c.items.items()) if l == loc]}
                         for loc in R.CONTAINERS if c.bag_sizes.get(loc, 0) > 0],
                "delivery": [{"box": d["box"], "slot": d["slot"], "item": d["item"], "qty": d["qty"], "sender": d["sender"],
                              "name": "Gil" if d["item"] == R.GIL_ITEM else names.get(d["item"], str(d["item"])),
                              "waiting": d["box"] == R.DELIVERY_IN and incoming.index(d["slot"]) >= R.DELIVERY_SHOWN,
                              "player": bool(d["senderid"]), "sent": bool(d["sent"]), "received": bool(d["received"])}
                             for d in c.delivery],
                "mannequins_raceless": sum(1 for r in c.items.values() if R.raceless_mannequin(r)),
                "delivery_unreadable": sum(1 for d in c.delivery if d["box"] == R.DELIVERY_IN and d["slot"] > R.DELIVERY_SLOT_MAX),
                "delivery_gil": [sum(1 for d in c.delivery if d["box"] == R.DELIVERY_IN and d["item"] == R.GIL_ITEM),
                                 sum(d["qty"] for d in c.delivery if d["box"] == R.DELIVERY_IN and d["item"] == R.GIL_ITEM)],
                "quests": quests,
                "features": self._features(c, Editor(conn, self.rules, cat, c)),
                "skills": self._skills(c, Editor(conn, self.rules, cat, c)),
                "weaponskills": [ws for ws, _n, _q in self.rules.ws_quests if c.ws_learned(ws)],
                "home_points": [i for i, _n in self.rules.home_points if c.tele_has(c.homepoints, i % 32, i // 32)],
                "survival_guides": [f"{s_}:{b}" for s_, b, _n in self.rules.survival_guides if c.tele_has(c.survivals, b, s_)],
                "attachments": [i for i in self.rules.attachments if c.attach_has(i)],
                "assaults": [i for i, _n, _a in self.rules.assaults if c.assault_done(i)],
                "points": {col: c.points[col] for col, _l, era, _g in R.POINTS if self.rules.eras.get(era, False)},
                "home": {"zone": c.home[0], "at_home": c.pos[0] == c.home[0], "zone_now": c.pos[0]},
                "ranks": c.ranks, "rank_points": c.rank_points,
                "missions": {log: self._mission_state(c, log) for log in self.rules.missions},
                "merits": {str(k): v for k, v in c.merits.items()}, "merit_points": c.merit_points,
                "crafts": [{"id": sid, "level": c.skill(sid), "rank": c.skills.get(sid, (0, 0))[1],
                            "rank_name": R.craft_rank_name(c.skills.get(sid, (0, 0))[1])} for sid, _n in R.CRAFTS],
                "key_items": [k for k in self.rules.key_item_names if c.has_key_item(k)],
                "titles": [t for t in self.rules.title_names if t and c.has_title(t)],
                "backups": self.db.backups(c.name),
            }
        finally:
            conn.close()

    def _features(self, c, editor):
        """The Feature Unlocks tab: bags, Mog Locker, warps, Mog House exits."""
        rules = self.rules
        expiry = c.vars[R.LOCKER_EXPIRY_VAR]
        now = vana_now()
        locker = {"state": "closed" if expiry == 0 else "expired" if expiry == -1 or expiry < now else "lease",
                  "text": locker_text(expiry), "access": c.vars[R.LOCKER_ACCESS_VAR],
                  "days_left": max(0, (expiry - now) // 86400) if expiry > 0 else 0, "forever": expiry >= R.INT_MAX}
        col = R.OUTPOST_COLUMNS[c.nation] if 0 <= c.nation < len(R.OUTPOST_COLUMNS) else None
        exits = []
        for log, qid, _bit in R.MOG_EXIT_QUESTS:
            if rules.quest_log_in_era(log):
                exits.append({"log": log, "quest": qid, "log_name": R.QUEST_LOG_NAMES[log],
                              "name": editor._quest_name(log, qid), "status": c.quest_status(log, qid)})
        return {
            "gobbiebag": {"parts": editor.gobbiebag_parts(), "inventory": c.bag_sizes.get(0, 0),
                          "satchel": c.bag_sizes.get(5, 0), "jeuno_fame": rules.jeuno_fame_level(c.fame)},
            "locker": locker, "locker_size": c.bag_sizes.get(4, 0),
            "sack": c.bag_sizes.get(6, 0),
            "outposts": [r for r, _n in R.OUTPOST_REGIONS if col and c.unlocks[col] >> (r + R.OUTPOST_BIT_OFFSET) & 1],
            "runic_portals": [p for p, _n in R.RUNIC_PORTALS if c.unlocks["runic_portal"] >> p & 1],
            "mog_exits": exits,
        }

    def _mission_state(self, c, log):
        steps = mission_steps(self.rules, log)
        done = next((i for i, m in enumerate(steps) if not c.mission_done(log, m["id"])), len(steps))
        cur = c.mission_current(log)
        current = next((f"{m['number']} {m['name']}" for m in self.rules.missions[log] if m["id"] == cur), None)
        return {"done": done, "current": current, "status": c.mission_status(log)}

    def _skills(self, c, editor):
        """The Skills tab: each era skill's level and the most the character's jobs allow."""
        out = []
        for sid, key, name in self.rules.era_skills():
            cap, job = editor.skill_cap(key)
            main_cap = self.rules.skill_cap(key, c.mjob, c.levels.get(c.mjob, 0))
            out.append({"id": sid, "key": key, "name": name, "level": c.skill(sid), "cap": cap,
                        "cap_job": f"{R.JOBS[job - 1]} {c.levels[job]}" if job else None, "main_cap": main_cap})
        return out

    def _edit(self, conn, charid, requests, options=None):
        char = Character.load(conn, charid)
        options = options or {}
        bypass = options.get("bypass") or []
        if not isinstance(bypass, list):
            raise EditorError("options.bypass must be a list of requirement ids.")
        editor = Editor(conn, self.rules, self.catalog_data(conn), char, bypass=[str(b) for b in bypass])
        errors = editor.run(list(requests or []))
        conn.rollback()
        return editor, errors

    def plan(self, charid, requests, options=None):
        conn = self._conn()
        try:
            editor, errors = self._edit(conn, charid, requests, options)
            return {"log": editor.log, "errors": errors, "order": editor.order,
                    "moved": {str(k): v for k, v in editor.moved.items()},
                    "bypassed": sorted({l["req"] for l in editor.log if l["kind"] == "bypass"}),
                    "blockers": write_blockers(conn, int(charid))}
        finally:
            conn.close()

    def apply(self, charid, requests, options=None):
        with self.lock:
            conn = self._conn()
            try:
                blockers = write_blockers(conn, int(charid))
                if blockers:
                    raise EditorError(" ".join(blockers))
                editor, errors = self._edit(conn, charid, requests, options)
                if errors:
                    raise EditorError("Nothing was written: " + " ".join(e["text"] for e in errors))
                if not [line for line in editor.log if line["kind"] != "warn"]:
                    return {"log": [], "backup": None, "written": False}
                backup = self.db.backup(conn, editor.before.charid, editor.before.name)
                if editor.c.delivery != editor.before.delivery:     # the launcher's backups leave the delivery box out
                    self.db.backup_delivery(conn, editor.before.charid, backup)
                try:
                    write(conn, editor.before, editor.c)
                    conn.commit()
                except Exception:
                    conn.rollback()
                    raise
                return {"log": editor.log, "backup": backup, "written": True}
            finally:
                conn.close()

    def restore(self, charid, filename):
        with self.lock:
            conn = self._conn()
            try:
                blockers = write_blockers(conn, int(charid))
                if blockers:
                    raise EditorError(" ".join(blockers))
                summary = self.db.restore(conn, filename)
                delivery = self.db.restore_delivery(conn, int(charid), filename)
                return {"restored": filename, "summary": summary, "delivery": delivery}
            finally:
                conn.close()


__all__ = ["Service", "EditorError", "EditError"]
