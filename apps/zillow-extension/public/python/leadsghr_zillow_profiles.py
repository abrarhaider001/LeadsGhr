"""LeadsGhr Zillow profile reader (installed with the LeadsGhr Zillow extension, run by the LeadsGhr desktop app).

The desktop app writes a job file and runs:  python leadsghr_zillow_profiles.py <job.json>
The job file holds the profiles to read and the settings:
  {"profiles": [{"profileUrl": "...", "name": "..."}], "batch": 2, "pause": 10, "loadWait": 14,
   "showChrome": true, "chrome": "C:\\...\\chrome.exe", "chromeProfile": "C:\\LeadsGhr\\data\\chrome-python",
   "output": "C:\\...\\results.jsonl", "stopFile": "C:\\...\\stop"}

For each batch it starts Chrome with the batch's profile links on its command line (Chrome opens one tab per
profile; a hidden, headless Chrome starts empty and opens each profile as a new tab instead), waits for them to load, reads each tab once (its visible text and the contact links outside the page
footer), writes one JSON line per profile to the output file, closes Chrome, waits, and starts the next batch. The
desktop app turns each line into the profile's fields. At Zillow's Press & Hold page it writes a "check" line, leaves
that Chrome open, and stops; nothing tries to get past the check. It never fills in or submits anything. Only
Python's standard library is used.
"""
import base64
import json
import os
import socket
import struct
import subprocess
import sys
import time
import urllib.parse
import urllib.request

PORT = 9361

READ_PROFILE = r"""(() => ({
  title: document.title,
  text: document.title + '\n' + (document.body ? document.body.innerText.slice(0, 80000) : ''),
  ready: document.readyState,
  links: [...document.querySelectorAll('a[href]')]
    .filter((link) => !link.closest('footer'))
    .map((link) => ({ href: link.href, text: link.innerText }))
    .filter((link) => /^(tel|mailto):/i.test(link.href) || /google\.[a-z.]+\/(maps)?\/?\?q=/i.test(link.href)),
}))()"""


def log(message):
    print(message, flush=True)


def tab_list():
    with urllib.request.urlopen(f'http://127.0.0.1:{PORT}/json/list', timeout=5) as response:
        return json.load(response)


def open_tab(url):
    """Opens one more tab through Chrome's local DevTools connection (used when Chrome is hidden)."""
    request = urllib.request.Request(f'http://127.0.0.1:{PORT}/json/new?{urllib.parse.quote(url, safe=":/?=&%")}', method='PUT')
    with urllib.request.urlopen(request, timeout=10) as response:
        return json.load(response)


def start_chrome(args):
    """Starts Chrome. On Linux it gets its own process group, so close_chrome can stop it with all its helpers."""
    if os.name == 'nt':
        return subprocess.Popen(args)
    return subprocess.Popen(args, start_new_session=True)


def close_chrome(chrome):
    """Closes this Chrome and its helper processes (Windows: taskkill /T; Linux: its process group)."""
    if os.name == 'nt':
        subprocess.run(['taskkill', '/PID', str(chrome.pid), '/T', '/F'], capture_output=True)
        return
    import signal
    try:
        os.killpg(os.getpgid(chrome.pid), signal.SIGTERM)
        chrome.wait(timeout=10)
    except (ProcessLookupError, PermissionError, subprocess.TimeoutExpired):
        try:
            os.killpg(os.getpgid(chrome.pid), signal.SIGKILL)
        except (ProcessLookupError, PermissionError):
            pass


def chrome_alive():
    try:
        tab_list()
        return True
    except OSError:
        return False


def evaluate(ws_url, expression, timeout=20):
    """Runs one expression in a tab through Chrome's local DevTools connection (a minimal WebSocket client)."""
    parsed = urllib.parse.urlparse(ws_url)
    sock = socket.create_connection((parsed.hostname, parsed.port), timeout=timeout)
    try:
        key = base64.b64encode(os.urandom(16)).decode()
        sock.sendall(
            (
                f'GET {parsed.path} HTTP/1.1\r\nHost: {parsed.hostname}:{parsed.port}\r\nUpgrade: websocket\r\n'
                f'Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n'
            ).encode()
        )
        header = b''
        while b'\r\n\r\n' not in header:
            chunk = sock.recv(1)
            if not chunk:
                raise OSError('connection closed during handshake')
            header += chunk
        payload = json.dumps(
            {'id': 1, 'method': 'Runtime.evaluate', 'params': {'expression': expression, 'returnByValue': True}}
        ).encode()
        mask = os.urandom(4)
        frame = bytearray([0x81])
        if len(payload) < 126:
            frame.append(0x80 | len(payload))
        elif len(payload) < 65536:
            frame.append(0x80 | 126)
            frame += struct.pack('>H', len(payload))
        else:
            frame.append(0x80 | 127)
            frame += struct.pack('>Q', len(payload))
        frame += mask + bytes(b ^ mask[i % 4] for i, b in enumerate(payload))
        sock.sendall(frame)

        def read_exact(count):
            data = b''
            while len(data) < count:
                chunk = sock.recv(count - len(data))
                if not chunk:
                    raise OSError('connection closed')
                data += chunk
            return data

        while True:
            message = b''
            while True:
                first, second = read_exact(2)
                length = second & 0x7F
                if length == 126:
                    length = struct.unpack('>H', read_exact(2))[0]
                elif length == 127:
                    length = struct.unpack('>Q', read_exact(8))[0]
                message += read_exact(length)
                if first & 0x80:
                    break
            reply = json.loads(message.decode('utf-8'))
            if reply.get('id') == 1:
                return reply.get('result', {}).get('result', {}).get('value')
    finally:
        sock.close()


