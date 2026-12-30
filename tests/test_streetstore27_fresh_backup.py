import copy
from contextlib import closing
import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('fresh_agent',ROOT/'deploy/streetstore27-fresh-backup-agent.py')
agent=importlib.util.module_from_spec(spec);spec.loader.exec_module(agent)


class FreshBackupTests(unittest.TestCase):
    def test_ready_without_durable_auth_capsule_must_not_enter_maintenance(self):
        with tempfile.TemporaryDirectory() as folder:
            with self.assertRaisesRegex(RuntimeError,'WA_AUTH_CAPSULE_MISSING_DO_NOT_STOP'):
                agent.require_session_capsule(folder)
            (Path(folder)/'streetstore27.data.json').write_text('{"synthetic":"only-presence-not-auth-validity"}')
            self.assertEqual(len(agent.require_session_capsule(folder)),1)

    def test_maintenance_route_is_first_host_scoped_terminal_and_preserves_other_routes(self):
        original={'apps':{'http':{'servers':{'a':{'routes':[{'match':[{'host':['streetstore27.id']}],'handle':[{'handler':'subroute'}]},{'match':[{'host':['other.invalid']}],'handle':[{'handler':'static_response','status_code':200}]}]},'b':{'routes':[{'match':[{'host':['other.invalid']}]}]}}}}}
        before=copy.deepcopy(original);result=agent.maintenance_config(original)
        self.assertEqual(original,before)
        self.assertEqual(result['apps']['http']['servers']['a']['routes'][1:],before['apps']['http']['servers']['a']['routes'])
        first=result['apps']['http']['servers']['a']['routes'][0]
        self.assertEqual(first['match'],[{'host':['streetstore27.id']}]);self.assertTrue(first['terminal'])
        self.assertEqual(first['handle'][0]['status_code'],503)
        self.assertEqual(result['apps']['http']['servers']['b'],before['apps']['http']['servers']['b'])

    def test_live_wal_sqlite_snapshot_is_independent_and_integrity_checked(self):
        with tempfile.TemporaryDirectory() as folder:
            path=Path(folder)/'live.sqlite'
            with closing(sqlite3.connect(path)) as live:
                live.execute('PRAGMA journal_mode=WAL')
                live.execute('CREATE TABLE ledger(id INTEGER PRIMARY KEY,value BLOB)')
                live.execute('INSERT INTO ledger(value) VALUES (?)',(b'synthetic-only',));live.commit()
                data=agent.sqlite_snapshot(path);before=agent.sqlite_fingerprint(data)
                live.execute('INSERT INTO ledger(value) VALUES (?)',(b'later',));live.commit()
                restored=Path(folder)/'restored.sqlite';restored.write_bytes(data)
                with closing(sqlite3.connect(restored)) as db:
                    self.assertEqual(db.execute('PRAGMA integrity_check').fetchone()[0],'ok')
                    self.assertEqual(db.execute('SELECT count(*) FROM ledger').fetchone()[0],1)
                self.assertEqual(agent.sqlite_fingerprint(data),before)
                self.assertNotEqual(agent.sqlite_fingerprint(agent.sqlite_snapshot(path)),before)

    def test_schema_contract_contains_columns_constraints_indexes_enums_policies(self):
        for term in ['columns','constraints','indexes','enums','policies']:
            self.assertIn(term,agent.SCHEMA_SQL)


if __name__=='__main__':unittest.main()
