# Brightleaf Market — Python Hub Simulator

Independent simulator process that imitates the in-store Hub for `BL01` and `BL02` using only the shared `runtime/outbox/` and `runtime/inbox/` folders. Uses Python standard library only (no external pip dependencies).

## Run

```powershell
cd d:\brightleaf-market\simulator
python simulator.py --day-seconds 60 --inbox-poll 30
```

### Options
- `--source`: Path to immutable source outbox (default: `../data_package/outbox`)
- `--runtime`: Path to live runtime folder (default: `../runtime`)
- `--day-seconds`: Seconds per simulated business day (default: `60`, i.e. 1 business day per minute)
- `--emit-interval`: Override seconds between emitting individual files
- `--inbox-poll`: Seconds between polling `runtime/inbox/` (default: `30`)

### Interactive Commands
While running:
- `status` — show emitted file count and applied changes
- `pause` / `resume` — pause or resume outbox replay
- `reemit [filename]` — re-emit an already sent file to test duplicate handling
- `damaged [BL01|BL02]` — emit a corrupt XML file to test quarantine
- `quit` — exit cleanly (state is saved in `runtime/simulator_state.json`)

## Tests

```powershell
cd d:\brightleaf-market\simulator
python -m unittest test_simulator.py
```
