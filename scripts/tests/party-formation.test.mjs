// Party_manager::move_followers needs the game window, so it is not part of the
// unit build. This walks the 'followers' table from party.cc the way the
// function does, for every set of members able to walk.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const source = readFileSync(new URL('../../party.cc', import.meta.url), 'utf8');
const table = source.match(/followers\[EXULT_PARTY_MAX \+ 1\]\[2\] = \{([\s\S]*?)\n\};/)[1];
const followers = [...table.matchAll(/\{\s*(-?\d+),\s*(-?\d+)\}/g)].map((m) => [Number(m[1]), Number(m[2])]);
const body = source.match(/void Party_manager::move_followers\([\s\S]*?\n\}/)[0];
const rows = [...body.matchAll(/followers\[1 \+ (\w+)\]/g)].map((m) => m[1]);

// Party IDs that take a step, given the IDs able to walk.
function walk(valid) {
	const moved = [];
	const from = (id, vindex) => {
		rows.forEach((row, side) => {
			const next = followers[1 + { id, vindex }[row]][side];
			if (next !== -1 && next < valid.length) {
				moved.push(valid[next]);
				from(valid[next], next);
			}
		});
	};
	from(-1, -1);
	return moved.sort((a, b) => a - b);
}

test('every member able to walk takes one step, whoever else is unavailable', () => {
	assert.equal(followers.length, 9);
	assert.equal(rows.length, 2);
	for (let mask = 1; mask < 256; mask++) {
		const valid = [0, 1, 2, 3, 4, 5, 6, 7].filter((id) => mask & (1 << id));
		assert.deepEqual(walk(valid), valid);
	}
});
