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
import shutil
import tempfile
import sys
import unicodedata
from urllib import parse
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
    value = re.sub(r'\d[\d\s()+-]{5,}\d', 'number', value)
    value = ''.join(c if unicodedata.category(c)[0] in 'LMN' or c in " -'’,&+%!?·" else ' ' for c in value)
    return re.sub(r'\s+', ' ', value).strip()[:limit].strip()


def raw_referral(value):
    return bool(re.fullmatch(r"(alexya\.ng|alex\.garden)/(portfolio|Portfolio)/[A-Za-z0-9]{1,2}", str(value or "")))


def company_name(value):
    if raw_referral(value):
        return ""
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


# Country names from the public-domain IANA tzdb ISO 3166 table, bundled for offline use.
COUNTRIES = dict(line.split("|", 1) for line in """
AD|Andorra
AE|United Arab Emirates
AF|Afghanistan
AG|Antigua & Barbuda
AI|Anguilla
AL|Albania
AM|Armenia
AO|Angola
AQ|Antarctica
AR|Argentina
AS|Samoa (American)
AT|Austria
AU|Australia
AW|Aruba
AX|Åland Islands
AZ|Azerbaijan
BA|Bosnia & Herzegovina
BB|Barbados
BD|Bangladesh
BE|Belgium
BF|Burkina Faso
BG|Bulgaria
BH|Bahrain
BI|Burundi
BJ|Benin
BL|St Barthelemy
BM|Bermuda
BN|Brunei
BO|Bolivia
BQ|Caribbean NL
BR|Brazil
BS|Bahamas
BT|Bhutan
BV|Bouvet Island
BW|Botswana
BY|Belarus
BZ|Belize
CA|Canada
CC|Cocos (Keeling) Islands
CD|Congo (Dem. Rep.)
CF|Central African Rep.
CG|Congo (Rep.)
CH|Switzerland
CI|Côte d’Ivoire
CK|Cook Islands
CL|Chile
CM|Cameroon
CN|China
CO|Colombia
CR|Costa Rica
CU|Cuba
CV|Cape Verde
CW|Curaçao
CX|Christmas Island
CY|Cyprus
CZ|Czech Republic
DE|Germany
DJ|Djibouti
DK|Denmark
DM|Dominica
DO|Dominican Republic
DZ|Algeria
EC|Ecuador
EE|Estonia
EG|Egypt
EH|Western Sahara
ER|Eritrea
ES|Spain
ET|Ethiopia
FI|Finland
FJ|Fiji
FK|Falkland Islands
FM|Micronesia
FO|Faroe Islands
FR|France
GA|Gabon
GB|United Kingdom
GD|Grenada
GE|Georgia
GF|French Guiana
GG|Guernsey
GH|Ghana
GI|Gibraltar
GL|Greenland
GM|Gambia
GN|Guinea
GP|Guadeloupe
GQ|Equatorial Guinea
GR|Greece
GS|South Georgia & the South Sandwich Islands
GT|Guatemala
GU|Guam
GW|Guinea-Bissau
GY|Guyana
HK|Hong Kong
HM|Heard Island & McDonald Islands
HN|Honduras
HR|Croatia
HT|Haiti
HU|Hungary
ID|Indonesia
IE|Ireland
IL|Israel
IM|Isle of Man
IN|India
IO|British Indian Ocean Territory
IQ|Iraq
IR|Iran
IS|Iceland
IT|Italy
JE|Jersey
JM|Jamaica
JO|Jordan
JP|Japan
KE|Kenya
KG|Kyrgyzstan
KH|Cambodia
KI|Kiribati
KM|Comoros
KN|St Kitts & Nevis
KP|North Korea
KR|South Korea
KW|Kuwait
KY|Cayman Islands
KZ|Kazakhstan
LA|Laos
LB|Lebanon
LC|St Lucia
LI|Liechtenstein
LK|Sri Lanka
LR|Liberia
LS|Lesotho
LT|Lithuania
LU|Luxembourg
LV|Latvia
LY|Libya
MA|Morocco
MC|Monaco
MD|Moldova
ME|Montenegro
MF|St Martin (French)
MG|Madagascar
MH|Marshall Islands
MK|North Macedonia
ML|Mali
MM|Myanmar (Burma)
MN|Mongolia
MO|Macau
MP|Northern Mariana Islands
MQ|Martinique
MR|Mauritania
MS|Montserrat
MT|Malta
MU|Mauritius
MV|Maldives
MW|Malawi
MX|Mexico
MY|Malaysia
MZ|Mozambique
NA|Namibia
NC|New Caledonia
NE|Niger
NF|Norfolk Island
NG|Nigeria
NI|Nicaragua
NL|Netherlands
NO|Norway
NP|Nepal
NR|Nauru
NU|Niue
NZ|New Zealand
OM|Oman
PA|Panama
PE|Peru
PF|French Polynesia
PG|Papua New Guinea
PH|Philippines
PK|Pakistan
PL|Poland
PM|St Pierre & Miquelon
PN|Pitcairn
PR|Puerto Rico
PS|Palestine
PT|Portugal
PW|Palau
PY|Paraguay
QA|Qatar
RE|Réunion
RO|Romania
RS|Serbia
RU|Russia
RW|Rwanda
SA|Saudi Arabia
SB|Solomon Islands
SC|Seychelles
SD|Sudan
SE|Sweden
SG|Singapore
SH|St Helena
SI|Slovenia
SJ|Svalbard & Jan Mayen
SK|Slovakia
SL|Sierra Leone
SM|San Marino
SN|Senegal
SO|Somalia
SR|Suriname
SS|South Sudan
ST|Sao Tome & Principe
SV|El Salvador
SX|St Maarten (Dutch)
SY|Syria
SZ|Eswatini (Swaziland)
TC|Turks & Caicos Is
TD|Chad
TF|French S. Terr.
TG|Togo
TH|Thailand
TJ|Tajikistan
TK|Tokelau
TL|East Timor
TM|Turkmenistan
TN|Tunisia
TO|Tonga
TR|Turkey
TT|Trinidad & Tobago
TV|Tuvalu
TW|Taiwan
TZ|Tanzania
UA|Ukraine
UG|Uganda
UM|US minor outlying islands
US|United States
UY|Uruguay
UZ|Uzbekistan
VA|Vatican City
VC|St Vincent
VE|Venezuela
VG|Virgin Islands (UK)
VI|Virgin Islands (US)
VN|Vietnam
VU|Vanuatu
WF|Wallis & Futuna
WS|Samoa (western)
YE|Yemen
YT|Mayotte
ZA|South Africa
ZM|Zambia
ZW|Zimbabwe
""".strip().splitlines())

