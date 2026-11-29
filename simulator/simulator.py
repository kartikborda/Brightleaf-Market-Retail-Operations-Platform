#!/usr/bin/env python3
"""
Brightleaf Market — Independent Python Hub Simulator (Module 6)

Simulates the in-store Hub for BL01 and BL02 without requiring the Node.js
platform to be online.
- Replays historical files from source outbox/ into runtime/outbox/
- Polls runtime/inbox/ (default 30s, ignoring .tmp files)
- Validates change files against exchange-format.md rules
- Updates simulated price list state and emits ACK_ / REJ_ files
- Supports on-demand duplicate re-emission and damaged file emission
"""

import argparse
import json
import logging
import re
import shutil
import sys
import threading
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from pathlib import Path
from typing import Any


KNOWN_STORES = {"BL01", "BL02"}
DISALLOWED_MAINT_TAGS = {
    "Accounts",
    "Account",
    "BusinessAccounts",
    "Staff",
    "Devices",
    "Device",
    "Departments",
    "Department",
}


def setup_logger(log_path: Path) -> logging.Logger:
    log_path.parent.mkdir(parents=True, exist_ok=True)
    logger = logging.getLogger("hub_simulator")
    logger.setLevel(logging.INFO)
    logger.handlers.clear()

    fmt = logging.Formatter("%(asctime)s [%(levelname)s] %(message)s")
    fh = logging.FileHandler(log_path, encoding="utf-8")
    fh.setFormatter(fmt)
    sh = logging.StreamHandler(sys.stdout)
    sh.setFormatter(fmt)
    logger.addHandler(fh)
    logger.addHandler(sh)
    return logger


def format_hub_ts(dt: datetime | None = None) -> str:
    now = dt or datetime.now()
    return now.strftime("%Y-%m-%d %H:%M:%S")


def atomic_write_text(target_path: Path, content: str) -> None:
    target_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = target_path.with_name(target_path.name + ".tmp")
    tmp_path.write_text(content, encoding="utf-8")
    tmp_path.replace(target_path)


def sort_source_files(source_outbox: Path) -> list[Path]:
    files = [p for p in source_outbox.iterdir() if p.is_file() and not p.name.startswith(".")]
    if not files:
        return []
    mtimes = [p.stat().st_mtime for p in files]
    # If original modification times span > 1 hour, honor st_mtime order directly
    if max(mtimes) - min(mtimes) > 3600:
        return sorted(files, key=lambda p: (p.stat().st_mtime, p.name))

    # Otherwise (e.g. extracted archive on Windows), order logically:
    # PRICELIST first, then TLOG/SHIFT/EOD/ACK/REJ sorted by store + seq/date
    def sort_key(p: Path) -> tuple[int, str]:
        name = p.name
        if name.startswith("PRICELIST_"):
            return (0, name)
        if name.startswith("TLOG_"):
            return (1, name)
        if name.startswith("SHIFT_"):
            return (2, name)
        if name.startswith("EOD_"):
            return (3, name)
        return (4, name)

    return sorted(files, key=sort_key)


def load_initial_price_state(source_outbox: Path) -> dict[str, Any]:
    state: dict[str, Any] = {
        "stores": {},
        "departments": set(),
        "taxGroups": set(),
    }
    for store in sorted(KNOWN_STORES):
        pl_path = source_outbox / f"PRICELIST_{store}.xml"
        store_items: dict[str, dict[str, Any]] = {}
        if pl_path.exists():
            tree = ET.parse(pl_path)
            root = tree.getroot()
            for tg in root.findall("./TaxGroups/TaxGroup"):
                code = tg.attrib.get("code", "")
                if code:
                    state["taxGroups"].add(code)
            for dept in root.findall("./Departments/Department"):
                code = dept.attrib.get("code", "")
                if code:
                    state["departments"].add(code)
            for item in root.findall("./Items/Item"):
                code = item.attrib.get("code", "")
                variant = item.attrib.get("variant", "000")
                key = f"{code}:{variant}"
                store_items[key] = {
                    "code": code,
                    "variant": variant,
                    "description": item.attrib.get("description", ""),
                    "dept": item.attrib.get("dept", ""),
                    "price": item.attrib.get("price", "0.00"),
                    "taxGroup": item.attrib.get("taxGroup", "T0"),
                    "minAge": int(item.attrib.get("minAge", "0")),
                    "unit": item.attrib.get("unit", "EA"),
                    "containers": int(item.attrib.get("containers", "0")),
                    "active": item.attrib.get("active", "Y") == "Y",
                }
        state["stores"][store] = store_items

    state["departments"] = sorted(state["departments"])
    state["taxGroups"] = sorted(state["taxGroups"])
    return state


