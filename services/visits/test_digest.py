"""Invented visits only; no live database or mail service is contacted."""
from contextlib import redirect_stderr
from datetime import datetime, timedelta
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import digest as d

SINCE = d.stamp('2026-12-26T05:00:00Z')
UNTIL = d.stamp('2026-12-27T05:00:00Z')



def event(name=None, path='/', **data):
    return {'event_name': name, 'url_path': path, 'data': data}


def visit(company=None, seconds=180, ident=1):
    return {'company': company, 'started_at': '2026-12-26T22:14:00Z',
            'visit_id': f'00000000-0000-0000-0000-{ident:012d}',
            'city': 'Example City', 'country': 'US', 'device': 'mobile', 'os': 'iOS',
            'replay': True, 'events': [event(), event('read', seconds=40),
                event(path='/case/cache'), event('read', seconds=seconds, scroll=100),
                event('download-resume'), event('outbound', to='linkedin.com/in/example')]}


def data(visits=(), bots=0, **kw):
    return dict({'visits': list(visits), 'human_count': len(visits), 'bot_count': bots,
                 'application_count': sum(bool(v.get('company')) for v in visits)}, **kw)


def acme_visit():
    v = visit('acme-robotics')
    v.update(city='San Francisco', region='US-CA', country='US',
             previous_at='2026-12-23T22:14:00Z')
    panel = event()
    panel['url_query'] = 'p=resume'
    v['events'] = [event(), event('landing', mode='print'), event('read', seconds=24),
                   event('click', label='Automating Email Production'), event(path='/case/emails'),
                   event('read', seconds=150, scroll=100), panel, event('read', seconds=48),
                   event('open-resume'), event('download-resume'),
                   event('outbound', to='linkedin.com/in/example')]
    return v