US_STATES = dict(line.split("|", 1) for line in """
AL|Alabama
AK|Alaska
AZ|Arizona
AR|Arkansas
CA|California
CO|Colorado
CT|Connecticut
DE|Delaware
FL|Florida
GA|Georgia
HI|Hawaii
ID|Idaho
IL|Illinois
IN|Indiana
IA|Iowa
KS|Kansas
KY|Kentucky
LA|Louisiana
ME|Maine
MD|Maryland
MA|Massachusetts
MI|Michigan
MN|Minnesota
MS|Mississippi
MO|Missouri
MT|Montana
NE|Nebraska
NV|Nevada
NH|New Hampshire
NJ|New Jersey
NM|New Mexico
NY|New York
NC|North Carolina
ND|North Dakota
OH|Ohio
OK|Oklahoma
OR|Oregon
PA|Pennsylvania
RI|Rhode Island
SC|South Carolina
SD|South Dakota
TN|Tennessee
TX|Texas
UT|Utah
VT|Vermont
VA|Virginia
WA|Washington
WV|West Virginia
WI|Wisconsin
WY|Wyoming
DC|District of Columbia
AS|American Samoa
GU|Guam
MP|Northern Mariana Islands
PR|Puerto Rico
VI|US Virgin Islands
""".strip().splitlines())


