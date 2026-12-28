#!/usr/bin/env python3
"""Private, deterministic visit letters. Python 3.10 standard library only."""
import argparse
from collections import Counter
from datetime import datetime, time, timedelta, timezone
import fcntl
import html
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import unicodedata
from urllib import parse, request
from uuid import UUID
from zoneinfo import ZoneInfo

PACIFIC = ZoneInfo('America/Los_Angeles')
UTC = timezone.utc
WEBSITE = '033ebf5f-a8ae-4acb-8698-36b0bda6868d'
STATE = Path('/etc/portfolio/visits/digest-state.json')
SECRETS = Path('/etc/portfolio/secrets')
TITLES = {'/': 'the home page', '/case/cache': 'Dynamic Data in Static Sites',
          '/case/emails': 'Automating Email Production', '/case/songs': 'Spotify Research Companion',
          '/case/brands': 'Accountability Wiki', '/case/iot': 'Smart Home Automation UX'}


class DigestError(Exception):
    """Only fixed, non-sensitive error messages cross the CLI boundary."""


def stamp(value):
    result = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if result.tzinfo is None:
        raise DigestError('timestamps require a timezone')
    return result.astimezone(UTC)


def clean(value, limit=80):
    value = ''.join(c for c in str(value or '') if not unicodedata.category(c).startswith('C'))
    value = re.sub(r'\s+', ' ', value).strip()
    # Visible separators defeat mail-client URL, email, phone and IP autolinking.
    value = value.replace('.', ' · ').replace('@', ' at ').replace(':', ' ').replace('/', ' ')
    value = re.sub(r'\d[\d\s()+-]{5,}\d', '[number]', value)
    return value[:limit].strip()


def company_name(value):
    name = clean(str(value or '').replace('-', ' ').replace('_', ' ').title(), 40)
    return name or ('Application visit' if value else '')


def number(value, maximum=86400):
    try:
        n = float(value)
        return max(0, min(maximum, int(n))) if math.isfinite(n) else 0
    except (TypeError, ValueError, OverflowError):
        return 0


def duration(seconds):
    seconds = number(seconds)
    if seconds < 60:
        return f'{seconds} seconds' if seconds != 1 else '1 second'
    minutes, rest = divmod(seconds, 60)
    return f'{minutes} minute' + ('s' if minutes != 1 else '') + (f' {rest} seconds' if rest else '')


def latest_cutoff(now):
    local = now.astimezone(PACIFIC)
    end = datetime.combine(local.date(), time(21), PACIFIC)
    if local < end:
        end = datetime.combine(local.date() - timedelta(days=1), time(21), PACIFIC)
    return end.astimezone(UTC)


def window(now, state):
    end = latest_cutoff(now)
    start = stamp(state['until']) if state else end - timedelta(hours=24)
    return start, end


def is_due(now, state):
    if state is None:
        return now.astimezone(PACIFIC).hour >= 21
    start, end = window(now, state)
    return start < end


def clock_now():
    return datetime.now(UTC)


def title(event):
    name = TITLES.get(event.get('url_path'), 'another page')
    if name == 'the home page':
        panel = parse.parse_qs(str(event.get('url_query') or '').lstrip('?')).get('p', [''])[0]
        if panel in ('resume', 'contact'):
            name += f' with the {panel} panel open'
    return name


def steps(visit):
    """Fold cumulative read updates within each page view, preserving action order."""
    result = []
    current = None
    for e in visit.get('events', [])[:200]:
        name, data = e.get('event_name'), e.get('data') or {}
        if not name:
            current = {'kind': 'page', 'title': title(e), 'seconds': 0, 'scroll': 0}
            result.append(current)
        elif name == 'read' and current is not None:
            current['seconds'] = max(current['seconds'], number(data.get('seconds')))
            current['scroll'] = max(current['scroll'], number(data.get('scroll'), 100))
        elif name == 'landing' and current is not None and data.get('mode') == 'print':
            current['print'] = True
        elif name in ('open-resume', 'download-resume', 'email', 'outbound', 'click', 'print-mode'):
            result.append({'kind': name, 'data': data})
    return result


def attention(visit):
    return sum(x['seconds'] for x in steps(visit) if x['kind'] == 'page')


