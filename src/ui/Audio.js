/**
 * Audio.js
 *
 * Tiny one-shot SFX player for in-game cues. Each cue is synthesized once
 * into an AudioBuffer and played via short-lived
 * AudioBufferSourceNodes so that rapid-fire triggers overlap cleanly
 * (instead of restarting / cutting off a single shared <audio> element).
 *
 * Audio policies on every modern browser require a user gesture before
 * sound can play, so we lazily resume the AudioContext on the first
 * trigger and silently ignore the call if the context is still suspended.
 */

const DEFAULT_VOLUME = 0.55;

let _audioCtx = null;
let _enabled = true;

// Per-clip state. Each entry is { buffer, lastPlayAt, minIntervalMs }.
const _clips = new Map();

function getCtx() {
    if (_audioCtx) return _audioCtx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
        _audioCtx = new Ctx();
    } catch {
        return null;
    }
    return _audioCtx;
}

/** Create short synthetic cues; no external recordings or network requests. */
function registerCue(name, duration, pitch, overtone, noise, minIntervalMs) {
    const ctx = getCtx();
    if (!ctx) return;
    const count = Math.round(ctx.sampleRate * duration);
    const buffer = ctx.createBuffer(1, count, ctx.sampleRate);
    const samples = buffer.getChannelData(0);
    let low = 0;
    for (let i = 0; i < count; i++) {
        const t = i / ctx.sampleRate;
        const p = t / duration;
        low += (Math.random() * 2 - 1 - low) * 0.15;
        const tone = Math.sin(2 * Math.PI * pitch * t * (1 - p * 0.18))
            + 0.22 * Math.sin(2 * Math.PI * overtone * t);
        const env = Math.min(1, t / 0.004) * (1 - p) ** 3;
        samples[i] = 0.3 * env * ((1 - noise) * tone + noise * low * 2);
    }
    _clips.set(name, { buffer, lastPlayAt: -Infinity, minIntervalMs });
}

/**
 * Trigger a registered clip. No-op when audio is disabled, the buffer
 * hasn't loaded yet, or the AudioContext is still suspended waiting for
 * a user gesture (the very first interaction primes it).
 */
export function play(name, volume = DEFAULT_VOLUME) {
    if (!_enabled) return;
    const entry = _clips.get(name);
    if (!entry || !entry.buffer) return;
    const ctx = getCtx();
    if (!ctx) return;

    if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
    }

    const now = performance.now();
    if (now - entry.lastPlayAt < entry.minIntervalMs) return;
    entry.lastPlayAt = now;

    try {
        const src = ctx.createBufferSource();
        src.buffer = entry.buffer;
        const gain = ctx.createGain();
        gain.gain.value = volume;
        src.connect(gain).connect(ctx.destination);
        src.start(0);
    } catch {
        /* swallow — sound failures are non-fatal */
    }
}

/* ── Convenience wrappers for the clips we ship ─────────────────── */

export function loadUiAudio() {
    if (_clips.size) return;
    registerCue('ui',             0.060, 660, 1040, 0.12, 18);
    registerCue('placement',      0.100, 145,  245, 0.35, 35);
    registerCue('placementWater', 0.160, 260,  410, 0.78, 50);
    registerCue('placementStone', 0.080, 200,  620, 0.50, 35);
    registerCue('placementWood',  0.105, 300,  480, 0.20, 35);
    registerCue('placementVeg',   0.090, 180,  360, 0.88, 30);
    registerCue('placementTree',  0.165, 125,  380, 0.91, 40);
}

export function playUiClick(volume = DEFAULT_VOLUME)   { play('ui',             volume); }
export function playPlacement(volume = 0.6)            { play('placement',      volume); }
export function playWaterPlacement(volume = 0.6)       { play('placementWater', volume); }
export function playStonePlacement(volume = 0.6)       { play('placementStone', volume); }
export function playWoodPlacement(volume = 0.6)        { play('placementWood',  volume); }
export function playVegPlacement(volume = 0.6)         { play('placementVeg',   volume); }
export function playTreePlacement(volume = 0.6)        { play('placementTree',  volume); }

/**
 * Asset ids whose placement / erase should trigger the brick-stone SFX.
 * Includes the obvious stone terrain + props plus the white-plastered
 * Mykonos buildings (which are masonry under the paint).
 *
 * Kept as flat Sets so membership checks stay O(1) inside the per-click
 * `playPlacementFor` lookup.
 */
const STONE_ASSET_IDS = new Set([
    // Terrain
    'stone', 'path', 'sea_wall', 'stairs',
    // Walls / arches / lanterns / basins
    'low_wall', 'corner_wall', 'archway',
    'stone_lantern', 'stone_basin', 'well',
    // Rock clutter
    'rocks', 'large_rock', 'mossy_stone', 'flat_stone',
    'pebbles', 'stone_pile', 'boulder',
    // Buildings (whitewashed masonry)
    'house', 'two_story', 'cube_house', 'terrace_house', 'pergola_house',
    'villa', 'altar', 'tower_chapel', 'main_chapel', 'windmill',
]);

/**
 * Asset ids whose placement / erase should trigger the wood / fence SFX.
 * Covers wooden fences and railings, wooden furniture and props, and
 * the wooden planter boxes / bridges in the water category.
 */
const WOOD_ASSET_IDS = new Set([
    // Fences / railings / gates
    'blue_railing', 'gate_fence',
    // Wooden furniture / signage
    'bench', 'signpost', 'banner',
    // Lantern posts (wooden mast)
    'lantern_post', 'hanging_lantern',
    // Wooden carryables
    'crate', 'hay_bale', 'storage_box', 'wood_pile', 'water_bucket',
    // Wooden water-category structures
    'small_bridge', 'garden_bed', 'crop_patch', 'veg_garden',
]);

/**
 * Asset ids whose placement / erase should trigger the small-vegetation
 * rustle. Includes the grass terrain plus low-lying plant props
 * (succulents, grass tufts, potted flowers).
 */
const SMALL_VEG_ASSET_IDS = new Set([
    'grass',
    'agave', 'dry_grass', 'flower_pot', 'terracotta_pot',
]);

/**
 * Asset ids whose placement / erase should trigger the large-vegetation /
 * tree whoosh. Reserved for full trees and tall flowering plants.
 */
const LARGE_VEG_ASSET_IDS = new Set([
    'cypress', 'olive', 'bougainvillea',
]);

/**
 * Pick the right placement SFX for a given asset id:
 *   - water tiles       → splash
 *   - stone / masonry   → brick knock
 *   - fence / wood      → hollow wood tap
 *   - small vegetation  → soft rustle
 *   - trees / large veg → leafy whoosh
 *   - everything else   → generic placement thud
 *
 * Centralising the lookup here means callers don't need to know the
 * asset taxonomy.
 */
export function playPlacementFor(assetId) {
    if (assetId === 'water') {
        playWaterPlacement();
        return;
    }
    if (STONE_ASSET_IDS.has(assetId)) {
        playStonePlacement();
        return;
    }
    if (WOOD_ASSET_IDS.has(assetId)) {
        playWoodPlacement();
        return;
    }
    if (SMALL_VEG_ASSET_IDS.has(assetId)) {
        playVegPlacement();
        return;
    }
    if (LARGE_VEG_ASSET_IDS.has(assetId)) {
        playTreePlacement();
        return;
    }
    playPlacement();
}

export function setUiAudioEnabled(on) { _enabled = !!on; }
export function isUiAudioEnabled() { return _enabled; }