class HubSimulator:
    def __init__(
        self,
        source_outbox: Path,
        runtime_dir: Path,
        day_seconds: float = 60.0,
        inbox_poll_seconds: float = 30.0,
        emit_interval: float | None = None,
    ) -> None:
        self.source_outbox = source_outbox
        self.runtime_dir = runtime_dir
        self.runtime_outbox = runtime_dir / "outbox"
        self.runtime_inbox = runtime_dir / "inbox"
        self.inbox_processed = self.runtime_inbox / "processed"
        self.state_file = runtime_dir / "simulator_state.json"
        self.logger = setup_logger(runtime_dir / "simulator.log")

        self.runtime_outbox.mkdir(parents=True, exist_ok=True)
        self.runtime_inbox.mkdir(parents=True, exist_ok=True)
        self.inbox_processed.mkdir(parents=True, exist_ok=True)

        self.source_files = sort_source_files(self.source_outbox)
        # 14 business days across ~287 files -> ~20 files/day
        if emit_interval is not None:
            self.emit_interval = emit_interval
        else:
            files_per_day = max(1.0, len(self.source_files) / 14.0)
            self.emit_interval = max(0.05, day_seconds / files_per_day)

        self.inbox_poll_seconds = inbox_poll_seconds
        self.paused = False
        self.stop_event = threading.Event()
        self.state_lock = threading.Lock()
        self.state = self._load_or_init_state()

    def _load_or_init_state(self) -> dict[str, Any]:
        if self.state_file.exists():
            data = json.loads(self.state_file.read_text(encoding="utf-8"))
            self.logger.info(
                f"Loaded persisted state: {len(data.get('emitted', []))} emitted files, "
                f"{len(data.get('appliedChanges', []))} applied changes."
            )
            return data

        price_state = load_initial_price_state(self.source_outbox)
        data = {
            "emitted": [],
            "appliedChanges": [],
            "priceState": price_state,
        }
        self._save_state(data)
        return data

    def _save_state(self, state: dict[str, Any] | None = None) -> None:
        target = state if state is not None else self.state
        atomic_write_text(self.state_file, json.dumps(target, indent=2))

    def emit_next_file(self) -> Path | None:
        with self.state_lock:
            emitted_set = set(self.state["emitted"])
            for src in self.source_files:
                if src.name not in emitted_set:
                    dest = self.runtime_outbox / src.name
                    tmp = self.runtime_outbox / (src.name + ".tmp")
                    shutil.copy2(src, tmp)
                    tmp.replace(dest)
                    self.state["emitted"].append(src.name)
                    self._save_state()
                    self.logger.info(f"EMIT {src.name} ({len(self.state['emitted'])}/{len(self.source_files)})")
                    return dest
        return None

    def reemit_file(self, filename: str | None = None) -> Path | None:
        with self.state_lock:
            if not filename:
                emitted = self.state["emitted"]
                if not emitted:
                    self.logger.warning("No files emitted yet to re-emit.")
                    return None
                filename = emitted[-1]
            src = self.source_outbox / filename
            if not src.exists():
                self.logger.error(f"Source file not found for re-emit: {filename}")
                return None
            stem = src.stem
            suffix = src.suffix
            dup_name = f"{stem}-reemit-{int(time.time())}{suffix}"
            dest = self.runtime_outbox / dup_name
            tmp = self.runtime_outbox / (dup_name + ".tmp")
            shutil.copy2(src, tmp)
            tmp.replace(dest)
            self.logger.info(f"RE-EMIT duplicate of {filename} as {dup_name}")
            return dest

    def emit_damaged_file(self, store_id: str = "BL01") -> Path:
        ts = int(time.time())
        filename = f"TLOG_{store_id}_99{ts % 10000:04d}.xml"
        dest = self.runtime_outbox / filename
        corrupt_xml = (
            '<?xml version="1.0" encoding="UTF-8"?>\n'
            f'<TransactionLog formatVersion="2.1" storeId="{store_id}" businessDate="2026-10-14" batchSeq="999">\n'
            '  <Transaction seq="999999" type="SALE" status="COMPLETED" device="R1"\n'
            '    <!-- truncated deliberately by hub simulator -->'
        )
        atomic_write_text(dest, corrupt_xml)
        self.logger.info(f"EMIT_DAMAGED {filename}")
        return dest

    def process_inbox_once(self) -> list[Path]:
        emitted_responses: list[Path] = []
        if not self.runtime_inbox.exists():
            return emitted_responses

        candidates = sorted(
            p
            for p in self.runtime_inbox.iterdir()
            if p.is_file() and not p.name.endswith(".tmp") and not p.name.startswith(".")
        )
        for change_path in candidates:
            resp = self._process_change_file(change_path)
            if resp:
                emitted_responses.append(resp)
            # Archive processed change file
            dest_proc = self.inbox_processed / change_path.name
            if dest_proc.exists():
                dest_proc = self.inbox_processed / f"{change_path.stem}_{int(time.time())}{change_path.suffix}"
            change_path.replace(dest_proc)
        return emitted_responses

    def _emit_rej(self, store_id: str, change_id: str, error_code: str, message: str) -> Path:
        filename = f"REJ_{store_id}_{change_id}.xml"
        xml = (
            '<?xml version="1.0" encoding="UTF-8"?>\n'
            f'<ChangeReject changeId="{change_id}" storeId="{store_id}" '
            f'processed="{format_hub_ts()}" errorCode="{error_code}" message="{message}"/>\n'
        )
        out_path = self.runtime_outbox / filename
        atomic_write_text(out_path, xml)
        self.logger.info(f"INBOX REJ {filename} ({error_code}: {message})")
        return out_path

    def _emit_ack(
        self,
        store_id: str,
        change_id: str,
        overall_result: str,
        item_results: list[dict[str, str]],
    ) -> Path:
        filename = f"ACK_{store_id}_{change_id}.xml"
        lines = [
            '<?xml version="1.0" encoding="UTF-8"?>',
            f'<ChangeAck changeId="{change_id}" storeId="{store_id}" processed="{format_hub_ts()}" result="{overall_result}">',
        ]
        for ir in item_results:
            attrs = [
                f'code="{ir["code"]}"',
                f'variant="{ir["variant"]}"',
                f'action="{ir["action"]}"',
                f'result="{ir["result"]}"',
            ]
            if ir.get("errorCode"):
                attrs.append(f'errorCode="{ir["errorCode"]}"')
            if ir.get("message"):
                attrs.append(f'message="{ir["message"]}"')
            lines.append(f'  <ItemResult {" ".join(attrs)}/>')
        lines.append("</ChangeAck>\n")
        out_path = self.runtime_outbox / filename
        atomic_write_text(out_path, "\n".join(lines))
        self.logger.info(f"INBOX ACK {filename} (result={overall_result}, items={len(item_results)})")
        return out_path

    def _process_change_file(self, change_path: Path) -> Path | None:
        raw_text = change_path.read_text(encoding="utf-8", errors="replace")
        fallback_change_id = change_path.stem
        fallback_store = "BL01"

        try:
            root = ET.fromstring(raw_text)
        except ET.ParseError as exc:
            return self._emit_rej(fallback_store, fallback_change_id, "E302", f"Malformed XML: {exc}")

        if root.tag != "ChangeFile":
            if root.tag in DISALLOWED_MAINT_TAGS:
                return self._emit_rej(
                    root.attrib.get("storeId", fallback_store),
                    root.attrib.get("changeId", fallback_change_id),
                    "E410",
                    "Account, staff, device, and department maintenance is not accepted through files.",
                )
            return self._emit_rej(fallback_store, fallback_change_id, "E302", "Root element must be ChangeFile.")

        change_id = root.attrib.get("changeId", "").strip()
        store_id = root.attrib.get("storeId", "").strip()
        if not change_id or not store_id:
            return self._emit_rej(
                store_id or fallback_store,
                change_id or fallback_change_id,
                "E302",
                "Missing changeId or storeId attribute.",
            )

        if store_id not in KNOWN_STORES:
            return self._emit_rej(store_id, change_id, "E301", f"Unknown storeId '{store_id}'.")

        # Check for disallowed maintenance elements inside ChangeFile
        for elem in root.iter():
            if elem.tag in DISALLOWED_MAINT_TAGS:
                return self._emit_rej(
                    store_id,
                    change_id,
                    "E410",
                    "Account, staff, device, and department maintenance is not accepted through files.",
                )

        items_el = root.find("Items")
        if items_el is None:
            return self._emit_rej(store_id, change_id, "E302", "Missing Items element.")

        with self.state_lock:
            if change_id in self.state["appliedChanges"]:
                return self._emit_ack(store_id, change_id, "ALREADY_APPLIED", [])

            store_items: dict[str, dict[str, Any]] = self.state["priceState"]["stores"].setdefault(store_id, {})
            valid_depts = set(self.state["priceState"]["departments"])
            valid_taxes = set(self.state["priceState"]["taxGroups"])

            item_results: list[dict[str, str]] = []
            applied_count = 0
            rejected_count = 0

            for item_el in items_el.findall("Item"):
                action = item_el.attrib.get("action", "").strip().lower()
                code = item_el.attrib.get("code", "").strip()
                variant = item_el.attrib.get("variant", "").strip()
                desc = item_el.attrib.get("description")
                dept = item_el.attrib.get("dept")
                price_str = item_el.attrib.get("price")
                tax_group = item_el.attrib.get("taxGroup")

                def reject(err_code: str, msg: str) -> None:
                    nonlocal rejected_count
                    rejected_count += 1
                    item_results.append({
                        "code": code,
                        "variant": variant,
                        "action": action,
                        "result": "REJECTED",
                        "errorCode": err_code,
                        "message": msg,
                    })

                if not variant:
                    reject("E312", "Variant is required. Send 000 for the base item.")
                    continue
                if desc is not None and len(desc) > 24:
                    reject("E315", "Description longer than 24 characters.")
                    continue

                if action in ("update", "add"):
                    if not price_str or not re.match(r"^\d+\.\d{2}$", price_str):
                        reject("E318", "Price must be > 0.00 and <= 999.99 with exactly 2 decimal places.")
                        continue
                    try:
                        dec_price = Decimal(price_str)
                    except InvalidOperation:
                        reject("E318", "Invalid price format.")
                        continue
                    if dec_price <= Decimal("0.00") or dec_price > Decimal("999.99"):
                        reject("E318", "Price must be > 0.00 and <= 999.99.")
                        continue

                if dept is not None and dept not in valid_depts:
                    reject("E320", f"Department '{dept}' does not exist.")
                    continue
                if tax_group is not None and tax_group not in valid_taxes:
                    reject("E321", f"Tax group '{tax_group}' does not exist.")
                    continue

                key = f"{code}:{variant}"
                exists = key in store_items

                if action in ("update", "deactivate") and not exists:
                    reject("E330", f"Item {key} does not exist.")
                    continue
                if action == "add" and exists:
                    reject("E331", f"Item {key} already exists.")
                    continue

                # Apply change to simulated price list
                if action == "update":
                    store_items[key]["price"] = price_str
                    if desc is not None:
                        store_items[key]["description"] = desc
                    if dept is not None:
                        store_items[key]["dept"] = dept
                    if tax_group is not None:
                        store_items[key]["taxGroup"] = tax_group
                elif action == "add":
                    store_items[key] = {
                        "code": code,
                        "variant": variant,
                        "description": desc or "",
                        "dept": dept or "",
                        "price": price_str,
                        "taxGroup": tax_group or "T0",
                        "minAge": int(item_el.attrib.get("minAge", "0")),
                        "unit": item_el.attrib.get("unit", "EA"),
                        "containers": int(item_el.attrib.get("containers", "0")),
                        "active": True,
                    }
                elif action == "deactivate":
                    store_items[key]["active"] = False
                else:
                    reject("E302", f"Unsupported action '{action}'.")
                    continue

                applied_count += 1
                item_results.append({
                    "code": code,
                    "variant": variant,
                    "action": action,
                    "result": "APPLIED",
                })

            if applied_count > 0 and rejected_count == 0:
                overall = "APPLIED"
            elif applied_count > 0 and rejected_count > 0:
                overall = "PARTIAL"
            else:
                overall = "REJECTED"

            self.state["appliedChanges"].append(change_id)
            self._save_state()
            return self._emit_ack(store_id, change_id, overall, item_results)

    def run(self, interactive: bool = True) -> None:
        self.logger.info(
            f"Starting Hub Simulator: source={self.source_outbox}, runtime={self.runtime_dir}, "
            f"emit_interval={self.emit_interval:.2f}s, inbox_poll={self.inbox_poll_seconds}s"
        )

        if interactive:
            t = threading.Thread(target=self._cli_loop, daemon=True)
            t.start()

        last_emit = 0.0
        last_inbox = 0.0

        try:
            while not self.stop_event.is_set():
                now = time.monotonic()
                if not self.paused and (now - last_emit >= self.emit_interval):
                    self.emit_next_file()
                    last_emit = now

                if now - last_inbox >= self.inbox_poll_seconds:
                    self.process_inbox_once()
                    last_inbox = now

                time.sleep(0.25)
        except KeyboardInterrupt:
            self.logger.info("Shutting down simulator...")
            self.stop_event.set()

    def _cli_loop(self) -> None:
        print("Commands: status | pause | resume | reemit [filename] | damaged [BL01|BL02] | quit")
        while not self.stop_event.is_set():
            try:
                line = sys.stdin.readline()
                if not line:
                    break
                parts = line.strip().split()
                if not parts:
                    continue
                cmd = parts[0].lower()
                if cmd == "status":
                    with self.state_lock:
                        print(
                            f"Emitted: {len(self.state['emitted'])}/{len(self.source_files)} | "
                            f"Applied changes: {len(self.state['appliedChanges'])} | Paused: {self.paused}"
                        )
                elif cmd == "pause":
                    self.paused = True
                    print("Replay paused.")
                elif cmd == "resume":
                    self.paused = False
                    print("Replay resumed.")
                elif cmd == "reemit":
                    self.reemit_file(parts[1] if len(parts) > 1 else None)
                elif cmd == "damaged":
                    self.emit_damaged_file(parts[1] if len(parts) > 1 else "BL01")
                elif cmd in ("quit", "exit"):
                    self.stop_event.set()
                    break
                else:
                    print("Unknown command. Use: status | pause | resume | reemit [file] | damaged [store] | quit")
            except Exception as exc:
                self.logger.error(f"CLI error: {exc}")


