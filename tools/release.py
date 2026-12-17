#!/usr/bin/env python3
"""Beem-Net's release for iDrive 7 and iDrive 8: dist/release/ with catalog.json and the packages the MGU
Store installs.

  the app      built here from this repository (tools/build_store.py, the public kit that knows iDrive 8)
  the runtime  upstream's published package (pllanaio/mgu-browser 0.16.1) with this repository's JavaScript,
               audio bridge and runtime/setup.js - how the app's uid is found on iDrive 8 -
               "mguHmi": ["ID7", "ID8"] and Beem-Net's own version number (in component.json and build-provenance.json,
               the two places the runtime reads it)
  the engine   upstream's published Chromium package, byte for byte, with "mguHmi": ["ID7", "ID8"]. Its version stays
               0.1.0: its Chromium is linked to the folder of that version

Upstream's packages say "ID7" only in their own component.json, which the head unit's installer refuses on iDrive 8.
Each upstream archive is checked against its pinned SHA-256 first.

  python3 tools/release.py --kit <checkout of the public kit at build_store.KIT_COMMIT> [--base <url/>] [--cache <dir>]
"""
import argparse
import gzip
import hashlib
import io
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tarfile
import tempfile
import urllib.request
from widevine import read_widevine

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'release'))
from native_build import build_audio_bridge
from build import tool
UPSTREAM = 'https://github.com/pllanaio/mgu-browser/releases/download/'
RUNTIME = ('v0.16.1/mgu-browser%400.16.1.tgz', 'dac91634fe5ff877913b66add4205895a86f90800d48e8a9897c6cd75cf157aa')
ENGINE = ('v0.10.0/mgu-browser-engine%400.1.0.tgz', '0b6a73c964354214262d01f2d9bec2d0ab253cac8d27de04708912e804ef0874')
# The runtime's files this repository may change (the package's folder -> the repository's): each file of the package
# there is compared with the repository's and replaced where it differs; the release prints which.
RUNTIME_OURS = {'runtime/': 'runtime/', 'backend/': 'src/'}
# Beem-Net's own version line for the app and the runtime (upstream's are 0.x under the same ids)
VERSION = '1.6.13'
CDM_ID = 'beem-net-cdm'
CDM_VERSION = '1.0.0'  # Change only when the licensed payload changes.
HMI = ['ID7', 'ID8']
REQUIRES_APP = {'mgu-browser': VERSION, 'mgu-browser-engine': '0.1.0', 'mgu-uplink': '0.7.3', 'mgu-render': '0.6.33', 'mgu-deploy': '0.7.17'}


def sha(data):
    return hashlib.sha256(data).hexdigest()


def fetch(item, cache, base=UPSTREAM):
    name, want = item
    target = cache / name.split('/')[-1].replace('%40', '@')
    if not target.is_file() or sha(target.read_bytes()) != want:
        with urllib.request.urlopen(base + name, timeout=120) as source, target.open('wb') as out:
            shutil.copyfileobj(source, out, 1 << 20)
    if sha(target.read_bytes()) != want:
        raise SystemExit(target.name + ': not the package pinned here (sha256 differs)')
    return target