def place_name(visit):
    code = clean(visit.get("country"))
    country = COUNTRIES.get(code.upper(), code)
    city = clean(visit.get("city"))
    if not city:
        return country
    if code.upper() == "US":
        region = clean(visit.get("region"))
        state = US_STATES.get(region.upper().removeprefix("US-"), region)
        return ", ".join(filter(None, (city, state or country)))
    return ", ".join(filter(None, (city, country)))


def title(event):
    raw_path = str(event.get('url_path') or '')
    path = raw_path.rstrip('/') or ('/' if raw_path else '')
    if path == '/portfolio':
        path = '/'
    name = TITLES.get(path, 'another page')
    if name == 'the home page':
        panel = parse.parse_qs(str(event.get('url_query') or '').lstrip('?')).get('p', [''])[0]
        if panel in ('resume', 'contact'):
            name = f'the {panel} panel'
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


def story_steps(visit):
    """Remove duplicated navigation, then fold only neighbouring identical actions."""
    recorded = steps(visit)
    result = []
    for index, step in enumerate(recorded):
        if step['kind'] == 'click' and index + 1 < len(recorded):
            following = recorded[index + 1]
            label = clean(step['data'].get('label'), 60).casefold()
            if (following['kind'] == 'page' and following['title'] in TITLES.values()
                    and label.startswith(following['title'].casefold())):
                recorded[index + 1] = dict(following, navigation=True)
                for preceding in reversed(result):
                    if preceding['kind'] == 'page':
                        preceding['navigation_departure'] = True
                        break
                continue
        if (result and step['kind'] != 'page' and step['kind'] == result[-1]['kind']
                and step['data'] == result[-1]['data']):
            result[-1]['count'] += 1
        else:
            result.append(dict(step, count=1))
    combined = []
    index = 0
    while index < len(result):
        step = result[index]
        if (step['kind'] == 'open-resume' and step['count'] == 1 and index + 1 < len(result)
                and result[index + 1]['kind'] == 'download-resume' and result[index + 1]['count'] == 1):
            combined.append({'kind': 'resume-pair', 'data': {}, 'count': 1})
            index += 2
        else:
            combined.append(step)
            index += 1
    return combined


def action_words(step):
    kind, data = step['kind'], step['data']
    action = {'open-resume': 'opened your resume', 'download-resume': 'downloaded your resume',
              'resume-pair': 'opened and downloaded your resume',
              'email': 'opened the email link'}.get(kind)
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
    if action and step['count'] > 1:
        action += f' {step["count"]} times'
    return action


def page_words(step, first=False):
    name, seconds = step['title'], step['seconds']
    mode = ' in print mode' if step.get('print') else ''
    if name in ('the resume panel', 'the contact panel'):
        phrase = 'opened ' + name + mode + (' for ' + duration(seconds) if seconds else '')
    elif name == 'the home page' and not step.get('navigation'):
        if seconds and seconds < 10 and not step.get('navigation_departure'):
            phrase = 'glanced at ' + name + mode + ' for ' + duration(seconds)
        else:
            phrase = ('landed on ' if first else 'returned to ') + name + mode
            if seconds:
                phrase += ' for ' + duration(seconds)
    else:
        phrase = 'opened ' + name + mode
        if seconds:
            phrase += (' and glanced at it for ' if seconds < 10 else ' and read it for ') + duration(seconds)
    if step['scroll'] >= 95:
        phrase += ', all the way to the end'
    return phrase