def story(visit, since, company_visits=1):
    company = company_name(visit.get('company'))
    started = stamp(visit['started_at']).astimezone(PACIFIC)
    heading = company or 'Someone visited'
    metadata = [started.strftime('%I:%M %p').lstrip('0').lower()]
    place = ', '.join(filter(None, (clean(visit.get('city')), clean(visit.get('region')),
                                  clean(visit.get('country')))))
    if place:
        metadata.append(place)
    device, os_name = clean(visit.get('device')), clean(visit.get('os'))
    if os_name == 'iOS' and device == 'mobile':
        device = 'an iPhone'
    elif device:
        device = 'a ' + device + (f' ({os_name})' if os_name else '')
    elif os_name:
        device = os_name
    if device:
        metadata.append('on ' + device)
    clauses = []
    previous = visit.get('previous_at')
    if previous:
        days = max(0, (started.date() - stamp(previous).astimezone(PACIFIC).date()).days)
        clauses.append('They were back again' + (f', after {days} day' + ('s' if days != 1 else '') if days else ' later the same day'))
    if company_visits > 1 and company:
        clauses.append(f'There were {company_visits} visits for {company} in this email')
    pages = 0
    for step in steps(visit):
        kind = step['kind']
        if kind == 'page':
            prefix = ('Someone opened your resume link for ' + company + ' and landed on ') if company and pages == 0 else ('They landed on ' if pages == 0 else 'They then went to ')
            clause = prefix + step['title']
            if step.get('print') and pages == 0:
                clause += ' in print mode'
            if step['seconds']:
                clause += (' and glanced for ' if step['seconds'] < 10 else ' and read for ') + duration(step['seconds'])
            if step['scroll'] >= 95:
                clause += ', reaching the end'
            clauses.append(clause)
            pages += 1
        else:
            data = step['data']
            fixed = {'open-resume': 'opened your resume', 'download-resume': 'downloaded your resume',
                     'email': 'opened the email link'}
            action = fixed.get(kind)
            if kind == 'click':
                label = clean(data.get('label'), 60)
                action = f'clicked “{label}”' if label else 'clicked a control'
            elif kind == 'outbound':
                destination = str(data.get('to') or '')
                if re.match(r'^(www\.)?linkedin\.com(?:/|$)', destination, re.I):
                    action = 'left through LinkedIn'
                else:
                    destination = clean(destination)
                    action = 'opened an outside link' + (f' to {destination}' if destination else '')
            elif kind == 'print-mode':
                action = 'switched to print mode' if data.get('on') == 'yes' else 'switched out of print mode'
            if action:
                clauses.append('They ' + action)
    if not clauses:
        clauses.append('Someone visited your portfolio; no page details were recorded')
    if number(visit.get('event_count')) > 200:
        clauses.append('Only the first 200 recorded steps are included')
    # Two to five sentences, with ordered clauses joined rather than facts discarded.
    groups = [clauses[i:i + max(1, math.ceil(len(clauses) / 4))]
              for i in range(0, len(clauses), max(1, math.ceil(len(clauses) / 4)))]
    sentences = []
    for group in groups:
        sentence = '; '.join(clause[:1].lower() + clause[1:] for clause in group)
        sentences.append(sentence[:1].upper() + sentence[1:])
    body = '. '.join(sentences) + '.'
    if len(groups) == 1:
        body += ' No further steps were recorded.'
    replay = None
    if visit.get('replay'):
        try:
            replay = f'https://visits.lan/websites/{WEBSITE}/replays/{UUID(str(visit["visit_id"]))}'
        except (ValueError, KeyError):
            pass
    return heading, ' · '.join(metadata), body, replay


