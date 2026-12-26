"""Exercise interactive bootstrap and invitation redemption in a disposable Compose project."""
import json
import os
import pty
import select
import subprocess
import time
import urllib.request

password = 'disposable-admin-test-password'
command = ['docker', 'compose', 'exec', 'app', 'node', 'deploy/bootstrap-admin.cjs']

def run_interactive(answers):
    master, slave = pty.openpty()
    process = subprocess.Popen(command, stdin=slave, stdout=slave, stderr=slave)
    os.close(slave)
    output = b''
    deadline = time.monotonic() + 30
    try:
        while time.monotonic() < deadline:
            if select.select([master], [], [], 0.1)[0]:
                try:
                    data = os.read(master, 8192)
                except OSError:
                    break
                if not data:
                    break
                output += data
                if answers and answers[0][0].encode() in output:
                    _, answer = answers.pop(0)
                    os.write(master, (answer + '\n').encode())
            if process.poll() is not None:
                break
        if process.poll() is None:
            process.wait(timeout=5)
    finally:
        if process.poll() is None:
            process.kill()
        os.close(master)
    return process.returncode, output.decode(errors='replace')

code, output = run_interactive([
    ('Administrator username:', 'bootstrap_admin'),
    ('Administrator email:', 'bootstrap@example.invalid'),
    ('hidden):', password),
])
assert code == 0 and 'Administrator created' in output, output
assert password not in output, 'Bootstrap echoed its password'
code, output = run_interactive([])
assert code != 0 and 'empty community' in output, output
base = os.environ['BASE_URL']

def request(route, body, token=None):
    headers = {'Content-Type': 'application/json'}
    if token:
        headers['Authorization'] = 'Bearer ' + token
    req = urllib.request.Request(base + '/api/v1' + route, data=json.dumps(body).encode(), headers=headers)
    with urllib.request.urlopen(req, timeout=10) as response:
        return json.load(response)

admin = request('/auth/login', {'usernameOrEmail': 'bootstrap_admin', 'password': password})
assert admin['user']['isAdmin'] and admin['user']['role'] == 'admin'
invite = request('/invites', {}, admin['token'])['inviteCode']['code']
member = request('/auth/register', {'username': 'invited_member', 'email': 'invited@example.invalid', 'password': password, 'inviteCode': invite})
assert member['user']['username'] == 'invited_member'
assert not member['user']['isAdmin']
print('PASS: hidden-password administrator bootstrap, repeat refusal, login, invitation creation and redemption.')
