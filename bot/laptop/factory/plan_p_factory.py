"""Local Plan P computation boundary. Never authorizes official tender output."""
import json
import os
import shutil
import subprocess
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[3] / 'scripts' / 'plan_p_factory.mjs'


def compute(facts, config):
    if config.get('draft') is not True or config.get('outgoing_start'):
        raise ValueError('plan_p_draft_only: local preview cannot allocate official numbers')
    days = config.get('delivery_days', facts.get('max_days') or 60)
    if not isinstance(days, int) or isinstance(days, bool) or days <= 0:
        raise ValueError('invalid_delivery_days')
    if facts.get('max_days') and days > facts['max_days']:
        raise ValueError('delivery_exceeds_invitation_limit')
    data = config.get('pricing_input', {})
    if isinstance(data, str):
        data = json.loads(Path(data).read_text(encoding='utf-8-sig'))
    if not isinstance(data, dict):
        raise ValueError('invalid_pricing_input')
    node = os.environ.get('SUHAIL_NODE') or shutil.which('node')
    if not node:
        raise ValueError('node_runtime_required')
    result = subprocess.run([node, str(SCRIPT)],
        input=json.dumps({'facts':facts,'config':config,'pricing':data},ensure_ascii=False),
        text=True, encoding='utf-8', capture_output=True, timeout=60)
    if result.returncode:
        raise ValueError('plan_p_computation_failed: '+result.stderr[-2000:])
    snapshot = json.loads(result.stdout)
    if snapshot['can_submit'] is not False or len(snapshot['unit_prices']) != len(facts['items']):
        raise ValueError('invalid_plan_p_snapshot')
    return snapshot
