// Types for online.mjs (plain JavaScript so the project needs no Node type package).
import type { Plugin } from 'vite';
import type { DbBootstrap } from './pyrasenseDb.mjs';

export function siteUrl(repo: string, env?: Record<string, string | undefined>): string | null;
export function snapshot(dbDir: string): DbBootstrap;
export function online(): Plugin;