def join_story_phrases(phrases):
    sentence = phrases[0][0]
    for index, (phrase, page) in enumerate(phrases[1:], 1):
        if page:
            sentence += ', then ' + phrase
        elif index == len(phrases) - 1:
            sentence += (' and ' if len(phrases) == 2 else ', and ') + phrase
        else:
            sentence += ', ' + phrase
    return sentence


def reduced_visit(visit):
    result = dict(visit)
    result['city'] = None
    result['region'] = None
    country = str(visit.get('country') or '').upper()
    result['country'] = country if country in COUNTRIES else None
    for key, known in (('device', ('mobile','desktop','tablet')), ('os', ('iOS','Android','Windows','Linux','Mac OS','macOS'))):
        if result.get(key) not in known:
            result[key] = None
    result['events'] = [dict(e, data={} if e.get('event_name') in ('click','outbound') else e.get('data', {}))
                        for e in visit.get('events', [])]
    return result


def story(visit, since, company_visits=1, until=None, reduced=False):
    unregistered = visit.get("company") if raw_referral(visit.get("company")) else ""
    known_state = US_STATES.get(str(visit.get('region') or '').upper().removeprefix('US-')) if reduced and visit.get('country') == 'US' else None
    if reduced:
        visit = reduced_visit(visit)
    company = '' if unregistered else ('a company' if visit.get('company') else '') if reduced else company_name(visit.get('company'))
    started = stamp(visit['started_at']).astimezone(PACIFIC)
    place = place_name(visit)
    if known_state:
        place = known_state + ', ' + COUNTRIES['US']
    heading = company or ('Visitor from ' + place if place else 'Visitor')
    clock = started.strftime('%I:%M %p').lstrip('0').lower()
    if until is not None:
        age = (until.astimezone(PACIFIC).date() - started.date()).days
        if age == 1:
            clock = 'yesterday, ' + clock
        elif age > 1:
            clock = f'{started:%A}, {started:%B} {started.day}, ' + clock
    metadata = [clock]
    if company and place:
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
    previous = visit.get('previous_at')
    days = max(0, (started.date() - stamp(previous).astimezone(PACIFIC).date()).days) if previous else 0
    elapsed = f'{days} day' + ('s' if days != 1 else '')
    recorded = story_steps(visit)
    pages = sum(step['kind'] == 'page' for step in recorded)
    sentences, groups, phrases, group_pages, seen_pages = [], [], [], 0, 0
    if unregistered:
        sentences.append("Someone opened a resume link that isn't registered yet (" + unregistered + ").")
    if company and pages and (pages > 1 or previous):
        introduction = 'Someone opened your resume link for ' + company
        if previous:
            introduction += f' again, {elapsed} after the last visit' if days else ' again later the same day'
        sentences.append(introduction + '.')
    for step in recorded:
        if step['kind'] == 'page':
            if group_pages == 2:
                groups.append(phrases)
                phrases, group_pages = [], 0
            phrases.append((page_words(step, first=seen_pages == 0), True))
            group_pages += 1
            seen_pages += 1
        else:
            action = action_words(step)
            if action:
                phrases.append((action, False))
    events = visit.get('events', [])[:200]
    if (pages == 1 and recorded and recorded[-1]['kind'] == 'page' and events
            and events[-1].get('event_name') in (None, 'read', 'landing')
            and number(visit.get('event_count', len(events))) <= 200):
        phrases.append(('left', False))
    if phrases:
        groups.append(phrases)
    for index, group in enumerate(groups):
        if index:
            prefix = 'Next they '
        elif sentences:
            prefix = 'They '
        elif company and pages:
            prefix = f'Someone opened your resume link for {company}, '
        elif previous:
            prefix = f'Someone came back {elapsed} after their last visit and ' if days else 'Someone came back later the same day and '
        else:
            prefix = 'Someone '
        sentences.append(prefix + join_story_phrases(group) + '.')
    if not sentences:
        sentences.append('Someone visited your portfolio, but no page details were recorded.')
    if company and company_visits > 1:
        sentences.append(f'This was the first of {company_visits} visits for {company} today.')
    if number(visit.get('event_count')) > 200:
        sentences.append('Only the first 200 recorded steps are included.')
    body = ' '.join(sentences)
    replay = None
    if visit.get('replay'):
        try:
            replay = f'https://visits.lan/websites/{WEBSITE}/replays/{UUID(str(visit["visit_id"]))}'
        except (ValueError, KeyError):
            pass
    return heading, ' · '.join(metadata), body, replay