def render(data, since, until, previous_send_failed=False):
    if not number(data.get('human_count', len(data.get('visits', []))), 10**9):
        return None
    visits = data.get('visits', [])[:200]
    applications = [v for v in visits if company_name(v.get('company'))]
    others = [v for v in visits if not company_name(v.get('company'))]
    if number(data.get('application_count', len(applications))) > len(applications):
        raise DigestError('application safety limit exceeded; window has not advanced')
    order = lambda v: (-attention(v), v['started_at'], v.get('visit_id', ''))
    applications.sort(key=order)
    others.sort(key=order)
    counts = Counter(company_name(v.get('company')) for v in applications)
    companies = list(dict.fromkeys(company_name(v.get('company')) for v in applications))
    human_count = number(data.get('human_count', len(visits)), 10**9)
    bots = number(data.get('bot_count'), 10**9)
    if companies:
        names = ', '.join(companies[:3])
        if len(companies) > 3:
            names += f' and {len(companies) - 3} more'
        elif len(companies) == 2:
            names = ' and '.join(companies)
        elif len(companies) == 3:
            names = ', '.join(companies[:2]) + ' and ' + companies[2]
        subject = names + ' looked at your portfolio today'
    else:
        subject = f'{human_count} ' + ('person visited today' if human_count == 1 else 'people visited today')
    blocks, texts, first = [], [], ''
    def paragraph(value, small=False):
        texts.append(value)
        blocks.append('<p style="margin:0 0 24px;' + ('font:13px/1.5 Arial,sans-serif;color:#555;' if small else '') + '">' + html.escape(value) + '</p>')
    # Calendar dates, rather than 24h arithmetic, avoid calling a DST day a delay.
    if previous_send_failed and (until.astimezone(PACIFIC).date() - since.astimezone(PACIFIC).date()).days > 1:
        paragraph('Covering ' + since.astimezone(PACIFIC).strftime('%B %d') + ' through ' + until.astimezone(PACIFIC).strftime('%B %d, %Y') + '.', True)
    for group, label in ((applications, None), (others[:12], 'Other visitors' if applications else None)):
        if group and label:
            paragraph(label, True)
        for v in group:
            heading, meta, body, replay = story(v, since, counts[company_name(v.get('company'))])
            if not first:
                first = body[:180]
            texts.append(heading + ' · ' + meta + '\n' + body + ('\nWatch the replay: ' + replay if replay else ''))
            blocks.append('<div style="margin:0 0 36px"><p style="margin:0 0 8px"><strong>' + html.escape(heading) + '</strong></p><p style="margin:0 0 12px;font:13px/1.5 Arial,sans-serif;color:#555">' + html.escape(meta) + '</p><p style="margin:0 0 12px">' + html.escape(body) + '</p>' + ('<a style="color:#222;text-decoration:underline" href="' + replay + '">Watch the replay</a>' if replay else '') + '</div>')
    remaining = max(0, human_count - len(applications) - min(len(others), 12))
    if remaining:
        paragraph(f'{remaining} other ' + ('person also visited.' if remaining == 1 else 'people also visited.'))
    if bots:
        paragraph(f'{bots} ' + ('link scanner or bot also opened the site.' if bots == 1 else 'link scanners and bots also opened the site.'), True)
    if any(v.get('replay') for v in applications + others[:12]):
        paragraph('Replay links work only on your own network.', True)
    document = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head><body style="margin:0;background:#fff;color:#171717"><div style="display:none;max-height:0;overflow:hidden">' + html.escape(first or subject) + '</div><div style="box-sizing:border-box;max-width:560px;margin:0 auto;padding:32px 20px;font:17px/1.55 Georgia,\'Times New Roman\',serif">' + ''.join(blocks) + '</div></body></html>'
    return {'subject': subject, 'html': document, 'text': '\n\n'.join(texts)}


def settings(path):
    result = {}
    try:
        for line in path.read_text().splitlines():
            if '=' in line and not line.lstrip().startswith('#'):
                key, value = line.split('=', 1)
                result[key.strip()] = value.strip()
    except OSError:
        raise DigestError('cannot read settings') from None
    return result


def query(since, until, delivered=(), window_since=None):
    values = settings(SECRETS / 'visits.env')
    try:
        url = parse.urlsplit(values['DATABASE_URL'])
        if url.scheme not in ('postgres', 'postgresql') or not url.hostname or not url.username:
            raise ValueError()
        env = dict(os.environ, PGHOST=url.hostname, PGPORT=str(url.port or 5432),
                   PGUSER=parse.unquote(url.username), PGPASSWORD=parse.unquote(url.password or ''),
                   PGDATABASE=parse.unquote(url.path.lstrip('/')))
        # No connection string or credentials in argv or output.
        ids = [str(UUID(str(value))) for value in delivered]
        sql = "\\set delivered '" + json.dumps(ids) + "'\n" + Path(__file__).with_suffix('.sql').read_text()
        result = subprocess.run(['psql', '-X', '-qAt', '-v', 'ON_ERROR_STOP=1',
                                 '-v', 'since=' + since.isoformat(), '-v', 'until=' + until.isoformat(),
                                 '-v', 'window_since=' + (window_since or since).isoformat(),
                                 '-f', '-'], input=sql,
                                env=env, capture_output=True, text=True, timeout=120, check=True)
        return json.loads(result.stdout)
    except (KeyError, ValueError, OSError, subprocess.SubprocessError):
        raise DigestError('database read failed') from None


def atomic(path, value):
    temporary = path.with_name(path.name + '.new')
    fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    os.fchmod(fd, 0o600)
    with os.fdopen(fd, 'w') as output:
        json.dump(value, output)
        output.flush()
        os.fsync(output.fileno())
    os.replace(temporary, path)
    directory = os.open(path.parent, os.O_RDONLY)
    try:
        os.fsync(directory)
    finally:
        os.close(directory)


