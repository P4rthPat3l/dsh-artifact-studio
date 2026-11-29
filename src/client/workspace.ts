import { useSyncExternalStore } from 'react';
import { formatArtifactAddress } from '../contract.js';
import type { ArtifactAddress } from '../contract.js';
import { PANEL_ID } from './ids.js';
import { runtime } from './runtime.js';
import { createCell } from './store.js';

/**
 * The hand-off from a chat card or the composer to the full-page Artifacts
 * page. Both surfaces are mounted independently, so the request travels
 * through this module instead of a parent.
 */

const requests = createCell<string | null>(null);

/**
 * Whether this shell has the full-page Artifacts page. The panel hides its
 * open-full action when it does not.
 */
export function canOpenInWorkspace(): boolean {
  return runtime.layout !== null;
}

/**
 * Open an artifact in the full-page Artifacts page. A shell without the layout
 * service keeps the old behavior and opens the artifact in the right sidebar.
 * @param address the artifact to open.
 */
export function openInWorkspace(address: ArtifactAddress): void {
  const target = formatArtifactAddress(address);
  if (runtime.layout === null) {
    runtime.sidebarRight?.openResource(target);
    return;
  }
  requests.set(target);
  runtime.layout.selectPanel(PANEL_ID);
}

/** The address that a just-finished action asked the Artifacts page to show. */
export function useWorkspaceRequest(): string | null {
  return useSyncExternalStore(requests.subscribe, requests.get);
}

/**
 * Clear the request the page just showed. A newer request that replaced it
 * stays pending.
 * @param seen the address the page selected.
 */
export function consumeWorkspaceRequest(seen: string): void {
  if (requests.get() !== seen) return;
  requests.set(null);
}