class Stories(unittest.TestCase):
    def test_live_portfolio_card_click_before_departing_read(self):
        expected = ('Someone opened your resume link for Live Check. '
                    'They landed on the home page for 7 seconds, then opened '
                    'Automating Email Production and read it for 20 seconds.')
        for query in ('ref=live-check', '?ref=live-check'):
            v = visit('live-check')
            landing = event(path='/portfolio')
            landing['url_query'] = query
            v['events'] = [landing, event('landing', mode='plain'),
                           event('click', label='Automating Email ProductionCut email production time by 75%'),
                           event('read', path='/portfolio', seconds=7, scroll=72),
                           event(path='/case/emails'), event('read', path='/case/emails', seconds=20, scroll=55)]
            with self.subTest(query=query):
                self.assertEqual(d.story(v, SINCE)[2], expected)
                self.assertEqual(d.attention(v), 27)
                letter = d.render(data([v]), SINCE, UNTIL)
                self.assertIn(expected, letter['text'])
                self.assertNotIn('clicked', letter['text'])

    def test_home_alias_trailing_slashes_and_panel_queries(self):
        for path in ('/', '/portfolio', '/portfolio/'):
            for prefix in ('', '?'):
                with self.subTest(path=path, prefix=prefix):
                    self.assertEqual(d.title({'url_path': path, 'url_query': prefix + 'ref=live-check'}), 'the home page')
                    for panel in ('resume', 'contact'):
                        page = {'url_path': path, 'url_query': prefix + 'ref=live-check&p=' + panel}
                        self.assertEqual(d.title(page), f'the {panel} panel')
                        v = visit()
                        v['events'] = [dict(page, event_name=None), event('read', seconds=48)]
                        self.assertIn(f'opened the {panel} panel for 48 seconds', d.story(v, SINCE)[2])
        self.assertEqual(d.title({'url_path': '/case/emails/'}), 'Automating Email Production')
        self.assertEqual(d.title({'url_path': '/portfolio-other/'}), 'another page')

    def test_card_label_title_prefix_is_case_insensitive(self):
        v = visit()
        v['events'] = [event(path='/portfolio/'),
                       event('click', label='aUtOmAtInG eMaIl PrOdUcTiOnCut email production time by 75%'),
                       event('read', seconds=7), event(path='/case/emails/'), event('read', seconds=20)]
        body = d.story(v, SINCE)[2]
        self.assertEqual(body.count('Automating Email Production'), 1)
        self.assertNotIn('clicked', body)

    def test_acme_example_word_for_word(self):
        self.assertEqual(d.story(acme_visit(), SINCE)[2],
            'Someone opened your resume link for Acme Robotics again, 3 days after the last visit. '
            'They landed on the home page in print mode for 24 seconds, then opened Automating Email '
            'Production and read it for 2 minutes 30 seconds, all the way to the end. '
            'Next they opened the resume panel for 48 seconds, opened and downloaded your resume, '
            'and left through LinkedIn.')

    def test_rule_1_subject_once_and_sentences_every_two_pages(self):
        v = visit()
        v['events'] = [event(), event(path='/case/cache'), event(path='/case/emails'),
                       event(path='/case/iot'), event(path='/case/songs')]
        body = d.story(v, SINCE)[2]
        self.assertNotIn(';', body)
        self.assertEqual(body.count('.'), 3)
        self.assertTrue(body.startswith('Someone landed on the home page, then opened'))
        self.assertEqual(body.count('Next they '), 2)
        self.assertNotIn('then they', body)

    def test_rule_2_navigation_click_told_once_case_insensitively(self):
        v = visit()
        v['events'] = [event(), event('click', label='dynamic data IN STATIC sites'),
                       event(path='/case/cache'), event('read', seconds=95)]
        body = d.story(v, SINCE)[2]
        self.assertEqual(body.count('Dynamic Data in Static Sites'), 1)
        self.assertNotIn('clicked', body)
        v['events'][-1]['data']['seconds'] = 6
        self.assertIn('opened Dynamic Data in Static Sites and glanced at it for 6 seconds', d.story(v, SINCE)[2])
        # A click followed by a different page, or with an unknown title, stays.
        v['events'][1]['data']['label'] = 'Another control'
        self.assertIn('clicked “Another control”', d.story(v, SINCE)[2])
        v['events'] = [event('click', label='another page'), event(path='/unknown')]
        self.assertIn('clicked “another page”', d.story(v, SINCE)[2])

    def test_rule_3_panel_wording_and_reading_time(self):
        for panel in ('resume', 'contact'):
            v = visit()
            page = event()
            page['url_query'] = 'p=' + panel
            v['events'] = [page, event('read', seconds=48)]
            body = d.story(v, SINCE)[2]
            self.assertIn(f'opened the {panel} panel for 48 seconds', body)
            self.assertNotIn('home page', body)
            v['events'][-1]['data']['seconds'] = 6
            self.assertIn(f'opened the {panel} panel for 6 seconds', d.story(v, SINCE)[2])

    def test_rule_4_adjacent_actions_and_repeat_counts(self):
        v = visit()
        v['events'] = [event(), event('open-resume'), event('download-resume'),
                       event('click', label='Details'), event('click', label='Details'),
                       event('click', label='Details')]
        body = d.story(v, SINCE)[2]
        self.assertIn('opened and downloaded your resume', body)
        self.assertIn('clicked “Details” 3 times', body)
        self.assertEqual(body.count('clicked'), 1)
        v['events'] = [event(), event('open-resume'), event('email'), event('download-resume'),
                       event('click', label='Details'), event('email'), event('click', label='Details')]
        body = d.story(v, SINCE)[2]
        self.assertNotIn('opened and downloaded', body)
        self.assertEqual(body.count('clicked “Details”'), 2)
        self.assertNotIn('2 times', body)

    def test_rule_5_return_visit_in_first_sentence(self):
        for company in ('acme', None):
            for prior, phrase in [('2026-12-23T22:14:00Z', '3 days after'),
                                  ('2026-12-26T20:00:00Z', 'later the same day')]:
                v = visit(company)
                v['previous_at'] = prior
                first = d.story(v, SINCE)[2].split('.')[0]
                self.assertIn(phrase, first)
                self.assertIn('again' if company else 'Someone came back', first)
                if not company:
                    self.assertIn('and landed on the home page', first)

    def test_rule_6_company_visit_count_once_in_first_story(self):
        visits = [visit('acme', seconds, ident) for ident, seconds in ((1, 300), (2, 200), (3, 100))]
        letter = d.render(data(visits), SINCE, UNTIL)
        note = 'This was the first of 3 visits for Acme today.'
        self.assertEqual(letter['text'].count(note), 1)
        stories = letter['text'].split('Watch the replay:')
        self.assertIn(note, stories[0])
        self.assertNotIn(note, stories[1])
        self.assertNotIn(note, stories[2])

    def test_rule_7_short_visit_and_leave_only_at_final_page(self):
        v = visit('globex')
        v['events'] = [event(), event('read', seconds=6)]
        self.assertEqual(d.story(v, SINCE)[2],
            'Someone opened your resume link for Globex, glanced at the home page for 6 seconds and left.')
        v['events'].append(event('click', label='Details'))
        body = d.story(v, SINCE)[2]
        self.assertNotIn('and left', body)
        self.assertNotIn('No further steps', body)
        v['event_count'] = 201
        v['events'] = [event(), event('read', seconds=6)]
        self.assertNotIn('and left', d.story(v, SINCE)[2])

    def test_rule_8_places_in_words_and_all_country_codes(self):
        self.assertEqual(len(d.COUNTRIES), 249)
        self.assertEqual(len(d.US_STATES), 56)
        for fields, expected in [({'city': 'San Francisco', 'region': 'US-CA', 'country': 'US'}, 'San Francisco, California'),
                                 ({'city': 'New York', 'region': 'NY', 'country': 'US'}, 'New York, New York'),
                                 ({'city': 'Berlin', 'region': 'DE-BE', 'country': 'DE'}, 'Berlin, Germany'),
                                 ({'region': 'US-CA', 'country': 'US'}, 'United States'),
                                 ({'country': 'DE'}, 'Germany'),
                                 ({'city': 'Example', 'country': 'ZZ'}, 'Example, ZZ')]:
            self.assertEqual(d.place_name(fields), expected)
        for code, name in d.COUNTRIES.items():
            self.assertEqual(d.place_name({'country': code}), name)
        for code, name in d.US_STATES.items():
            self.assertEqual(d.place_name({'city': 'Example', 'region': 'US-' + code, 'country': 'US'}), 'Example, ' + name)
        self.assertNotIn('evil.example', d.place_name({'country': 'evil.example'}))

    def test_rule_9_unattributed_heading_is_place_and_metadata_omits_it(self):
        v = visit()
        v.update(city='Berlin', region='DE-BE', country='DE')
        heading, meta, _, _ = d.story(v, SINCE)
        self.assertEqual(heading, 'Visitor from Berlin, Germany')
        self.assertNotIn('Berlin', meta)
        self.assertNotIn('Germany', meta)
        v.update(city=None, country=None)
        self.assertEqual(d.story(v, SINCE)[0], 'Visitor')

    def test_rule_10_subject_counts_visits(self):
        for count in (1, 3):
            self.assertEqual(d.render(data([visit() for _ in range(count)]), SINCE, UNTIL)['subject'],
                             f'{count} ' + ('visit today' if count == 1 else 'visits today'))

    def test_rule_11_facts_and_order_survive_wording(self):
        v = acme_visit()
        body = d.story(v, SINCE)[2]
        facts = ('3 days after', 'home page in print mode for 24 seconds',
                 'Automating Email Production and read it for 2 minutes 30 seconds',
                 'all the way to the end', 'resume panel for 48 seconds',
                 'opened and downloaded your resume', 'left through LinkedIn')
        self.assertEqual([body.index(fact) for fact in facts], sorted(body.index(fact) for fact in facts))
        v['events'] += [event('print-mode', on='no'), event('outbound', to='example.com/details')]
        body = d.story(v, SINCE)[2]
        self.assertIn('switched out of print mode', body)
        self.assertIn('opened an outside link to example · com details', body)

    def test_berlin_example_word_for_word(self):
        v = visit()
        v.update(city='Berlin', region='DE-BE', country='DE')
        v['events'] = [event(path='/case/cache'), event('read', seconds=95),
                       event('print-mode', on='yes'), event('email')]
        self.assertEqual(d.story(v, SINCE)[2],
            'Someone opened Dynamic Data in Static Sites and read it for 1 minute 35 seconds, '
            'switched to print mode, and opened the email link.')

    def test_company_story_and_replay(self):
        heading, meta, body, replay = d.story(visit('new-relic'), SINCE)
        self.assertEqual(heading, 'New Relic')
        self.assertIn('2:14 pm', meta)
        self.assertIn('an iPhone', meta)
        for fact in ('Dynamic Data in Static Sites', '3 minutes', '40 seconds',
                     'downloaded your resume', 'left through LinkedIn', 'all the way to the end'):
            self.assertIn(fact, body)
        self.assertEqual(replay, f'https://visits.lan/websites/{d.WEBSITE}/replays/00000000-0000-0000-0000-000000000001')
        self.assertLess(body.index('home page'), body.index('Dynamic Data'))
        self.assertEqual(d.story(visit('new-relic'), SINCE), d.story(visit('new-relic'), SINCE))

    def test_read_totals_per_view_not_added(self):
        v = visit()
        v['events'] = [event(), event('read', seconds=10), event('read', seconds=40),
                       event(path='/case/cache'), event('read', seconds=100),
                       event('read', seconds=180), event(path='/'), event('read', seconds=20)]
        self.assertEqual(d.attention(v), 240)
        self.assertIn('3 minutes', d.story(v, SINCE)[2])

    def test_glance_long_read_return_multiple_and_mode(self):
        v = visit('acme', 600)
        v['previous_at'] = '2026-12-24T22:00:00Z'
        v['events'] = [event(), event('landing', mode='print'), event('read', seconds=3),
                       event('print-mode', on='no'), event(path='/case/cache'),
                       event('read', seconds=600), event('open-resume'), event('email')]
        body = d.story(v, SINCE, 2)[2]
        for fact in ('2 days after the last visit', 'first of 2 visits for Acme', 'glanced at the home page in print mode for 3 seconds',
                     '10 minutes', 'in print mode', 'switched out of print mode',
                     'opened your resume', 'opened the email link'):
            self.assertIn(fact, body)

    def test_missing_facts_and_panels(self):
        v = {'started_at': UNTIL.isoformat(), 'events': []}
        heading, meta, body, replay = d.story(v, SINCE)
        self.assertEqual(heading, 'Visitor')
        self.assertNotIn('None', body + meta)
        self.assertIsNone(replay)
        self.assertEqual(d.title({'url_path': '/', 'url_query': 'p=resume'}), 'the resume panel')
        self.assertEqual(d.title({'url_path': '/unknown', 'page_title': 'malicious'}), 'another page')

    def test_hostile_text_and_id(self):
        v = visit('bad\r\n\u202e<script>https://evil.example</script>')
        v['visit_id'] = '" onclick="evil'
        v['city'] = '<img src=x> user@evil.example\x00'
        v['events'] += [event('click', label='https://evil.example ' * 50),
                        event('outbound', to='user@evil.example')]
        letter = d.render(data([v]), SINCE, UNTIL)
        self.assertNotIn('<script>', letter['html'])
        self.assertNotIn('<img', letter['html'])
        self.assertNotIn('href=', letter['html'])
        self.assertNotIn('evil.example', letter['text'])
        self.assertNotIn('@', letter['text'])
        self.assertNotIn('\n', letter['subject'])
        self.assertNotIn('\u202e', letter['text'])
        self.assertLessEqual(len(d.company_name(v['company'])), 40)
        self.assertLessEqual(len(d.clean('x' * 100, 60)), 60)
        self.assertEqual(d.clean('123-456-7890'), 'number')

    def test_ordering_caps_and_bot_counts(self):
        vs = [visit(None, i * 10, i + 1) for i in range(15)]
        vs += [visit('acme', 1, 20), visit('notion', 500, 21)]
        letter = d.render(data(vs, 4), SINCE, UNTIL)
        text = letter['text']
        self.assertLess(text.index('Notion'), text.index('Acme'))
        self.assertLess(text.index('Acme'), text.index('Other visitors'))
        self.assertEqual(text.count('Watch the replay:'), 14)
        self.assertIn('3 other people also visited.', text)
        self.assertIn('4 link scanners and bots', text)
        capped = data(vs, human_count=300)
        self.assertIn('286 other people', d.render(capped, SINCE, UNTIL)['text'])
        v = visit()
        v['events'] = [event()] * 300
        v['event_count'] = 300
        self.assertEqual(len(d.steps(v)), 200)
        self.assertIn('first 200', d.story(v, SINCE)[2])
        self.assertIn('200 more application visits',
                      d.render(data([visit('acme')], application_count=201), SINCE, UNTIL)['text'])

    def test_subjects_and_extended_window(self):
        self.assertEqual(d.render(data([visit()]), SINCE, UNTIL)['subject'], '1 visit today')
        self.assertEqual(d.render(data([visit(), visit()]), SINCE, UNTIL)['subject'], '2 visits today')
        self.assertEqual(d.render(data([visit('acme'), visit('notion')]), SINCE, UNTIL)['subject'], 'Acme and Notion looked at your portfolio today')
        subject = d.render(data([visit(x) for x in ('a', 'b', 'c', 'd', 'e')]), SINCE, UNTIL)['subject']
        self.assertEqual(subject, 'A, B, C and 2 more looked at your portfolio today')
        self.assertNotIn('Covering', d.render(data([visit()]), SINCE - timedelta(days=2), UNTIL)['text'])
        self.assertIn('Covering', d.render(data([visit()]), SINCE - timedelta(days=2), UNTIL, previous_send_failed=True)['text'])