def repack(source, target, change, replace=None, add=None, units=None):
    """Copy a component package member by member (names, modes, order kept), with component.json rewritten by
    change(dict), replace existing files by path and add the declared local JS modules."""
    replace = replace or {}
    add = add or {}
    seen = set()
    with tarfile.open(source, 'r:gz') as old, target.open('wb') as raw, \
            gzip.GzipFile(fileobj=raw, filename='', mode='wb', mtime=0) as zipped, tarfile.open(fileobj=zipped, mode='w', format=old.format) as new:
        members = old.getmembers()
        if members[0].name != 'component.json':
            raise SystemExit(source.name + ': component.json is not its first member')
        component = json.loads(old.extractfile(members[0]).read().decode('utf-8'))
        listed = {f['path']: f for f in component.get('files', [])}
        for path, data in list(replace.items()):
            if path not in listed:
                raise SystemExit(source.name + ': has no file ' + path)
            if callable(data):       # (made from the package's own file)
                data = replace[path] = data(old.extractfile('files/' + path).read())
            listed[path]['sha256'] = sha(data)
        for path, data in add.items():
            if path in listed:
                raise SystemExit(source.name + ': already has file ' + path)
            component['files'].append({'path': path, 'mode': '0644', 'sha256': sha(data)})
        extra = {'files/' + path: data for path, data in add.items()}
        if units:
            component['units'] = [{'name': name} for name in units]
            component['enable'] = [{'unit': 'mgu-browser-backend.socket', 'target': 'sockets.target'}]
            # Store verifies non-socket restarts as always-on services at boot.
            # Wi-Fi follows backend restarts via PartOf and stops with it.
            component['restart'] = ['mgu-browser-backend.service']
            extra.update({'units/' + name: data for name, data in units.items()})
        change(component)
        text = (json.dumps(component, indent=2) + '\n').encode('utf-8')
        for member in members:
            if member.issym() or member.islnk():
                raise SystemExit(source.name + ': a link in the package')
            if units and member.name.startswith('units/'):
                continue
            data = None
            if member.name == 'component.json':
                data = text
            elif member.name.startswith('files/') and member.name[6:] in replace:
                data = replace[member.name[6:]]
                seen.add(member.name[6:])
            elif member.isfile():
                data = old.extractfile(member).read()
                want = listed.get(member.name[6:], {}).get('sha256') if member.name.startswith('files/') else None
                if want and sha(data) != want:
                    raise SystemExit(source.name + ': ' + member.name + ' is not the file its component.json lists')
            if data is not None:
                member.size = len(data)
                new.addfile(member, io.BytesIO(data))
            else:
                new.addfile(member)
        for path, data in extra.items():
            member = tarfile.TarInfo(path)
            member.mode = 0o644
            member.size = len(data)
            new.addfile(member, io.BytesIO(data))
    if seen != set(replace):
        raise SystemExit(source.name + ': not every file to replace was in the package')
    return component


def entry(component, artifact, base, extra=None):
    data = artifact.read_bytes()
    out = {'id': component['id'], 'kind': component.get('kind', 'tool'), 'version': component['version'], 'title': component['title'],
           'mguHmi': HMI, 'artifact': {'name': artifact.name, 'size': len(data), 'sha256': sha(data), 'url': base + artifact.name},
           'requires': component.get('requires', {}), 'uninstallable': True}
    out.update(extra or {})
    return out


