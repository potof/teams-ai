"""Generate Windows binary redistribution notices from the locked dependencies."""
import json
import subprocess
from collections import defaultdict
from pathlib import Path

root = Path(__file__).resolve().parents[1]
packages = {}
terms = defaultdict(set)
for target in ('x86_64-pc-windows-gnu', 'x86_64-pc-windows-msvc'):
    data = json.loads(subprocess.check_output([
        'cargo','metadata','--manifest-path','src-tauri/Cargo.toml','--locked',
        '--features','custom-protocol','--format-version=1','--filter-platform',target
    ], cwd=root))
    for item in data['packages']:
        if item['source']:
            packages[item['id']]=item

missing=[]
def collect(label, directory):
    files=[p for p in directory.iterdir() if p.is_file() and
           p.name.lower().startswith(('license','licence','copying','notice','copyright','unlicense'))]
    for file in files:
        text=file.read_text('utf-8',errors='replace').strip()
        if text:
            terms[text].add(label)
    if not files:
        missing.append(label)

lines=['Teams Assist 0.1.0 — third-party software notices',
       'Dependency source links include the corresponding source code for MPL-2.0 components.',
       'No third-party source code in these dependencies was modified.',
       'Microsoft WebView2 SDK 1.0.3800.47 is covered by the accompanying WebView2 license and notices.',
       '', 'JavaScript runtime dependencies']
for name in ['@tauri-apps/api','lucide-react','react','react-dom','scheduler']:
    directory=root / 'node_modules' / name
    p=json.loads((directory/'package.json').read_text())
    label=f"{name} {p['version']}"
    lines.append(f"{label}  {p['license']}  https://www.npmjs.com/package/{name}/v/{p['version']}")
    collect(label,directory)

lines.extend(['','Rust dependency graph, including build tools'])
for item in sorted(packages.values(),key=lambda p:(p['name'],p['version'])):
    name=item['name']
    version=item['version']
    label=f"{name} {version}"
    lines.append(f"{label}  {item['license']}  https://crates.io/crates/{name}/{version}")
    collect(label,Path(item['manifest_path']).parent)

if missing:
    print('See package source links for unbundled license files:',', '.join(missing))
for text,labels in sorted(terms.items(),key=lambda pair:sorted(pair[1])):
    lines.extend(['','='*78,', '.join(sorted(labels)),'',text])
out=root/'docs'/'licenses'/'dependencies.txt'
out.parent.mkdir(exist_ok=True,parents=True)
out.write_text('\n'.join(line.rstrip() for chunk in lines for line in chunk.split('\n'))+'\n',encoding='utf-8')
