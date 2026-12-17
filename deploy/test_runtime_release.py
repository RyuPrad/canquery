import hashlib
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


DEPLOY = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('runtime_release', DEPLOY / 'runtime-release.py')
runtime = importlib.util.module_from_spec(spec)
spec.loader.exec_module(runtime)


class RuntimeReleaseTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.expected = {'api': 'a' * 40, 'ingest': 'b' * 40, 'map': 'c' * 40}
        self.directory = {}
        self.units = {}
        self.patch(runtime, 'ROOT', self.root)
        self.patch(runtime, 'PROC', self.root / 'proc')
        # Exercise the same permission checks without needing root in CI.
        original_stat = Path.lstat

        def fixture_stat(path):
            st = original_stat(path)
            return os.stat_result((*st[:4], 0, *st[5:]))

        self.patch(Path, 'lstat', fixture_stat)
        for pid, (name, service) in enumerate(runtime.SERVICES.items(), 10):
            commit = self.expected[name]
            release = self.root / 'releases' / commit
            script = release / 'server' / service.script
            script.parent.mkdir(parents=True)
            script.write_bytes(b'fixture')
            manifest = {'schema_version': 1, 'commit': commit, 'files': {
                'server/' + service.script: {'sha256': hashlib.sha256(script.read_bytes()).hexdigest()}}}
            raw = json.dumps(manifest).encode()
            (release / 'release-manifest.json').write_bytes(raw)
            (release / 'stage-receipt.json').write_text(json.dumps({'schema_version': 1, 'commit': commit,
                'manifest_sha256': hashlib.sha256(raw).hexdigest()}))
            for path in [*release.rglob('*'), release]:
                if path.is_dir():
                    self.addCleanup(path.chmod, 0o755)
                path.chmod(0o555 if path.is_dir() else 0o444)
            link = self.root / service.link
            link.symlink_to(release)
            proc = runtime.PROC / str(pid)
            proc.mkdir(parents=True)
            (proc / 'cwd').symlink_to(release / 'server')
            (proc / 'environ').write_bytes(b'DUMMY=unrelated-value\0CANQUERY_RELEASE=' + commit.encode() + b'\0')
            (proc / 'cmdline').write_bytes(b'/usr/bin/node\0' + service.script.encode() + b'\0')
            self.units['canquery-' + service.unit + '.service'] = (pid, link / 'server')
            self.directory[name] = release / 'server'

    def patch(self, obj, attr, replacement):
        change = patch.object(obj, attr, replacement)
        change.start()
        self.addCleanup(change.stop)

    def test_templates_pin_both_workers_independently(self):
        self.assertEqual(len({service.link for service in runtime.SERVICES.values()}), 3)
        for name, service in runtime.SERVICES.items():
            unit = (DEPLOY / ('canquery-' + service.unit + '.service')).read_text().splitlines()
            self.assertIn('WorkingDirectory=/opt/canquery/' + service.link + '/server', unit)
            self.assertIn('ExecStart=/usr/bin/python3 -I /usr/local/lib/canquery/runtime-release.py run ' + name, unit)

    def test_api_promotion_and_rollback_do_not_change_worker_restarts(self):
        for target in (self.directory['map'].parent, self.directory['api'].parent):
            replacement = self.root / 'next'
            replacement.symlink_to(target)
            replacement.replace(self.root / 'current')
            for name in ('ingest', 'map'):
                service = runtime.SERVICES[name]
                working_dir = (self.root / service.link / 'server').resolve()
                with patch.object(runtime.os, 'geteuid', return_value=1001), \
                        patch.object(runtime.os, 'execve') as run, patch.object(Path, 'cwd', return_value=working_dir), \
                        patch.dict(os.environ, {'CANQUERY_RELEASE': 'stale'}), patch('builtins.print'):
                    runtime.launch(name)
                    self.assertEqual(run.call_args.args[1], ['/usr/bin/node', service.script])
                    self.assertEqual(run.call_args.args[2]['CANQUERY_RELEASE'], self.expected[name])

    def test_rejects_changed_script_manifest_permissions_and_indirect_link(self):
        service = runtime.SERVICES['ingest']
        directory = self.directory['ingest']
        for file in (directory / service.script, directory.parent / 'release-manifest.json'):
            original = file.read_bytes()
            file.chmod(0o644)
            with self.assertRaisesRegex(ValueError, 'Unprotected'):
                runtime.identity(service, directory)
            file.write_bytes(original + b' ')
            file.chmod(0o444)
            with self.assertRaisesRegex(ValueError, 'mismatch'):
                runtime.identity(service, directory)
            file.chmod(0o644)
            file.write_bytes(original)
            file.chmod(0o444)
        replacement = self.root / 'next'
        replacement.symlink_to(self.root / 'current')
        replacement.replace(self.root / service.link)
        with self.assertRaisesRegex(ValueError, 'working directory'):
            runtime.identity(service, self.directory['api'])

    def test_checks_all_pins_processes_and_initial_labels_without_printing_environments(self):
        with patch.object(runtime, 'unit_state', side_effect=lambda unit, role: self.units[unit]):
            actual = runtime.verify(self.expected, 'canquery')
            self.assertEqual({name: entry['commit'] for name, entry in actual.items()}, self.expected)
            self.assertNotIn('unrelated-value', json.dumps(actual))
            with self.assertRaisesRegex(ValueError, 'differs'):
                runtime.verify(dict(self.expected, ingest='a' * 40), 'canquery')
            pid = str(actual['ingest']['pid'])
            (runtime.PROC / pid / 'environ').write_bytes(b'CANQUERY_RELEASE=stale\0')
            with self.assertRaisesRegex(ValueError, 'differs'):
                runtime.verify(self.expected, 'canquery')

    def test_refuses_old_working_directory_or_a_racing_restart(self):
        pid, old = self.units['canquery-worker.service']
        self.units['canquery-worker.service'] = pid, self.root / 'current' / 'server'
        with patch.object(runtime, 'unit_state', side_effect=lambda unit, role: self.units[unit]), self.assertRaises(ValueError):
            runtime.verify(self.expected, 'canquery')
        self.units['canquery-worker.service'] = pid, old
        api = self.units['canquery-api.service']
        with patch.object(runtime, 'unit_state', side_effect=[*self.units.values(), (api[0] + 1, api[1])]), \
                self.assertRaisesRegex(ValueError, 'changed during inspection'):
            runtime.verify(self.expected, 'canquery')

    def test_rechecks_all_links_after_inspecting_the_last_unit(self):
        count = 0

        def state(unit, role):
            nonlocal count
            count += 1
            if count == 6:
                new = self.root / 'next'
                new.symlink_to(self.directory['ingest'].parent)
                new.replace(self.root / 'current')
            return self.units[unit]

        with patch.object(runtime, 'unit_state', side_effect=state), \
                self.assertRaisesRegex(ValueError, 'links changed'):
            runtime.verify(self.expected, 'canquery')

    def test_refuses_one_shot_workers(self):
        with patch.object(runtime, 'unit_state', side_effect=lambda unit, role: self.units[unit]):
            for unit, flag in [('worker', b'--once'), ('map-worker', b'--drain')]:
                pid, _ = self.units['canquery-' + unit + '.service']
                path = runtime.PROC / str(pid) / 'cmdline'
                old = path.read_bytes()
                path.write_bytes(old + flag + b'\0')
                with self.assertRaisesRegex(ValueError, 'differs'):
                    runtime.verify(self.expected, 'canquery')
                path.write_bytes(old)

    def test_effective_execstart_and_loaded_unit_are_required(self):
        raw = ('ActiveState=active\nNeedDaemonReload=no\nMainPID=21\n'
               'ExecStart={ path=/usr/bin/python3 ; argv[]=/usr/bin/python3 -I '
               '/usr/local/lib/canquery/runtime-release.py run ingest ; ignore_errors=no ; pid=21 }\n'
               'WorkingDirectory=/opt/canquery/ingest-current/server\n')
        with patch.object(runtime.subprocess, 'check_output', return_value=raw) as show:
            self.assertEqual(runtime.unit_state('opencanada-worker.service', 'ingest')[0], 21)
            for invalid in (raw.replace('Reload=no', 'Reload=yes'), raw.replace('run ingest', 'run map'),
                            raw.replace('/usr/bin/python3', '/usr/bin/node'), raw.replace('run ingest', 'run ingest --once')):
                show.return_value = invalid
                with self.assertRaisesRegex(ValueError, 'different launcher'):
                    runtime.unit_state('opencanada-worker.service', 'ingest')

    def test_unit_state_refuses_inactive_service(self):
        with patch.object(runtime.subprocess, 'check_output', return_value='ActiveState=inactive\nMainPID=0\n'):
            with self.assertRaisesRegex(ValueError, 'no active process'):
                runtime.unit_state('canquery-worker.service', 'ingest')
        with self.assertRaisesRegex(ValueError, 'isolated service'):
            with patch.object(runtime.os, 'geteuid', return_value=0):
                runtime.launch('map')


if __name__ == '__main__':
    unittest.main()
