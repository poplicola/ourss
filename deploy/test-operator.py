"""Operator failure-path tests; no Docker daemon or real community is touched."""
from pathlib import Path
import os
import shutil
import stat
import subprocess
import tempfile

source = Path(__file__).resolve().parent / 'ourss'
with tempfile.TemporaryDirectory(prefix='ourss-operator-test-') as directory:
    root = Path(directory)
    (root / 'deploy').mkdir()
    (root / 'bin').mkdir()
    cli = root / 'deploy/ourss'
    shutil.copy2(source, cli)
    result = subprocess.run([str(cli), 'init', 'https://reading.example.org', 'ourss:test', 'admin@reading.example.org'], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    assert stat.S_IMODE((root / '.env').stat().st_mode) == 0o600
    original = (root / '.env').read_text()
    assert 'DIGEST_ENABLED=false' in original
    assert 'OURSS_DOMAIN=reading.example.org' in original
    assert 'INSTANCE_CONTACT_EMAIL=admin@reading.example.org' in original
    assert 'INSTANCE_SUPPORT_URL=https://reading.example.org/support' in original
    assert 'INSTANCE_PRIVACY_URL=https://reading.example.org/privacy' in original
    assert 'INSTANCE_RULES_URL=https://reading.example.org/rules' in original
    assert 'CONTENT_FILTER_TERMS=' in original
    assert subprocess.run([str(cli), 'init'], capture_output=True).returncode != 0
    assert (root / '.env').read_text() == original
    assert subprocess.run([str(cli), 'update', 'ourss:latest'], capture_output=True).returncode != 0
    (root / 'docker-compose.yml').write_text('services: {}\n')
    mock = root / 'bin/docker'
    mock.write_text('''#!/bin/sh
printf '%s\\n' "$*" >> "$MOCK_LOG"
case "$*" in
  "compose config --images") echo ourss:test ;;
  "compose images -q app") echo abc ;;
  "compose ps --status running -q app") echo abc ;;
  "compose run "*) exit 19 ;;
esac
''')
    mock.chmod(0o755)
    env = {**os.environ, 'PATH': str(root / 'bin') + ':' + os.environ['PATH'], 'MOCK_LOG': str(root / 'calls')}
    result = subprocess.run([str(cli), 'backup'], env=env, capture_output=True, text=True)
    assert result.returncode != 0
    assert (root / 'calls').read_text().splitlines()[-1] == 'compose start app'
    assert not list((root / 'backups').glob('*/complete'))
    partial = next((root / 'backups').iterdir())
    assert subprocess.run([str(cli), 'restore', str(partial), '--replace-current-data'], env=env, capture_output=True).returncode != 0

with tempfile.TemporaryDirectory(prefix='ourss-operator-local-') as directory:
    root = Path(directory)
    (root / 'deploy').mkdir()
    cli = root / 'deploy/ourss'
    shutil.copy2(source, cli)
    result = subprocess.run([str(cli), 'init'], capture_output=True, text=True)
    assert result.returncode == 0, result.stderr
    env_text = (root / '.env').read_text()
    assert 'OURSS_IMAGE=ghcr.io/poplicola/ourss:1.4.0' in env_text
    assert 'BASE_URL=http://localhost:3000' in env_text
    assert 'OURSS_DOMAIN=' not in env_text

print('PASS: private initialization, domain/mobile config, overwrite/latest refusal, failed-backup restart, partial-backup rejection.')
