'use client';

import React from 'react';
import { ScrollText } from 'lucide-react';
import { ModalShell } from './ModalShell';
import { ModalHeader, ModalBody, ModalTitle } from './ModalPrimitives';
import { APP_NAME } from '@/lib/brand';

const LAST_UPDATED = 'December 29, 2026';

const SECTION_CARD_CLASS =
  'bg-stone-50 border border-stone-200 rounded-modal-card squircle p-4 space-y-2 shadow-2xs';
const SECTION_HEADING_CLASS = 'text-xs sm:text-sm font-black text-stone-950 leading-snug';
const SECTION_BODY_CLASS = 'text-xs sm:text-[13px] text-stone-700 leading-relaxed space-y-2';
const BULLET_LIST_CLASS = 'list-disc pl-4 space-y-1.5';

interface TermsOfServiceModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export const TermsOfServiceModal: React.FC<TermsOfServiceModalProps> = ({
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
      <ModalHeader onClose={onClose} closeAriaLabel="Close Terms of Service">
        <ModalTitle icon={ScrollText}>Terms of Service</ModalTitle>
      </ModalHeader>

      <ModalBody padding="compact" space="xs">
        <section className={SECTION_CARD_CLASS}>
          <p className="text-[11px] font-bold text-stone-500">Last Updated: {LAST_UPDATED}</p>
          <p className={SECTION_BODY_CLASS}>
            By using the {APP_NAME} application (the &quot;App&quot;), you agree to these Terms of
            Service. Please read them carefully so you understand what this tool is—and what it is
            not.
          </p>
        </section>

        <section className={SECTION_CARD_CLASS}>
          <h3 className={SECTION_HEADING_CLASS}>1. Not a Government Service</h3>
          <p className={SECTION_BODY_CLASS}>
            {APP_NAME} is an independent, community-driven initiative. <strong>We are not a
            government agency</strong>, nor are we affiliated with, endorsed by, or officially
            connected to any national government office, local government unit (LGU), barangay, or
            public utility. Submitting a report through this App is <strong>not</strong> the same as
            filing an official, legally recognized complaint or emergency report. For emergencies or
            urgent matters requiring official action, please contact the appropriate authorities
            directly.
          </p>
        </section>

        <section className={SECTION_CARD_CLASS}>
          <h3 className={SECTION_HEADING_CLASS}>2. How Reports Are Processed and Sent</h3>
          <div className={SECTION_BODY_CLASS}>
            <ul className={BULLET_LIST_CLASS}>
              <li>
                <strong>Automated Analysis &amp; Location Detection:</strong> When you submit a
                report, the App analyzes your uploaded photo and device/image data using artificial
                intelligence and deterministic algorithms (along with data such as the Philippine
                Standard Geographic Code, or PSGC) to identify the issue, determine the location,
                and estimate which agency should receive it. While we provide tools for you to review
                and edit these details before submitting—and we strive to make our automation as
                accurate as possible—there is always a chance that automated detections may be
                inaccurate.
              </li>
              <li>
                <strong>Automated Email Dispatch:</strong> We test this system to the best of our
                abilities and automatically dispatch your report primarily via{' '}
                <strong>email</strong> to what our system determines is the appropriate agency.
              </li>
              <li>
                <strong>Manual Contact Options (Call / SMS):</strong> For other channels—such as the
                contact buttons to <strong>call</strong> an agency or send an{' '}
                <strong>SMS</strong>—the App simply provides the best contact data we have on file.
                We do not automate calls or text messages; you are responsible for initiating and
                sending those yourself.
              </li>
            </ul>
          </div>
        </section>

        <section className={SECTION_CARD_CLASS}>
          <h3 className={SECTION_HEADING_CLASS}>3. Handling of Agency Replies</h3>
          <p className={SECTION_BODY_CLASS}>
            When agencies reply to emails dispatched by the App,{' '}
            <strong>those replies are sent back to us, not directly to you.</strong> We retain full
            discretion over how we manage, review, or store those replies. Currently, replies are
            not forwarded to users; however, in future versions of the App, we may use those email
            replies to help update the status of reports on the platform.
          </p>
        </section>
        <section className={SECTION_CARD_CLASS}>
          <h3 className={SECTION_HEADING_CLASS}>4. User Content, Votes &amp; Sightings</h3>
          <div className={SECTION_BODY_CLASS}>
            <p>
              All reports, photos, votes, and status sightings displayed in the App are submitted by
              community users—<strong>they are not our sightings, endorsements, or official
              verifications.</strong>
            </p>
            <ul className={BULLET_LIST_CLASS}>
              <li>
                <strong>Anti-Abuse Guardrails:</strong> We use automated algorithms and guardrails
                to detect and prevent suspicious behavior, spam, vote manipulation, or false status
                updates (such as someone falsely marking an unresolved issue as &quot;fixed&quot;).
                However, we cannot guarantee that every false or inflated report will be caught.
              </li>
              <li>
                <strong>Image Redaction &amp; Content Disclaimer:</strong> We run automated
                background checks and redaction to protect privacy and filter out inappropriate
                content. Still, because automated systems are not perfect, if you view an image or
                report containing something inaccurate, unredacted, or unexpected,{' '}
                <strong>
                  that content originates from the submitting user, not from {APP_NAME}.
                </strong>
              </li>
            </ul>
          </div>
        </section>

        <section className={SECTION_CARD_CLASS}>
          <h3 className={SECTION_HEADING_CLASS}>
            5. Best-Effort Basis &amp; Potential Inaccuracies
          </h3>
          <div className={SECTION_BODY_CLASS}>
            <p>
              Think of {APP_NAME} as a helpful neighbor or friend who cares about the community and
              volunteers to look up contact details and forward your concern on your behalf—not as a
              formal, guaranteed commercial or government service.
            </p>
            <ul className={BULLET_LIST_CLASS}>
              <li>
                <strong>No Guarantees of Accuracy:</strong> While we test our dispatch process and
                build our routing logic to the best of our abilities, results will vary. Because of
                the sheer volume of public data, files, and AI-assisted processing involved,{' '}
                <strong>
                  routing, agency contacts, locations, and automated assessments may be wrong.
                </strong>{' '}
                Even with occasional human review, errors can happen.
              </li>
              <li>
                <strong>No Guarantee of Action:</strong> We do not guarantee that an agency will
                read the email, respond to it, or fix the reported issue.
              </li>
            </ul>
          </div>
        </section>

        <section className={SECTION_CARD_CLASS}>
          <h3 className={SECTION_HEADING_CLASS}>6. As-Is Goodwill Service</h3>
          <p className={SECTION_BODY_CLASS}>
            This App is provided out of goodwill on an <strong>&quot;AS IS&quot;</strong> and{' '}
            <strong>&quot;AS AVAILABLE&quot;</strong> basis. We are not making any formal
            service-level guarantees or warranties of accuracy, reliability, or completeness. By
            using the App, you acknowledge that you are relying on an informal community tool and
            accept the risk that reports may be misrouted, delayed, or ignored.
          </p>
        </section>
        <section className={SECTION_CARD_CLASS}>
          <h3 className={SECTION_HEADING_CLASS}>7. Limitation of Liability</h3>
          <div className={SECTION_BODY_CLASS}>
            <p>
              Because this App acts strictly as an informal, automated intermediary, the creators,
              volunteers, and maintainers of {APP_NAME} are not liable for any damages, missed
              deadlines, unaddressed civic issues, or consequences resulting from:
            </p>
            <ul className={BULLET_LIST_CLASS}>
              <li>
                Incorrect routing, contact details, location detection, or automated photo/issue
                analysis;
              </li>
              <li>
                User-submitted content, votes, sightings, or anything that bypasses our automated
                redaction and security checks;
              </li>
              <li>
                Failed deliveries, unforwarded agency replies, or lack of action from third-party
                agencies; or
              </li>
              <li>Any inaccuracies in the data or status of a reported issue.</li>
            </ul>
          </div>
        </section>

        <section className={SECTION_CARD_CLASS}>
          <h3 className={SECTION_HEADING_CLASS}>8. Your Responsibility</h3>
          <p className={SECTION_BODY_CLASS}>
            You agree to submit reports honestly and in good faith. Do not use the App to submit
            false reports, spam, vote manipulation, harassment, or emergencies that require
            immediate human intervention (such as fires, medical emergencies, or active crimes).
          </p>
        </section>
      </ModalBody>
    </ModalShell>
  );
};
