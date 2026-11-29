'use client';

import React, { useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

const emptySubscribe = () => () => {};

/**
 * Renders modal overlays directly into document.body so parent `space-y-*` margins,
 * overflow clipping, or CSS transforms never shift fixed bottom-sheet positioning.
 */
export const ModalPortal: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const isClient = useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false
  );

  if (!isClient || typeof document === 'undefined') {
    return null;
  }

  return createPortal(children, document.body);
};
