'use client';

import React, { useState } from 'react';
import {
  PhoneCall,
  Mail,
  ExternalLink,
  MessageSquare,
  Copy,
  Check,
} from 'lucide-react';
import { UrbanReport, AgencyInfo, AgencyId } from '@/lib/types';
import { AGENCIES, CATEGORY_LABELS } from '@/lib/agencies';
import { resolveRegionalAgencyInfo } from '@/lib/phProvincialAgencies';
import { resolveDispatchRecipient } from '@/lib/reportDispatch/recipients';
import { NATIONAL_FALLBACK_NOTE } from '@/lib/reportDispatch/defaultRecipients';
import { buildMailtoUrl } from '@/lib/reportDispatch/mailto';
import { Button, buttonVariants } from './Button';
import { APP_NAME, REPORT_NOW_CONTACT_NOTE } from '@/lib/brand';
import { copyTextToClipboard } from '@/lib/clipboard';
import { formatLandmarkProximity } from '@/lib/reportTitle';

interface AgencyContactActionsProps {
  report?: UrbanReport;
  agency?: AgencyInfo;
  agencyId?: AgencyId;
  heading?: string;
  subheading?: string;
  compact?: boolean;
}

export const AgencyContactActions: React.FC<AgencyContactActionsProps> = ({
  report,
  agency: agencyProp,
  agencyId,
  heading = 'Report Now',
}) => {
  const [copied, setCopied] = useState(false);
  const baseAgency =
    agencyProp ||
    (agencyId ? AGENCIES[agencyId] : undefined) ||
    (report ? AGENCIES[report.primaryAgency] : undefined) ||
    AGENCIES.LGU_BARANGAY;
  const agency =
    !agencyProp && !agencyId && report
      ? resolveRegionalAgencyInfo(baseAgency, report.location)
      : baseAgency;
  const dispatchTarget = report ? resolveDispatchRecipient(report) : null;
  const resolvedEmail =
    (dispatchTarget?.to[0] || '').trim() || (!report ? agency.email.trim() : '');

  const categoryMeta = report ? CATEGORY_LABELS[report.category] : null;

  const locationText = report
    ? [
        report.location.street,
        report.location.barangay ? `Brgy. ${report.location.barangay}` : null,
        report.location.city,
        report.location.province && report.location.province !== report.location.city
          ? report.location.province
          : null,
      ]
        .filter(Boolean)
        .join(', ')
    : '';

  const shortPermalink = report ? `/r/${report.id}` : '';

  // Formal complaint letter pre-formatted for mailto
  const emailSubject = report
    ? `[CITIZEN GRIEVANCE] #${report.id} ${report.displayTitle}`
    : `[CITIZEN GRIEVANCE] Urgent Public Action Request - ${agency.fullName}`;
  const fallbackNote = dispatchTarget?.isNationalFallback ? `\n\n${NATIONAL_FALLBACK_NOTE}` : '';
  const emailBody = report
    ? `To: ${agency.fullName} (${agency.code})
Attention: Public Assistance / Citizen Action Desk

I am filing a formal citizen report regarding the following urban infrastructure hazard:

• Reference ID: #${report.id}
• Issue: ${report.displayTitle}
• Category: ${categoryMeta?.label || 'Infrastructure'}
• Location: ${locationText}${report.location.landmark ? ` (${formatLandmarkProximity(report.location.landmark, { colon: true })})` : ''}
• Severity: ${report.severity === 'critical' ? 'CRITICAL / DANGEROUS' : 'Standard Priority'}
• Date Logged: ${new Date(report.createdAt).toLocaleString()}
• Permalink: ${shortPermalink}

Agency Responsibility Rationale:
${report.agencyRationale || agency.jurisdiction}${fallbackNote}

Citizen Demand:
Please dispatch an inspection team, set up safety hazard markings/barriers, and schedule prompt repair.

Reference Public Watchdog Record:
Logged anonymously via ${APP_NAME} (Public Infrastructure Watchdog).`
    : `To: ${agency.fullName} (${agency.code})
Attention: Public Assistance / Citizen Action Desk

I am reaching out regarding urgent public infrastructure maintenance and safety issues under your jurisdiction:
${agency.jurisdiction}

Citizen Demand:
Please prioritize inspection, response times, and hazardous condition remediation across open citizen reports.

Reference Public Watchdog Record:
Logged via ${APP_NAME} (Public Infrastructure Watchdog).`;
  const mailtoUrl = buildMailtoUrl({
    to: resolvedEmail,
    cc: dispatchTarget?.cc || [],
    subject: emailSubject,
    body: emailBody,
  });

  // Short SMS complaint body
  const smsBody = encodeURIComponent(
    report
      ? `[${APP_NAME}] Report #${report.id}: ${categoryMeta?.label || report.displayTitle} at ${locationText}. Delegated to ${agency.code}. Needs urgent inspection.`
      : `[${APP_NAME}] Citizen grievance for ${agency.code}: Requesting prompt inspection on unresolved infrastructure hazards.`
  );
  const smsUrl = agency.smsNumber ? `sms:${agency.smsNumber}?body=${smsBody}` : undefined;

  // Plain text for copy to clipboard
  const plainComplaintText = report
    ? `[CITIZEN GRIEVANCE - ${agency.code}]
Reference ID: #${report.id}
Issue: ${report.displayTitle}
Location: ${locationText}${report.location.landmark ? ` (${formatLandmarkProximity(report.location.landmark, { colon: true })})` : ''}
Category: ${categoryMeta?.label || 'Infrastructure'}
Delegated Agency: ${agency.fullName} (${agency.code})
Reason: ${report.agencyRationale || agency.jurisdiction}
Link: ${shortPermalink}
Logged via ${APP_NAME}`
    : `[CITIZEN GRIEVANCE - ${agency.code}]
Agency: ${agency.fullName} (${agency.code})
Hotline: ${agency.hotline}
Email: ${agency.email}
Jurisdiction: ${agency.jurisdiction}
Logged via ${APP_NAME}`;

  const handleCopyComplaint = async () => {
    const copied = await copyTextToClipboard(plainComplaintText);
    if (!copied) {
      console.warn('Copy failed: clipboard unavailable in this context.');
      return;
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2500);
  };

  const cleanPhone = agency.phoneCallNumber || agency.hotline.replace(/[^0-9]/g, '');

  return (
    <div className="bg-stone-50 rounded-modal-card squircle border border-stone-200 p-4 sm:p-5 shadow-2xs space-y-3">
      {/* Header */}
      <div className="border-b border-stone-200/70 pb-2.5">
        <h3 className="text-stone-950 font-black text-sm tracking-tight">
          {heading || 'Report Now'}
        </h3>
      </div>

      {/* Plain-text note before the primary button */}
      <p className="text-xs text-stone-600 leading-relaxed">
        {REPORT_NOW_CONTACT_NOTE}
      </p>

      {/* Primary Action: Automatically Trigger Phone Contact */}
      <a
        href={`tel:${cleanPhone}`}
        className={buttonVariants({
          variant: 'default',
          size: 'md',
          fullWidth: true,
          className: 'font-black text-xs sm:text-sm gap-2',
        })}
      >
        <PhoneCall className="w-4 h-4 stroke-[2.5]" />
        <span>Call {agency.code} Hotline ({agency.hotline.split('/')[0].trim()})</span>
      </a>

      {/* Other Options */}
      <div className="space-y-2 pt-0.5">
        <div className="text-[11px] font-bold text-stone-700">
          Other options
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {/* Email Complaint Option */}
          {mailtoUrl && (
            <a
              href={mailtoUrl}
              className={buttonVariants({
                variant: 'default',
                size: 'md',
                className: 'min-h-[42px] px-3.5 py-2.5 justify-start text-left gap-2.5',
              })}
            >
              <Mail className="w-4 h-4 text-stone-800 shrink-0" />
              <span className="text-xs font-bold text-stone-950 truncate">
                Send Complaint E-mail
              </span>
            </a>
          )}

          {/* SMS / Text Option (if available) */}
          {smsUrl && (
            <a
              href={smsUrl}
              className={buttonVariants({
                variant: 'default',
                size: 'md',
                className: 'min-h-[42px] px-3.5 py-2.5 justify-start text-left gap-2.5',
              })}
            >
              <MessageSquare className="w-4 h-4 text-stone-800 shrink-0" />
              <span className="text-xs font-bold text-stone-950 truncate">
                Text / SMS Hotline
              </span>
            </a>
          )}

          {/* Official Online Grievance Portal Option */}
          {agency.complaintPortalUrl && agency.complaintPortalUrl.startsWith('https://') && (
            <a
              href={agency.complaintPortalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className={buttonVariants({
                variant: 'default',
                size: 'md',
                className: 'min-h-[42px] px-3.5 py-2.5 justify-start text-left gap-2.5',
              })}
            >
              <ExternalLink className="w-4 h-4 text-stone-800 shrink-0" />
              <span className="text-xs font-bold text-stone-950 truncate">
                {agency.portalName || 'Government Portal'}
              </span>
            </a>
          )}

          {/* Copy Formatted Complaint Text (for Viber, Messenger, etc.) */}
          <Button
            variant="default"
            size="md"
            active={copied}
            onClick={handleCopyComplaint}
            className="min-h-[42px] px-3.5 py-2.5 justify-start text-left gap-2.5"
          >
            {copied ? (
              <Check className="w-4 h-4 text-positive shrink-0 stroke-[2.5]" />
            ) : (
              <Copy className="w-4 h-4 text-stone-800 shrink-0" />
            )}
            <span className={`text-xs font-bold truncate ${copied ? 'text-positive' : 'text-stone-950'}`}>
              {copied ? 'Copied to Clipboard!' : 'Copy Complaint Brief'}
            </span>
          </Button>
        </div>
      </div>
    </div>
  );
};
