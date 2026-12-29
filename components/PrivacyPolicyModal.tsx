'use client';

import React from 'react';
import { ShieldCheck } from 'lucide-react';
import { ModalShell } from './ModalShell';
import { ModalHeader, ModalBody, ModalTitle } from './ModalPrimitives';
import { APP_NAME } from '@/lib/brand';

const LAST_UPDATED = 'December 29, 2026';

const SECTION_CARD_CLASS =
  'bg-stone-50 border border-stone-200 rounded-modal-card squircle p-4 space-y-2 shadow-2xs';
const SECTION_HEADING_CLASS = 'text-xs sm:text-sm font-black text-stone-950 leading-snug';
const SECTION_BODY_CLASS = 'text-xs sm:text-[13px] text-stone-700 leading-relaxed space-y-2';
const BULLET_LIST_CLASS = 'list-disc pl-4 space-y-1.5';

interface PrivacyPolicyModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const PrivacyPolicyModal: React.FC<PrivacyPolicyModalProps> = ({
  isOpen,
  onClose,
}) => {
  return (
    <ModalShell
      isOpen={isOpen}
      onClose={onClose}
      maxWidthClass="sm:max-w-2xl"
      bgClass="bg-stone-100"
    >
      <ModalHeader onClose={onClose} closeAriaLabel="Close Privacy Policy">
        <ModalTitle icon={ShieldCheck}>Privacy Policy</ModalTitle>
      </ModalHeader>

      <ModalBody padding="compact" space="xs">
        <section className={SECTION_CARD_CLASS}>
          <p className="text-[11px] font-bold text-stone-500">Last Updated: {LAST_UPDATED}</p>
          <p className={SECTION_BODY_CLASS}>
            At {APP_NAME}, privacy is built into how the app works by design. Our core principle is
            simple:{' '}
            <strong>
              we do not collect your personal identity, we require no sign-up, and we do not track
              you.
            </strong>{' '}
            Please read this policy to understand what stays on your device, what gets sent when you
            submit a report, and what falls outside our control.
          </p>
        </section>

        <section className={SECTION_CARD_CLASS}>
          <h3 className={SECTION_HEADING_CLASS}>
            1. What We Do Not Control (Your Browser &amp; ISP)
          </h3>
          <p className={SECTION_BODY_CLASS}>
            {APP_NAME} is a Progressive Web App (PWA).{' '}
            <strong>We are not your Internet Service Provider (ISP), and we are not your web
            browser.</strong> Any network traffic data, IP logs, or browsing activity collected by
            your ISP, mobile carrier, browser, or device operating system is governed by their
            respective privacy policies—not ours.
          </p>
        </section>

        <section className={SECTION_CARD_CLASS}>
          <h3 className={SECTION_HEADING_CLASS}>2. Zero Telemetry &amp; Zero Personal Identity</h3>
          <div className={SECTION_BODY_CLASS}>
            <p>As of the current version of the App:</p>
            <ul className={BULLET_LIST_CLASS}>
              <li>
                <strong>No Usage Tracking:</strong> We do not use analytics, advertising trackers,
                or telemetry to monitor how you click or navigate the App.
              </li>
              <li>
                <strong>No Accounts or Personal Identifiers:</strong> We do not ask for your name,
                email address, phone number, or government ID. Nobody—not even us—can trace a public
                report back to a real-world person. On the platform, you are anonymous (aside from
                the temporary IP checks used strictly for anti-spam protection described in Section
                7).
              </li>
            </ul>
          </div>
        </section>

        <section className={SECTION_CARD_CLASS}>
          <h3 className={SECTION_HEADING_CLASS}>3. Anonymous by Design (No Sign-Up, No Accounts)</h3>
          <div className={SECTION_BODY_CLASS}>
            <p>
              {APP_NAME} does not have traditional accounts, usernames, or passwords. Instead, the
              App is built so that{' '}
              <strong>everyone stays anonymous—even from us:</strong>
            </p>
            <ul className={BULLET_LIST_CLASS}>
              <li>
                <strong>Your Identity Stays on Your Device:</strong> When you use the App, your
                device creates its own private digital lock-and-key in the background. Only the
                &quot;lock&quot; is shared with our servers (<strong>Supabase</strong>) so the App
                can recognize your device&apos;s submissions. The &quot;key&quot; never leaves your
                device.
              </li>
              <li>
                <strong>No Way for Us to Identify You:</strong> We never receive your name, email,
                or phone number, and we cannot read or reconstruct your secret key—even if we looked
                directly inside our own database. Any friendly display name you see in the App stays
                strictly on your device and is not tied to your real identity.
              </li>
              <li>
                <strong>Restoring on Another Device (Save Your Recovery Phrase):</strong> Because we
                don&apos;t store your email or password, there is no &quot;Forgot Password&quot;
                button. To keep your report history if you switch phones or clear your browser, the
                App gives you a <strong>secret recovery phrase</strong>. When you enter that phrase
                on a new device, your device uses it to prove it&apos;s you—without ever sending the
                phrase itself to our servers.{' '}
                <strong>
                  If you lose your recovery phrase, we cannot recover it or reset your access for
                  you.
                </strong>
              </li>
              <li>
                <strong>Temporary Beta Transition (Until January 28, 2027):</strong> Early beta users
                who had an older display handle can still move their past activity to the new
                recovery-phrase system—either automatically on the same device or by entering their
                old handle once on a new device. During this upgrade, readable handles are
                permanently replaced with one-way protected codes so they cannot be read in our
                database. After <strong>January 28, 2027</strong>, older handles will expire and can
                no longer be used to restore history.
              </li>
            </ul>
          </div>
        </section>
        <section className={SECTION_CARD_CLASS}>
          <h3 className={SECTION_HEADING_CLASS}>
            4. On-Device Redaction (Before Anything Leaves Your Device)
          </h3>
          <div className={SECTION_BODY_CLASS}>
            <p>
              To protect both you and bystanders,{' '}
              <strong>
                our automated privacy checks run directly in your browser on your device
              </strong>{' '}
              before an image is ever uploaded:
            </p>
            <ul className={BULLET_LIST_CLASS}>
              <li>
                The App loads its privacy-checking tools locally so they run quickly and ensure
                unredacted photos do not reach our AI checkers or our backend servers (Supabase).
              </li>
              <li>
                The App automatically detects and helps redact sensitive visual details—such as{' '}
                <strong>faces and license plate numbers</strong>—so that by the time an image leaves
                your device, private information has been stripped away.
              </li>
            </ul>
          </div>
        </section>

        <section className={SECTION_CARD_CLASS}>
          <h3 className={SECTION_HEADING_CLASS}>
            5. What We Actually Collect (With Your Explicit Consent)
          </h3>
          <div className={SECTION_BODY_CLASS}>
            <p>The only information the App processes to create and route a civic report is:</p>
            <ul className={BULLET_LIST_CLASS}>
              <li>
                <strong>Device Location (On Request Only):</strong> Because this is a PWA, your
                browser will explicitly ask for your permission whenever location access is needed.{' '}
                <strong>We do not track your location in the background.</strong>
              </li>
              <li>
                <strong>Image Location Data (GPS / EXIF):</strong> When you upload a photo, the App
                reads the location coordinates embedded in the image solely to determine where the
                issue is located and to help verify whether multiple reports refer to the same civic
                issue.
              </li>
              <li>
                <strong>The Redacted Image:</strong> Once redacted on your device, the image is sent
                to our servers (Supabase) and processed by AI and automated routing logic to
                identify the issue and dispatch the report to the appropriate agency via email.
              </li>
            </ul>
          </div>
        </section>

        <section className={SECTION_CARD_CLASS}>
          <h3 className={SECTION_HEADING_CLASS}>6. Safety &amp; AI Content Moderation</h3>
          <p className={SECTION_BODY_CLASS}>
            To keep the community safe and prevent spam or inappropriate content, we currently use{' '}
            <strong>OpenAI&apos;s image moderation tool</strong> to automatically screen uploaded
            images. This helps ensure that reports remain appropriate for everyone viewing the
            platform without compromising your personal identity. Additionally, we plan to integrate
            dedicated <strong>CSAM (Child Sexual Abuse Material) detection</strong> in a future
            update to further strengthen safety on the App.
          </p>
        </section>
        <section className={SECTION_CARD_CLASS}>
          <h3 className={SECTION_HEADING_CLASS}>7. Anti-Spam, Rate Limiting &amp; Site Security</h3>
          <div className={SECTION_BODY_CLASS}>
            <p>
              To protect the App, its users, and the site from spam, automated abuse, and overload,
              we use two limited security measures:
            </p>
            <ul className={BULLET_LIST_CLASS}>
              <li>
                <strong>IP-Based Rate Limiting:</strong> The App checks IP addresses strictly to
                enforce submission limits and prevent spam or malicious behavior. We do{' '}
                <strong>not</strong> use your IP address to track your browsing, profile you, or link
                it to a personal identity.
              </li>
              <li>
                <strong>Cloudflare Turnstile:</strong> We use{' '}
                <strong>Cloudflare Turnstile</strong> on our submission entry points as an extra
                security check to verify requests and protect the platform from bots and abuse.
              </li>
            </ul>
          </div>
        </section>

        <section className={SECTION_CARD_CLASS}>
          <h3 className={SECTION_HEADING_CLASS}>
            8. Government Representatives &amp; Email Dispatches
          </h3>
          <div className={SECTION_BODY_CLASS}>
            <p>
              Government officials and agency representatives who receive our email dispatches or
              use the App (including its built-in filtering tools) are protected by the{' '}
              <strong>exact same privacy standards</strong> as any other user:
            </p>
            <ul className={BULLET_LIST_CLASS}>
              <li>
                <strong>No Email Trackers or Read Receipts:</strong> We do not embed tracking
                pixels, click trackers, or analytics in our dispatched emails. We do not know who
                opened an email, when it was read, or whether links were clicked. The only way we
                receive information from an agency is if a representative voluntarily replies to the
                email.
              </li>
              <li>
                <strong>Factual Dispatches Only:</strong> Automated dispatch emails contain only the
                facts about the reported issue—no personal information about the submitting user is
                ever included.
              </li>
              <li>
                <strong>Safe, Direct Links:</strong> Legitimate links inside our email dispatches
                point solely to direct, recognized destinations—specifically{' '}
                <strong>Google Maps</strong> (for the location), the{' '}
                <strong>permalink to the issue</strong> within {APP_NAME}, and the{' '}
                <strong>redacted image</strong> of the issue. We take precautions to prevent link
                tampering or unexpected redirects so recipients are protected when opening our
                dispatches.
              </li>
            </ul>
          </div>
        </section>

        <section className={SECTION_CARD_CLASS}>
          <h3 className={SECTION_HEADING_CLASS}>9. Changes to This Policy</h3>
          <p className={SECTION_BODY_CLASS}>
            As {APP_NAME} evolves (for example, adding new safety features or completing the beta
            transition window), we may update this Privacy Policy. Any changes will be reflected by
            the &quot;Last Updated&quot; date at the top of this page.
          </p>
        </section>
      </ModalBody>
    </ModalShell>
  );
};