def playback_component(files, out, base):
    """Keep the required playback files independent of routine JS releases."""
    metadata = {'id': CDM_ID, 'version': CDM_VERSION, 'kind': 'tool', 'title': 'Beem-Net protected playback',
                'mguHmi': HMI, 'requires': {'mgu-deploy': REQUIRES_APP['mgu-deploy']}}
    with tempfile.TemporaryDirectory() as directory:
        stage = Path(directory)
        for name, data in files.items():
            dest = stage / 'files' / 'WidevineCdm' / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            dest.write_bytes(data)
            dest.chmod(0o644)
        package = tool(stage, metadata, out, compresslevel=9)
    return entry(metadata, out / package['artifact']['name'], base,
                 {'description': 'Licensed Widevine module installed with Beem-Net. Reused across browser updates.'})


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--kit', required=True)
    parser.add_argument('--base', help='Base URL for the catalog artifacts')
    parser.add_argument('--cache', default=str(ROOT / 'build' / 'upstream'))
    parser.add_argument('--out', default=str(ROOT / 'dist' / 'release'))
    parser.add_argument('--widevine-dir', type=Path, help='Include licensed Linux x86-64 WidevineCdm as a required Store component')
    args = parser.parse_args()
    widevine_version, widevine_files = None, {}
    if args.widevine_dir:
        try:
            widevine_version, widevine_files = read_widevine(args.widevine_dir)
        except (OSError, ValueError) as error:
            parser.error(str(error))
    base = args.base if args.base is not None else ('' if widevine_version else 'https://github.com/waliworld/Beem-Net/releases/download/catalog/')
    cache, out = Path(args.cache), Path(args.out)
    cache.mkdir(parents=True, exist_ok=True)
    if out.exists():
        shutil.rmtree(out)
    out.mkdir(parents=True)
    requires = dict(REQUIRES_APP)
    if widevine_version:
        requires[CDM_ID] = CDM_VERSION

    def ours(title, version=None):
        def change(component):
            component['mguHmi'] = HMI
            component['title'] = title
            if version:
                component['version'] = version
            if component['id'] == 'mgu-browser' and widevine_version:
                component['requires'][CDM_ID] = CDM_VERSION
        return change

    def provenance(data):
        made = json.loads(data.decode('utf-8'))
        made['version'] = VERSION
        made['nativeSources']['audio_bridge.c'] = bridge_record['sourceSha256']
        made['builtNative']['helpers']['audio-bridge'] = bridge_record
        made['nativeSources']['video_planes.c'] = plane_record['sourceSha256']
        made['builtNative']['helpers']['backend/video_planes.node'] = plane_record
        made['beemNet'] = {'upstream': '0.16.1', 'rebuiltHelpers': ['audio-bridge', 'backend/video_planes.node']}
        if widevine_version:
            made['beemNet']['widevineVersion'] = widevine_version
        return (json.dumps(made, indent=2) + '\n').encode('utf-8')

    changed = {}
    with tarfile.open(fetch(RUNTIME, cache), 'r:gz') as package:
        for member in package.getmembers():
            name = member.name[6:] if member.name.startswith('files/') else ''
            for folder, local in RUNTIME_OURS.items():
                if member.isfile() and name.startswith(folder) and name.endswith('.js') and '/' not in name[len(folder):]:
                    mine = ROOT / local / name[len(folder):]
                    if mine.is_file() and mine.read_bytes() != package.extractfile(member).read():
                        changed[name] = mine.read_bytes()
    with tempfile.TemporaryDirectory() as temporary:
        bridge = Path(temporary) / 'audio-bridge'
        bridge_record = build_audio_bridge(ROOT, bridge)
        bridge_record['compiler'] = subprocess.check_output(['gcc', '--version'], text=True).splitlines()[0]
        bridge_record['binutils'] = subprocess.check_output(['readelf', '--version'], text=True).splitlines()[0]
        changed['audio-bridge'] = bridge.read_bytes()
        # Build against the same libjpeg ABI already shipped in the runtime.
        source = ROOT / 'native/video_planes.c'
        plane = Path(temporary) / 'video_planes.node'
        headers = fetch(('libjpeg62-turbo-dev_2.1.5-4_amd64.deb',
                         'e687e3c8b24a3aa74974928b8e0b07f6df2442187492d85cbcea7dacd91e3aba'),
                        cache, 'https://deb.debian.org/debian/pool/main/libj/libjpeg-turbo/')
        subprocess.run(['dpkg-deb', '-x', str(headers), temporary], check=True)
        include = Path(temporary) / 'usr/include'
        with tarfile.open(fetch(RUNTIME, cache), 'r:gz') as package:
            library = package.extractfile('files/backend/codec/libjpeg.so.62').read()
            (Path(temporary) / 'libjpeg.so.62').write_bytes(library)
        node_headers = Path(shutil.which('node')).resolve().parents[1] / 'include/node'
        subprocess.run(['gcc', '-O3', '-Wall', '-Wextra', '-shared', '-fPIC', '-Wno-deprecated-declarations',
                        '-I' + str(include), '-I' + str(include / 'x86_64-linux-gnu'), '-L' + temporary,
                        '-I' + str(node_headers), '-I/usr/include/node', str(source), '-l:libjpeg.so.62',
                        '-Wl,-rpath,$ORIGIN/codec', '-o', str(plane)], check=True)
        plane_data = plane.read_bytes()
        plane_record = {'source': 'native/video_planes.c', 'sourceSha256': sha(source.read_bytes()),
                        'sha256': sha(plane_data)}
    print('the runtime\'s files that are this repository\'s: ' + ', '.join(sorted(changed)))
    changed['build-provenance.json'] = provenance
    changed['backend/server.js'] = (ROOT / 'backend/server.js').read_bytes()
    changed['network/control.js'] = (ROOT / 'network/control.js').read_bytes()
    changed['network/uplink_adapter.js'] = (ROOT / 'network/uplink_adapter.js').read_bytes()
    units = {unit.name: unit.read_bytes() for unit in (
        ROOT / 'backend/mgu-browser-backend.service', ROOT / 'backend/mgu-browser-backend.socket',
        ROOT / 'network/mgu-browser-wifi.service')}
    added_modules = {'backend/' + name: (ROOT / 'src' / name).read_bytes()
                     for name in ('native_movie.js', 'web_video.js', 'movie_surface.js', 'cluster_video_source.js', 'browser_playback.js',
                                  'map_links.js', 'remove_profile.js', 'remote_language.js', 'id8_audio_stream.js')}
    added_modules['backend/video_planes.node'] = plane_data
    added_modules['id8-tone.m4a'] = (ROOT / 'assets/id8-tone.m4a').read_bytes()
    runtime_file = out / ('mgu-browser@' + VERSION + '.tgz')
    runtime = repack(fetch(RUNTIME, cache), runtime_file, ours('Beem-Net service', VERSION), changed, added_modules, units)
    engine = repack(fetch(ENGINE, cache), out / 'mgu-browser-engine@0.1.0.tgz', ours('Beem-Net engine'))

    spec = json.loads((ROOT / 'apps' / 'mgu_browser' / 'app.json').read_text(encoding='utf-8'))
    if spec['version'] != VERSION:
        raise SystemExit('apps/mgu_browser/app.json is not version ' + VERSION)
    stage = ROOT / 'build' / 'app-out'
    if stage.exists():
        shutil.rmtree(stage)
    stage.mkdir(parents=True)
    env = dict(os.environ, MGU_KIT_DIR=str(Path(args.kit).resolve()), MGU_OUT=str(stage))
    subprocess.run([sys.executable, str(ROOT / 'tools' / 'build_store.py'), '--app', spec['id'], '--version', spec['version'],
                    '--source', 'apps/' + spec['id'], '--release-package'], check=True, cwd=str(ROOT), env=env)
    app = out / (spec['id'] + '@' + spec['version'] + '.tgz')
    shutil.copyfile(stage / app.name, app)

    # (the names and descriptions the Store shows say what a thing is; who made what is in the repository's README and
    # CREDITS.md, and each package keeps its LICENSE files)
    icon = (ROOT / 'apps' / spec['id'] / 'icon.png').read_bytes()
    (out / 'beem_net.png').write_bytes(icon)
    components = [
        entry({'id': spec['id'], 'kind': 'app', 'version': spec['version'], 'title': 'Beem-Net', 'requires': requires}, app, base,
              {'description': 'Chromium browser for iDrive 7 and iDrive 8 with touch, rotary and phone controls. '
                              'Experimental iDrive 8 audio and parked MGU Maps video preview. Vehicle testing is still needed.',
               'icon': 'beem_net.png', 'iconSha256': sha(icon)}),
        entry(runtime, runtime_file, base, {'description': 'The service behind Beem-Net: it runs the browser engine, out of sight, as its own unprivileged user.'}),
        entry(engine, out / 'mgu-browser-engine@0.1.0.tgz', base, {'description': 'The Chromium engine Beem-Net shows pages with (about 170 MB).'}),
    ]
    if widevine_version:
        components.append(playback_component(widevine_files, out, base))
    (out / 'catalog.json').write_text(json.dumps({'schema': 2, 'components': components}, indent=2) + '\n', encoding='utf-8')
    for c in components:
        print('%s %s  %s  %d bytes  requires %s' % (c['id'], c['version'], c['artifact']['name'], c['artifact']['size'], c['requires']))


if __name__ == '__main__':
    main()
