#!/usr/bin/env python3
"""Start one service from its sealed working directory, or check the running set."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
from typing import NamedTuple


class Service(NamedTuple):
    link: str
    unit: str
    script: str


ROOT = Path('/opt/canquery')
PROC = Path('/proc')
NODE = '/usr/bin/node'
LAUNCHER = '/usr/local/lib/canquery/runtime-release.py'
SERVICES = {
    'api': Service('current', 'api', 'server.js'),
    'ingest': Service('ingest-current', 'worker', 'scripts/ingest-worker.js'),
    'map': Service('map-current', 'map-worker', 'scripts/map-worker.js'),
}


def protected(path, immutable=False):
    stat = path.lstat()
    if path.is_symlink() or stat.st_uid != 0 or stat.st_mode & (0o222 if immutable else 0o022):
        raise ValueError('Unprotected release path')


def identity(service, directory):
    # Use the directory systemd actually entered. Never follow an indirect link
    # (e.g. ingest-current -> current) or derive a version from an env file.
    release = directory.parent
    commit = release.name
    link = ROOT / service.link
    if (not re.fullmatch('[0-9a-f]{40}', commit)
            or directory != ROOT / 'releases' / commit / 'server'
            or not link.is_symlink() or link.lstat().st_uid != 0
            or os.readlink(link) != str(release)):
        raise ValueError('Service link and working directory must name the same sealed release')
    protected(ROOT)
    protected(ROOT / 'releases')
    script = directory / service.script
    manifest_path = release / 'release-manifest.json'
    receipt_path = release / 'stage-receipt.json'
    for path in (release, directory, script.parent, script, manifest_path, receipt_path):
        protected(path, immutable=True)
    raw = manifest_path.read_bytes()
    manifest = json.loads(raw)
    receipt = json.loads(receipt_path.read_bytes())
    if (manifest['schema_version'] != 1 or receipt['schema_version'] != 1
            or manifest['commit'] != commit or receipt['commit'] != commit
            or receipt['manifest_sha256'] != hashlib.sha256(raw).hexdigest()
            or manifest['files']['server/' + service.script]['sha256'] != hashlib.sha256(script.read_bytes()).hexdigest()):
        raise ValueError('Release identity, receipt or entrypoint mismatch')
    return commit


def launch(role):
    if os.geteuid() == 0:
        raise ValueError('Run as the isolated service identity')
    service = SERVICES[role]
    commit = identity(service, Path.cwd())
    print(json.dumps({'service': role, 'release': commit}), flush=True)
    # exec preserves MainPID, signals and shutdown timeouts. The initial Node
    # environment and the application's own logs carry the same full commit.
    os.execve(NODE, [NODE, service.script], dict(os.environ, CANQUERY_RELEASE=commit))


def unit_state(unit, role):
    raw = subprocess.check_output(
        ['/usr/bin/systemctl', 'show', '--no-pager', '--full',
         '--property=MainPID,ActiveState,WorkingDirectory,NeedDaemonReload,ExecStart', unit],
        text=True, timeout=10)
    state = {}
    for line in raw.splitlines():
        key, _, value = line.partition('=')
        if key in state:
            raise ValueError(unit + ' has a duplicate property')
        state[key] = value
    if state['ActiveState'] != 'active' or int(state['MainPID']) <= 1:
        raise ValueError(unit + ' has no active process')
    # Check the effective command, including drop-ins. Only this launcher
    # derives the label from the directory on *every* future restart.
    command = '/usr/bin/python3 -I ' + LAUNCHER + ' run ' + role
    expected = '{ path=/usr/bin/python3 ; argv[]=' + command + ' ; ignore_errors=no ;'
    if state.get('NeedDaemonReload') != 'no' or not state.get('ExecStart', '').startswith(expected):
        raise ValueError(unit + ' needs a reload or has a different launcher')
    return int(state['MainPID']), Path(state['WorkingDirectory'])


def verify(expected, prefix):
    units = {role: prefix + '-' + service.unit + '.service' for role, service in SERVICES.items()}
    initial = {role: unit_state(unit, role) for role, unit in units.items()}
    results = {}
    for role, service in SERVICES.items():
        pid, configured = initial[role]
        process = PROC / str(pid)
        directory = (process / 'cwd').resolve(strict=True)
        commit = identity(service, directory)
        # Never print a service environment, even when a check fails.
        labels = [value for value in (process / 'environ').read_bytes().split(b'\0')
                  if value.startswith(b'CANQUERY_RELEASE=')]
        if (configured != ROOT / service.link / 'server' or commit != expected[role]
                or labels != [b'CANQUERY_RELEASE=' + commit.encode()]
                or (process / 'cmdline').read_bytes() != os.fsencode(NODE + '\0' + service.script + '\0')):
            raise ValueError(units[role] + ' differs from the reviewed release set')
        results[role] = {'pid': pid, 'commit': commit}
    # Bracket the entire inspection. A worker check must not mask an API
    # restart or an independently changed link earlier in the same pass.
    if any(unit_state(unit, role) != initial[role] for role, unit in units.items()):
        raise ValueError('Services changed during inspection')
    for role, service in SERVICES.items():
        if os.readlink(ROOT / service.link) != str(ROOT / 'releases' / results[role]['commit']):
            raise ValueError('Release links changed during inspection')
    return results


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='action', required=True)
    commands.add_parser('run').add_argument('role', choices=SERVICES)
    check = commands.add_parser('verify')
    check.add_argument('--unit-prefix', default='canquery', choices=['canquery', 'opencanada'])
    for role in SERVICES:
        check.add_argument('--' + role, required=True)
    args = parser.parse_args()
    try:
        if args.action == 'run':
            launch(args.role)
        else:
            print(json.dumps(verify(vars(args), args.unit_prefix), sort_keys=True))
    except (ValueError, KeyError, TypeError, OSError, subprocess.SubprocessError) as error:
        parser.exit(1, 'Release check failed: ' + str(error) + '\n')


if __name__ == '__main__':
    main()
