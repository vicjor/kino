import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextSource } from '../server/next-source.ts';
import type { Source } from '../server/types.ts';

const src = (id: string, o: Partial<Source> = {}) => ({ id, infoHash: id.split(':')[0], addon: 'a', releaseName: id, score: 50, warnings: [], ...o }) as Source;

test('nextSource: the same pack first, then the binge group, then the automatic pick', () => {
  const list = [src('auto:0'), src('grp:0', { bingeGroup: 'g' }), src('pack:3'), src('other:0')];
  assert.equal(nextSource(list, 'auto:0', { infoHash: 'pack', bingeGroup: 'g' })?.id, 'pack:3');
  assert.equal(nextSource(list, 'auto:0', { infoHash: 'gone', bingeGroup: 'g' })?.id, 'grp:0');
  assert.equal(nextSource(list, 'auto:0', { bingeGroup: 'other' })?.id, 'auto:0');
  assert.equal(nextSource(list, 'auto:0', { bingeGroup: null })?.id, 'auto:0');
  assert.equal(nextSource(list, 'auto:0')?.id, 'auto:0');
});

test('nextSource: a pack or group not worth playing is not followed; no pick, no source', () => {
  const list = [src('auto:0'), src('grp:0', { bingeGroup: 'g', score: 0 }), src('pack:3', { score: -40 })];
  assert.equal(nextSource(list, 'auto:0', { infoHash: 'pack', bingeGroup: 'g' })?.id, 'auto:0');
  assert.equal(nextSource(list, undefined, { infoHash: 'pack', bingeGroup: 'g' }), undefined, 'never the first row by default');
  assert.equal(nextSource([], 'auto:0'), undefined);
});

test('nextSource: a binge group that only names a resolution is not followed', () => {
  const list = [src('auto:0'), src('any:0', { bingeGroup: 'a|1080p' }), src('same:0', { bingeGroup: 'a|1080p|HEVC|Grp' })];
  assert.equal(nextSource(list, 'auto:0', { bingeGroup: 'a|1080p' })?.id, 'auto:0');
  assert.equal(nextSource(list, 'auto:0', { bingeGroup: '4k' })?.id, 'auto:0');
  assert.equal(nextSource(list, 'auto:0', { bingeGroup: 'a|1080p|HEVC|Grp' })?.id, 'same:0');
});

test('nextSource: a binge group never leads into a dub or dual audio the episode before did not have', () => {
  const list = [src('dual:0', { bingeGroup: 'g', foreignAudio: 'dual', score: 102 }), src('auto:0', { score: 142 })];
  assert.equal(nextSource(list, 'auto:0', { infoHash: 'english', bingeGroup: 'g' })?.id, 'auto:0');
  assert.equal(nextSource(list, 'auto:0', { bingeGroup: 'g', foreignAudio: 'dual' })?.id, 'dual:0', 'a dual audio binge goes on');
  assert.equal(nextSource(list, 'auto:0', { bingeGroup: 'g', foreignAudio: 'dub' })?.id, 'auto:0');
  assert.equal(nextSource([src('dual:3', { foreignAudio: 'dual' })], undefined, { infoHash: 'dual' })?.id, 'dual:3', 'the same pack still goes on');
});
