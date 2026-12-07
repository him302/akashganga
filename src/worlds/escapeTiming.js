/*
 * Timing of the automatic opening, shared by the Escape world (which plays
 * it) and main.js / the WorldManager (which drive it and hand over to the
 * scroll). Kept in its own tiny module so the main bundle does not pull in
 * the whole Escape world.
 */
export const INTRO_SEC = 33; // length of the automatic opening (s)
export const P_INTRO = 0.6; // ...on the Escape world's progress; the scroll takes over after it