def _render(data, since, until, previous_send_failed=False, app_limit=40, other_limit=12, reduced=False):
    if not number(data.get('human_count', len(data.get('visits', []))), 10**9):
        return None
    visits = data.get('visits', [])
    applications = [v for v in visits if company_name(v.get('company'))]
    others = [v for v in visits if not company_name(v.get('company'))]
    order = lambda v: (-attention(v), v['started_at'], v.get('visit_id', ''))
    applications.sort(key=order)
    others.sort(key=order)
    all_counts = data.get('company_counts', Counter(v.get('company') for v in visits if v.get('company')))
    unregistered_count = sum(number(count, 10**9) for name, count in all_counts.items() if raw_referral(name))
    raw_counts = {name: count for name, count in all_counts.items() if not raw_referral(name)}
    counts = Counter()
    for name, count in raw_counts.items():
        if company_name(name):
            counts[company_name(name)] += number(count, 10**9)
    application_count = max(0, number(data['application_count'], 10**9) - unregistered_count) if 'application_count' in data else len(applications)
    companies = list(dict.fromkeys([company_name(v.get('company')) for v in applications] + list(counts)))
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
        subject = f'{human_count} ' + ('visit today' if human_count == 1 else 'visits today')
    if reduced:
        subject = f'{human_count} ' + ('visit today' if human_count == 1 else 'visits today')
    subject = clean(subject, 200) or 'Portfolio visits'
    blocks, texts, first = [], [], ''
    def paragraph(value, small=False):
        texts.append(value)
        blocks.append('<p style="margin:0 0 24px;' + ('font:13px/1.5 Arial,sans-serif;color:#555;' if small else '') + '">' + html.escape(value) + '</p>')
    # Calendar dates, rather than 24h arithmetic, avoid calling a DST day a delay.
    if previous_send_failed and (until.astimezone(PACIFIC).date() - since.astimezone(PACIFIC).date()).days > 1:
        paragraph('Covering ' + since.astimezone(PACIFIC).strftime('%B %d') + ' through ' + until.astimezone(PACIFIC).strftime('%B %d, %Y') + '.', True)
    told_companies = set()
    for group, label in ((applications[:app_limit], None), (others[:other_limit], 'Other visitors' if applications else None)):
        if group and label:
            paragraph(label, True)
        for v in group:
            company = company_name(v.get('company'))
            company_visits = counts[company] if company not in told_companies else 1
            heading, meta, body, replay = story(v, since, company_visits, until, reduced)
            told_companies.add(company)
            if not first:
                first = body[:180]
            texts.append(heading + ' · ' + meta + '\n' + body + ('\nWatch the replay: ' + replay if replay else ''))
            blocks.append('<div style="margin:0 0 36px"><p style="margin:0 0 8px"><strong>' + html.escape(heading) + '</strong></p><p style="margin:0 0 12px;font:13px/1.5 Arial,sans-serif;color:#555">' + html.escape(meta) + '</p><p style="margin:0 0 12px">' + html.escape(body) + '</p>' + ('<a style="color:#222;text-decoration:underline" href="' + replay + '">Watch the replay</a>' if replay else '') + '</div>')
    shown_apps = applications[:app_limit]
    remaining_apps = max(0, application_count - len(shown_apps))
    if remaining_apps:
        shown_counts = Counter(v.get('company') for v in shown_apps)
        remaining_companies = sum(number(count, 10**9) > shown_counts[name] for name, count in raw_counts.items())
        if remaining_companies:
            paragraph(f'{remaining_apps} more visits for {remaining_companies} ' + ('company is' if remaining_companies == 1 else 'companies are') + ' on the dashboard.')
        else:
            paragraph(f'{remaining_apps} more application visits are on the dashboard.')
    remaining = max(0, human_count - application_count - min(len(others), other_limit))
    if remaining:
        paragraph(f'{remaining} other ' + ('person also visited.' if remaining == 1 else 'people also visited.'))
    if bots:
        paragraph(f'{bots} ' + ('link scanner or bot also opened the site.' if bots == 1 else 'link scanners and bots also opened the site.'), True)
    if any(v.get('replay') for v in applications[:app_limit] + others[:other_limit]):
        paragraph('Replay links work only on your own network.', True)
    document = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"></head><body style="margin:0;background:#fff;color:#171717"><div style="display:none;max-height:0;overflow:hidden">' + html.escape(first or subject) + '</div><div style="box-sizing:border-box;max-width:560px;margin:0 auto;padding:32px 20px;font:17px/1.55 Georgia,\'Times New Roman\',serif">' + ''.join(blocks) + '</div></body></html>'
    return {'subject': subject, 'html': document, 'text': '\n\n'.join(texts)}


