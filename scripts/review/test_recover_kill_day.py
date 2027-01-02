"""Synthetic journals only. Run with python -m unittest discover -s scripts/review."""
from datetime import datetime, timedelta
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

import recover_kill_day as kd

TEAM = "a" * 32
OTHER = "b" * 32


def sample(folder, start):
    def row(uid, seconds, **changes):
        ref = {"server_id": 580, "external_id": TEAM, "code": "CBFW"}
        ref.update(changes.pop("ref", {}))
        base = dict(
            game_uid=uid, server_id=581, map_server_id=580, parser_version="1.9.0",
            captured_at=(start + timedelta(seconds=seconds)).isoformat(),
            in_alliance=True, shield_end_at=None, name="NEVER_SHARE", x=581, y=12,
            raw={"3": ["50146828c0011e"], "100": [123456], "secret": "NEVER_SHARE"},
        )
        base.update(changes)
        return {"row": base, "entity_refs": {"alliance": ref} if ref else {}}

    old = row(2, 500, parser_version="1.6.0", in_alliance=None)
    old["entity_refs"] = {}
    roster = row(2, 501, server_id=580)
    missing = row(9, 50)
    del missing["row"]["shield_end_at"]
    first = [
        (kd.ROSTER, roster), (kd.CITY, old), (kd.CITY, old),
        (kd.CITY, row(1, -1)), (kd.CITY, row(1, 0, shield_end_at=start.isoformat())),
        (kd.CITY, row(3, 10)),  # missing server roster
        (kd.CITY, row(4, 20)),  # conflicting server roster
        (kd.CITY, row(5, 30, map_server_id=579)),
        (kd.CITY, row(6, 40)), (kd.CITY, row(6, 41, ref={"external_id": OTHER})),
        (kd.CITY, row(7, 40)), (kd.CITY, row(7, 40, shield_end_at=(start + kd.DAY).isoformat())),
        (kd.CITY, row(8, 50, parser_version="1.3.0")), (kd.CITY, missing),
        (kd.CITY, row(10, 60, in_alliance=False)),
    ]
    second = [
        (kd.CITY, row(1, 86390, shield_end_at=(start + kd.DAY).isoformat())),
        (kd.CITY, row(1, 86400)),
    ]
    for day, entries in [(start, first), (start + kd.DAY, second)]:
        db = sqlite3.connect(folder / f"journal-{day.date()}.db")
        db.execute("create table normalized_rows (target_table text, row_json text)")
        db.executemany("insert into normalized_rows values (?,?)",
                       [(table, json.dumps(doc)) for table, doc in entries])
        db.commit()
        db.close()


class RecoveryTest(unittest.TestCase):
    def test_observations(self):
        now = datetime(2027, 1, 3, 2, tzinfo=kd.UTC)
        dates = kd.days(now)
        start = now - kd.DAY
        self.assertEqual(dates[0], start.date())
        self.assertEqual(kd.days(start - timedelta(seconds=1))[0], dates[1])
        self.assertEqual(len(dates), 12)
        with tempfile.TemporaryDirectory() as root:
            folder = Path(root)
            sample(folder, start)
            files = kd.journals([folder, folder], dates)
            self.assertEqual(len(files), 2)
            before = [p.read_bytes() for p in files]
            scans, stats = kd.collect(files, dates, now, TEAM)
            self.assertEqual([p.read_bytes() for p in files], before)
            self.assertEqual(len(scans), 5)
            self.assertEqual(scans[(dates[0], 1, start)], (False, 123456, 20, 40, 30))
            self.assertTrue(scans[(dates[0], 1, now - timedelta(seconds=10))][0])
            self.assertEqual(stats["conflicting_same_time"], 1)
            self.assertEqual(stats["no_shield_field"], 2)
            dest = folder / "local.sql"
            kd.export(dest, TEAM, scans)
            self.assertNotIn("NEVER_SHARE", dest.read_text())
            with self.assertRaises(FileExistsError):
                kd.export(dest, TEAM, scans)
            with self.assertRaises(ValueError):
                kd.export(dest, "'bad", scans)

    def test_counters(self):
        for bad in ("81", "0a02", "2d00", "0080", "zz", "00" * 8193):
            self.assertEqual(kd.counters({"3": [bad]}), (None, None, None))