def same_profile(a, b):
    def norm(value):
        path = urllib.parse.unquote(urllib.parse.urlparse(value).path)
        return path.rstrip('/').strip().lower()

    return norm(a) == norm(b)


def main():
    job = json.load(open(sys.argv[1], encoding='utf-8'))
    profiles = job['profiles']
    batch_size = max(1, min(4, int(job.get('batch', 2))))
    pause = float(job.get('pause', 10))
    load_wait = float(job.get('loadWait', 14))
    output = open(job['output'], 'a', encoding='utf-8')

    def write(line):
        output.write(json.dumps(line) + '\n')
        output.flush()

    log(f'LeadsGhr Zillow: {len(profiles)} agent profiles, batches of {batch_size}, about {pause:g} seconds between batches')
    for number, start in enumerate(range(0, len(profiles), batch_size), 1):
        if os.path.exists(job['stopFile']):
            log('Stopped by LeadsGhr.')
            write({'done': True, 'reason': 'stopped'})
            return
        batch = profiles[start:start + batch_size]
        log(f'\nBatch {number}: ' + ', '.join(item['name'] for item in batch))
        args = [
            job['chrome'],
            f'--remote-debugging-port={PORT}',
            f"--user-data-dir={job['chromeProfile']}",
            '--no-first-run',
            '--no-default-browser-check',
            '--new-window',
        ]
        if job.get('showChrome', True):
            chrome = start_chrome(args + [item['profileUrl'] for item in batch])
        else:
            # Hidden Chrome (headless) refuses several addresses on its command line ("Multiple targets are not
            # supported in headless mode") and quits, so it starts empty and each profile opens as a new tab.
            chrome = start_chrome(args + ['--headless=new', '--disable-gpu', 'about:blank'])
            for _ in range(40):
                if chrome_alive():
                    break
                time.sleep(0.25)
            for item in batch:
                try:
                    open_tab(item['profileUrl'])
                except (OSError, ValueError) as error:
                    log(f"  could not open {item['name']}: {error}")
        time.sleep(load_wait)
        try:
            tabs = [tab for tab in tab_list() if tab.get('type') == 'page']
        except OSError:
            tabs = []
        blocked = None
        for item in batch:
            tab = next((t for t in tabs if same_profile(t.get('url', ''), item['profileUrl'])), None)
            if not tab:
                log(f"  not opened  {item['name']}")
                continue
            page = None
            for _ in range(4):
                try:
                    page = evaluate(tab['webSocketDebuggerUrl'], READ_PROFILE)
                except (OSError, ValueError):
                    page = None
                if page and page.get('ready') == 'complete':
                    break
                time.sleep(3)
            if not page:
                log(f"  not read    {item['name']}")
                continue
            text = page.get('text', '')
            if 'access to this page has been denied' in page.get('title', '').lower() or 'press & hold' in text.lower():
                blocked = item
                write({'profileUrl': item['profileUrl'], 'check': True})
                log(f"  BOT CHECK   {item['name']}")
                continue
            write({'profileUrl': item['profileUrl'], 'text': text, 'links': page.get('links', [])})
            log(f"  read        {item['name']}")
        if blocked:
            log("Stopped: Zillow showed its Press & Hold check page. This Chrome stays open so it can be seen.")
            write({'done': True, 'reason': 'check'})
            return
        close_chrome(chrome)
        for _ in range(40):
            if not chrome_alive():
                break
            time.sleep(0.25)
        log('  Chrome closed.')
        if start + batch_size < len(profiles):
            time.sleep(pause)
    write({'done': True, 'reason': 'finished'})
    log('\nDone. This window closes in a few seconds.')
    time.sleep(4)


if __name__ == '__main__':
    try:
        main()
    except Exception as error:  # Report any failure to the desktop app, then end.
        try:
            job = json.load(open(sys.argv[1], encoding='utf-8'))
            with open(job['output'], 'a', encoding='utf-8') as output:
                output.write(json.dumps({'done': True, 'reason': 'error', 'message': str(error)}) + '\n')
        except Exception:
            pass
        log(f'Error: {error}')
        time.sleep(8)