BODY_LIMIT = 200 * 1024
HUB_TIMEOUT = 180


def render(data, since, until, previous_send_failed=False, reduced=False):
    app_limit, other_limit = 40, 12
    while True:
        letter = _render(data, since, until, previous_send_failed, app_limit, other_limit, reduced)
        if letter is None or sum(len(letter[key].encode('utf-8')) for key in ('text', 'html')) <= BODY_LIMIT:
            return letter
        if other_limit:
            other_limit = 0
        elif app_limit:
            app_limit //= 2
        else:
            raise DigestError('cannot prepare letter')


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


def find_ops():
    for path in ('/usr/local/bin/ops', '/home/ubuntu/.local/bin/ops'):
        if os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    return shutil.which('ops')


def hub_key(until):
    return 'portfolio-visits-' + until.astimezone(UTC).date().isoformat()


def key_valid(until, now):
    return abs((until.astimezone(UTC).date() - now.astimezone(UTC).date()).days) <= 1


def hub_command(executable, letter, until, text_path, html_path):
    return [executable, 'personal', 'self-email', 'portfolio-visits', '--key', hub_key(until),
            '--subject', letter['subject'], '--text-file', str(text_path),
            '--html-file', str(html_path), '--json']


def parse_hub_status(output):
    try:
        reply = json.loads(output)
        status = reply.get('status') if isinstance(reply, dict) else None
    except (ValueError, UnicodeError, TypeError):
        return 'unclear'
    if not isinstance(status, str):
        return 'unclear'
    return {'sent': 'sent', 'already_sent': 'sent', 'not_sent': 'unsent',
            'unclear': 'unclear', 'unavailable': 'unclear', 'refused': 'refused',
            'expired_not_sent': 'expired_not_sent',
            'key_out_of_window': 'key_out_of_window'}.get(status, 'unclear')


def send(letter, until):
    executable = find_ops()
    if not executable:
        return 'unsent'
    if sum(len(letter[key].encode('utf-8')) for key in ('text', 'html')) > 256 * 1024:
        return 'refused'
    started = False
    try:
        with tempfile.TemporaryDirectory(prefix='portfolio-digest-') as folder:
            directory = Path(folder)
            os.chmod(directory, 0o700)
            paths = []
            for key in ('text', 'html'):
                path = directory / ('letter.' + key)
                fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
                os.fchmod(fd, 0o600)
                with os.fdopen(fd, 'wb') as output:
                    output.write(letter[key].encode('utf-8'))
                paths.append(path)
            try:
                result = subprocess.run(hub_command(executable, letter, until, *paths),
                                        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                                        timeout=HUB_TIMEOUT, check=False)
                started = True
            except subprocess.TimeoutExpired:
                started = True
                return 'unclear'
            except OSError:
                return 'unsent'
            return parse_hub_status(result.stdout)
    except OSError:
        return 'unclear' if started else 'unsent'


