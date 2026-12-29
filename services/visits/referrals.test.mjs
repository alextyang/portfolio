import assert from 'node:assert/strict';
import { readFile, mkdtemp, writeFile, chmod, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

// Install @electric-sql/pglite in scratch; PGLITE_MODULE can point at its dist/index.js.
const { PGlite } = await import(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const schema = await readFile(new URL('./referrals.sql', import.meta.url), 'utf8');
const setScript = await readFile(new URL('./referral-set.sql', import.meta.url), 'utf8');
const literal = value => "'" + value.replaceAll("'", "''") + "'";

test('referral migration, triggers and atomic registration on PostgreSQL', async () => {
    const db = new PGlite();
    try {
        await db.exec(`CREATE TABLE website_event(tag varchar(50));
            CREATE TABLE session_data(data_key varchar(500), string_value varchar(500));`);
        await db.exec(schema);
        await db.exec(schema);
        const code = 'alexya.ng/Portfolio/q';
        await db.query('INSERT INTO website_event VALUES ($1), ($2)', [code, 'legacy-name']);
        await db.query('INSERT INTO session_data VALUES ($1, $2), ($3, $2)', ['application', code, 'other']);
        async function set(code, name) {
            const sql = setScript.replace(/^\\getenv[^\n]*\n/, '').replaceAll(":'code'", literal(code)).replaceAll(":'name'", literal(name));
            const [first, rest] = sql.split('\\gset');
            const rows = await db.exec(first);
            const same = rows.at(-1).rows[0].same_name;
            if (same) await db.exec(rest.split('\\if :same_name')[1].split('\\else')[0]);
            else await db.exec('ROLLBACK;');
            return same;
        }
        assert.equal(await set(code, 'sample-labs'), true);
        assert.equal(await set(code, 'sample-labs'), true);
        assert.equal(await set(code, 'other-labs'), false);
        assert.deepEqual((await db.query('SELECT tag FROM website_event ORDER BY tag')).rows,
            [{tag: 'legacy-name'}, {tag: 'sample-labs'}]);
        assert.deepEqual((await db.query('SELECT data_key, string_value FROM session_data ORDER BY data_key')).rows,
            [{data_key: 'application', string_value: 'sample-labs'}, {data_key: 'other', string_value: code}]);
        await db.query('INSERT INTO website_event VALUES ($1), ($2), (NULL)', [code, 'alexya.ng/portfolio/q']);
        await db.query("INSERT INTO session_data VALUES ('application', $1)", [code]);
        assert.equal((await db.query("SELECT count(*)::int AS n FROM website_event WHERE tag = 'sample-labs'")).rows[0].n, 2);
        await db.query('UPDATE website_event SET tag = $1 WHERE tag = $2', [code, 'legacy-name']);
        assert.equal((await db.query("SELECT count(*)::int AS n FROM website_event WHERE tag = 'sample-labs'")).rows[0].n, 3);
        for (const bad of ['alexya.ng/portfolio/abc', 'www.alexya.ng/portfolio/a', 'alexya.ng/PORTFOLIO/a', 'evil/portfolio/a']) {
            await assert.rejects(db.query('INSERT INTO portfolio.referral(code, name) VALUES ($1, $2)', [bad, 'sample-labs']));
        }
        for (const bad of ['Sample', 'two words', 'a'.repeat(51), '', 'bad--name', 'bad-']) {
            await assert.rejects(db.query('INSERT INTO portfolio.referral(code, name) VALUES ($1, $2)', ['alex.garden/portfolio/A0', bad]));
        }
        // A lookup failure must preserve the incoming row and never break collection.
        await db.exec('ALTER TABLE portfolio.referral RENAME TO unavailable;');
        await db.query('INSERT INTO website_event VALUES ($1)', [code]);
        await db.query("INSERT INTO session_data VALUES ('application', $1)", [code]);
        assert.equal((await db.query('SELECT tag FROM website_event WHERE tag = $1', [code])).rows.length, 1);
    } finally { await db.close(); }
});


test('referral shell reads and validates one private name on stdin without argv exposure', async () => {
    const root = await mkdtemp(path.join(tmpdir(), 'referral-stdin-'));
    try {
        await writeFile(path.join(root, 'connection'), 'DATABASE_URL=postgresql://test:dummy@127.0.0.1:5432/test\n');
        const wrapper = (await readFile(new URL('./referral.sh', import.meta.url), 'utf8'))
            .replace('/etc/portfolio/secrets/visits.env', path.join(root, 'connection'));
        await writeFile(path.join(root, 'referral.sh'), wrapper);
        await writeFile(path.join(root, 'referral-set.sql'), setScript);
        const fake = path.join(root, 'psql');
        await writeFile(fake, `#!${process.execPath}
import fs from 'node:fs';
console.log(JSON.stringify({args:process.argv.slice(2), name:process.env.PORTFOLIO_REFERRAL_NAME, sql:fs.readFileSync('referral-set.sql','utf8')}));
process.exit(Number(process.env.FAKE_PSQL_STATUS || 0));
`);
        await chmod(fake, 0o700);
        const env = {...process.env, PATH:root + path.delimiter + process.env.PATH};
        const run = (input, status=0) => spawnSync('/bin/sh', [path.join(root, 'referral.sh'), 'set', 'alexya.ng/Portfolio/q'],
            {input, encoding:'utf8', env:{...env, FAKE_PSQL_STATUS:String(status)}});
        const result = run('invented-labs\n');
        assert.equal(result.status, 0, result.stderr);
        const called = JSON.parse(result.stdout);
        assert.equal(called.name, 'invented-labs');
        assert.equal(called.args.some(arg => arg.includes('invented-labs')), false);
        assert.match(called.sql, /\\getenv name PORTFOLIO_REFERRAL_NAME/);
        assert.equal(run('invented-labs\n', 3).status, 3);
        assert.equal(run('invented-labs\n').status, 0);
        for (const input of ['', 'Bad Name\n', '-bad\n', 'bad-\n', 'bad--name\n', 'a'.repeat(51)+'\n', 'valid\nsecond\n']) {
            const rejected = run(input);
            assert.equal(rejected.status, 2, input);
            assert.equal(rejected.stdout, '');
            if (input.trim()) assert.equal(rejected.stderr.includes(input.trim()), false);
        }
    } finally { await rm(root, {recursive:true, force:true}); }
});
