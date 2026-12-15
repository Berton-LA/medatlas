import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { eligibleAtlas12, matchesSide12, regionFrame12 } from '../engines/atlasRegion12';
import { computeSafeUrlsToDelete, type OfflineMetaStore } from '../engines/atlasOfflineCache';
import { computeMoexCompletenessSummary } from '../engines/moexExamEngine';
import type { Question } from '../types/models';

const PUBLIC_DIR = resolve(process.cwd(), 'public');
const ANATOMY_DIR = resolve(PUBLIC_DIR, 'anatomy');

describe('Stage 12 · atlasRegion12 shared framing, laterality & quiz eligibility', () => {
  it('matchesSide12 handles left, right, midline, and bilateral singleton (both) accurately', () => {
    expect(matchesSide12('right', 'right')).toBe(true);
    expect(matchesSide12('left', 'right')).toBe(false);
    expect(matchesSide12('midline', 'right')).toBe(true);
    expect(matchesSide12('midline', 'left')).toBe(true);
    expect(matchesSide12('both', 'right')).toBe(true);
    expect(matchesSide12('both', 'left')).toBe(true);
    expect(matchesSide12('left', 'both')).toBe(true);
  });

  it('regionFrame12 computes dynamic camera center/radius/distance and rejects invalid bounds', () => {
    const valid = regionFrame12(
      [
        { bounds_min_m: [-0.2, 0.5, -0.1], bounds_max_m: [0.2, 1.1, 0.1] },
        { bounds_min_m: [-0.1, 0.7, -0.05], bounds_max_m: [0.1, 1.3, 0.05] },
      ],
      42,
      1.5
    );
    expect(valid).not.toBeNull();
    expect(valid!.center[1]).toBeCloseTo(0.9, 5);
    expect(valid!.radius).toBeGreaterThan(0);
    expect(valid!.distance).toBeGreaterThan(valid!.radius);

    // Invalid cases must return null
    expect(regionFrame12([], 42, 1.5)).toBeNull();
    expect(regionFrame12([{ bounds_min_m: [1, 0, 0], bounds_max_m: [0, 1, 1] }], 42, 1.5)).toBeNull();
    expect(regionFrame12([{ bounds_min_m: [NaN, 0, 0], bounds_max_m: [1, 1, 1] }], 42, 1.5)).toBeNull();
    expect(regionFrame12([{ bounds_min_m: [0, 0, 0], bounds_max_m: [1, 1, 1] }], 0, 1.5)).toBeNull();
  });

  it('eligibleAtlas12 requires converted_ok, visible, reviewed, and unique non-conflicting ID', () => {
    const entries = [
      { structure_id: 's_ok', technical_status: 'converted_ok' },
      { structure_id: 's_unreviewed', technical_status: 'converted_ok' },
      { structure_id: 's_hidden', technical_status: 'converted_ok' },
      { structure_id: 's_failed', technical_status: 'failed' },
      { structure_id: 's_dup', technical_status: 'converted_ok' },
      { structure_id: 's_dup', technical_status: 'converted_ok' },
    ];
    const visible = new Set(['s_ok', 's_unreviewed', 's_failed', 's_dup']);
    const reviewed = new Set(['s_ok', 's_hidden', 's_failed', 's_dup']);
    const res = eligibleAtlas12(entries, visible, reviewed);
    expect(res.map((e) => e.structure_id)).toEqual(['s_ok']);
  });
});