def run(now, state_path=STATE):
    state_path.parent.mkdir(parents=True, exist_ok=True)
    with state_path.with_suffix('.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        # One settlement and one rebuilt submission per invocation, never a loop
        # on a hub that keeps refusing a fresh key. The next scheduled run retries.
        for _ in range(2):
            if not run_locked(now, state_path):
                return
        raise DigestError('hub requested another window; retry later')


def run_locked(now, state_path):
    state = load(state_path)
    pending_path = state_path.with_suffix('.pending.json')
    pending = load(pending_path)
    if pending:
        pending.pop('origin', None)
    if pending and state and stamp(state['until']) >= stamp(pending['until']):
        pending_path.unlink()
        pending = None
    rebuild = False
    retry_reduced = False
    reduced = bool(pending and pending.get('reduced'))
    if pending:
        end = stamp(pending['until'])
        outcome = pending.get('outcome', 'unclear')
        retry_reduced = outcome == 'refused' and not reduced
        reduced = reduced or retry_reduced
        rebuild = retry_reduced or (outcome in ('expired_not_sent', 'key_out_of_window')
                   or (outcome == 'unsent' and not key_valid(end, now))
                   or (outcome == 'refused' and latest_cutoff(now) > end))
        if outcome == 'refused' and not rebuild:
            raise DigestError('hub refused delivery; waiting for next window')
    if pending is None or rebuild:
        if pending is None and not is_due(now, state):
            return
        since, until = window(now, state)
        if pending:
            since = stamp(pending['since'])
            if retry_reduced:
                until = stamp(pending['until'])
        if since >= until:
            return
        delivered = state.get('delivered', []) if state else []
        facts = query(since, until, delivered)
        failed = rebuild or bool(state and state.get('previous_send_failed'))
        letter = render(facts, since, until, failed, reduced=reduced)
        next_ids = sorted(set(facts.get('retained_ids', [])) | {str(UUID(str(value))) for value in facts.get('processed_ids', [])})
        if letter is None:
            atomic(state_path, {'until': until.isoformat(), 'delivered': next_ids})
            if pending_path.exists():
                pending_path.unlink()
            return
        pending = {'since': since.isoformat(), 'until': until.isoformat(), 'letter': letter,
                   'reduced': reduced, 'delivered': next_ids,
                   'outcome': 'unclear', 'send_failed': failed}
        atomic(pending_path, pending)
    # Persist ambiguity before starting: a crash can never authorize a new key.
    pending['outcome'] = 'unclear'
    atomic(pending_path, pending)
    outcome = send(pending['letter'], stamp(pending['until']))
    if outcome != 'sent':
        pending['outcome'] = outcome
        pending['send_failed'] = True
        atomic(pending_path, pending)
        if outcome in ('expired_not_sent', 'key_out_of_window'):
            return True
        messages = {'unsent': 'hub did not send; retry later',
                    'unclear': 'hub delivery unclear; retry with the same key',
                    'refused': 'hub refused delivery; waiting for next window'}
        raise DigestError(messages[outcome])
    atomic(state_path, {'until': pending['until'],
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
                fd = os.open(args.preview, os.O_WRONLY | os.O_CREAT, 0o600)
                with os.fdopen(fd, 'w') as output:
                    os.fchmod(output.fileno(), 0o600)
                    output.truncate(0)
                    output.write(letter['html'])
                print(letter['text'])
        else:
            run(now)
        return 0
    except Exception as error:
        print('visits digest: ' + (str(error) if isinstance(error, DigestError) else 'operation failed'), file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
