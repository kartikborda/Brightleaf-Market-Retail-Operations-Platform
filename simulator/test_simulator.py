import shutil
import tempfile
import unittest
from pathlib import Path
from simulator import HubSimulator, atomic_write_text

REPO_ROOT = Path(__file__).resolve().parent.parent
SOURCE_OUTBOX = REPO_ROOT / "data_package" / "outbox"


class TestHubSimulator(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp_dir = Path(tempfile.mkdtemp(prefix="brightleaf-sim-test-"))
        self.sim = HubSimulator(
            source_outbox=SOURCE_OUTBOX,
            runtime_dir=self.tmp_dir,
            emit_interval=0.05,
            inbox_poll_seconds=1.0,
        )

    def tearDown(self) -> None:
        shutil.rmtree(self.tmp_dir, ignore_errors=True)

    def test_emit_reemit_damaged_and_restart_recovery(self) -> None:
        f1 = self.sim.emit_next_file()
        self.assertIsNotNone(f1)
        assert f1 is not None
        self.assertTrue(f1.exists())

        # Re-emit duplicate
        dup = self.sim.reemit_file(f1.name)
        self.assertIsNotNone(dup)
        assert dup is not None
        self.assertTrue(dup.exists())

        # Emit damaged file
        dmg = self.sim.emit_damaged_file("BL01")
        self.assertTrue(dmg.exists())
        self.assertIn("TLOG_BL01_", dmg.name)

        # Restart simulator and verify state persists (no reset)
        sim2 = HubSimulator(
            source_outbox=SOURCE_OUTBOX,
            runtime_dir=self.tmp_dir,
            emit_interval=0.05,
        )
        self.assertEqual(len(sim2.state["emitted"]), 1)
        f2 = sim2.emit_next_file()
        self.assertIsNotNone(f2)
        assert f2 is not None
        self.assertNotEqual(f1.name, f2.name)

    def test_inbox_partial_ack_and_idempotency_and_rej(self) -> None:
        # Partial ACK: 1 applied, 1 rejected (E315)
        chg1 = self.sim.runtime_inbox / "CHG-TEST-0001_BL01.xml"
        atomic_write_text(
            chg1,
            '<?xml version="1.0" encoding="UTF-8"?>\n'
            '<ChangeFile changeId="CHG-TEST-0001" storeId="BL01" created="2026-10-20 06:15:00">\n'
            "  <Items>\n"
            '    <Item action="update" code="200000001025" variant="000" price="4.75"/>\n'
            '    <Item action="update" code="200000001025" variant="001" description="Description longer than twenty-four characters" price="5.25"/>\n'
            "  </Items>\n"
            "</ChangeFile>\n",
        )
        responses = self.sim.process_inbox_once()
        self.assertEqual(len(responses), 1)
        ack_text = responses[0].read_text(encoding="utf-8")
        self.assertIn('result="PARTIAL"', ack_text)
        self.assertIn('errorCode="E315"', ack_text)
        self.assertFalse(chg1.exists())
        self.assertTrue((self.sim.inbox_processed / chg1.name).exists())

        # Re-sending same changeId produces ALREADY_APPLIED
        atomic_write_text(chg1, '<?xml version="1.0" encoding="UTF-8"?><ChangeFile changeId="CHG-TEST-0001" storeId="BL01" created="2026-10-20 06:15:00"><Items><Item action="update" code="200000001025" variant="000" price="9.99"/></Items></ChangeFile>')
        responses2 = self.sim.process_inbox_once()
        self.assertIn('result="ALREADY_APPLIED"', responses2[0].read_text(encoding="utf-8"))

        # Disallowed account maintenance produces REJ E410
        chg_rej = self.sim.runtime_inbox / "CHG-TEST-0002_BL01.xml"
        atomic_write_text(
            chg_rej,
            '<?xml version="1.0" encoding="UTF-8"?>\n'
            '<ChangeFile changeId="CHG-TEST-0002" storeId="BL01" created="2026-10-20 06:16:00">\n'
            "  <Accounts><Account id=\"BA-0001\"/></Accounts>\n"
            "</ChangeFile>\n",
        )
        responses3 = self.sim.process_inbox_once()
        self.assertTrue(responses3[0].name.startswith("REJ_BL01_"))
        self.assertIn('errorCode="E410"', responses3[0].read_text(encoding="utf-8"))


if __name__ == "__main__":
    unittest.main()
