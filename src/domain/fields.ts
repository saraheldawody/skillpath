import { z } from "zod";

// Field rules shared by the data files, profiles, gaps and paths, so each one
// is written once. The database repeats some of them as CHECK constraints.

export const skillId = z.number().int().positive();

/** A level the user has or aims for: 1 (basics) to 5. */
export const level = z.number().int().min(1).max(5);

/** The level the user has now: 0 means the skill is new to them. */
export const currentLevel = z.number().int().min(0).max(5);

export const weeklyHours = z.number().int().min(1).max(168);