describe('Stage 12 · Real BodyParts3D 4.0 8-region GLB headers, SHA-256 & cross-region uniqueness', () => {
  it('verifies all 8 regions exist, global unique count matches disk, and every GLB has valid glTF v2 magic & SHA-256', () => {
    const catalogPath = resolve(ANATOMY_DIR, 'atlas-catalog.json');
    expect(existsSync(catalogPath)).toBe(true);
    const catalog = JSON.parse(readFileSync(catalogPath, 'utf-8'));
    expect(catalog.regions).toHaveLength(8);

    const uniqueIds = new Set<string>();
    const checkedGlbs = new Set<string>();

    for (const r of catalog.regions) {
      const manifestPath = resolve(PUBLIC_DIR, r.manifest_url.replace(/^\.\//, ''));
      expect(existsSync(manifestPath)).toBe(true);
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8'));
      expect(manifest.structures.length).toBeGreaterThan(0);
      expect(manifest.structures.length).toBe(r.structure_count);

      for (const s of manifest.structures) {
        uniqueIds.add(s.structure_id);
        expect(s.technical_status).toBe('converted_ok');
        const glbPath = resolve(PUBLIC_DIR, s.glb_relative_url.replace(/^\.\//, ''));
        if (!checkedGlbs.has(glbPath)) {
          checkedGlbs.add(glbPath);
          expect(existsSync(glbPath)).toBe(true);
          const buf = readFileSync(glbPath);
          // glTF v2 binary magic: "glTF", uint32 version === 2, uint32 length === buf.length
          expect(buf.subarray(0, 4).toString('ascii')).toBe('glTF');
          expect(buf.readUInt32LE(4)).toBe(2);
          expect(buf.readUInt32LE(8)).toBe(buf.length);
          expect(s.glb_bytes).toBe(buf.length);
          const actualSha = createHash('sha256').update(buf).digest('hex');
          expect(s.glb_sha256).toBe(actualSha);
        }
      }
    }

    expect(uniqueIds.size).toBe(catalog.global_stats.unique_structure_count);
    expect(uniqueIds.size).toBeGreaterThanOrEqual(200);
  });
});

describe('Stage 12 · Offline pack shared-file safety & sw.js cache isolation', () => {
  it('preserves shared GLBs when deleting one region while another downloaded region still references them', () => {
    const store: OfflineMetaStore = {
      lower_limb: {
        regionId: 'lower_limb',
        manifestUrl: './anatomy/regions/lower_limb.json',
        manifestVersion: 'stage12-v1',
        files: [],
        downloadedUrls: [
          './anatomy/models/lower_limb/right_femur.glb',
          './anatomy/models/lower_limb/right_hip_bone.glb',
        ],
        verifiedComplete: true,
        totalBytes: 1000,
        downloadedBytes: 1000,
        updatedAt: '2026-12-15T00:00:00Z',
      },
      pelvis_perineum: {
        regionId: 'pelvis_perineum',
        manifestUrl: './anatomy/regions/pelvis_perineum.json',
        manifestVersion: 'stage12-v1',
        files: [],
        downloadedUrls: [
          './anatomy/models/lower_limb/right_hip_bone.glb',
          './anatomy/models/pelvis_perineum/midline_sacrum.glb',
        ],
        verifiedComplete: true,
        totalBytes: 1000,
        downloadedBytes: 1000,
        updatedAt: '2026-12-15T00:00:00Z',
      },
    };

    const plan = computeSafeUrlsToDelete(store, 'lower_limb');
    expect(plan.deleteUrls).toContain('./anatomy/models/lower_limb/right_femur.glb');
    expect(plan.deleteUrls).not.toContain('./anatomy/models/lower_limb/right_hip_bone.glb');
    expect(plan.preservedSharedUrls).toContain('./anatomy/models/lower_limb/right_hip_bone.glb');
  });

  it('sw.js isolates medatlas-anatomy-pack-v1, ignores Authorization requests, and only cleans old shell caches', () => {
    const sw = readFileSync(resolve(PUBLIC_DIR, 'sw.js'), 'utf-8');
    expect(sw).toContain('medatlas-anatomy-pack-v1');
    expect(sw).toContain("k.startsWith(SHELL_CACHE_PREFIX)");
    expect(sw).toContain("req.headers.has('Authorization')");
    expect(sw).toContain("/anatomy/models/");
  });
});

describe('Stage 12 · MOEX annual & per-paper deduplicated stats (Section 3)', () => {
  const fixedNow = new Date('2026-12-15T09:00:00+08:00');

  const makeQ = (
    examInstanceId: string,
    num: number,
    reviewStatus: 'approved' | 'pending_verification',
    isTestFixture = false
  ): Question =>
    ({
      id: `${examInstanceId}_q${num}_${reviewStatus}`,
      examPaperId: `paper_${examInstanceId}`,
      examInstanceId,
      originalNumber: num,
      subject: 'INT',
      sourceCategory: 'moex_official',
      reviewStatus,
      stem: `Synthetic Q${num}`,
      options: [{ label: 'A', text: 'A', isCorrect: true, explanation: '' }],
      scoringRule: { type: 'single', acceptedOptionLabels: ['A'] },
      knowledgePointIds: [],
      tags: [],
      difficulty: 'medium',
      isTestFixture,
      createdAt: '2026-12-15T00:00:00Z',
      updatedAt: '2026-12-15T00:00:00Z',
    }) as unknown as Question;

  it('verifies 4 papers (400 questions: 382 ready, 18 held, 0 absent) and removing 1 pending gives 382 / 17 / 1', () => {
    const papers = ['moex_114_s1_med1', 'moex_114_s1_med2', 'moex_114_s2_med1', 'moex_114_s2_med2'];
    const pendingCounts = [5, 4, 5, 4]; // sum = 18
    const qs: Question[] = [];
    papers.forEach((pid, idx) => {
      const pCnt = pendingCounts[idx];
      for (let n = 1; n <= 100 - pCnt; n++) qs.push(makeQ(pid, n, 'approved'));
      for (let n = 100 - pCnt + 1; n <= 100; n++) qs.push(makeQ(pid, n, 'pending_verification'));
    });

    const summary = computeMoexCompletenessSummary(qs, fixedNow);
    const y114 = summary.entries.filter((e) => e.rocYear === 114);
    expect(y114.reduce((n, e) => n + e.ready, 0)).toBe(382);
    expect(y114.reduce((n, e) => n + e.hold.length, 0)).toBe(18);
    expect(y114.reduce((n, e) => n + e.absent.length, 0)).toBe(0);

    // Remove 1 pending record -> 382 ready, 17 held, 1 absent
    const minusOne = qs.filter((q) => !(q.examInstanceId === 'moex_114_s1_med1' && q.originalNumber === 100));
    const summary2 = computeMoexCompletenessSummary(minusOne, fixedNow);
    const y114b = summary2.entries.filter((e) => e.rocYear === 114);
    expect(y114b.reduce((n, e) => n + e.ready, 0)).toBe(382);
    expect(y114b.reduce((n, e) => n + e.hold.length, 0)).toBe(17);
    expect(y114b.reduce((n, e) => n + e.absent.length, 0)).toBe(1);
  });

  it('handles empty bank, full-pending paper, duplicate numbers (approved wins), out-of-range, test fixtures, and full 100/100 paper', () => {
    const empty = computeMoexCompletenessSummary([], fixedNow);
    expect(empty.totalReady).toBe(0);
    expect(empty.totalHeld).toBe(0);
    expect(empty.full100Papers).toBe(0);

    const mixed: Question[] = [
      // Full 100/100 paper on 115 s1 med1
      ...Array.from({ length: 100 }, (_, i) => makeQ('moex_115_s1_med1', i + 1, 'approved')),
      // Full 100 pending paper on 115 s1 med2
      ...Array.from({ length: 100 }, (_, i) => makeQ('moex_115_s1_med2', i + 1, 'pending_verification')),
      // Duplicate #1 on 115 s1 med1 (pending duplicate must not demote approved!)
      makeQ('moex_115_s1_med1', 1, 'pending_verification'),
      // Out-of-range numbers (0 and 101)
      makeQ('moex_115_s1_med1', 0, 'approved'),
      makeQ('moex_115_s1_med1', 101, 'approved'),
      // Test fixture must be excluded
      makeQ('moex_115_s2_med1', 1, 'approved', true),
    ];
    const res = computeMoexCompletenessSummary(mixed, fixedNow);
    expect(res.totalReady).toBe(100);
    expect(res.totalHeld).toBe(100);
    expect(res.full100Papers).toBe(1);
    expect(res.totalDuplicateNumbers).toBe(1);
    expect(res.outOfRangeCount).toBe(2);
  });
});
