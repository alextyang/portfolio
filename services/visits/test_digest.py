"""Invented visits only; no live database or mail service is contacted."""
from contextlib import redirect_stderr
from datetime import datetime, timedelta
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from urllib.error import HTTPError

import digest as d

SINCE = d.stamp('2026-12-26T05:00:00Z')
UNTIL = d.stamp('2026-12-27T05:00:00Z')
VALUES = {'RESEND_API_KEY': 'example-test-key', 'DIGEST_FROM': 'sender@example.com',
          'DIGEST_TO': 'reader@example.com'}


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


class Stories(unittest.TestCase):
    def test_company_story_and_replay(self):
        heading, meta, body, replay = d.story(visit('new-relic'), SINCE)
        self.assertEqual(heading, 'New Relic')
        self.assertIn('2:14 pm', meta)
        self.assertIn('an iPhone', meta)
        for fact in ('Dynamic Data in Static Sites', '3 minutes', '40 seconds',
                     'downloaded your resume', 'left through LinkedIn', 'reaching the end'):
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
        for fact in ('after 2 days', '2 visits for Acme', 'glanced for 3 seconds',
                     '10 minutes', 'in print mode', 'switched out of print mode',
                     'opened your resume', 'opened the email link'):
            self.assertIn(fact, body)

    def test_missing_facts_and_panels(self):
        v = {'started_at': UNTIL.isoformat(), 'events': []}
        heading, meta, body, replay = d.story(v, SINCE)
        self.assertEqual(heading, 'Someone visited')
        self.assertNotIn('None', body + meta)
        self.assertIsNone(replay)
        self.assertEqual(d.title({'url_path': '/', 'url_query': 'p=resume'}), 'the home page with the resume panel open')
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
        self.assertEqual(d.clean('123-456-7890'), '[number]')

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
        with self.assertRaises(d.DigestError):
            d.render(data([visit('acme')], application_count=201), SINCE, UNTIL)

    def test_subjects_and_extended_window(self):
        self.assertEqual(d.render(data([visit()]), SINCE, UNTIL)['subject'], '1 person visited today')
        self.assertEqual(d.render(data([visit(), visit()]), SINCE, UNTIL)['subject'], '2 people visited today')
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
            with patch.object(d, 'query') as query, patch.object(d, 'send') as send:
                d.run(before, Path(folder) / 'state.json')
                query.assert_not_called()
                send.assert_not_called()

    def test_retry_state_and_frozen_payload(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            state = Path(folder) / 'state.json'
            with patch.object(d, 'query', return_value=data([visit('acme')])) as query, \
                 patch.object(d, 'settings', return_value=VALUES), \
                 patch.object(d, 'send', side_effect=d.DigestError('mail delivery failed')) as send:
                with self.assertRaises(d.DigestError):
                    d.run(UNTIL, state)
                self.assertFalse(state.exists())
                pending = d.load(state.with_suffix('.pending.json'))
                self.assertEqual(pending['until'], UNTIL.isoformat())
            with patch.object(d, 'query') as query, patch.object(d, 'settings', return_value=VALUES), \
                 patch.object(d, 'send') as send:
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
                facts = data(bots=bots, processed_ids=[bot_id] if bots else [])
                with patch.object(d, 'query', return_value=facts) as query, \
                     patch.object(d, 'settings') as settings, patch.object(d, 'send') as send:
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
                 patch.object(d, 'send') as send, redirect_stderr(output):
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
            with patch.object(d, 'query', side_effect=[data(bots=4, processed_ids=[old_id]), data([v])]) as query, \
                 patch.object(d, 'settings', return_value=VALUES), patch.object(d, 'send') as send:
                d.run(UNTIL, state)
                self.assertEqual(d.load(state)['until'], UNTIL.isoformat())
                d.run(UNTIL + timedelta(days=1), state)
                self.assertEqual(query.call_args.args,
                                 (first_end, UNTIL + timedelta(days=1), [old_id], UNTIL))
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
                     patch.object(d, 'send') as send, patch.object(d, 'atomic') as atomic, \
                     patch('sys.stdout', new=output):
                    self.assertEqual(d.main(['--preview', str(path), '--since', SINCE.isoformat(),
                                             '--until', UNTIL.isoformat()]), 0)
                    self.assertEqual(output.getvalue(), 'No email would be sent: this window has no human visits.\n')
                    self.assertFalse(path.exists())
                    send.assert_not_called()
                    atomic.assert_not_called()

    def test_old_ambiguous_pending_fails_closed_and_no_clamp(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            state = Path(folder) / 'state.json'
            d.atomic(state.with_suffix('.pending.json'), {'prepared_at': SINCE.isoformat(),
                     'until': SINCE.isoformat(), 'letter': {}})
            with patch.object(d, 'send') as send:
                with self.assertRaises(d.DigestError):
                    d.run(UNTIL, state)
                send.assert_not_called()
        start, end = d.window(UNTIL, {'until': (SINCE - timedelta(days=10)).isoformat()})
        self.assertEqual(end - start, timedelta(days=11))

    def test_crash_after_state_commit(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            state = Path(folder) / 'state.json'
            d.atomic(state, {'until': UNTIL.isoformat()})
            d.atomic(state.with_suffix('.pending.json'), {'until': UNTIL.isoformat()})
            with patch.object(d, 'send') as send:
                d.run(UNTIL, state)
                send.assert_not_called()
            self.assertFalse(state.with_suffix('.pending.json').exists())

    def test_http_idempotency_timeout_and_non_2xx(self):
        letter = d.render(data([visit()]), SINCE, UNTIL)
        with patch.object(d.request, 'build_opener') as builder:
            urlopen = builder.return_value.open
            urlopen.return_value.__enter__.return_value.status = 202
            d.send(letter, UNTIL, VALUES)
            req = urlopen.call_args.args[0]
            self.assertEqual(req.get_header('Idempotency-key'), 'portfolio-visits-20261227T050000Z')
            self.assertEqual(urlopen.call_args.kwargs['timeout'], 20)
            self.assertEqual(json.loads(req.data)['to'], ['reader@example.com'])
            for failure in (TimeoutError('example-test-key'), HTTPError(req.full_url, 503, 'reader@example.com', {}, None)):
                urlopen.side_effect = failure
                with self.assertRaisesRegex(d.DigestError, '^mail delivery failed; retry later$'):
                    d.send(letter, UNTIL, VALUES)
            urlopen.side_effect = None
            failure.close()
            urlopen.return_value.__enter__.return_value.status = 300
            with self.assertRaises(d.DigestError):
                d.send(letter, UNTIL, VALUES)

    def test_redirects_cannot_forward_visits(self):
        self.assertIsNone(d.NoRedirect().redirect_request(None, None, 302, '', {},
                                                        'https://example.com'))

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
            facts = data([visit('acme', ident=2)], processed_ids=[new_id])
            with patch.object(d, 'query', return_value=facts) as query, \
                 patch.object(d, 'settings', return_value=VALUES), patch.object(d, 'send') as send:
                d.run(UNTIL + timedelta(hours=8), state)
                self.assertEqual(query.call_args.args,
                                 (SINCE-timedelta(days=2), UNTIL, [old_id], SINCE))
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
                with patch.object(d, 'query') as query, patch.object(d, 'send') as send:
                    d.run(UNTIL, state)
                    query.assert_not_called()
                    send.assert_not_called()

    def test_preview_and_errors_never_expose_secrets(self):
        with tempfile.TemporaryDirectory(dir=Path(__file__).parent) as folder:
            path = Path(folder) / 'preview.html'
            with patch.object(d, 'query', return_value=data([visit()])), patch.object(d, 'send') as send, \
                 patch.object(d, 'atomic') as atomic, patch('sys.stdout', new=io.StringIO()):
                self.assertEqual(d.main(['--preview', str(path), '--since', SINCE.isoformat(), '--until', UNTIL.isoformat()]), 0)
                self.assertTrue(path.exists())
                send.assert_not_called()
                atomic.assert_not_called()
        output = io.StringIO()
        with patch.object(d, 'run', side_effect=ValueError('example-test-key reader@example.com')), redirect_stderr(output):
            self.assertEqual(d.main([]), 1)
        self.assertEqual(output.getvalue(), 'visits digest: operation failed\n')


if __name__ == '__main__':
    unittest.main()
