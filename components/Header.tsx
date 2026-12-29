'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  Building2,
  Download,
  Heart,
  HelpCircle,
  ScrollText,
  ShieldCheck,
} from 'lucide-react';
import { PrimaryNavTab } from './MobileTabBar';
import { Button } from './Button';
import { APP_NAME } from '@/lib/brand';

interface HeaderProps {
  currentTab?: PrimaryNavTab;
  setCurrentTab?: (tab: PrimaryNavTab) => void;
  onOpenReportModal?: () => void;
  onOpenAgencyLeaderboard?: () => void;
  onOpenFaq?: () => void;
  onOpenFromDevelopers?: () => void;
  onOpenAgencyInquiry?: () => void;
  onOpenTermsOfService?: () => void;
  onOpenPrivacyPolicy?: () => void;
  onOpenInstallGuide?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  setCurrentTab,
  onOpenAgencyLeaderboard,
  onOpenFaq,
  onOpenFromDevelopers,
  onOpenAgencyInquiry,
  onOpenTermsOfService,
  onOpenPrivacyPolicy,
  onOpenInstallGuide,
}) => {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!isMenuOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (
        menuContainerRef.current &&
        !menuContainerRef.current.contains(event.target as Node)
      ) {
        setIsMenuOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsMenuOpen(false);
      }
    };

    document.addEventListener('pointerdown', handlePointerDown);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMenuOpen]);

  const hasMenuItems = Boolean(
    onOpenAgencyLeaderboard ||
      onOpenFaq ||
      onOpenFromDevelopers ||
      onOpenAgencyInquiry ||
      onOpenTermsOfService ||
      onOpenPrivacyPolicy
  );

  return (
    <header className="w-full bg-stone-50 border-b border-stone-200 relative z-30">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 shrink-0">
          <Button
            variant="link"
            size="inline"
            onClick={() => setCurrentTab?.('explore')}
            className="text-left font-black text-lg tracking-tight text-stone-950 whitespace-nowrap"
          >
            {APP_NAME}
          </Button>
        </div>

        {(hasMenuItems || onOpenInstallGuide) && (
          <div className="flex items-center gap-2 shrink-0">
            {onOpenInstallGuide && (
              <Button
                variant="subtle"
                size="icon-sm"
                onClick={onOpenInstallGuide}
                aria-label="Install as App"
                title="Install as App"
                className="text-stone-700 shrink-0"
              >
                <Download className="w-4 h-4" />
              </Button>
            )}

            {hasMenuItems && (
              <div ref={menuContainerRef} className="relative shrink-0">
                <Button
                  variant="subtle"
                  size="icon-sm"
                  active={isMenuOpen}
                  onClick={() => setIsMenuOpen((prev) => !prev)}
                  aria-haspopup="menu"
                  aria-expanded={isMenuOpen}
                  aria-label="Open menu"
                  title="Menu"
                  className="text-stone-700 shrink-0"
                >
                  <HelpCircle className="w-4 h-4" />
                </Button>

                {isMenuOpen && (
                  <div
                    role="menu"
                    aria-label="Header menu"
                    className="absolute right-0 mt-2 w-64 bg-stone-50 border border-stone-200 rounded-modal squircle shadow-lg p-1.5 z-50 space-y-0.5"
                  >
                    {onOpenAgencyLeaderboard && (
                      <Button
                        variant="ghost"
                        size="sm"
                        role="menuitem"
                        onClick={() => {
                          setIsMenuOpen(false);
                          onOpenAgencyLeaderboard();
                        }}
                        className="w-full justify-start gap-2.5 px-3 py-2 text-xs font-semibold text-stone-800"
                      >
                        <BarChart3 className="w-4 h-4 text-yellow-600 shrink-0" />
                        <span>Agency Summary & Hotlines</span>
                      </Button>
                    )}

                    {onOpenFaq && (
                      <Button
                        variant="ghost"
                        size="sm"
                        role="menuitem"
                        onClick={() => {
                          setIsMenuOpen(false);
                          onOpenFaq();
                        }}
                        className="w-full justify-start gap-2.5 px-3 py-2 text-xs font-semibold text-stone-800"
                      >
                        <HelpCircle className="w-4 h-4 text-yellow-600 shrink-0" />
                        <span>FAQ</span>
                      </Button>
                    )}

                    {onOpenFromDevelopers && (
                      <Button
                        variant="ghost"
                        size="sm"
                        role="menuitem"
                        onClick={() => {
                          setIsMenuOpen(false);
                          onOpenFromDevelopers();
                        }}
                        className="w-full justify-start gap-2.5 px-3 py-2 text-xs font-semibold text-stone-800"
                      >
                        <Heart className="w-4 h-4 text-yellow-600 shrink-0" />
                        <span>From The Developer/s</span>
                      </Button>
                    )}

                    {onOpenAgencyInquiry && (
                      <Button
                        variant="ghost"
                        size="sm"
                        role="menuitem"
                        onClick={() => {
                          setIsMenuOpen(false);
                          onOpenAgencyInquiry();
                        }}
                        className="w-full justify-start text-left gap-2.5 px-3 py-2 text-xs font-semibold text-stone-800"
                      >
                        <Building2 className="w-4 h-4 text-yellow-600 shrink-0" />
                        <span className="text-left">Representing a Government Agency?</span>
                      </Button>
                    )}

                    {onOpenTermsOfService && (
                      <Button
                        variant="ghost"
                        size="sm"
                        role="menuitem"
                        onClick={() => {
                          setIsMenuOpen(false);
                          onOpenTermsOfService();
                        }}
                        className="w-full justify-start gap-2.5 px-3 py-2 text-xs font-semibold text-stone-800"
                      >
                        <ScrollText className="w-4 h-4 text-yellow-600 shrink-0" />
                        <span>Terms of Service</span>
                      </Button>
                    )}

                    {onOpenPrivacyPolicy && (
                      <Button
                        variant="ghost"
                        size="sm"
                        role="menuitem"
                        onClick={() => {
                          setIsMenuOpen(false);
                          onOpenPrivacyPolicy();
                        }}
                        className="w-full justify-start gap-2.5 px-3 py-2 text-xs font-semibold text-stone-800"
                      >
                        <ShieldCheck className="w-4 h-4 text-yellow-600 shrink-0" />
                        <span>Privacy Policy</span>
                      </Button>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </header>
  );
};