def load(path):
    try:
        return json.loads(path.read_text())
    except FileNotFoundError:
        return None


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        # A mail-service redirect must never forward visitor data or credentials.
        return None


def send(letter, until, values):
    if any(not values.get(key) for key in ('RESEND_API_KEY', 'DIGEST_FROM', 'DIGEST_TO')):
        raise DigestError('mail settings are incomplete')
    if any('\r' in values[key] or '\n' in values[key] for key in values):
        raise DigestError('invalid mail settings')
    payload = dict(letter, **{'from': values['DIGEST_FROM'], 'to': [values['DIGEST_TO']]})
    key = 'portfolio-visits-' + until.astimezone(UTC).strftime('%Y%m%dT%H%M%SZ')
    req = request.Request('https://api.resend.com/emails', data=json.dumps(payload).encode(),
                          headers={'Authorization': 'Bearer ' + values['RESEND_API_KEY'],
                                   'Content-Type': 'application/json', 'Idempotency-Key': key}, method='POST')
    try:
        opener = request.build_opener(request.ProxyHandler({}), NoRedirect())
        with opener.open(req, timeout=20) as response:
            if not 200 <= response.status < 300:
                raise DigestError('mail delivery failed; retry later')
    except Exception:
        raise DigestError('mail delivery failed; retry later') from None


def run(now, state_path=STATE):
    state_path.parent.mkdir(parents=True, exist_ok=True)
    with state_path.with_suffix('.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        state = load(state_path)
        pending_path = state_path.with_suffix('.pending.json')
        pending = load(pending_path)
        # Recover a crash after committing success but before removing the outbox.
        if pending and state and stamp(state['until']) >= stamp(pending['until']):
            pending_path.unlink()
            pending = None
        if pending is None:
            if not is_due(now, state):
                return
            since, until = window(now, state)
            if since >= until:
                return
            origin = stamp(state.get('origin', state['until'])) if state else since
            delivered = state.get('delivered', []) if state else []
            facts = query(origin, until, delivered, since)
            letter = render(facts, since, until, bool(state and state.get('previous_send_failed')))
            next_ids = sorted(set(delivered) | {str(UUID(str(value))) for value in facts.get('processed_ids', [])})
            if letter is None:
                atomic(state_path, {'until': until.isoformat(), 'origin': origin.isoformat(),
                                    'delivered': next_ids})
                return
            pending = {'since': since.isoformat(), 'until': until.isoformat(),
                       'prepared_at': now.isoformat(), 'letter': letter,
                       'origin': origin.isoformat(), 'delivered': next_ids}
            atomic(pending_path, pending)
        # Resend retains idempotency keys for 24h. Ambiguous old requests require
        # reconciliation instead of risking a second delivery with an expired key.
        if now - stamp(pending['prepared_at']) >= timedelta(hours=24):
            raise DigestError('pending delivery needs reconciliation; window has not advanced')
        try:
            send(pending['letter'], stamp(pending['until']), settings(SECRETS / 'visits-digest.env'))
        except DigestError:
            pending['send_failed'] = True
            atomic(pending_path, pending)
            raise
        atomic(state_path, {'until': pending['until'], 'origin': pending.get('origin', pending['since']),
                            'delivered': pending.get('delivered', []),
                            'previous_send_failed': pending.get('send_failed', False)})
        pending_path.unlink()


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--due', action='store_true')
    parser.add_argument('--preview', type=Path)
    parser.add_argument('--since')
    parser.add_argument('--until')
    args = parser.parse_args(argv)
    if (args.since or args.until) and not args.preview:
        parser.error('--since and --until require --preview')
    if args.due and args.preview:
        parser.error('--due and --preview are exclusive')
    now = clock_now()
    try:
        if args.due:
            return 0 if is_due(now, load(STATE)) or STATE.with_suffix('.pending.json').exists() else 1
        if args.preview:
            end = stamp(args.until) if args.until else latest_cutoff(now)
            start = stamp(args.since) if args.since else end - timedelta(hours=24)
            if start >= end:
                raise DigestError('preview start must precede end')
            letter = render(query(start, end), start, end)
            if letter is None:
                print('No email would be sent: this window has no human visits.')
            else:
                args.preview.write_text(letter['html'])
                print(letter['text'])
        else:
            run(now)
        return 0
    except Exception as error:
        print('visits digest: ' + (str(error) if isinstance(error, DigestError) else 'operation failed'), file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