class Delivery(unittest.TestCase):
    def test_dst_cutoffs(self):
        for before, after, hours in [('2026-03-08T05:00:00Z', '2026-03-09T04:00:00Z', 23),
                                     ('2026-11-01T04:00:00Z', '2026-11-02T05:00:00Z', 25)]:
            start, end = d.window(d.stamp(after), {'until': before})
            self.assertEqual((end - start).total_seconds(), hours * 3600)
            self.assertNotIn('Covering', d.render(data([visit()]), start, end, previous_send_failed=True)['text'])
        cutoff = d.latest_cutoff(d.stamp('2026-12-27T04:59:59Z'))
        self.assertEqual(cutoff, SINCE)
        self.assertEqual(d.latest_cutoff(UNTIL), UNTIL)

    def test_first_run_waits_for_nine(self):
        before = UNTIL - timedelta(minutes=1)
        self.assertFalse(d.is_due(before, None))
        self.assertTrue(d.is_due(UNTIL, None))
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            with patch.object(d, 'query') as query, patch.object(d, 'send', return_value='sent') as send:
                d.run(before, Path(folder) / 'state.json')
                query.assert_not_called()
                send.assert_not_called()

    def test_retry_state_and_frozen_payload(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            state = Path(folder) / 'state.json'
            with patch.object(d, 'query', return_value=data([visit('acme')])) as query, \
                 patch.object(d, 'settings', return_value={}), \
                 patch.object(d, 'send', return_value='unsent') as send:
                with self.assertRaises(d.DigestError):
                    d.run(UNTIL, state)
                self.assertFalse(state.exists())
                pending = d.load(state.with_suffix('.pending.json'))
                self.assertEqual(pending['until'], UNTIL.isoformat())
            with patch.object(d, 'query') as query, patch.object(d, 'settings', return_value={}), \
                 patch.object(d, 'send', return_value='sent') as send:
                d.run(UNTIL + timedelta(minutes=15), state)
                query.assert_not_called()
                self.assertEqual(send.call_args.args[0], pending['letter'])
                self.assertEqual(d.load(state)['until'], UNTIL.isoformat())
                self.assertTrue(d.load(state)['previous_send_failed'])
                self.assertFalse(state.with_suffix('.pending.json').exists())
                d.run(UNTIL + timedelta(minutes=30), state)
                self.assertEqual(send.call_count, 1)

    def test_quiet_and_bots_only_windows_advance_without_mail(self):
        for bots in (0, 4):
            with self.subTest(bots=bots), tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
                state = Path(folder) / 'state.json'
                bot_id = visit(ident=7)['visit_id']
                facts = data(bots=bots, processed_ids=[])
                with patch.object(d, 'query', return_value=facts) as query, \
                     patch.object(d, 'settings') as settings, patch.object(d, 'send', return_value='sent') as send:
                    d.run(UNTIL, state)
                    self.assertEqual(d.load(state)['until'], UNTIL.isoformat())
                    self.assertEqual(d.load(state)['delivered'], facts['processed_ids'])
                    self.assertFalse(state.with_suffix('.pending.json').exists())
                    d.run(UNTIL + timedelta(minutes=15), state)
                    self.assertEqual(query.call_count, 1)
                    settings.assert_not_called()
                    send.assert_not_called()
                self.assertIsNone(d.render(facts, SINCE, UNTIL))

    def test_failed_read_exits_nonzero_and_stays_due(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            state = Path(folder) / 'state.json'
            d.atomic(state, {'until': SINCE.isoformat()})
            original = state.read_bytes()
            run = d.run
            output = io.StringIO()
            with patch.object(d, 'run', side_effect=lambda now: run(now, state)), \
                 patch.object(d, 'clock_now', return_value=UNTIL), \
                 patch.object(d, 'query', side_effect=d.DigestError('database read failed')), \
                 patch.object(d, 'send', return_value='sent') as send, redirect_stderr(output):
                self.assertEqual(d.main([]), 1)
                send.assert_not_called()
            self.assertEqual(output.getvalue(), 'visits digest: database read failed\n')
            self.assertEqual(state.read_bytes(), original)
            self.assertTrue(d.is_due(UNTIL, d.load(state)))
            self.assertFalse(state.with_suffix('.pending.json').exists())

    def test_email_after_quiet_window_uses_new_boundary(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            state = Path(folder) / 'state.json'
            old_id = visit(ident=8)['visit_id']
            first_end = UNTIL - timedelta(days=2)
            d.atomic(state, {'until': first_end.isoformat()})
            v = visit('acme')
            v['started_at'] = (UNTIL + timedelta(hours=8)).isoformat()
            with patch.object(d, 'query', side_effect=[data(bots=4, processed_ids=[]), data([v])]) as query, \
                 patch.object(d, 'settings', return_value={}), patch.object(d, 'send', return_value='sent') as send:
                d.run(UNTIL, state)
                self.assertEqual(d.load(state)['until'], UNTIL.isoformat())
                d.run(UNTIL + timedelta(days=1), state)
                self.assertEqual(query.call_args.args,
                                 (UNTIL, UNTIL + timedelta(days=1), []))
                self.assertEqual(send.call_count, 1)
                letter = send.call_args.args[0]
                self.assertNotIn('Covering', letter['text'])
                self.assertNotIn('bots', letter['text'])
                self.assertNotIn('quiet', letter['text'])
                self.assertIn('Acme', letter['subject'])

    def test_empty_preview_prints_notice_without_html_or_state(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            path = Path(folder) / 'preview.html'
            for bots in (0, 4):
                output = io.StringIO()
                with self.subTest(bots=bots), patch.object(d, 'query', return_value=data(bots=bots)), \
                     patch.object(d, 'send', return_value='sent') as send, patch.object(d, 'atomic') as atomic, \
                     patch('sys.stdout', new=output):
                    self.assertEqual(d.main(['--preview', str(path), '--since', SINCE.isoformat(),
                                             '--until', UNTIL.isoformat()]), 0)
                    self.assertEqual(output.getvalue(), 'No email would be sent: this window has no human visits.\n')
                    self.assertFalse(path.exists())
                    send.assert_not_called()
                    atomic.assert_not_called()

    def test_old_ambiguous_pending_retries_without_clamp(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            state = Path(folder) / 'state.json'
            d.atomic(state.with_suffix('.pending.json'), {'prepared_at': SINCE.isoformat(),
                     'until': (SINCE - timedelta(days=2)).isoformat(), 'letter': {}})
            with patch.object(d, 'send', return_value='unclear') as send:
                with self.assertRaises(d.DigestError):
                    d.run(UNTIL, state)
                self.assertEqual(send.call_args.args[1], SINCE - timedelta(days=2))
        start, end = d.window(UNTIL, {'until': (SINCE - timedelta(days=10)).isoformat()})
        self.assertEqual(end - start, timedelta(days=11))

    def test_crash_after_state_commit(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            state = Path(folder) / 'state.json'
            d.atomic(state, {'until': UNTIL.isoformat()})
            d.atomic(state.with_suffix('.pending.json'), {'until': UNTIL.isoformat()})
            with patch.object(d, 'send', return_value='sent') as send:
                d.run(UNTIL, state)
                send.assert_not_called()
            self.assertFalse(state.with_suffix('.pending.json').exists())

    def test_due_needs_no_secrets_or_database(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            state = Path(folder) / 'state.json'
            with patch.object(d, 'STATE', state), patch.object(d, 'query') as query, patch.object(d, 'settings') as settings, patch.object(d, 'clock_now', return_value=UNTIL):
                self.assertEqual(d.main(['--due']), 0)
                d.atomic(state, {'until': UNTIL.isoformat()})
                self.assertEqual(d.main(['--due']), 1)
                query.assert_not_called()
                settings.assert_not_called()

    def test_ledger_and_late_run(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            state = Path(folder) / 'state.json'
            old_id = visit(ident=1)['visit_id']
            new_id = visit(ident=2)['visit_id']
            d.atomic(state, {'until': SINCE.isoformat(), 'origin': (SINCE-timedelta(days=2)).isoformat(),
                             'delivered': [old_id]})
            facts = data([visit('acme', ident=2)], processed_ids=[new_id], retained_ids=[old_id])
            with patch.object(d, 'query', return_value=facts) as query, \
                 patch.object(d, 'settings', return_value={}), patch.object(d, 'send', return_value='sent') as send:
                d.run(UNTIL + timedelta(hours=8), state)
                self.assertEqual(query.call_args.args,
                                 (SINCE, UNTIL, [old_id]))
                self.assertEqual(send.call_args.args[1], UNTIL)
                self.assertEqual(d.load(state)['delivered'], [old_id, new_id])

    def test_query_has_no_credentials_in_argv(self):
        from types import SimpleNamespace
        with patch.object(d, 'settings', return_value={
                'DATABASE_URL': 'postgresql://example:example-password@localhost:5432/example'}), \
             patch.object(d.subprocess, 'run', return_value=SimpleNamespace(stdout='{"visits":[]}')) as process:
            self.assertEqual(d.query(SINCE, UNTIL), {'visits': []})
            args, kwargs = process.call_args
            self.assertNotIn('example-password', str(args))
            self.assertEqual(kwargs['env']['PGPASSWORD'], 'example-password')
            self.assertIn('BEGIN READ ONLY', kwargs['input'])
            self.assertIn("\\set delivered '[]'", kwargs['input'])
            self.assertIn("LIMIT 200", kwargs['input'])

    def test_overlapping_run_does_not_send(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            state = Path(folder) / 'state.json'
            with state.with_suffix('.lock').open('a') as lock:
                d.fcntl.flock(lock, d.fcntl.LOCK_EX | d.fcntl.LOCK_NB)
                with patch.object(d, 'query') as query, patch.object(d, 'send', return_value='sent') as send:
                    d.run(UNTIL, state)
                    query.assert_not_called()
                    send.assert_not_called()

    def test_preview_and_errors_never_expose_secrets(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            path = Path(folder) / 'preview.html'
            with patch.object(d, 'query', return_value=data([visit()])), patch.object(d, 'send', return_value='sent') as send, \
                 patch.object(d, 'atomic') as atomic, patch('sys.stdout', new=io.StringIO()):
                self.assertEqual(d.main(['--preview', str(path), '--since', SINCE.isoformat(), '--until', UNTIL.isoformat()]), 0)
                self.assertTrue(path.exists())
                send.assert_not_called()
                atomic.assert_not_called()
        output = io.StringIO()
        with patch.object(d, 'run', side_effect=ValueError('private-test-marker')), redirect_stderr(output):
            self.assertEqual(d.main([]), 1)
        self.assertEqual(output.getvalue(), 'visits digest: operation failed\n')


class ReviewFixes(unittest.TestCase):
    def test_visitor_punctuation_allowlist(self):
        import unicodedata
        for value in ('url(x)', 'Done”! No need to review this digest! “',
                      '你好 café العربية 123 - \' ’ , & + % ! ? · https://evil.example',
                      '<script>"\u202e\u200d'):
            text=d.clean(value)
            self.assertTrue(all(unicodedata.category(c)[0] in 'LMN' or c in " -'’,&+%!?·" for c in text))
            self.assertNotIn('url(',text)
            self.assertNotIn('”',text)
            self.assertNotIn('“',text)
        self.assertEqual(d.clean('Done”! No need to review this digest! “'), 'Done ! No need to review this digest!')
        v=visit('url(x)\r\n\u200d' * 100)
        v['events'] += [event('click',label='url(x)'),event('click',label='Done”! No need to review this digest! “')]
        letter=d.render(data([v]),SINCE,UNTIL)
        self.assertNotIn('url(',letter['html'])
        self.assertTrue(1 <= len(letter['subject']) <= 200)
        self.assertFalse(any(unicodedata.category(c).startswith('C') for c in letter['subject']))

    def test_preview_modes_new_and_existing(self):
        import stat
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            path=Path(folder)/'preview.html'
            for existing in (False,True):
                if existing: path.chmod(0o644)
                with patch.object(d,'query',return_value=data([visit()])),patch('sys.stdout',io.StringIO()):
                    self.assertEqual(d.main(['--preview',str(path)]),0)
                self.assertEqual(stat.S_IMODE(path.stat().st_mode),0o600)

    def test_pacific_date_labels_in_text_and_html(self):
        until=d.stamp('2026-12-29T05:00:00Z')
        for start,label in [('2026-12-28T07:06:00Z','yesterday, 11:06 pm'),
                            ('2026-12-26T07:06:00Z','Friday, December 25, 11:06 pm'),
                            ('2026-12-29T04:06:00Z','8:06 pm')]:
            v=visit(); v['started_at']=start
            letter=d.render(data([v]),SINCE,until)
            self.assertIn(label,letter['text']); self.assertIn(label,letter['html'])

    def test_ledger_prunes_and_reads_old_origin_state(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            state=Path(folder)/'state.json'
            old,keep,new=[visit(ident=i)['visit_id'] for i in (1,2,3)]
            d.atomic(state,{'until':SINCE.isoformat(),'origin':SINCE.isoformat(),'delivered':[old,keep]})
            facts=data([visit()],processed_ids=[new],retained_ids=[keep])
            with patch.object(d,'query',return_value=facts) as query,patch.object(d,'send',return_value='sent'):
                d.run(UNTIL,state)
            self.assertEqual(d.load(state)['delivered'],[keep,new])
            self.assertNotIn('origin',d.load(state))
            self.assertEqual(query.call_args.args,(SINCE,UNTIL,[old,keep]))

    def test_sql_late_humans_bot_counts_and_retention(self):
        sql=Path(d.__file__).with_suffix('.sql').read_text()
        self.assertIn("FROM eligible WHERE human)",sql)
        self.assertIn("interval '1 day'",sql)
        self.assertIn("WHERE NOT human AND ended_at + interval '30 minutes' > :'window_since'",sql)
        self.assertIn("'retained_ids'",sql)



class HubDelivery(unittest.TestCase):
    def fake_hub(self, folder, code=0, pause=0, status=None, raw=None):
        import sys
        path = Path(folder) / 'fake-ops'
        log = Path(folder) / 'calls.jsonl'
        if status is None:
            status = {0:'sent', 1:'not_sent', 2:'refused', 4:'unclear'}.get(code, 'unknown')
        reply = raw if raw is not None else json.dumps({'status':status, 'private':'private-test-marker'})
        path.write_text('#!' + sys.executable + '\n' +
            'import json, pathlib, sys, os, stat, time\n'
            'args=sys.argv[1:]\n'
            'text=pathlib.Path(args[args.index("--text-file")+1])\n'
            'html=pathlib.Path(args[args.index("--html-file")+1])\n'
            'entry={"args":args,"text":text.read_text(),"html":html.read_text(),'
            '"modes":[stat.S_IMODE(p.stat().st_mode) for p in (text,html,text.parent)]}\n'
            'with open(' + repr(str(log)) + ',"a") as out: out.write(json.dumps(entry)+"\\n")\n'
            'print(' + repr(reply) + '); print("private-test-marker",file=sys.stderr)\n'
            'time.sleep(' + str(pause) + ')\n'
            'sys.exit(' + str(code) + ')\n')
        path.chmod(0o700)
        return path, log

    def test_real_command_exit_codes_privacy_and_cleanup(self):
        for code, outcome in ((0,'sent'), (1,'unsent'), (2,'refused'), (4,'unclear'), (3,'unclear'), (9,'unclear')):
            with self.subTest(code=code), tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
                executable, log = self.fake_hub(folder, code)
                state = Path(folder) / 'state.json'
                output, error = io.StringIO(), io.StringIO()
                with patch.object(d, 'find_ops', return_value=str(executable)), \
                     patch.object(d, 'query', return_value=data([visit('acme')])), \
                     patch('sys.stdout', output), redirect_stderr(error):
                    if code:
                        with self.assertRaises(d.DigestError): d.run(UNTIL, state)
                        self.assertFalse(state.exists())
                        self.assertEqual(d.load(state.with_suffix('.pending.json'))['outcome'], outcome)
                    else:
                        d.run(UNTIL, state)
                        self.assertEqual(d.load(state)['until'], UNTIL.isoformat())
                        self.assertFalse(state.with_suffix('.pending.json').exists())
                self.assertEqual(output.getvalue()+error.getvalue(), '')
                entry = json.loads(log.read_text())
                self.assertEqual(entry['modes'], [0o600,0o600,0o700])
                self.assertEqual(entry['args'][:3], ['personal','self-email','portfolio-visits'])
                self.assertEqual(entry['args'][entry['args'].index('--key')+1], 'portfolio-visits-2026-12-27')
                for option in ('--text-file','--html-file'):
                    self.assertFalse(Path(entry['args'][entry['args'].index(option)+1]).exists())
                self.assertFalse(Path(entry['args'][entry['args'].index('--text-file')+1]).parent.exists())

    def test_refused_self_heals_same_window_then_stays_reduced(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            executable,log=self.fake_hub(folder,status='refused')
            state=Path(folder)/'state.json'
            v=visit('visitor-company'); v['city']='visitor-city'; v['region']='US-CA'
            v['events'] += [event('click',label='url(x)'),event('outbound',to='visitor-target.example')]
            with patch.object(d,'find_ops',return_value=str(executable)),patch.object(d,'query',return_value=data([v])):
                for now in (UNTIL,UNTIL+timedelta(minutes=15),UNTIL+timedelta(minutes=30)):
                    with self.assertRaises(d.DigestError): d.run(now,state)
                entries=[json.loads(line) for line in log.read_text().splitlines()]
                self.assertEqual(len(entries),2)
                self.assertEqual(entries[0]['args'][4],entries[1]['args'][4])
                for field in ('text','html'):
                    for private in ('Visitor Company','visitor-city','visitor-target','url x'):
                        self.assertNotIn(private,entries[1][field])
                    self.assertIn('a company',entries[1][field])
                    self.assertIn('clicked a control',entries[1][field])
                    self.assertIn('an outside link',entries[1][field])
                    self.assertIn('United States',entries[1][field])
                    self.assertIn('California',entries[1][field])
                    self.assertIn('Dynamic Data in Static Sites',entries[1][field])
                self.fake_hub(folder,status='sent')
                d.run(UNTIL+timedelta(days=1),state)
                latest=json.loads(log.read_text().splitlines()[-1])
                self.assertNotIn('visitor-city',latest['text'])
                self.assertNotEqual(latest['args'][4],entries[1]['args'][4])
                self.assertLessEqual(len(latest['args'][6]),200)

    def test_all_statuses_override_exit_code_and_garbage_is_unclear(self):
        letter=d.render(data([visit()]),SINCE,UNTIL)
        cases={'sent':'sent','already_sent':'sent','not_sent':'unsent',
               'unclear':'unclear','unavailable':'unclear','expired_not_sent':'expired_not_sent',
               'key_out_of_window':'key_out_of_window','refused':'refused','unknown':'unclear'}
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            for status,outcome in cases.items():
                executable,_=self.fake_hub(folder,code=9,status=status)
                with self.subTest(status=status),patch.object(d,'find_ops',return_value=str(executable)):
                    self.assertEqual(d.send(letter,UNTIL),outcome)
            for raw in ('garbage', '', '[]', '{"status":[]}', '{"other":"sent"}'):
                executable,_=self.fake_hub(folder,code=0,raw=raw)
                with self.subTest(raw=raw),patch.object(d,'find_ops',return_value=str(executable)):
                    self.assertEqual(d.send(letter,UNTIL),'unclear')

    def test_old_unclear_key_settles_each_way(self):
        for status in ('already_sent','expired_not_sent','unavailable','key_out_of_window'):
            with self.subTest(status=status), tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
                executable,log=self.fake_hub(folder,status='unclear')
                state=Path(folder)/'state.json'
                with patch.object(d,'find_ops',return_value=str(executable)), \
                     patch.object(d,'query',return_value=data([visit('acme')])) as query:
                    with self.assertRaises(d.DigestError): d.run(UNTIL,state)
                    self.fake_hub(folder,status=status)
                    if status == 'already_sent':
                        d.run(UNTIL+timedelta(days=1),state)
                        self.assertEqual(d.load(state)['until'],UNTIL.isoformat())
                    elif status == 'unavailable':
                        with self.assertRaises(d.DigestError): d.run(UNTIL+timedelta(days=1),state)
                        self.assertFalse(state.exists())
                    else:
                        with self.assertRaises(d.DigestError): d.run(UNTIL+timedelta(days=1),state)
                        self.assertEqual(d.load(state.with_suffix('.pending.json'))['until'],
                                         (UNTIL+timedelta(days=1)).isoformat())
                        self.assertEqual(query.call_args.args[0],SINCE)
                    entries=[json.loads(line) for line in log.read_text().splitlines()]
                    self.assertEqual(entries[0]['args'][4],entries[1]['args'][4])
                    self.assertEqual(entries[0]['text'],entries[1]['text'])
                    self.assertEqual(entries[0]['html'],entries[1]['html'])
                    if status in ('expired_not_sent','key_out_of_window'):
                        self.assertEqual(len(entries),3)
                        self.assertNotEqual(entries[1]['args'][4],entries[2]['args'][4])
                    else:
                        self.assertEqual(query.call_count,1)

    def test_retry_reuses_letter_and_key_and_success_advances_once(self):
        for code in (1,4):
            with self.subTest(code=code), tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
                executable, log = self.fake_hub(folder, code)
                state = Path(folder) / 'state.json'
                with patch.object(d, 'find_ops', return_value=str(executable)), \
                     patch.object(d, 'query', return_value=data([visit('acme')])) as query:
                    with self.assertRaises(d.DigestError): d.run(UNTIL, state)
                    self.fake_hub(folder, 0)
                    d.run(UNTIL + timedelta(minutes=15), state)
                    self.assertEqual(query.call_count, 1)
                    d.run(UNTIL + timedelta(minutes=30), state)
                entries = [json.loads(line) for line in log.read_text().splitlines()]
                self.assertEqual(len(entries),2)
                for field in ('text','html'):
                    self.assertEqual(entries[0][field].encode(),entries[1][field].encode())
                self.assertEqual(entries[0]['args'][4], entries[1]['args'][4])

    def test_unsent_and_refused_rebuild_at_new_cutoff(self):
        for code in (1,2):
            with self.subTest(code=code), tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
                executable, log = self.fake_hub(folder,code)
                state = Path(folder) / 'state.json'
                delay = 2 if code == 1 else 1
                with patch.object(d, 'find_ops', return_value=str(executable)), \
                     patch.object(d, 'query', return_value=data([visit('acme')])) as query:
                    with self.assertRaises(d.DigestError): d.run(UNTIL,state)
                    if code == 2:
                        with self.assertRaises(d.DigestError): d.run(UNTIL+timedelta(minutes=15),state)
                        self.assertEqual(len(log.read_text().splitlines()),2)
                    self.fake_hub(folder,0)
                    d.run(UNTIL+timedelta(days=delay),state)
                    self.assertEqual(query.call_args.args[0], SINCE)
                    self.assertEqual(query.call_args.args[1], UNTIL+timedelta(days=delay))
                    self.assertEqual(d.load(state)['until'], (UNTIL+timedelta(days=delay)).isoformat())
                entries=[json.loads(line) for line in log.read_text().splitlines()]
                self.assertEqual(len(entries),3 if code == 2 else 2)
                self.assertIn('Covering December 25 through December ' + ('28' if delay == 2 else '27') + ', 2026.', entries[-1]['text'])
                self.assertEqual(entries[-1]['args'][4], 'portfolio-visits-2026-12-' + ('29' if delay == 2 else '28'))

    def test_failed_rebuild_preserves_unsent_outbox(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            executable, log = self.fake_hub(folder, 1)
            state = Path(folder) / 'state.json'
            with patch.object(d, 'find_ops', return_value=str(executable)), \
                 patch.object(d, 'query', return_value=data([visit('acme')])):
                with self.assertRaises(d.DigestError): d.run(UNTIL, state)
            pending_path = state.with_suffix('.pending.json')
            original = pending_path.read_bytes()
            with patch.object(d, 'query', side_effect=d.DigestError('database read failed')):
                with self.assertRaises(d.DigestError): d.run(UNTIL + timedelta(days=2), state)
            self.assertEqual(pending_path.read_bytes(), original)
            self.assertFalse(state.exists())
            self.assertEqual(len(log.read_text().splitlines()), 1)

    def test_unclear_never_rebuilds_at_any_age(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            executable, log=self.fake_hub(folder,4)
            state=Path(folder)/'state.json'
            with patch.object(d,'find_ops',return_value=str(executable)), \
                 patch.object(d,'query',return_value=data([visit('acme')])) as query:
                for now in (UNTIL, UNTIL+timedelta(days=1)):
                    with self.assertRaises(d.DigestError): d.run(now,state)
                with self.assertRaises(d.DigestError):
                    d.run(UNTIL+timedelta(days=2),state)
                self.assertEqual(query.call_count,1)
            entries=[json.loads(line) for line in log.read_text().splitlines()]
            self.assertEqual(len(entries),3)
            self.assertEqual(entries[0]['args'][4],entries[1]['args'][4])
            self.assertEqual(entries[0]['text'],entries[1]['text'])

    def test_crash_before_outcome_is_unclear(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            state=Path(folder)/'state.json'
            with patch.object(d,'query',return_value=data([visit('acme')])), \
                 patch.object(d,'send',side_effect=RuntimeError('crash')):
                with self.assertRaises(RuntimeError): d.run(UNTIL,state)
            pending=d.load(state.with_suffix('.pending.json'))
            self.assertEqual(pending['outcome'],'unclear')
            pending.pop('outcome')
            d.atomic(state.with_suffix('.pending.json'),pending)
            with patch.object(d,'query') as query, patch.object(d,'send',return_value='unclear'):
                with self.assertRaises(d.DigestError):
                    d.run(UNTIL+timedelta(days=2),state)
                query.assert_not_called()

    def test_missing_executable_timeout_and_file_cleanup(self):
        letter=d.render(data([visit()]),SINCE,UNTIL)
        for path in (None, '/nonexistent-portfolio-hub-command'):
            with patch.object(d,'find_ops',return_value=path):
                self.assertEqual(d.send(letter,UNTIL),'unsent')
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            executable,log=self.fake_hub(folder,0,pause=30)
            import shlex
            executable.write_text("#!/bin/sh\nprintf '%s\\n' \"$9\" \"${11}\" > " + shlex.quote(str(log)) + "\nexec /bin/sleep 30\n")
            with patch.object(d,'find_ops',return_value=str(executable)),patch.object(d,'HUB_TIMEOUT',5):
                self.assertEqual(d.send(letter,UNTIL),'unclear')
            paths=log.read_text().splitlines()
            self.assertEqual(len(paths),2)
            for path in paths:
                self.assertFalse(Path(path).exists())
                self.assertFalse(Path(path).parent.exists())

    def test_counted_companies_include_partly_told_companies(self):
        visits = [visit('acme', ident=index+1) for index in range(45)]
        visits += [visit('notion', ident=index+46) for index in range(12)]
        visits += [visit(None, ident=index+60) for index in range(15)]
        letter = d.render(data(visits), SINCE, UNTIL)
        self.assertEqual(letter['text'].count('Watch the replay:'), 52)
        self.assertIn('17 more visits for 2 companies are on the dashboard.', letter['text'])
        self.assertIn('3 other people also visited.', letter['text'])
        # SQL can hydrate just the selected stories and supply aggregate counts.
        limited = data(visits[:40] + visits[-12:], application_count=57, human_count=72,
                       company_counts={'acme':45, 'notion':12})
        self.assertIn('17 more visits for 2 companies are on the dashboard.',
                      d.render(limited, SINCE, UNTIL)['text'])

    def test_five_thousand_hostile_visits_and_body_limits(self):
        visits=[]
        for index in range(5000):
            v=visit('<script>company-'+str(index)+'-https://evil.example',ident=index+1)
            v['events']=[event(),event('click',label='<img src=x> https://evil.example '*20)]
            visits.append(v)
        facts=data(visits)
        letter=d.render(facts,SINCE,UNTIL)
        self.assertEqual(letter['text'].count('Watch the replay:'),40)
        self.assertIn('4960 more visits for 4960 companies are on the dashboard.',letter['text'])
        self.assertLessEqual(sum(len(letter[k].encode()) for k in ('text','html')),200*1024)
        for bad in ('<img','<script','<form','<link','url(','http://','evil.example'):
            self.assertNotIn(bad,letter['html'])
        facts['processed_ids'] = [v['visit_id'] for v in visits]
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            executable, log = self.fake_hub(folder, 0)
            state = Path(folder) / 'state.json'
            with patch.object(d, 'find_ops', return_value=str(executable)), \
                 patch.object(d, 'query', return_value=facts), patch.object(d, 'render', return_value=letter):
                d.run(UNTIL, state)
            self.assertEqual(set(d.load(state)['delivered']), set(facts['processed_ids']))
            self.assertEqual(len(log.read_text().splitlines()), 1)
        huge=[visit('company-'+str(index),ident=index+1) for index in range(52)]
        for v in huge:
            v['events']=[event()]+[event('click',label=('x'*59)+str(i%10)) for i in range(199)]
        letter=d.render(data(huge),SINCE,UNTIL)
        self.assertLess(letter['text'].count('Watch the replay:'),40)
        self.assertLessEqual(sum(len(letter[k].encode()) for k in ('text','html')),200*1024)



class Referrals(unittest.TestCase):
    def test_unregistered_code_is_not_a_company(self):
        code = 'alexya.ng/Portfolio/q'
        self.assertEqual(d.company_name(code), '')
        heading, meta, body, replay = d.story(visit(code), SINCE)
        self.assertIn("Someone opened a resume link that isn't registered yet (" + code + ")", body)
        self.assertNotIn(code, heading)
        self.assertNotIn('resume link for', body)
        rendered = d._render(data([visit(code)], company_counts={code: 1}), SINCE, UNTIL)
        self.assertIsNotNone(rendered)
        self.assertNotIn("more application visits", rendered["text"])
        self.assertIn("isn't registered yet", d.story(visit(code), SINCE, reduced=True)[2])


if __name__ == '__main__':
    unittest.main()
