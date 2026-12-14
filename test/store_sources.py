"""Exercise the Store branch build using only declared inputs and compare both HTTPS sources."""
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]


def read(name):
    return json.loads((ROOT / name).read_text())


def check():
    catalog = read('catalog.json')
    runtime = read('runtime.json')
    repo = read('mgu-repo.json')
    assert catalog['schema'] == runtime['schema'] == 2 and repo['schema'] == 1
    app, service, engine = catalog['components']
    assert runtime['components'] == [service, engine]
    assert [service['id'], engine['id']] == ['mgu-browser', 'mgu-browser-engine']
    assert hashlib.sha256((ROOT / app['icon']).read_bytes()).hexdigest() == app['iconSha256']
    for row in catalog['components']:
        assert row['mguHmi'] == ['ID7', 'ID8']
        assert row['artifact']['url'].startswith('https://')
    entry, = repo['components']
    for key in ('id', 'kind', 'requires', 'mguHmi', 'uninstallable'):
        assert app[key] == entry[key], key
    spec = read(entry['path'] + '/app.json')
    assert app['version'] == spec['version'] == app['requires'][service['id']] == service['version']
    assert app['requires'][engine['id']] == engine['version']
    script = entry['build']
    assert script['network'] is True
    args = [arg.format(id=entry['id'], version=spec['version'], dir=entry['path']) for arg in script['args']]
    with tempfile.TemporaryDirectory() as temp:
        work = Path(temp) / 'repo'
        output = Path(temp) / 'out'
        for name in [entry['path'], script['python'], *script['shared']]:
            src, dst = ROOT / name, work / name
            dst.parent.mkdir(parents=True, exist_ok=True)
            if src.is_dir():
                shutil.copytree(src, dst)
            else:
                shutil.copyfile(src, dst)
        env = dict(os.environ, MGU_OUT=str(output))
        env.pop('MGU_KIT_DIR', None)  # exercise the archive path used on the head unit
        subprocess.run([sys.executable, script['python'], *args], cwd=work, env=env, check=True)
        package, = output.iterdir()
        artifact = app['artifact']
        assert package.name == artifact['name'] and package.stat().st_size == artifact['size']
        assert hashlib.sha256(package.read_bytes()).hexdigest() == artifact['sha256']
        print('Branch build matches the published app and both catalogs agree on the native dependencies.')


if __name__ == '__main__':
    check()
