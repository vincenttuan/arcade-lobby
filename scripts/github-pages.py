"""Manage this game's repository using existing Git Credential Manager auth.

Credentials stay in memory; only selected repository/deployment metadata prints.
"""
import json
import subprocess
import sys
import urllib.error
import urllib.request

OWNER = 'vincenttuan'
REPO = 'arcade-lobby'
BASE = f'/repos/{OWNER}/{REPO}'
result = subprocess.run(['git', 'credential', 'fill'], input=f'protocol=https\nhost=github.com\nusername={OWNER}\n\n', capture_output=True, text=True, check=True)
credential = dict(line.split('=', 1) for line in result.stdout.splitlines() if '=' in line)

def api(path, method='GET', data=None):
    request = urllib.request.Request('https://api.github.com' + path,
        data=json.dumps(data).encode() if data is not None else None,
        method=method, headers={'Authorization': 'Bearer ' + credential['password'],
        'Accept': 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'GoldenPokerPages'})
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            body = response.read()
            return json.loads(body) if body else {}
    except urllib.error.HTTPError as error:
        try: message = json.loads(error.read()).get('message', '')
        except ValueError: message = error.reason
        return {'httpStatus': error.code, 'message': message}

def output(data):
    print(json.dumps(data, ensure_ascii=False))
    if 'httpStatus' in data: sys.exit(1)

user = api('/user')
if user.get('login') != OWNER:
    output({'httpStatus': 403, 'message': 'Existing Git login is not the intended owner.'})
action = sys.argv[1] if len(sys.argv) > 1 else 'inspect'
if action == 'inspect':
    repo = api(BASE)
    sample = api(f'/repos/{OWNER}/small-mary/pages')
    output({'owner': OWNER, 'repository': {k: repo.get(k) for k in ['full_name', 'private', 'default_branch', 'html_url', 'httpStatus', 'message']},
        'reference_pages': {k: sample.get(k) for k in ['html_url', 'build_type', 'source', 'httpStatus']}})
elif action == 'create':
    existing = api(BASE)
    if existing.get('httpStatus') != 404:
        output({'httpStatus': 409, 'message': 'Repository exists or cannot be verified; refusing replacement.'})
    repo = api('/user/repos', 'POST', {'name': REPO, 'description': '經典遊戲大廳｜小瑪莉、金撲克5PK、7PK與Google共用登入', 'private': False, 'auto_init': False})
    output({k: repo[k] for k in ['full_name', 'html_url', 'clone_url', 'private', 'httpStatus', 'message'] if k in repo})
elif action == 'pages':
    pages = api(BASE + '/pages')
    if pages.get('httpStatus') == 404:
        pages = api(BASE + '/pages', 'POST', {'build_type': 'workflow'})
    elif pages.get('build_type') != 'workflow':
        output({'httpStatus': 409, 'message': 'Existing Pages configuration differs; inspect before changing.'})
    output({k: pages[k] for k in ['html_url', 'status', 'build_type', 'source', 'httpStatus', 'message'] if k in pages})
elif action == 'status':
    pages = api(BASE + '/pages')
    runs = api(BASE + '/actions/runs?per_page=3')
    output({'pages': {k: pages.get(k) for k in ['html_url', 'status', 'build_type', 'httpStatus', 'message']},
        'runs': [{k: run.get(k) for k in ['id', 'head_sha', 'status', 'conclusion', 'html_url']} for run in runs.get('workflow_runs', [])]})
else:
    raise SystemExit('Supported actions: inspect, create, pages, status')