def main() -> None:
    repo_root = Path(__file__).resolve().parent.parent
    parser = argparse.ArgumentParser(description="Brightleaf Market Independent Hub Simulator")
    parser.add_argument(
        "--source",
        type=Path,
        default=repo_root / "data_package" / "outbox",
        help="Path to immutable source outbox directory",
    )
    parser.add_argument(
        "--runtime",
        type=Path,
        default=repo_root / "runtime",
        help="Path to live runtime directory",
    )
    parser.add_argument(
        "--day-seconds",
        type=float,
        default=60.0,
        help="Seconds per simulated business day (default: 60 = 1 day/minute)",
    )
    parser.add_argument(
        "--emit-interval",
        type=float,
        default=None,
        help="Override seconds between emitting files",
    )
    parser.add_argument(
        "--inbox-poll",
        type=float,
        default=30.0,
        help="Seconds between polling runtime/inbox (default: 30)",
    )
    parser.add_argument(
        "--no-interactive",
        action="store_true",
        help="Disable interactive stdin command loop",
    )
    args = parser.parse_args()

    sim = HubSimulator(
        source_outbox=args.source,
        runtime_dir=args.runtime,
        day_seconds=args.day_seconds,
        inbox_poll_seconds=args.inbox_poll,
        emit_interval=args.emit_interval,
    )
    sim.run(interactive=not args.no_interactive)


if __name__ == "__main__":
    main()
