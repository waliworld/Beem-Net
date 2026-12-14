"""Publish MGU Store metadata for the HTTPS and branch readers on main."""
import hashlib
import json
from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]


def sources(catalog, root):
    rows = catalog['components']
    by_id = {row['id']: row for row in rows}
    if catalog['schema'] != 2 or len(rows) != 4 or set(by_id) != {'mgu_browser', 'mgu-browser', 'mgu-browser-engine', 'beem-net-cdm'}:
        raise ValueError('Expected a complete Beem-Net release')
    app = by_id['mgu_browser']
    tools = [by_id['mgu-browser'], by_id['mgu-browser-engine'], by_id['beem-net-cdm']]
    if tools[0]['requires'].get('beem-net-cdm') != tools[2]['version']:
        raise ValueError('Release service must install the matching playback component')
    folder = root / 'apps/mgu_browser'
    spec = json.loads((folder / 'app.json').read_text())
    if app['version'] != spec['version'] or app['id'] != spec['id'] or app['kind'] != 'app':
        raise ValueError('Release does not match the app on main')
    for row in tools:
        if row['kind'] != 'tool' or app['requires'].get(row['id']) != row['version']:
            raise ValueError('Release has inconsistent tool requirements')
    for row in rows:
        artifact = row['artifact']
        name = f"{row['id']}@{row['version']}.tgz"
        if artifact['name'] != name or not artifact['url'].startswith('https://') or not artifact['url'].endswith('/' + name):
            raise ValueError('A main catalog needs absolute HTTPS download URLs')
    if app['iconSha256'] != hashlib.sha256((folder / 'icon.png').read_bytes()).hexdigest():
        raise ValueError('Release icon differs from main')

    # HTTPS resolves the icon relative to the catalog. GitHub's Releases
    # reader uses an asset name instead, so keep its original catalog intact.
    full = {'schema': 2, 'components': [dict(app, icon='apps/mgu_browser/icon.png'), *tools]}
    # A GitHub branch lists source builds. Native tools are supplied through
    # a companion HTTPS source so the Store owns download and verification.
    branch = {
        'schema': 1,
        'components': [{
            'id': app['id'], 'kind': 'app', 'path': 'apps/mgu_browser',
            'title': app['title'], 'mguHmi': app['mguHmi'],
            'description': 'For a complete install choose Releases. For branch builds also add '
                           'https://raw.githubusercontent.com/waliworld/Beem-Net/main/runtime.json',
            'requires': app['requires'], 'uninstallable': True,
            'build': {
                'python': 'tools/build_store.py',
                'args': ['--app', '{id}', '--version', '{version}', '--source', '{dir}', '--release-package'],
                'shared': ['tools/kit_shutdown.py', 'src', 'assets/ui-fonts', 'LICENSE'],
                'network': True,
            },
        }],
    }
    return {'catalog.json': full, 'runtime.json': {'schema': 2, 'components': tools}, 'mgu-repo.json': branch}


if __name__ == '__main__':
    catalog = json.loads(Path(sys.argv[1]).read_text())
    for name, doc in sources(catalog, ROOT).items():
        (ROOT / name).write_text(json.dumps(doc, indent=2) + '\n')
