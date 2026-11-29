#!/usr/bin/env node

/**
 * Deployment Offload Script
 *
 * Strips dummy sample image assets from `public/images/` and removes starter
 * dummy seed rows from `.civicreporter-db/database.json` prior to production builds.
 */

import { promises as fs } from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();

const DUMMY_PUBLIC_IMAGES = [
  'public/images/ph_road_pothole_1793237331296.jpg',
  'public/images/ph_spaghetti_wires_1793237330975.jpg',
  'public/images/ph_flooded_street_1793237331597.jpg',
];

const DUMMY_REPORT_IDS = new Set([
  'rep-001',
  'rep-002',
  'rep-003',
  'rep-004',
  'rep-005',
  'rep-006',
  '7K4M9P',
  '3N8R2V',
  '5T6W4X',
  '9B2C7D',
  '4F8G6H',
  '2J5Q9Y',
]);

async function removeDummyAssets() {
  let removedCount = 0;
  for (const relPath of DUMMY_PUBLIC_IMAGES) {
    const absPath = path.join(ROOT, relPath);
    try {
      await fs.unlink(absPath);
      removedCount += 1;
      console.log(`[offload-dummy] Removed dummy asset: ${relPath}`);
    } catch (err) {
      if (err && err.code !== 'ENOENT') {
        throw err;
      }
    }
  }
  if (removedCount === 0) {
    console.log('[offload-dummy] No dummy static image assets remaining.');
  }
}

async function scrubLocalDbFile(relDir = '.civicreporter-db') {
  const dbPath = path.join(ROOT, relDir, 'database.json');
  try {
    const raw = await fs.readFile(dbPath, 'utf-8');
    const data = JSON.parse(raw);
    let modified = false;
    const removedReportIds = new Set(DUMMY_REPORT_IDS);

    if (data.reports && typeof data.reports === 'object') {
      for (const [id, report] of Object.entries(data.reports)) {
        if (DUMMY_REPORT_IDS.has(id) || Boolean(report && report.isDemo)) {
          removedReportIds.add(id);
          delete data.reports[id];
          modified = true;
        }
      }
    }
    if (data.fixProofs && typeof data.fixProofs === 'object') {
      for (const [id, proof] of Object.entries(data.fixProofs)) {
        if (
          id.startsWith('proof-rep-') ||
          Boolean(proof && proof.isDemo) ||
          (proof && removedReportIds.has(proof.reportId))
        ) {
          delete data.fixProofs[id];
          modified = true;
        }
      }
    }
    if (data.verificationsByReport && typeof data.verificationsByReport === 'object') {
      for (const id of removedReportIds) {
        if (id in data.verificationsByReport) {
          delete data.verificationsByReport[id];
          modified = true;
        }
      }
    }
    if (data.fixVotesByReport && typeof data.fixVotesByReport === 'object') {
      for (const id of removedReportIds) {
        if (id in data.fixVotesByReport) {
          delete data.fixVotesByReport[id];
          modified = true;
        }
      }
    }
    if (data.deviceIdentities && typeof data.deviceIdentities === 'object') {
      for (const [deviceId, identity] of Object.entries(data.deviceIdentities)) {
        if (Boolean(identity && identity.isDemo)) {
          delete data.deviceIdentities[deviceId];
          modified = true;
        }
      }
    }

    if (modified) {
      await fs.writeFile(dbPath, JSON.stringify(data, null, 2), 'utf-8');
      console.log(`[offload-dummy] Purged dev/demo entries and aliases from ${relDir}/database.json`);
    }
  } catch (err) {
    if (err && err.code !== 'ENOENT') {
      throw err;
    }
  }
}

async function main() {
  await removeDummyAssets();
  await scrubLocalDbFile('.civicreporter-db');
  await scrubLocalDbFile('.ayusin-db');
  console.log('[offload-dummy] Deployment dummy content offload complete.');
}

main().catch((err) => {
  console.error('[offload-dummy] Failed:', err);
  process.exit(1);
});
