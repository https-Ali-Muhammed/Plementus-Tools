#!/usr/bin/env python3
"""Explicit, user-local registration for a read-only Brave main extension host.
No automated extension edits, sudo, Git writes, or credential collection.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import time

HOST = 'com.plementus.reviewed_git_refs_main'
ROOT = Path.home() / '.local/share/plementus-reviewed-ref-main-v1'
CONFIG = Path(os.environ.get('XDG_CONFIG_HOME') or (Path.home() / '.config'))
BRAVE = CONFIG / 'BraveSoftware/Brave-Browser'
REG = BRAVE / 'NativeMessagingHosts' / (HOST + '.json')

def digest(data):
    return hashlib.sha256(data).hexdigest()

def write_new(path, data, mode=0o600):
    # O_EXCL refuses any existing file, including a dangling symlink.
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, mode)
    with os.fdopen(fd, 'wb') as out:
        out.write(data)


def regular_bytes(path):
    if not stat.S_ISREG(path.lstat().st_mode):
        raise ValueError('Expected regular non-symlink file: ' + str(path))
    return path.read_bytes()


EXPECTED = {'src/background/reviewed-native-ref-bridge.mjs': '0d15509b248e0eb3a2a1a35958a9e9206f7a2af338be861f6cb48cf2a7bb55a3', 'src/background/reviewed-sandbox-execution.mjs': '6ffbee65d42dcd8d96c2dcd14f8182c52fe16b0c54cc125b8d087292a83abfe1', 'src/background/sandbox-preparation-controller.mjs': '5000081ae563542af37232fa4e4cc5b46623e79fe038c708ea19ee81f875127a', 'src/popup/workspace-branch-preparation.mjs': '5791fc630912284678e7c358d2af731671a59a90ad0b26004391e26b5667df38', 'src/popup/sandbox-branch-assistant.mjs': 'dbdc4bc450547aab9ea319551b71733cccb42cf35d3de2ef1a7b4eee0a4721f5', 'src/github/reviewed-sandbox-submission.mjs': '5dba3fadf7aed8ec84f40af0b234de0c91e3e99a1cc7d3072dc11cb3b72643c2', 'tools/reviewed-native-ref-host.mjs': 'fc39f07857a3c2f9cfdd1e56e0300022a01eaa1ae40c3f5d869942b7307a3456', 'tools/reviewed-git-ref-reader.mjs': '60f7e616feb235343cbdea43827ca80a780ea0a2077d7989afce54650a2d8872'}

def reviewed_files(source):
    files = {}
    for relative, sha in EXPECTED.items():
        data = regular_bytes(source/relative)
        if digest(data) != sha:
            raise ValueError('Reviewed source fingerprint mismatch: ' + relative)
        files[relative] = data
    return files

def write_tree(target, files):
    target.mkdir(mode=0o700)
    for relative,data in files.items():
        dest=target/relative
        dest.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
        write_new(dest,data)

def install(source, eid):
    if not BRAVE.is_dir():
        raise ValueError('Default Brave stable profile directory not found. Do not guess a registration path.')
    if os.path.lexists(REG) or os.path.lexists(ROOT):
        raise ValueError('Existing registration or main host directory; refusing to overwrite. Inspect before proceeding.')
    files = reviewed_files(source)
    node_path = shutil.which('node')
    if not node_path:
        raise ValueError('Node.js not found')
    node = str(Path(node_path).resolve(strict=True))
    env = {k:v for k,v in os.environ.items() if k in ('HOME','PATH','LANG','LC_ALL')}
    version = subprocess.check_output([node,'--version'],env=env,timeout=3,text=True).strip()
    if not re.fullmatch(r'v[0-9]+\.[0-9]+\.[0-9]+',version) or int(version[1:].split('.')[0]) < 22:
        raise ValueError('Node.js 22 or newer required for this host')
    if not re.fullmatch(r'[a-p]{32}',eid) or eid == 'nphjnioegoldloofjbpnjfpjlblndimh':
        raise ValueError('Provide the actual main extension ID, not the diagnostic probe ID')
    manifest = json.loads(regular_bytes(source/'manifest.json'))
    if manifest.get('name')!='Plementus Project Setup' or manifest.get('optional_permissions')!=['nativeMessaging']:
        raise ValueError('Main extension manifest mismatch')
    ROOT.mkdir(mode=0o700,parents=True,exist_ok=False)
    host = ROOT/'host'
    write_tree(host, files)
    # The launcher accepts only the browser's exact origin argument, fixes the
    # host path and Node executable, and owns a process group for bounded cleanup.
    # It does not authenticate untrusted local administrators or malicious helpers.
    launcher = f'''#!/usr/bin/python3
import os, signal, subprocess, sys
NODE={node!r}
ENTRY={str(host/'tools/reviewed-native-ref-host.mjs')!r}
ID={eid!r}
if len(sys.argv)!=2 or sys.argv[1] not in ('chrome-extension://'+ID, 'chrome-extension://'+ID+'/'):
    sys.exit(2)
allowed=('HOME','PATH','LANG','LC_ALL','XDG_CONFIG_HOME','XDG_RUNTIME_DIR','DBUS_SESSION_BUS_ADDRESS','GNUPGHOME')
env={{k:os.environ[k] for k in allowed if k in os.environ}}
env['PATH']='/usr/local/bin:/usr/bin:/bin'
p=None
def stop(*_):
    raise SystemExit(3)
for s in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP): signal.signal(s,stop)
try:
    p=subprocess.Popen([NODE,ENTRY,'--allowed-extension-id',ID,sys.argv[1]],env=env,start_new_session=True)
    sys.exit(p.wait(timeout=7.5))
except subprocess.TimeoutExpired:
    sys.exit(4)
finally:
    if p is not None:
        try: os.killpg(p.pid,signal.SIGKILL)
        except ProcessLookupError: pass
        try: p.wait(timeout=1)
        except subprocess.TimeoutExpired: pass
'''
    write_new(ROOT/'launch-host.py',launcher.encode(),0o700)
    payload=(json.dumps({'name':HOST,'description':'Plementus main extension read-only sandbox verifier','path':str(ROOT/'launch-host.py'),'type':'stdio','allowed_origins':[f'chrome-extension://{eid}/']},indent=2)+'\n').encode()
    write_new(ROOT/'registered-manifest.json',payload)
    REG.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
    write_new(REG,payload)
    print('REGISTERED_READ_ONLY_TEST')
    print('Node:',version)
    print('Extension directory:',source)
    print('Extension ID:',eid)
    print('Read-only page:',f'chrome-extension://{eid}/src/popup/reviewed-ref-check.html')
    print('Registration:',REG)
    print('No branch creation enabled. Separate diagnostic registration unchanged.')


def owned_registration():
    saved = regular_bytes(ROOT/'registered-manifest.json')
    value=json.loads(saved)
    if value.get('name')!=HOST or value.get('path')!=str(ROOT/'launch-host.py') or not isinstance(value.get('allowed_origins'),list) or len(value['allowed_origins'])!=1 or not re.fullmatch(r'chrome-extension://[a-p]{32}/',value['allowed_origins'][0]):
        raise ValueError('Registration does not match exact main host')
    return saved

def upgrade(source):
    # Same launcher, extension ID and Node; only the verified host files change.
    # The previous tree is kept (never deleted) so the swap is reversible by hand.
    saved = owned_registration()
    if os.path.lexists(REG) and regular_bytes(REG) != saved:
        raise ValueError('Registration differs from this host; refusing upgrade')
    files = reviewed_files(source)
    staged, host = ROOT/'host.next', ROOT/'host'
    if os.path.lexists(staged):
        raise ValueError('Leftover staged upgrade; inspect before proceeding: '+str(staged))
    write_tree(staged, files)
    previous = ROOT/('host.previous-'+time.strftime('%Y%m%dT%H%M%S'))
    os.rename(host, previous)
    os.rename(staged, host)
    if not os.path.lexists(REG):
        REG.parent.mkdir(mode=0o700,parents=True,exist_ok=True)
        write_new(REG,saved)
    print('UPGRADED: host files replaced; previous tree kept at',previous)

def reviewed_scope():
    node = shutil.which('node')
    if not node: raise ValueError('Node.js not found')
    entry = (ROOT/'host/src/background/reviewed-sandbox-execution.mjs').resolve(strict=True)
    code = 'const m=await import(process.argv[1]);process.stdout.write(JSON.stringify(m.REVIEWED_SCOPE))'
    return json.loads(subprocess.check_output([node,'--input-type=module','-e',code,entry.as_uri()],timeout=10,text=True))

def write_authority(operator, reviewer, reference, seconds):
    # OS-user trust only: the host accepts this file because this user owns it with mode 0600.
    owned_registration()
    if not (1 <= seconds <= 300): raise ValueError('--seconds must be 1..300')
    for value in (operator, reviewer):
        if not (1 <= len(value) <= 128): raise ValueError('operator/reviewer must be 1..128 characters')
    if operator == reviewer: raise ValueError('operator and reviewer must be different people')
    if not re.fullmatch(r'[a-zA-Z0-9._-]{1,128}', reference): raise ValueError('invalid --security-reference')
    record = {'scope':reviewed_scope(),'securityApprovalReference':reference,'operator':operator,'reviewer':reviewer,
              'expiresAt':int(time.time()*1000)+seconds*1000}
    temp = ROOT/'authority.json.tmp'
    write_new(temp,(json.dumps(record)+'\n').encode())
    os.replace(temp, ROOT/'authority.json')
    print('AUTHORITY_WRITTEN: expires in',seconds,'seconds')

def revoke_authority():
    try: (ROOT/'authority.json').unlink()
    except FileNotFoundError: pass
    print('AUTHORITY_REVOKED')

def unregister():
    saved = owned_registration()
    if regular_bytes(REG) != saved:
        raise ValueError('Registration differs from this host; refusing removal')
    REG.unlink()
    print('UNREGISTERED: exact main host manifest only. Revoke main extension Native Messaging permission; files retained for review:',ROOT)

if __name__=='__main__':
    os.umask(0o077)
    parser=argparse.ArgumentParser(description=__doc__)
    group=parser.add_mutually_exclusive_group(required=True)
    group.add_argument('--install-read-only-test',action='store_true')
    group.add_argument('--unregister-read-only-test',action='store_true')
    group.add_argument('--upgrade-read-only-test',action='store_true')
    group.add_argument('--write-authority',action='store_true')
    group.add_argument('--revoke-authority',action='store_true')
    parser.add_argument('--extension-root',type=Path)
    parser.add_argument('--extension-id')
    parser.add_argument('--operator')
    parser.add_argument('--reviewer')
    parser.add_argument('--security-reference')
    parser.add_argument('--seconds',type=int,default=300)
    args=parser.parse_args()
    try:
        if args.install_read_only_test or args.upgrade_read_only_test:
            if args.extension_root is None: raise ValueError('--extension-root required')
            if args.install_read_only_test: install(args.extension_root.resolve(strict=True), args.extension_id or "")
            else: upgrade(args.extension_root.resolve(strict=True))
        elif args.write_authority:
            if not (args.operator and args.reviewer and args.security_reference): raise ValueError('--operator, --reviewer and --security-reference required')
            write_authority(args.operator, args.reviewer, args.security_reference, args.seconds)
        elif args.revoke_authority: revoke_authority()
        else: unregister()
    except (OSError,ValueError,subprocess.SubprocessError) as error:
        print('STOP:',error,file=sys.stderr)
        sys.exit(1)
